import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, appendFileSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Db } from '@contextgraph/database';
import { Engine } from '@contextgraph/core';
import { importCodexHistory } from '@contextgraph/adapter-codex';
import { buildApp } from '../../apps/server/src/app.ts';
import { appendRollout, writeRollout } from '../helpers/fixtures.ts';

const root = resolve(import.meta.dirname, '../..');
let dir: string, home: string, db: Db, e: Engine;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cg-codex-'));
  home = join(dir, 'codex-home');
  db = new Db(join(dir, 'cg.db'));
  e = new Engine(db);
});
afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
  delete process.env.CODEX_HOME;
  delete process.env.CODEX_BIN;
});

describe('Codex history import (rollout format fixtures; read-only)', () => {
  it('imports plain and zstd-compressed rollouts, is idempotent and incremental, and tags them as imported', async () => {
    const p = e.createProject({ name: 'App', repoPath: '/work/app', repoRemote: 'git@github.com:o/app.git' });
    const f1 = writeRollout(home, { id: 'aaaa', cwd: '/work/app/web', ts: '2026-02-01T10:00:00.000Z', messages: [['user', 'Redesign the profile page layout'], ['assistant', 'Working on it.']] });
    writeRollout(home, { id: 'bbbb', cwd: '/elsewhere', ts: '2026-02-02T10:00:00.000Z', remote: 'https://github.com/o/app', messages: [['user', 'Add an analytics API endpoint']] }, { zst: true });
    writeRollout(home, { id: 'cccc', cwd: '/other/thing', ts: '2026-02-03T10:00:00.000Z', messages: [['user', 'Unrelated work on another repo']] });
    const r1 = await importCodexHistory(e, home);
    expect(r1.scannedFiles).toBe(3);
    expect(r1.sessionsCreated).toBe(3);
    expect(r1.eventsAdded).toBe(4);
    expect(r1.unassignedSessions).toBe(1);
    expect(r1.errors).toEqual([]);
    expect(r1.unknownRecordTypes).toContain('brand_new_future_record');
    const sessions = e.listSessions({ projectId: p.id });
    expect(sessions.map((s) => s.externalId).sort()).toEqual(['aaaa', 'bbbb']);
    expect(sessions.find((s) => s.externalId === 'aaaa')!.metadata.associationMethod).toBe('repository-path');
    expect(sessions.find((s) => s.externalId === 'bbbb')!.metadata.associationMethod).toBe('repository-remote');
    expect(sessions.every((s) => s.sourceKind === 'imported')).toBe(true);
    expect(e.db.all("SELECT source FROM conversation_events").every((x) => x.source === 'imported')).toBe(true);
    // re-import: nothing changes
    const r2 = await importCodexHistory(e, home);
    expect(r2.changedFiles).toBe(0);
    expect(r2.eventsAdded).toBe(0);
    // Appended records are read from the saved byte offset, without re-reading old messages.
    appendRollout(f1, 'user', 'Also add a dark mode toggle to the settings page', '2026-02-01T10:30:00.000Z');
    const r3 = await importCodexHistory(e, home);
    expect(r3.changedFiles).toBe(1);
    expect(r3.eventsAdded).toBe(1);
    expect(r3.eventsSkippedDuplicate).toBe(0);
    expect(r3.bytesRead).toBeLessThan(500);
    expect(db.get('SELECT COUNT(*) n FROM conversation_events')!.n).toBe(5);
    // analysis ran on real imported events
    expect(e.listTasks(p.id).length).toBeGreaterThanOrEqual(2);
  });

  it('never modifies Codex files and tolerates corrupt or partial files', async () => {
    e.createProject({ name: 'App', repoPath: '/work/app' });
    const f = writeRollout(home, { id: 'dddd', cwd: '/work/app', ts: '2026-02-01T10:00:00.000Z', messages: [['user', 'Add a button']] });
    appendFileSync(f, '{"timestamp": "2026-02-01T10:00:09Z", "type": "event_msg", "payload": {"type":"user_mess'); // truncated last line
    writeRollout(home, { id: 'eeee', cwd: '/x', ts: '2026-02-05T10:00:00.000Z', messages: [] });
    const { statSync, readFileSync } = await import('node:fs');
    const before = [statSync(f).mtimeMs, readFileSync(f, 'utf8')];
    const r = await importCodexHistory(e, home);
    expect(r.errors).toEqual([]);
    expect(r.eventsAdded).toBe(1);
    expect([statSync(f).mtimeMs, readFileSync(f, 'utf8')]).toEqual(before);
    utimesSync(f, new Date(), new Date()); // touching is the only thing the test does, never the importer
  });
});

