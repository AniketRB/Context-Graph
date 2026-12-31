// Acceptance tests (spec §24). They run the REAL engine + deterministic analyzer on a real SQLite file.
// The analysis method is "deterministic" — nothing here claims to be an LLM result.
import { afterEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Db } from '@contextgraph/database';
import { Engine, EngineError, buildContextPackage, buildGraph } from '@contextgraph/core';

const dirs: string[] = [];
const connections = new Set<Db>();
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'cg-test-'));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const db of connections) { try { db.close(); } catch {} }
  connections.clear();
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});
const open = (dir: string) => {
  const db = new Db(join(dir, 'cg.db'));
  connections.add(db);
  return { db, e: new Engine(db) };
};

async function say(e: Engine, sessionId: string, role: 'user' | 'assistant', content: string, ts?: string) {
  const ev = e.addEvent(sessionId, { role, content, ts, source: 'imported' })!;
  await e.analyzeEvent(ev.id);
  return ev;
}

describe('A1/A8: modes, graph and persistence across restart', () => {
  it('creates UI/Backend/Business modes, shows them in the graph and survives a restart', () => {
    const dir = tmp();
    let { db, e } = open(dir);
    const p = e.createProject({ name: 'P' });
    for (const n of ['UI', 'Backend', 'Business']) e.createMode(p.id, { name: n, origin: 'manual' });
    e.activateMode(p.id, e.listModes(p.id)[1].id);
    const t = e.createTask(p.id, { title: 'Build the thing', modeIds: [e.listModes(p.id)[0].id], status: 'in_progress' });
    e.createCheckpoint(p.id, { title: 'cp1', taskId: t.id });
    const before = buildGraph(e, p.id, {}).nodes.filter((n) => n.type === 'mode').map((n) => n.label).sort();
    expect(before).toEqual(['Backend', 'Business', 'UI']);
    db.close();
    ({ db, e } = open(dir)); // "restart"
    expect(e.listModes(p.id).map((m) => m.name)).toEqual(['UI', 'Backend', 'Business']);
    expect(e.listModes(p.id).find((m) => m.isActive)?.name).toBe('Backend');
    expect(e.listTasks(p.id)[0].title).toBe('Build the thing');
    expect(e.listCheckpoints(p.id)).toHaveLength(1);
    expect(buildGraph(e, p.id, {}).nodes.filter((n) => n.type === 'mode')).toHaveLength(3);
    db.close();
  });
});

describe('A2: multi-intent prompt', () => {
  it('splits UI and backend intents, links them with a shared origin and preserves the single original prompt', async () => {
    const { e } = open(tmp());
    const p = e.createProject({ name: 'P' });
    const { session } = e.upsertSession({ agent: 'codex', externalId: 's1', projectId: p.id, sourceKind: 'imported' });
    const ev = await say(e, session.id, 'user', 'Redesign the dashboard and introduce an analytics API');
    const intents = e.listIntents(p.id, { eventId: ev.id });
    expect(intents).toHaveLength(2);
    expect(intents.map((i) => i.method)).toEqual(['deterministic', 'deterministic']);
    expect(intents.flatMap((i) => i.modes.map((m) => m.modeName)).sort()).toEqual(expect.arrayContaining(['UI', 'Backend']));
    const tasks = e.listTasks(p.id);
    expect(tasks).toHaveLength(2);
    expect(tasks.every((t) => t.originEventId === ev.id)).toBe(true); // shared origin, original prompt stored once
    const rel = e.listRelationships(p.id).find((r) => r.kind === 'related-to' && r.sourceType === 'task' && r.targetType === 'task');
    expect(rel?.evidence.join()).toMatch(/shared origin/);
    expect(e.db.get('SELECT COUNT(*) n FROM conversation_events WHERE content = ?', ev.content)!.n).toBe(1);
  });
});

