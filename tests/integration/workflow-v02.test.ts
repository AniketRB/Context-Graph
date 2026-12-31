import { afterEach, describe, expect, it } from 'vitest';
import { Db } from '@contextgraph/database';
import { Engine, buildContextPackage } from '@contextgraph/core';
import { buildApp } from '../../apps/server/src/app.ts';
import { MIGRATIONS } from '../../packages/database/src/migrations.ts';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const connections: Db[] = [];
const dirs: string[] = [];
const setup = () => {
  const db = new Db(':memory:'); connections.push(db);
  const engine = new Engine(db);
  const project = engine.createProject({ name: 'Workflow' });
  const session = engine.upsertSession({ agent: 'codex', projectId: project.id, sourceKind: 'imported' }).session;
  return { db, engine, project, session };
};
afterEach(() => {
  for (const db of connections.splice(0)) db.close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
async function say(engine: Engine, sessionId: string, content: string, role: 'user' | 'assistant' = 'user') {
  const event = engine.addEvent(sessionId, { role, content, source: 'imported' })!;
  await engine.analyzeEvent(event.id);
  return event;
}

describe('request fulfillment', () => {
  it('preserves ten source requirements, verifies seven, and keeps the rest through a detour', async () => {
    const { engine, project, session } = setup();
    const prompt = Array.from({ length: 10 }, (_, i) => `${i+1}. Add settings option ${i+1} to the dashboard.`).join('\n');
    const event = await say(engine, session.id, prompt);
    let request = engine.listRequests(project.id)[0];
    expect(request.requirements).toHaveLength(10);
    expect(request.sourceText).toBe(prompt);
    for (const requirement of request.requirements.slice(0,7)) engine.updateRequirement(requirement.id, { status: 'verified', evidence: ['User confirmation: checked this specific setting in the application'] });
    engine.updateRequirement(request.requirements[7].id, { status: 'implemented', evidence: ['Agent reported implementation; not independently checked'] });
    engine.updateRequirement(request.requirements[8].id, { status: 'blocked', note: 'Waiting for service access' });
    await say(engine, session.id, 'Analyze business pricing for the product.');
    request = engine.listRequests(project.id).find((r) => r.eventId === event.id)!;
    expect(request.summary).toMatchObject({ total: 10, verified: 7, implemented: 1, blocked: 1, remaining: 3, percent: 70 });
    expect(engine.getEvent(event.id).content).toBe(prompt);
    await engine.analyzeEvent(event.id);
    expect(engine.listRequests(project.id).find((r) => r.eventId===event.id)!.requirements).toHaveLength(10);
    expect(engine.listRequests(project.id).find((r) => r.eventId===event.id)!.summary.percent).toBe(70);
  });

  it('requires evidence and keeps a visible scope-change count', async () => {
    const { engine, project, session } = setup();
    await say(engine, session.id, 'Add a logout button and create a settings screen.');
    const request = engine.listRequests(project.id)[0];
    expect(() => engine.updateRequirement(request.requirements[0].id, { status:'verified' })).toThrow(/evidence/);
    engine.updateRequirement(request.requirements[0].id, { status:'cancelled', note:'User removed from scope' });
    expect(engine.listRequests(project.id)[0].summary).toMatchObject({ originalTotal: 2, total: 1, cancelled: 1, verified: 0 });
    expect(engine.requirementHistory(request.requirements[0].id)[0].note).toMatch(/removed/);
  });

  it('does not turn generic done into implementation of several tasks or accept assistant suggestions as requirements', async () => {
    const { engine, project, session } = setup();
    await say(engine, session.id, 'Add a logout button and create an API endpoint.');
    await say(engine, session.id, 'Done. Everything completed. You could also add billing.', 'assistant');
    const request = engine.listRequests(project.id)[0];
    expect(request.requirements).toHaveLength(2);
    expect(request.summary.implemented).toBe(0);
    expect(request.summary.verified).toBe(0);
    expect(engine.listRequests(project.id)).toHaveLength(1);
  });

  it('tracks numbered outcomes without action verbs and modal requirements', async () => {
    const { engine, project, session } = setup();
    await say(engine,session.id,'Please deliver these outcomes:\n1. Dark theme\n2. Keyboard navigation\n3. The API must have validation');
    expect(engine.listRequests(project.id)[0].requirements).toHaveLength(3);
  });
});

describe('conversation workstreams and historical context', () => {
  it('creates interconnected UI/backend streams, reuses modes, and isolates conversation focus', async () => {
    const { engine, project, session } = setup();
    await say(engine, session.id, 'Redesign the dashboard and create an API endpoint.');
    const streams = engine.listWorkstreams(session.id);
    expect(streams.map((s) => s.mode.name)).toEqual(expect.arrayContaining(['UI','Backend']));
    const other = engine.upsertSession({ agent:'codex',projectId:project.id,sourceKind:'managed' }).session;
    await say(engine, other.id, 'Analyze business pricing.');
    const ui = streams.find((s) => s.mode.name==='UI')!;
    engine.activateMode(project.id,ui.modeId,'user',session.id);
    const business = engine.getActiveMode(project.id,other.id)!;
    expect(business.name).toBe('Business');
    expect(engine.getActiveMode(project.id,session.id)?.name).toBe('UI');
    await say(engine,session.id,'Create another API endpoint.');
    expect(engine.listModes(project.id).filter((m) => m.name==='Backend')).toHaveLength(1);
    expect(engine.listTasks(project.id).find((t) => /dashboard/i.test(t.title))?.status).toBe('in_progress');
    expect(engine.listRelationships(project.id).some((r) => r.sourceType==='branch' && r.status==='suggested')).toBe(true);
  });

  it('freezes checkpoint state and does not leak newer tasks or another conversation', async () => {
    const { engine, project, session } = setup();
    await say(engine,session.id,'Add a logout button.');
    const checkpoint = engine.createCheckpoint(project.id,{ sessionId:session.id,title:'Before detour' });
    const task = engine.listTasks(project.id)[0];
    engine.updateTask(task.id,{ status:'verified', evidence:['User checked logout behavior'] });
    await say(engine,session.id,'Create a billing API.');
    const other = engine.upsertSession({agent:'codex',projectId:project.id,sourceKind:'imported'}).session;
    await say(engine,other.id,'Create a private admin dashboard.');
    const historical = buildContextPackage(engine,project.id,{checkpointId:checkpoint.id});
    expect(historical.data.unfinished.some((t) => /logout/i.test(t.title))).toBe(true);
    expect(historical.markdown).not.toMatch(/billing API|private admin/i);
    expect(historical.data.completed).toHaveLength(0);
    expect(historical.data.schemaVersion).toBe(2);
    const current = buildContextPackage(engine,project.id,{sessionId:session.id});
    expect(current.markdown).not.toMatch(/private admin/i);
  });

  it('selection retains sibling work; opt-in archiving affects only an explicit alternative group', () => {
    const {engine,project}=setup();
    const checkpoint=engine.createCheckpoint(project.id,{title:'Start'});
    const work=engine.createBranch(project.id,{kind:'natural',name:'Backend',fromCheckpointId:checkpoint.id});
    const a=engine.createBranch(project.id,{kind:'exploratory',name:'A',fromCheckpointId:checkpoint.id,alternativeGroup:'choice'});
    const b=engine.createBranch(project.id,{kind:'exploratory',name:'B',fromCheckpointId:checkpoint.id,alternativeGroup:'choice'});
    engine.selectBranch(a.id);
    expect(engine.getBranch(b.id).status).toBe('open');
    engine.selectBranch(a.id,'user',true);
    expect(engine.getBranch(b.id).status).toBe('archived');
    expect(engine.getBranch(work.id).status).toBe('open');
  });
});

it('upgrades a version 2 database without rewriting source history', () => {
  const dir=mkdtempSync(join(tmpdir(),'cg-upgrade-')); dirs.push(dir);
  const path=join(dir,'old.db');
  const old=new DatabaseSync(path);
  old.exec('CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)');
  for(const migration of MIGRATIONS.filter((m)=>m.version<=2)) { old.exec(migration.sql); old.prepare('INSERT INTO schema_migrations VALUES (?,?)').run(migration.version,new Date().toISOString()); }
  old.prepare('INSERT INTO projects (id,name,created_at,updated_at) VALUES (?,?,?,?)').run('p','Legacy','2025-01-01','2025-01-01');
  old.prepare('INSERT INTO sessions (id,project_id,agent,source_kind,started_at,last_event_at,created_at) VALUES (?,?,?,?,?,?,?)').run('s','p','codex','imported','2025-01-01','2025-01-01','2025-01-01');
  old.prepare('INSERT INTO conversation_events (id,session_id,seq,role,kind,content,ts,hash,source,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)').run('ev','s',1,'user','message','Add logout','2025-01-01','hash','imported','2025-01-01');
  old.prepare('INSERT INTO tasks (id,project_id,title,status,origin_event_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?)').run('task','p','Add logout','in_progress','ev','2025-01-01','2025-01-01');
  old.close();
  const upgraded=new Db(path); connections.push(upgraded);
  expect(upgraded.get('SELECT content FROM conversation_events WHERE id=?','ev')?.content).toBe('Add logout');
  expect(new Engine(upgraded).listRequests('p')[0].requirements).toHaveLength(1);
  expect(upgraded.get('SELECT MAX(version) n FROM schema_migrations')?.n).toBe(3);
});

it('validates API review input and reports local-only mode actions accurately', async () => {
  const { engine, project, session } = setup();
  await say(engine,session.id,'Add a logout button.');
  const {app}=await buildApp({engine,host:'127.0.0.1',port:43991});
  try {
    const headers={host:'127.0.0.1:43991'};
    const request=engine.listRequests(project.id)[0];
    const invalid=await app.inject({method:'PATCH',url:`/api/requirements/${request.requirements[0].id}`,headers,payload:{status:'fictional'}});
    expect(invalid.statusCode).toBe(400);
    const mode=engine.listModes(project.id)[0];
    const result=await app.inject({method:'POST',url:`/api/sessions/${session.id}/mode`,headers,payload:{modeId:mode.id}});
    expect(result.statusCode).toBe(200);
    expect(result.json().delivery.status).toBe('local-only');
    const list=await app.inject({method:'GET',url:`/api/projects/${project.id}/requests`,headers});
    expect(list.json()[0].sourceText).toBe('Add a logout button.');
  } finally { await app.close(); }
});
