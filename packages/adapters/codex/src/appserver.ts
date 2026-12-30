// Minimal client for the official Codex App Server (`codex app-server`): newline-delimited JSON-RPC 2.0
// over stdio *without* the "jsonrpc" field (verified in codex-rs/app-server-protocol/src/rpc.rs).
// Methods used (verified in app-server-protocol/src/protocol/common.rs + v2/*.rs):
//   initialize {clientInfo:{name,title,version}} → then notification "initialized"
//   thread/start {cwd?, approvalPolicy?} → {thread:{id,...}}
//   thread/resume {threadId} · thread/fork {threadId} → {thread}
//   turn/start {threadId, input:[{type:"text", text}]} → {turn}
//   turn/interrupt {threadId, turnId}
// Notifications consumed: item/agentMessage/delta {threadId,turnId,itemId,delta}, item/started, item/completed,
//   turn/started, turn/completed {threadId, turn}, thread/started.
// Server→client requests: item/commandExecution/requestApproval, item/fileChange/requestApproval
//   → respond {decision: "accept" | "decline" | "cancel"}. Unsupported requests are answered with an error.
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { createInterface } from 'node:readline';
import { codexInvocation } from './detect.ts';

export interface PendingApproval {
  requestId: number | string;
  method: string;
  params: any;
  receivedAt: string;
}

export class CodexAppServer extends EventEmitter {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private nextId = 1;
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void; method: string; timer: NodeJS.Timeout }>();
  readonly approvals = new Map<string, PendingApproval>();
  stderrTail: string[] = [];
  initialized = false;
  initResult: any = null;

  constructor(private bin: string, private cwd?: string) {
    super();
  }

  get running() {
    return !!this.proc && this.proc.exitCode === null;
  }

  async start(): Promise<any> {
    if (this.running && this.initialized) return this.initResult;
    const invocation = codexInvocation(this.bin, ['app-server']);
    this.proc = spawn(invocation.command, invocation.args, { cwd: this.cwd, stdio: ['pipe', 'pipe', 'pipe'], env: process.env, windowsHide: true });
    this.proc.on('error', (e) => this.failAll(e));
    this.proc.on('exit', (code, sig) => {
      this.initialized = false;
      this.failAll(new Error(`codex app-server exited (code ${code}, signal ${sig})`));
      this.emit('exit', { code, sig });
    });
    this.proc.stderr.on('data', (d) => {
      this.stderrTail.push(String(d));
      if (this.stderrTail.length > 50) this.stderrTail.shift();
    });
    const rl = createInterface({ input: this.proc.stdout });
    rl.on('line', (line) => this.onLine(line));
    this.initResult = await this.request('initialize', { clientInfo: { name: 'contextgraph', title: 'ContextGraph', version: '0.1.0' } }, 20000);
    this.notify('initialized', {});
    this.initialized = true;
    return this.initResult;
  }

  private failAll(e: Error) {
    for (const [, p] of this.pending) {
      clearTimeout(p.timer);
      p.reject(e);
    }
    this.pending.clear();
  }

  private write(obj: unknown) {
    if (!this.proc) throw new Error('app-server not started');
    this.proc.stdin.write(JSON.stringify(obj) + '\n');
  }

  request(method: string, params: unknown, timeoutMs = 60000): Promise<any> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${method} timed out after ${timeoutMs} ms`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, method, timer });
      try {
        this.write({ id, method, params });
      } catch (e: any) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(e);
      }
    });
  }
  notify(method: string, params: unknown) {
    this.write({ method, params });
  }

  private onLine(line: string) {
    let msg: any;
    try {
      msg = JSON.parse(line);
    } catch {
      return;
    }
    if (msg.id !== undefined && (msg.result !== undefined || msg.error !== undefined) && !msg.method) {
      const p = this.pending.get(msg.id);
      if (!p) return;
      clearTimeout(p.timer);
      this.pending.delete(msg.id);
      if (msg.error) p.reject(Object.assign(new Error(`${p.method}: ${msg.error.message ?? JSON.stringify(msg.error)}`), { rpc: msg.error }));
      else p.resolve(msg.result);
      return;
    }
    if (msg.method && msg.id !== undefined) {
      // Server → client request
      if (/requestApproval$/.test(msg.method)) {
        const key = String(msg.id);
        const a: PendingApproval = { requestId: msg.id, method: msg.method, params: msg.params, receivedAt: new Date().toISOString() };
        this.approvals.set(key, a);
        this.emit('approval', a);
      } else {
        this.write({ id: msg.id, error: { code: -32601, message: `ContextGraph does not support ${msg.method}; continue in the official Codex client.` } });
        this.emit('unsupported-request', msg);
      }
      return;
    }
    if (msg.method) this.emit('notification', msg);
  }

  respondApproval(requestId: string, decision: 'accept' | 'decline' | 'cancel') {
    const a = this.approvals.get(requestId);
    if (!a) throw new Error('No such pending approval');
    this.write({ id: a.requestId, result: { decision } });
    this.approvals.delete(requestId);
  }

  startThread(params: { cwd?: string; approvalPolicy?: string } = {}) {
    return this.request('thread/start', params);
  }
  resumeThread(threadId: string) {
    return this.request('thread/resume', { threadId });
  }
  forkThread(threadId: string) {
    return this.request('thread/fork', { threadId });
  }
  listThreads(params: Record<string, unknown> = {}) {
    return this.request('thread/list', params);
  }
  startTurn(threadId: string, text: string) {
    return this.request('turn/start', { threadId, input: [{ type: 'text', text }] }, 120000);
  }
  interrupt(threadId: string, turnId: string) {
    return this.request('turn/interrupt', { threadId, turnId });
  }

  stop() {
    try {
      this.proc?.stdin.end();
      this.proc?.kill();
    } catch {}
    this.proc = null;
    this.initialized = false;
  }
}