describe('A3/A9: divergence preserves unfinished objective', () => {
  it('dashboard → navigation → permissions keeps dashboard unfinished and retrievable with context', async () => {
    const { e } = open(tmp());
    const p = e.createProject({ name: 'P' });
    const { session } = e.upsertSession({ agent: 'codex', externalId: 's1', projectId: p.id, sourceKind: 'imported' });
    await say(e, session.id, 'user', "Let's redesign the dashboard layout with summary cards.");
    await say(e, session.id, 'user', 'Actually, first fix the navigation menu on the dashboard.');
    await say(e, session.id, 'user', 'The navigation should depend on user permissions, so implement role-based permissions for navigation items.');
    const un = e.unfinishedWork(p.id);
    const dash = un.find((u) => /dashboard layout/i.test(u.task.title))!;
    expect(dash).toBeTruthy();
    expect(dash.task.status).toBe('in_progress'); // a detour is not an explicit pause
    expect(dash.origin?.excerpt).toMatch(/redesign the dashboard/i);
    expect(un.some((u) => /navigation menu/i.test(u.task.title))).toBe(true);
    expect(e.listBranches(p.id).some((b) => b.kind === 'natural')).toBe(true);
    expect(e.listCheckpoints(p.id).length).toBeGreaterThan(0);
    const g = buildGraph(e, p.id, { view: 'unfinished' });
    expect(g.nodes.some((n) => n.type === 'task' && /dashboard layout/i.test(n.label))).toBe(true);
    const pkg = buildContextPackage(e, p.id, { taskId: dash.task.id });
    expect(pkg.markdown).toMatch(/redesign the dashboard layout/i);
    expect(pkg.markdown).toMatch(/Unfinished work/);
    expect(pkg.markdown).toMatch(/Resume: /);
  });
  it('does not create branches for a trivial continuation of the same task', async () => {
    const { e } = open(tmp());
    const p = e.createProject({ name: 'P' });
    const { session } = e.upsertSession({ agent: 'codex', externalId: 's1', projectId: p.id, sourceKind: 'imported' });
    await say(e, session.id, 'user', 'Redesign the dashboard layout with summary cards.');
    const branchIds = e.listBranches(p.id).map((b) => b.id);
    await say(e, session.id, 'user', 'Redesign the dashboard layout with summary cards and a bigger header.');
    expect(e.listBranches(p.id).map((b) => b.id)).toEqual(branchIds);
    expect(e.listTasks(p.id)).toHaveLength(1);
  });
});

describe('completion integrity', () => {
  it('agent claims never complete a task; agents need evidence for verified; users can complete', async () => {
    const { e } = open(tmp());
    const p = e.createProject({ name: 'P' });
    const { session } = e.upsertSession({ agent: 'codex', externalId: 's1', projectId: p.id, sourceKind: 'imported' });
    await say(e, session.id, 'user', 'Add a logout button to the header.');
    await say(e, session.id, 'assistant', "I've implemented the logout button in src/Header.tsx. All done.");
    const t = e.listTasks(p.id)[0];
    expect(t.status).toBe('implemented');
    expect(() => e.updateTask(t.id, { status: 'verified' }, { actor: 'agent' })).toThrow(EngineError);
    expect(() => e.updateTask(t.id, { status: 'completed', evidence: ['x'] }, { actor: 'agent' })).toThrow(/verified/);
    expect(e.updateTask(t.id, { status: 'verified', evidence: ['npm test: 12 passed'] }, { actor: 'agent' }).status).toBe('verified');
    expect(e.updateTask(t.id, { status: 'completed' }, { actor: 'user' }).status).toBe('completed');
    expect(e.taskHistory(t.id).map((h) => h.to)).toEqual(['in_progress', 'implemented', 'verified', 'completed']);
  });
});

