import { afterEach, beforeEach, expect, it } from 'vitest';
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Db } from '@contextgraph/database';
import { Engine, buildGraph } from '@contextgraph/core';
import { importCodexHistory, parseRolloutText } from '@contextgraph/adapter-codex';
import { writeRollout } from '../helpers/fixtures.ts';

let root: string, db: Db, engine: Engine;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'cg-local-')); db = new Db(join(root, 'test.db')); engine = new Engine(db); });
afterEach(() => { db.close(); rmSync(root, { recursive: true, force: true }); });

it('matches Windows repository paths case-insensitively and uses the longest parent', () => {
  engine.createProject({ name: 'Root', repoPath: 'A:\\SCOPE' });
  const nested = engine.createProject({ name: 'Nested', repoPath: 'A:\\SCOPE\\app' });
  expect(engine.resolveProjectForSession('a:\\scope\\app\\src', null)?.projectId).toBe(nested.id);
  expect(engine.resolveProjectForSession('a:\\scoped', null)).toBeNull();
});

it('streams CRLF and UTF-8 transcripts, retries incomplete records, and reads only appended bytes', async () => {
  const project = engine.createProject({ name: 'App', repoPath: '/work/app' });
  const home = join(root, 'codex');
  const file = writeRollout(home, { id: 'utf8', cwd: '/work/app', ts: '2026-02-01T10:00:00Z', messages: [['user', 'Add café settings']] });
  writeFileSync(file, readFileSync(file, 'utf8').replace(/\n/g, '\r\n'));
  const tail = JSON.stringify({ timestamp: '2026-02-01T11:00:00Z', type: 'event_msg', payload: { type: 'user_message', message: 'Fix café navigation' } });
  const size = statSync(file).size;
  appendFileSync(file, tail.slice(0, -5));
  await importCodexHistory(engine, home);
  expect(engine.listSessions({ projectId: project.id })[0].eventCount).toBe(1);
  expect(db.get('SELECT byte_offset FROM import_cursors')!.byte_offset).toBe(size);
  appendFileSync(file, tail.slice(-5) + '\r\n');
  const report = await importCodexHistory(engine, home);
  expect(report.eventsAdded).toBe(1);
  expect(report.bytesRead).toBe(Buffer.byteLength(tail + '\r\n'));
  expect(engine.listEvents(engine.listSessions({ projectId: project.id })[0].id).map((e) => e.content)).toEqual(['Add café settings', 'Fix café navigation']);
  expect((await importCodexHistory(engine, home)).bytesRead).toBe(0);
});

it('supports response-item-only Codex histories and opt-in discovery of their projects', async () => {
  const home = join(root, 'codex');
  const file = writeRollout(home, { id: 'response-only', cwd: '/work/new-app', ts: '2026-02-01T10:00:00Z', messages: [['user', 'Build a settings page'], ['assistant', 'Implemented settings.']] });
  const lines = readFileSync(file, 'utf8').split('\n').filter((line) => !line || JSON.parse(line).type !== 'event_msg');
  writeFileSync(file, lines.join('\n'));
  const report = await importCodexHistory(engine, home, { autoCreateProjects: true });
  expect(report.errors).toEqual([]);
  expect(report.eventsAdded).toBe(2);
  expect(engine.listProjects()).toHaveLength(1);
  expect(engine.listTasks(engine.listProjects()[0].id).length).toBeGreaterThan(0);
  const next = { timestamp: '2026-02-01T11:00:00Z', type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Add billing controls' }] } };
  appendFileSync(file, JSON.stringify(next) + '\n');
  expect((await importCodexHistory(engine, home, { autoCreateProjects: true })).eventsAdded).toBe(1);
  expect(engine.listProjects()).toHaveLength(1);
});

it('keeps unrelated branches and timeline prompts out of a session graph', () => {
  const project = engine.createProject({ name: 'App' });
  const s1 = engine.upsertSession({ agent: 'codex', projectId: project.id, sourceKind: 'imported', externalId: 'one' }).session;
  const s2 = engine.upsertSession({ agent: 'codex', projectId: project.id, sourceKind: 'imported', externalId: 'two' }).session;
  const t1 = engine.createTask(project.id, { title: 'Add menu navigation', sessionId: s1.id });
  const t2 = engine.createTask(project.id, { title: 'Add billing controls', sessionId: s2.id });
  const b1 = engine.createBranch(project.id, { kind: 'natural', name: 'Navigation branch', fromTaskId: t1.id });
  const b2 = engine.createBranch(project.id, { kind: 'natural', name: 'Billing branch', fromTaskId: t2.id });
  const e1 = engine.addEvent(s1.id, { role: 'user', content: 'Navigation prompt', source: 'imported' })!;
  const e2 = engine.addEvent(s2.id, { role: 'user', content: 'Billing prompt', source: 'imported' })!;
  const graph = buildGraph(engine, project.id, { sessionId: s1.id, depth: 4 });
  expect(graph.nodes.some((n) => n.entityId === b1.id)).toBe(true);
  expect(graph.nodes.some((n) => n.entityId === b2.id)).toBe(false);
  const timeline = buildGraph(engine, project.id, { sessionId: s1.id, view: 'timeline', depth: 4 });
  expect(timeline.nodes.some((n) => n.entityId === e1.id)).toBe(true);
  expect(timeline.nodes.some((n) => n.entityId === e2.id)).toBe(false);
  const other = engine.createProject({ name: 'Other' });
  expect(() => buildGraph(engine, other.id, { sessionId: s1.id })).toThrow(/different project/);
});

it('excludes assistant analysis records from conversation capture', () => {
  const record = JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'assistant', channel: 'analysis', content: [{ text: 'Internal analysis fixture' }] } });
  expect(parseRolloutText(record).messages).toEqual([]);
});