describe('Codex integration through the HTTP API (A11: disconnect / reconnect / no duplicates)', () => {
  it('is opt-in, disconnect preserves data, reconnect re-imports without duplicates', async () => {
    process.env.CODEX_HOME = home;
    const p = e.createProject({ name: 'App', repoPath: '/work/app' });
    writeRollout(home, { id: 'ffff', cwd: '/work/app', ts: '2026-02-01T10:00:00.000Z', messages: [['user', 'Add a settings page'], ['assistant', 'Done.']] });
    const { app } = await buildApp({ engine: e, host: '127.0.0.1', port: 4399 });
    const h = { host: '127.0.0.1:4399', 'content-type': 'application/json' };
    const post = (url: string, payload: any = {}) => app.inject({ method: 'POST', url, headers: h, payload });
    // import is refused until the user opts in
    expect((await post('/api/integrations/codex/import')).statusCode).toBe(500);
    let st = (await app.inject({ method: 'GET', url: '/api/integrations/codex', headers: h })).json();
    expect(st.capabilities.find((c: any) => c.key === 'history').state).toBe('opt-in');
    expect(st.capabilities.find((c: any) => c.key === 'active_session_control').state).toBe('unsupported');
    await app.inject({ method: 'PATCH', url: '/api/integrations/codex/settings', headers: h, payload: { historyOptIn: true } });
    const imp = (await post('/api/integrations/codex/import')).json();
    expect(imp.report.eventsAdded).toBe(2);
    expect(e.listSessions({ projectId: p.id })).toHaveLength(1);
    // disconnect
    st = (await post('/api/integrations/codex/disconnect')).json();
    expect(st.status).toBe('disconnected');
    expect((await post('/api/integrations/codex/import')).statusCode).toBe(500);
    expect(e.listSessions({ projectId: p.id })).toHaveLength(1); // data preserved
    expect(e.listTasks(p.id).length).toBeGreaterThan(0);
    const events = db.all("SELECT type FROM workflow_events WHERE type LIKE 'integration.%'").map((x) => x.type);
    expect(events).toContain('integration.disconnected');
    // reconnect → re-import adds nothing
    st = (await post('/api/integrations/codex/reconnect')).json();
    expect(st.status).not.toBe('disconnected');
    db.run('DELETE FROM import_cursors'); // simulate a lost cursor
    const again = (await post('/api/integrations/codex/import')).json();
    expect(again.report.eventsAdded).toBe(0);
    expect(again.report.eventsSkippedDuplicate).toBe(2);
    expect(db.get('SELECT COUNT(*) n FROM conversation_events')!.n).toBe(2);
    await app.close();
  });

  it('with no Codex installed, capabilities are honestly unavailable and the actions are disabled with reasons', async () => {
    process.env.CODEX_HOME = join(dir, 'nothing');
    process.env.CODEX_BIN = join(dir, 'no-such-binary');
    const savedPath = process.env.PATH;
    process.env.PATH = '/nonexistent';
    try {
      const { app } = await buildApp({ engine: e, host: '127.0.0.1', port: 4398 });
      const st = (await app.inject({ method: 'GET', url: '/api/integrations/codex', headers: { host: '127.0.0.1:4398' } })).json();
      expect(st.status).toBe('unavailable');
      for (const k of ['discovery', 'thread_create', 'prompt_submit', 'history', 'mcp']) expect(st.capabilities.find((c: any) => c.key === k).state, k).toBe('unavailable');
      expect(st.capabilities.find((c: any) => c.key === 'thread_create').detail).toMatch(/not found/i);
      await app.close();
    } finally {
      process.env.PATH = savedPath;
    }
  });
});