describe('A4/A13: exploratory + historical branches', () => {
  it('creates three alternatives from a checkpoint, compares, selects one and deletes none', () => {
    const { e } = open(tmp());
    const p = e.createProject({ name: 'P' });
    const cp = e.createCheckpoint(p.id, { title: 'Before choosing approach' });
    const bs = ['A', 'B', 'C'].map((n) => e.createBranch(p.id, { kind: 'exploratory', name: `Approach ${n}`, fromCheckpointId: cp.id, continuation: 'context-based' }));
    const t = e.createTask(p.id, { title: 'Try B', branchId: bs[1].id });
    e.recordDecision(p.id, { title: 'B is simpler', branchId: bs[1].id });
    const cmp = e.compareBranches(bs.map((b) => b.id));
    expect(cmp).toHaveLength(3);
    expect(cmp[1].summary.tasks).toBe(1);
    expect(cmp[1].summary.decisions).toBe(1);
    expect(t.branchId).toBe(bs[1].id);
    e.selectBranch(bs[1].id);
    const after = e.listBranches(p.id);
    expect(after).toHaveLength(3);
    expect(after.find((b) => b.id === bs[1].id)!.status).toBe('selected');
    expect(after.filter((b) => b.status === 'archived')).toHaveLength(0); // selecting does not silently archive other work
    expect(() => e.createBranch(p.id, { kind: 'exploratory', name: 'x' })).toThrow(/checkpoint/);
  });
  it('historical branching never touches files or Git state', () => {
    const repo = tmp();
    const git = (...a: string[]) => execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8' }).trim();
    git('init', '-q');
    git('config', 'user.email', 't@t');
    git('config', 'user.name', 't');
    writeFileSync(join(repo, 'a.txt'), 'v1');
    git('add', '.');
    git('commit', '-qm', 'one');
    const { e } = open(tmp());
    const p = e.createProject({ name: 'P', repoPath: repo });
    const old = e.createCheckpoint(p.id, { title: 'old' });
    expect((old.gitState as any).commit).toBe(git('rev-parse', 'HEAD'));
    writeFileSync(join(repo, 'a.txt'), 'v2-uncommitted');
    const headBefore = git('rev-parse', 'HEAD');
    const statusBefore = git('status', '--porcelain');
    const branchesBefore = git('branch', '--list');
    e.createBranch(p.id, { kind: 'historical', name: 'revisit', fromCheckpointId: old.id, continuation: 'context-based' });
    buildContextPackage(e, p.id, { checkpointId: old.id });
    expect(git('rev-parse', 'HEAD')).toBe(headBefore);
    expect(git('status', '--porcelain')).toBe(statusBefore);
    expect(git('branch', '--list')).toBe(branchesBefore);
    expect(readFileSync(join(repo, 'a.txt'), 'utf8')).toBe('v2-uncommitted');
  });
});

describe('A5: history filters and context package', () => {
  it('filters multi-date history by date, mode, keyword and generates a usable package', async () => {
    const { e } = open(tmp());
    const p = e.createProject({ name: 'P' });
    const { session } = e.upsertSession({ agent: 'codex', externalId: 's1', projectId: p.id, sourceKind: 'imported' });
    await say(e, session.id, 'user', 'Build the billing API endpoint for invoices.', '2026-03-01T10:00:00Z');
    await say(e, session.id, 'user', 'Redesign the settings page layout.', '2026-03-10T10:00:00Z');
    await say(e, session.id, 'user', 'Research pricing models and compare competitors.', '2026-03-20T10:00:00Z');
    const mar = e.search({ projectId: p.id, from: '2026-03-05T00:00:00Z', to: '2026-03-15T00:00:00Z', nodeType: 'event' });
    expect(mar).toHaveLength(1);
    expect(mar[0].snippet).toMatch(/settings page/);
    const ui = e.listModes(p.id).find((m) => m.slug === 'ui')!;
    expect(e.search({ projectId: p.id, modeId: ui.id, nodeType: 'event' }).map((r) => r.title)).toHaveLength(1);
    expect(e.search({ projectId: p.id, q: 'pricing', nodeType: 'task' })[0].title).toMatch(/pricing/i);
    expect(e.search({ projectId: p.id, q: 'zzzzqq' })).toHaveLength(0);
    const pkg = buildContextPackage(e, p.id, { from: '2026-03-05T00:00:00Z', to: '2026-03-25T00:00:00Z' });
    for (const h of ['Objective', 'Original instructions', 'Decisions', 'Verified / completed work', 'Unfinished work', 'Relevant excerpts', 'Files referenced', 'Known state', 'Recommended continuation']) expect(pkg.markdown).toContain(h);
    expect(pkg.markdown).toMatch(/settings page layout/);
    expect(pkg.markdown).not.toMatch(/^> Build the billing API/m); // quoted instruction outside date range is excluded
    expect(pkg.data.originalInstructions.map((o: any) => o.text).join()).not.toMatch(/billing/);
    expect(pkg.data.requests.flatMap((r: any) => r.requirements.map((q: any) => q.text)).join('\n')).not.toMatch(/billing API endpoint/);
    expect(pkg.data.originalInstructions.length).toBeGreaterThan(0);
  });
});