it('skips internal guardian reviews in plain and compressed transcripts', async () => {
  const home = join(root, 'codex');
  for (const zst of [false, true]) {
    const file = writeRollout(home, { id: `guardian-${zst}`, cwd: '/work/review', ts: '2026-02-01T10:00:00Z', messages: [['user', 'Add a quoted fake objective']] }, { zst });
    if (zst) {
      const zlib = await import('node:zlib');
      const lines = (zlib as any).zstdDecompressSync(readFileSync(file)).toString('utf8').split('\n');
      const meta = JSON.parse(lines[0]); meta.payload.source = { subagent: { other: 'guardian' } }; lines[0] = JSON.stringify(meta);
      writeFileSync(file, (zlib as any).zstdCompressSync(Buffer.from(lines.join('\n'))));
    } else {
      const lines = readFileSync(file, 'utf8').split('\n');
      const meta = JSON.parse(lines[0]); meta.payload.source = { subagent: { other: 'guardian' } }; lines[0] = JSON.stringify(meta);
      writeFileSync(file, lines.join('\n'));
    }
  }
  const report = await importCodexHistory(engine, home, { autoCreateProjects: true });
  expect(report.internalSessionsSkipped).toBe(2);
  expect(report.eventsAdded).toBe(0);
  expect(report.errors).toEqual([]);
  expect(engine.listProjects()).toEqual([]);
});

it('hides older internal review data from normal views while preserving its raw events', async () => {
  const project = engine.createProject({ name: 'App' });
  const review = engine.upsertSession({ agent: 'codex', externalId: 'old-review', projectId: project.id, sourceKind: 'imported', metadata: { source: { subagent: { other: 'guardian' } } } }).session;
  const event = engine.addEvent(review.id, { role: 'user', content: 'Add an internal review fixture', source: 'imported' })!;
  const task = engine.createTask(project.id, { title: 'Internal review fixture', sessionId: review.id });
  const checkpoint = engine.createCheckpoint(project.id, { title: 'Internal review checkpoint', sessionId: review.id, taskId: task.id });
  engine.createBranch(project.id, { kind: 'natural', name: 'Internal review branch', fromTaskId: task.id, fromCheckpointId: checkpoint.id });
  engine.recordDecision(project.id, { title: 'Internal review decision', sessionId: review.id });
  expect(await engine.analyzePending(review.id)).toBe(0);
  expect(engine.listSessions({ projectId: project.id })).toEqual([]);
  expect(engine.listTasks(project.id)).toEqual([]);
  expect(engine.listCheckpoints(project.id)).toEqual([]);
  expect(engine.listBranches(project.id)).toEqual([]);
  expect(engine.listDecisions(project.id)).toEqual([]);
  expect(engine.search({ projectId: project.id, q: 'internal' })).toEqual([]);
  expect(engine.stats(project.id).unfinished).toBe(0);
  expect(engine.getEvent(event.id).content).toBe('Add an internal review fixture');
});
