// Synthetic performance benchmark. ALL DATA IS SYNTHETIC (labelled). Numbers are measured on this machine only.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Db } from '@contextgraph/database';
import { Engine, buildGraph, buildContextPackage } from '@contextgraph/core';

const dir = mkdtempSync(join(tmpdir(), 'cg-perf-'));
const db = new Db(join(dir, 'perf.db'));
const e = new Engine(db);
const topics = ['dashboard layout', 'navigation menu', 'billing api endpoint', 'database migration', 'pricing research', 'permissions roles', 'unit tests', 'deploy pipeline', 'profile page', 'analytics report'];
const verbs = ['Redesign the', 'Add a', 'Fix the', 'Implement', 'Research', 'Write tests for the'];
const time = async <T>(label: string, fn: () => T | Promise<T>) => {
  const t = performance.now();
  const r = await fn();
  const ms = performance.now() - t;
  console.log(`${label.padEnd(44)} ${ms.toFixed(1).padStart(9)} ms`);
  return { r, ms };
};
let n = 0;
const projects = Array.from({ length: 5 }, (_, i) => e.createProject({ name: `SYNTHETIC project ${i + 1}` }));
const t0 = performance.now();
let events = 0;
for (let s = 0; s < 50; s++) {
  const p = projects[s % 5];
  const { session } = e.upsertSession({ agent: 'synthetic', externalId: `s${s}`, projectId: p.id, sourceKind: 'synthetic', startedAt: new Date(Date.UTC(2026, 0, 1 + s)).toISOString() });
  for (let k = 0; k < 20; k++) {
    const topic = topics[(s + k * 3) % topics.length];
    const role = k % 2 === 0 ? 'user' : 'assistant';
    const content = role === 'user' ? `${verbs[(s + k) % verbs.length]} ${topic} named widget-${n++}-x and also ${topics[(s + k + 1) % topics.length]} API in src/mod${s}/f${k}.ts` : `I've implemented the ${topic} change in src/mod${s}/f${k}.ts.`;
    const ev = e.addEvent(session.id, { role, content, ts: new Date(Date.UTC(2026, 0, 1 + s, 0, k)).toISOString(), source: 'synthetic' });
    if (ev) events++;
  }
  await e.analyzePending(session.id);
}
const ingestMs = performance.now() - t0;
console.log(`SYNTHETIC dataset: ${events} events ingested+analyzed in ${ingestMs.toFixed(0)} ms (${(events / (ingestMs / 1000)).toFixed(0)} events/s)`);
const analysed = db.get('SELECT COUNT(*) n FROM tasks')!.n;
for (let i = 0; i < 20; i++) {
  const p = projects[i % 5];
  const modes = e.listModes(p.id);
  e.createTask(p.id, { title: `Synthetic manual task ${i} for ${topics[i % topics.length]}`, status: (['planned', 'in_progress', 'blocked', 'paused'] as const)[i % 4], modeIds: [modes[i % modes.length].id, modes[(i + 1) % modes.length].id] });
}
console.log(`tasks from analysis: ${analysed}; plus 20 directly-created synthetic tasks`);
for (const p of projects) {
  const cp = e.createCheckpoint(p.id, { title: 'perf checkpoint' });
  for (const nme of ['A', 'B', 'C']) e.createBranch(p.id, { kind: 'exploratory', name: `Alt ${nme}`, fromCheckpointId: cp.id });
  e.suggestSessionLinks(p.id);
}
const counts = (sql: string) => db.get(sql)!.n;
console.log(`projects=${counts('SELECT COUNT(*) n FROM projects')} sessions=${counts('SELECT COUNT(*) n FROM sessions')} events=${counts('SELECT COUNT(*) n FROM conversation_events')} tasks=${counts('SELECT COUNT(*) n FROM tasks')} modes=${counts('SELECT COUNT(*) n FROM modes')} branches=${counts('SELECT COUNT(*) n FROM branches')} relationships=${counts('SELECT COUNT(*) n FROM relationships')} checkpoints=${counts('SELECT COUNT(*) n FROM checkpoints')}`);
const p = projects[0];
for (const view of ['project', 'unfinished', 'timeline', 'session'] as const) {
  const { r } = await time(`graph build (view=${view}, depth 3)`, () => buildGraph(e, p.id, { view }));
  console.log(`   → ${r.nodes.length} nodes, ${r.edges.length} edges${r.truncated ? ' (truncated)' : ''}`);
}
await time('graph build (depth 4, project)', () => buildGraph(e, p.id, { view: 'project', depth: 4 }));
await time('full-text search "dashboard"', () => e.search({ projectId: p.id, q: 'dashboard', limit: 50 }));
await time('search with date + mode filter', () => e.search({ projectId: p.id, from: '2026-01-05T00:00:00Z', to: '2026-02-01T00:00:00Z', modeId: e.listModes(p.id)[0].id }));
await time('context package (whole project)', () => buildContextPackage(e, p.id, {}));
await time('unfinished work list', () => e.unfinishedWork(p.id));
await time('re-ingest 1000 duplicates (idempotent)', async () => {
  for (const s of e.listSessions({ limit: 100 })) for (const ev of e.listEvents(s.id)) e.addEvent(s.id, { role: ev.role as any, content: ev.content, ts: ev.ts, source: 'synthetic' });
});
const { statSync } = await import('node:fs');
console.log(`database size: ${(statSync(join(dir, 'perf.db')).size / 1024).toFixed(0)} KiB`);
db.close();
rmSync(dir, { recursive: true, force: true });