describe('A7: cross-session intelligence', () => {
  it('suggests links for related sessions with evidence, keeps unrelated separate, honours accept/reject', async () => {
    const { e } = open(tmp());
    const p = e.createProject({ name: 'P' });
    const mk = (id: string) => e.upsertSession({ agent: 'codex', externalId: id, projectId: p.id, sourceKind: 'imported', startedAt: id === 's2' ? '2026-02-02T00:00:00Z' : '2026-02-01T00:00:00Z' }).session;
    const s1 = mk('s1'), s2 = mk('s2'), s3 = mk('s3');
    await say(e, s1.id, 'user', 'Redesign the dashboard summary cards in src/pages/Dashboard.tsx');
    await say(e, s2.id, 'user', 'Continue the dashboard summary cards redesign in src/pages/Dashboard.tsx');
    await say(e, s3.id, 'user', 'Debug the Stripe webhook retry failure in services/billing.ts');
    const made = e.suggestSessionLinks(p.id);
    expect(made).toHaveLength(1);
    expect([made[0].sourceId, made[0].targetId].sort()).toEqual([s1.id, s2.id].sort());
    expect(made[0].status).toBe('suggested');
    expect(made[0].evidence.length).toBeGreaterThan(0);
    expect(e.listRelationships(p.id).some((r) => r.sourceId === s3.id || r.targetId === s3.id)).toBe(false);
    expect(e.suggestSessionLinks(p.id)).toHaveLength(0); // idempotent
    e.setRelationshipStatus(made[0].id, 'rejected');
    expect(e.suggestSessionLinks(p.id)).toHaveLength(0); // rejection is remembered
    expect(e.listRelationships(p.id).filter((r) => r.sourceType === 'session' && r.targetType === 'session')).toHaveLength(0);
  });
  it('uses explicit fork metadata and never merges projects by similar name', () => {
    const { e } = open(tmp());
    const a = e.createProject({ name: 'App', repoPath: '/r/app', repoRemote: 'git@github.com:o/app.git' });
    const b = e.createProject({ name: 'App ', repoPath: '/r/app2' });
    const parent = e.upsertSession({ agent: 'codex', externalId: 'p', cwd: '/r/app/src', sourceKind: 'imported' }).session;
    const child = e.upsertSession({ agent: 'codex', externalId: 'c', repoRemote: 'https://github.com/o/app', forkedFromExternalId: 'p', sourceKind: 'imported' }).session;
    expect(parent.projectId).toBe(a.id);
    expect(child.projectId).toBe(a.id);
    expect(e.listRelationships(a.id).find((r) => r.kind === 'derived-from')?.evidence[0]).toMatch(/fork/);
    expect(e.upsertSession({ agent: 'codex', externalId: 'x', cwd: '/elsewhere', sourceKind: 'imported' }).session.projectId).toBeNull();
    expect(b.id).not.toBe(a.id);
  });
});

