// REAL MCP client ↔ real MCP stdio server process ↔ shared SQLite ↔ HTTP server + SSE (acceptance A6, A14).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { Db } from '@contextgraph/database';
import { Engine } from '@contextgraph/core';
import { buildApp } from '../../apps/server/src/app.ts';
import { MCP_TOOL_NAMES } from '@contextgraph/mcp';

const root = resolve(import.meta.dirname, '../..');
let dir: string, db: Db, engine: Engine, app: any, base: string, client: Client, projectId: string, port: number;
const call = async (name: string, args: Record<string, unknown> = {}) => {
  const r: any = await client.callTool({ name, arguments: args });
  const text = r.content?.[0]?.text ?? '';
  return { isError: !!r.isError, text, json: () => JSON.parse(text) };
};

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'cg-mcp-'));
  port = 43000 + Math.floor(Math.random() * 1000);
  db = new Db(join(dir, 'cg.db'));
  engine = new Engine(db);
  projectId = engine.createProject({ name: 'MCP Project', repoPath: dir }).id;
  const built = await buildApp({ engine, host: '127.0.0.1', port });
  app = built.app;
  await app.listen({ host: '127.0.0.1', port });
  base = `http://127.0.0.1:${port}`;
  client = new Client({ name: 'test-agent', version: '1.0.0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: ['--import', pathToFileURL(join(root, 'node_modules/tsx/dist/loader.mjs')).href, join(root, 'packages/mcp/src/stdio.ts')], env: { ...(process.env as Record<string, string>), CONTEXTGRAPH_DB: join(dir, 'cg.db'), CONTEXTGRAPH_CWD: dir }, stderr: 'ignore' }));
});
afterAll(async () => {
  await client?.close();
  await app?.close();
  db?.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('A6: real MCP server', () => {
  it('exposes all 17 specified tools with input schemas', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([...MCP_TOOL_NAMES].sort());
    expect(tools.every((t) => t.inputSchema?.type === 'object')).toBe(true);
  });

  it('a tool call from a real MCP client persists and streams to the UI event feed without refresh', async () => {
    const received: any[] = [];
    const ctl = new AbortController();
    const res = await fetch(`${base}/api/events?projectId=${projectId}`, { signal: ctl.signal });
    const reader = res.body!.getReader();
    const pump = (async () => {
      const dec = new TextDecoder();
      let buf = '';
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += dec.decode(value);
          for (const block of buf.split('\n\n').slice(0, -1)) {
            const m = block.match(/^data: (.*)$/m);
            if (m) received.push(JSON.parse(m[1]));
          }
          buf = buf.split('\n\n').slice(-1)[0];
        }
      } catch {}
    })();
    await new Promise((r) => setTimeout(r, 300));
    const r = await call('create_task', { title: 'Add OAuth login', mode_names: ['Security'], status: 'in_progress', idempotency_key: 'k-oauth' });
    expect(r.isError).toBe(false);
    const task = r.json();
    for (let i = 0; i < 40 && !received.some((e) => e.type === 'task.created'); i++) await new Promise((r) => setTimeout(r, 100));
    ctl.abort();
    await pump;
    const ev = received.find((e) => e.type === 'task.created' && e.entityId === task.id);
    expect(ev, 'task.created must arrive over SSE').toBeTruthy();
    expect(ev.source).toBe('mcp');
    const g = await (await fetch(`${base}/api/projects/${projectId}/graph`)).json();
    expect(g.nodes.some((n: any) => n.type === 'task' && n.label === 'Add OAuth login')).toBe(true);
    // idempotent retry
    expect((await call('create_task', { title: 'Add OAuth login', idempotency_key: 'k-oauth' })).json().id).toBe(task.id);
  });

  it('SSE replays missed events after reconnect via Last-Event-ID (no gaps, no duplicates)', async () => {
    const all: any[] = await (await fetch(`${base}/api/events/recent?after=0&projectId=${projectId}`)).json();
    const mid = all[Math.floor(all.length / 2)].id;
    const ctl = new AbortController();
    const res = await fetch(`${base}/api/events?projectId=${projectId}`, { headers: { 'last-event-id': String(mid) }, signal: ctl.signal });
    const reader = res.body!.getReader();
    const { value } = await reader.read();
    await new Promise((r) => setTimeout(r, 200));
    const { value: v2 } = await Promise.race([reader.read(), new Promise<any>((r) => setTimeout(() => r({ value: new Uint8Array() }), 500))]);
    ctl.abort();
    const text = new TextDecoder().decode(value) + new TextDecoder().decode(v2 ?? new Uint8Array());
    const ids = [...text.matchAll(/^id: (\d+)$/gm)].map((m) => +m[1]);
    expect(ids.length).toBe(all.filter((e) => e.id > mid).length);
    expect(Math.min(...ids)).toBeGreaterThan(mid);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('enforces integrity rules and project boundaries through MCP', async () => {
    const t = (await call('create_task', { title: 'Write the report', status: 'in_progress' })).json();
    const noEv = await call('update_task', { task_id: t.id, status: 'verified' });
    expect(noEv.isError).toBe(true);
    expect(noEv.text).toMatch(/evidence/i);
    const direct = await call('update_task', { task_id: t.id, status: 'completed', evidence: ['claimed'] });
    expect(direct.isError).toBe(true);
    const ok = await call('report_progress', { task_id: t.id, state: 'implemented', note: 'wrote src/report.ts', files: ['src/report.ts'] });
    expect(ok.json().status).toBe('implemented');
    // other project is isolated
    const other = engine.createProject({ name: 'Other' });
    const foreignTask = engine.createTask(other.id, { title: 'Foreign task here' });
    const bad = await call('update_task', { task_id: foreignTask.id, status: 'paused' });
    expect(bad.isError).toBe(true);
    expect(bad.text).toMatch(/does not belong/);
    expect((await call('get_checkpoint', { checkpoint_id: 'chk_nope' })).isError).toBe(true);
    expect((await call('create_task', { title: 'x' })).isError).toBe(true); // schema: min length
  });

  it('exercises the remaining tools end to end', async () => {
    const mode = (await call('create_mode', { name: 'Analytics work', keywords: ['dashboard'] })).json();
    expect((await call('list_modes')).json().some((m: any) => m.id === mode.id)).toBe(true);
    const sw = (await call('switch_mode', { mode_id: mode.id })).json();
    expect(sw.active.isActive).toBe(true);
    expect(sw.checkpointId).toBeTruthy();
    const intent = (await call('register_intent', { text: 'Add analytics export to CSV', mode_names: ['Analytics work', 'Backend'], create_task: true })).json();
    expect(intent.modeIds).toHaveLength(2);
    expect(intent.task.title).toMatch(/analytics export/i);
    const cp = (await call('create_checkpoint', { title: 'Pre-fork', task_id: intent.task.id, summary: 'before choosing format' })).json();
    expect((await call('get_checkpoint', { checkpoint_id: cp.id })).json().title).toBe('Pre-fork');
    const b1 = (await call('create_branch', { name: 'CSV', from_checkpoint_id: cp.id })).json();
    const b2 = (await call('create_branch', { name: 'Parquet', from_checkpoint_id: cp.id })).json();
    expect((await call('compare_branches', { branch_ids: [b1.id, b2.id] })).json()).toHaveLength(2);
    const d = (await call('record_decision', { title: 'Use CSV for the first release', task_id: intent.task.id })).json();
    expect((await call('link_entities', { source_type: 'decision', source_id: d.id, target_type: 'task', target_id: intent.task.id, kind: 'related-to' })).isError).toBe(false);
    expect((await call('search_history', { query: 'analytics' })).json().length).toBeGreaterThan(0);
    expect((await call('get_unfinished_tasks')).json().some((u: any) => u.id === intent.task.id)).toBe(true);
    const ctx = (await call('get_active_context', { task_id: intent.task.id })).json();
    expect(ctx.markdown).toMatch(/Add analytics export/);
    expect((await call('get_project_context')).json().stats.tasks).toBeGreaterThan(2);
    const retrieved = db.all("SELECT * FROM workflow_events WHERE type = 'context.retrieved'");
    expect(retrieved.length).toBeGreaterThan(0);
  });
});

describe('A14: loopback, origin protection and secrets', () => {
  it('rejects foreign Host and Origin headers; allows local', async () => {
    const bad1 = await fetch(`${base}/api/health`, { headers: { host: 'evil.example:80' } }).catch(() => null);
    // fetch cannot override Host in some runtimes; use raw http instead
    const http = await import('node:http');
    const raw = (headers: Record<string, string>, method = 'GET') =>
      new Promise<number>((res) => {
        const r = http.request({ host: '127.0.0.1', port, path: method === 'GET' ? '/api/health' : '/api/demo', method, headers }, (x) => { x.resume(); res(x.statusCode!); });
        r.on('error', () => res(0));
        r.end(method === 'GET' ? undefined : '{}');
      });
    expect(await raw({ Host: 'evil.example' })).toBe(403);
    expect(await raw({ Host: `127.0.0.1:${port}` })).toBe(200);
    expect(await raw({ Host: `127.0.0.1:${port}`, Origin: 'http://evil.example', 'content-type': 'application/json' }, 'POST')).toBe(403);
    void bad1;
  });
  it('server defaults to loopback binding', () => {
    expect(readFileSync(join(root, 'apps/server/src/main.ts'), 'utf8')).toMatch(/CONTEXTGRAPH_HOST \|\| '127\.0\.0\.1'/);
    expect(readFileSync(join(root, '.env.example'), 'utf8')).toMatch(/CONTEXTGRAPH_HOST=127\.0\.0\.1/);
  });
  it('contains no secrets in source, docs or config', () => {
    const bad: string[] = [];
    const re = [/sk-[A-Za-z0-9_-]{20,}/, /ghp_[A-Za-z0-9]{30,}/, /AKIA[0-9A-Z]{16}/, /-----BEGIN [A-Z ]*PRIVATE KEY-----/];
    const walk = (d: string) => {
      for (const n of readdirSync(d)) {
        if (['node_modules', 'dist', '.git', '.data', 'test-results'].includes(n)) continue;
        const p = join(d, n);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|tsx|md|json|mjs|yaml|html|css|example)$/.test(n) && n !== 'pnpm-lock.yaml') {
          const t = readFileSync(p, 'utf8');
          if (n === 'intelligence.test.ts' || n === 'mcp-and-api.test.ts') continue; // contain intentional fake tokens for redaction tests
          for (const r of re) if (r.test(t)) bad.push(`${p}: ${r}`);
        }
      }
    };
    walk(root);
    expect(bad).toEqual([]);
  });
});