describe('Managed sessions via App Server client (PROTOCOL STUB, not real Codex)', () => {
  it('records explicit mode submission and failure without claiming acknowledgement', async () => {
    process.env.CODEX_HOME = home;
    process.env.CODEX_BIN = join(root, 'tests/helpers/fake-codex.mjs');
    const project = e.createProject({ name: 'Mode delivery test' });
    const mode = e.createMode(project.id, { name: 'Backend revamp', origin: 'manual' });
    const { app } = await buildApp({ engine: e, host: '127.0.0.1', port: 4396 });
    const headers = { host: '127.0.0.1:4396', 'content-type': 'application/json' };
    const post = (url: string, payload: any = {}) => app.inject({ method: 'POST', url, headers, payload });
    try {
      const session = (await post('/api/managed/threads', { projectId: project.id })).json();
      const result = await post(`/api/sessions/${session.id}/mode`, { modeId: mode.id, deliver: true });
      expect(result.statusCode).toBe(200);
      expect(result.json().delivery.status).toBe('submitted');
      expect(result.json().delivery.detail).toMatch(/does not prove/i);
      expect(e.getPref(`mode_delivery:${session.id}`, null)).toMatchObject({ status: 'submitted', modeId: mode.id });
      expect(e.listEvents(session.id).some((event) => event.role === 'user' && event.content.includes('Backend revamp workstream'))).toBe(true);
      await post('/api/integrations/codex/disconnect');
      expect((await post(`/api/sessions/${session.id}/mode`, { modeId: mode.id, deliver: true })).statusCode).toBe(500);
      expect(e.getPref(`mode_delivery:${session.id}`, null)).toMatchObject({ status: 'failed', modeId: mode.id });
    } finally { await app.close(); }
  });

  it('initializes, creates/forks threads, streams deltas, records events and answers approvals', async () => {
    process.env.CODEX_HOME = home;
    process.env.CODEX_BIN = join(root, 'tests/helpers/fake-codex.mjs');
    const p = e.createProject({ name: 'App', repoPath: '/work/app' });
    const { app, tailer } = await buildApp({ engine: e, host: '127.0.0.1', port: 4397 });
    const h = { host: '127.0.0.1:4397', 'content-type': 'application/json' };
    const post = (url: string, payload: any = {}) => app.inject({ method: 'POST', url, headers: h, payload });
    const live: any[] = [];
    tailer.on('event', (ev: any) => live.push(ev));
    const v = (await post('/api/integrations/codex/validate-app-server')).json();
    expect(v.result.ok).toBe(true);
    const sess = (await post('/api/managed/threads', { projectId: p.id })).json();
    expect(sess.sourceKind).toBe('managed');
    const r = await post(`/api/managed/threads/${sess.id}/prompt`, { text: 'Add a footer component', attachContext: true });
    expect(r.statusCode).toBe(200);
    for (let i = 0; i < 50 && !e.listEvents(sess.id).some((x) => x.role === 'assistant'); i++) await new Promise((r) => setTimeout(r, 100));
    const evs = e.listEvents(sess.id);
    expect(evs.find((x) => x.role === 'user')!.source).toBe('managed');
    expect(evs.find((x) => x.role === 'assistant')!.content).toBe('Echo: Add a footer component');
    expect(live.filter((x) => x.type === 'managed.delta' && x.payload.delta).length).toBeGreaterThan(2); // streamed
    expect(e.listTasks(p.id).some((t) => /footer component/i.test(t.title))).toBe(true);
    // fork is native
    const fork = (await post('/api/managed/threads', { projectId: p.id, forkFromSessionId: sess.id })).json();
    expect(fork.forkedFromExternalId).toBe(sess.externalId);
    expect(e.listRelationships(p.id).some((x) => x.kind === 'derived-from' && x.sourceId === fork.id)).toBe(true);
    // approvals
    live.length = 0;
    await post(`/api/managed/threads/${sess.id}/prompt`, { text: 'please run command ls' });
    for (let i = 0; i < 50 && !live.some((x) => x.type === 'managed.approval'); i++) await new Promise((r) => setTimeout(r, 100));
    const appr = live.find((x) => x.type === 'managed.approval')!.payload.approval;
    expect(appr.params.command).toBe('ls -la');
    expect((await post(`/api/managed/approvals/${appr.requestId}`, { decision: 'bogus' })).statusCode).toBe(400);
    expect((await post(`/api/managed/approvals/${appr.requestId}`, { decision: 'accept' })).statusCode).toBe(200);
    for (let i = 0; i < 50 && !e.listEvents(sess.id).some((x) => x.content === 'Approved and ran.'); i++) await new Promise((r) => setTimeout(r, 100));
    expect(e.listEvents(sess.id).some((x) => x.content === 'Approved and ran.')).toBe(true);
    await app.close();
  });
});