describe('A12: user corrections persist', () => {
  it('a corrected classification survives re-analysis and restart', async () => {
    const dir = tmp();
    let { db, e } = open(dir);
    const p = e.createProject({ name: 'P' });
    const { session } = e.upsertSession({ agent: 'codex', externalId: 's1', projectId: p.id, sourceKind: 'imported' });
    const ev = await say(e, session.id, 'user', 'Redesign the pricing page layout.');
    const task = e.listTasks(p.id)[0];
    const business = e.createMode(p.id, { name: 'Business', origin: 'manual' });
    const ui = e.listModes(p.id).find((m) => m.slug === 'ui')!;
    expect(task.modeIds).toContain(ui.id);
    e.correctModes('task', task.id, [business.id], 'this is a pricing task');
    expect(e.getTask(task.id).modeIds).toEqual([business.id]);
    db.run('UPDATE conversation_events SET analyzed = 0 WHERE id = ?', ev.id);
    db.run('DELETE FROM analysis_cache');
    await e.analyzeEvent(ev.id); // automatic re-analysis
    expect(e.getTask(task.id).modeIds).toEqual([business.id]);
    db.close();
    ({ db, e } = open(dir));
    expect(e.getTask(task.id).modeIds).toEqual([business.id]);
    expect(e.modeLinks('task', task.id, true).find((l) => l.modeId === business.id)?.corrected).toBe(true);
    e.clearCorrection('task', task.id); // explicit reclassification allowed
    expect(e.modeLinks('task', task.id, true).some((l) => l.corrected)).toBe(false);
    db.close();
  });
  it('mode merge preserves history; archived modes cannot be activated; cross-project use is refused', () => {
    const { e } = open(tmp());
    const p = e.createProject({ name: 'P' }), q = e.createProject({ name: 'Q' });
    const m1 = e.createMode(p.id, { name: 'Frontend' }), m2 = e.createMode(p.id, { name: 'UI work' });
    const t = e.createTask(p.id, { title: 'Task one here', modeIds: [m2.id] });
    e.mergeModes(m2.id, m1.id);
    expect(e.getTask(t.id).modeIds).toEqual([m1.id]);
    expect(e.getMode(m2.id).status).toBe('archived');
    expect(() => e.activateMode(p.id, m2.id)).toThrow(/Archived/);
    expect(() => e.createTask(q.id, { title: 'Cross project', modeIds: [m1.id] })).toThrow(/different project/);
  });
});

describe('idempotency and privacy', () => {
  it('duplicate events and idempotency keys never create duplicates', async () => {
    const { e } = open(tmp());
    const p = e.createProject({ name: 'P' });
    const { session } = e.upsertSession({ agent: 'codex', externalId: 's1', projectId: p.id, sourceKind: 'imported' });
    const a = e.addEvent(session.id, { role: 'user', content: 'Hello there world', ts: '2026-01-01T00:00:00Z', source: 'imported' });
    const b = e.addEvent(session.id, { role: 'user', content: 'Hello there world', ts: '2026-01-01T00:00:00Z', source: 'imported' });
    expect(a).toBeTruthy();
    expect(b).toBeNull();
    const t1 = e.createTask(p.id, { title: 'Same task', idempotencyKey: 'k1' });
    const t2 = e.createTask(p.id, { title: 'Same task', idempotencyKey: 'k1' });
    expect(t1.id).toBe(t2.id);
    expect(e.upsertSession({ agent: 'codex', externalId: 's1', projectId: p.id, sourceKind: 'imported' }).created).toBe(false);
  });
  it('confirmed deletion removes all project data; wrong confirmation is refused', async () => {
    const { e, db } = open(tmp());
    const p = e.createProject({ name: 'Secret' });
    const { session } = e.upsertSession({ agent: 'codex', externalId: 's1', projectId: p.id, sourceKind: 'imported' });
    await say(e, session.id, 'user', 'Add the confidential quarterly feature.');
    expect(() => e.deleteProject(p.id, 'nope')).toThrow(/Confirmation/);
    e.deleteProject(p.id, 'Secret');
    for (const t of ['sessions', 'conversation_events', 'tasks', 'modes', 'intents', 'checkpoints', 'relationships', 'mode_links']) expect(db.get(`SELECT COUNT(*) n FROM ${t}`)!.n, t).toBe(0);
    expect(db.get("SELECT COUNT(*) n FROM search_index WHERE body LIKE '%confidential%'")!.n).toBe(0);
  });
});
