#!/usr/bin/env node
// PROTOCOL STUB — NOT the real Codex. It speaks the App Server wire format verified from openai/codex source
// (newline-delimited JSON-RPC without "jsonrpc"; initialize/initialized; thread/start|resume|fork; turn/start;
// item/agentMessage/delta; item/completed; turn/completed; item/commandExecution/requestApproval).
// It exists only to test ContextGraph's client code. Results from it are never reported as real Codex validation.
import { createInterface } from 'node:readline';
const [, , cmd, sub] = process.argv;
if (cmd === '--version') { console.log('codex-cli 0.0.0-stub'); process.exit(0); }
if (cmd === 'login' && sub === 'status') { console.log('Logged in using ChatGPT (stub)'); process.exit(0); }
if (cmd === 'mcp' && sub === 'list') { console.log('No MCP servers configured yet.'); process.exit(0); }
if (cmd !== 'app-server') { console.error('stub: unsupported'); process.exit(2); }
const send = (o) => process.stdout.write(JSON.stringify(o) + '\n');
let n = 0, initialized = false;
const threads = new Set();
let pendingApproval = null;
const rl = createInterface({ input: process.stdin });
rl.on('line', (line) => {
  const m = JSON.parse(line);
  if (m.id !== undefined && !m.method) { // response to our server→client request (approval)
    if (pendingApproval && m.id === pendingApproval.id) {
      const accepted = m.result?.decision === 'accept';
      send({ method: 'item/agentMessage/delta', params: { threadId: pendingApproval.threadId, turnId: 't1', itemId: 'i2', delta: accepted ? 'Approved and ran.' : 'Declined.' } });
      send({ method: 'item/completed', params: { threadId: pendingApproval.threadId, turnId: 't1', item: { type: 'agentMessage', id: 'i2', text: accepted ? 'Approved and ran.' : 'Declined.' } } });
      send({ method: 'turn/completed', params: { threadId: pendingApproval.threadId, turn: { id: 't1', status: 'completed', items: [] } } });
      pendingApproval = null;
    }
    return;
  }
  if (m.method === 'initialize') return send({ id: m.id, result: { userAgent: 'stub/0.0.0' } });
  if (m.method === 'initialized') { initialized = true; return; }
  if (!initialized) return send({ id: m.id, error: { code: -32002, message: 'Not initialized' } });
  if (m.method === 'thread/start' || m.method === 'thread/fork') {
    const id = `thr_${++n}`; threads.add(id);
    return send({ id: m.id, result: { thread: { id, sessionId: id, forkedFromId: m.params?.threadId ?? null }, model: 'stub', modelProvider: 'stub' } });
  }
  if (m.method === 'thread/resume') { threads.add(m.params.threadId); return send({ id: m.id, result: { thread: { id: m.params.threadId } } }); }
  if (m.method === 'turn/start') {
    const threadId = m.params.threadId;
    const text = m.params.input.map((i) => i.text).join('\n');
    send({ id: m.id, result: { turn: { id: 't1', status: 'inProgress', items: [] } } });
    send({ method: 'turn/started', params: { threadId, turn: { id: 't1' } } });
    if (/run command/i.test(text)) {
      pendingApproval = { id: 900, threadId };
      return send({ id: 900, method: 'item/commandExecution/requestApproval', params: { threadId, turnId: 't1', itemId: 'cmd1', command: 'ls -la' } });
    }
    const reply = `Echo: ${text.split('\n').pop()}`;
    for (const part of reply.match(/.{1,6}/g)) send({ method: 'item/agentMessage/delta', params: { threadId, turnId: 't1', itemId: 'i1', delta: part } });
    send({ method: 'item/completed', params: { threadId, turnId: 't1', item: { type: 'agentMessage', id: 'i1', text: reply } } });
    send({ method: 'turn/completed', params: { threadId, turn: { id: 't1', status: 'completed', items: [] } } });
    return;
  }
  send({ id: m.id, error: { code: -32601, message: `stub: unknown method ${m.method}` } });
});
