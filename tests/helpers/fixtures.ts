// Builds Codex "rollout" files in the on-disk format verified against openai/codex source.
// These are format fixtures for the importer — they are NOT a substitute for a real Codex session.
import { mkdirSync, writeFileSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';
import zlib from 'node:zlib';

export interface Fx { id: string; cwd: string; ts: string; forkedFrom?: string; remote?: string; messages: [('user' | 'assistant'), string][] }

export function rolloutLines(fx: Fx): string[] {
  const t0 = new Date(fx.ts).getTime();
  const lines = [JSON.stringify({ timestamp: fx.ts, type: 'session_meta', payload: { id: fx.id, session_id: fx.id, timestamp: fx.ts, cwd: fx.cwd, originator: 'codex', cli_version: '0.0.0', source: 'cli', ...(fx.forkedFrom ? { forked_from_id: fx.forkedFrom } : {}), git: fx.remote ? { commit_hash: 'abc123', branch: 'main', repository_url: fx.remote } : undefined } })];
  // injected context that must be ignored
  lines.push(JSON.stringify({ timestamp: fx.ts, type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '<environment_context>cwd=/x</environment_context>' }] } }));
  fx.messages.forEach(([role, text], i) => {
    const ts = new Date(t0 + (i + 1) * 1000).toISOString();
    lines.push(JSON.stringify({ timestamp: ts, type: 'response_item', payload: { type: 'message', role, content: [{ type: role === 'user' ? 'input_text' : 'output_text', text }] } }));
    lines.push(JSON.stringify({ timestamp: ts, type: 'event_msg', payload: role === 'user' ? { type: 'user_message', message: text, kind: 'plain' } : { type: 'agent_message', message: text } }));
  });
  lines.push(JSON.stringify({ timestamp: fx.ts, type: 'turn_context', payload: {} }));
  lines.push(JSON.stringify({ timestamp: fx.ts, type: 'brand_new_future_record', payload: {} }));
  return lines;
}

export function writeRollout(home: string, fx: Fx, opts: { zst?: boolean } = {}): string {
  const d = new Date(fx.ts);
  const dir = join(home, 'sessions', String(d.getUTCFullYear()), String(d.getUTCMonth() + 1).padStart(2, '0'), String(d.getUTCDate()).padStart(2, '0'));
  mkdirSync(dir, { recursive: true });
  const name = `rollout-${fx.ts.slice(0, 19).replace(/:/g, '-')}-${fx.id}.jsonl`;
  const text = rolloutLines(fx).join('\n') + '\n';
  if (opts.zst) {
    const p = join(dir, name + '.zst');
    writeFileSync(p, (zlib as any).zstdCompressSync(Buffer.from(text)));
    return p;
  }
  const p = join(dir, name);
  writeFileSync(p, text);
  return p;
}
export function appendRollout(path: string, role: 'user' | 'assistant', text: string, ts: string) {
  appendFileSync(path, JSON.stringify({ timestamp: ts, type: 'event_msg', payload: role === 'user' ? { type: 'user_message', message: text, kind: 'plain' } : { type: 'agent_message', message: text } }) + '\n');
}
