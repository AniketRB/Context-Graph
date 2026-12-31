// Fastify app factory: REST API + SSE + static UI. Bound to loopback; mutating requests must come from
// an allowed local Origin (or have no Origin, e.g. curl) and carry a JSON/empty body — a basic CSRF and
// DNS-rebinding defence (Host header is also validated).
import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import { z } from 'zod';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Engine, EngineError, buildContextPackage, buildGraph, nodeDetail } from '@contextgraph/core';
import { EventTailer, eventsSince } from '@contextgraph/events';
import { GRAPH_VIEWS, REQUIREMENT_STATUSES, type EntityType } from '@contextgraph/shared';
import { CodexManager } from './codex-manager.ts';
import { seedDemo } from './demo.ts';
import { redact } from './redact.ts';

const here = dirname(fileURLToPath(import.meta.url));
export const repoRoot = process.env.CONTEXTGRAPH_REPO_ROOT || resolve(here, '../../..');

export interface AppOptions {
  engine: Engine;
  host: string;
  port: number;
  webDist?: string;
  logger?: boolean;
}

export async function buildApp(opts: AppOptions) {
  const { engine } = opts;
  const app = Fastify({ logger: opts.logger ? { redact: ['req.headers.authorization'] } : false, bodyLimit: 5 * 1024 * 1024, forceCloseConnections: true });
  const tailer = new EventTailer(engine.db);
  tailer.start();
  const codex = new CodexManager(engine, tailer);
  codex.init();

  const allowedHosts = new Set([`127.0.0.1:${opts.port}`, `localhost:${opts.port}`, `[::1]:${opts.port}`]);
  const allowedOrigins = new Set([...allowedHosts].map((h) => `http://${h}`));
  if (process.env.CONTEXTGRAPH_DEV_ORIGIN) allowedOrigins.add(process.env.CONTEXTGRAPH_DEV_ORIGIN);

  app.addHook('onRequest', async (req, reply) => {
    const host = String(req.headers.host ?? '');
    const devHost = process.env.CONTEXTGRAPH_DEV_ORIGIN ? new URL(process.env.CONTEXTGRAPH_DEV_ORIGIN).host : '';
    if (!allowedHosts.has(host) && host !== devHost) return reply.code(403).send({ error: 'forbidden_host', message: 'Host header not allowed (DNS-rebinding protection).' });
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS') {
      const origin = req.headers.origin;
      if (origin && !allowedOrigins.has(String(origin))) return reply.code(403).send({ error: 'forbidden_origin', message: 'Cross-origin request rejected.' });
    }
  });
  app.setErrorHandler((err: any, _req, reply) => {
    if (err instanceof EngineError) {
      const status = { not_found: 404, invalid: 400, conflict: 409, forbidden: 403 }[err.code];
      return reply.code(status).send({ error: err.code, message: err.message });
    }
    if (err instanceof z.ZodError) return reply.code(400).send({ error: 'invalid', message: err.issues.map((x) => `${x.path.join('.')}: ${x.message}`).join('; ') });
    if (err.validation || err.statusCode === 400) return reply.code(400).send({ error: 'invalid', message: err.message });
    app.log.error(redact(String(err?.stack ?? err)));
    return reply.code(err.statusCode ?? 500).send({ error: 'internal', message: redact(String(err?.message ?? err)) });
  });

  const q = (req: any) => req.query as Record<string, string | undefined>;
  const body = (req: any) => (req.body ?? {}) as Record<string, any>;
  const list = (s?: string) => (s ? s.split(',').filter(Boolean) : undefined);

  // ── meta
  app.get('/api/health', async () => ({ ok: true, version: '0.2.0', db: engine.db.path, bind: opts.host, providers: engine.providers.map((p) => ({ name: p.name, method: p.method, external: p.external, ...p.status() })) }));
  app.get('/api/docs/:name', async (req, reply) => {
    const name = (req.params as any).name as string;
    if (!['USER_MANUAL', 'ARCHITECTURE', 'INTEGRATION', 'KNOWN_LIMITATIONS', 'DATA_MODEL', 'INSTALLATION'].includes(name)) return reply.code(404).send({ error: 'not_found', message: 'Unknown document' });
    const p = join(repoRoot, 'docs', `${name}.md`);
    if (!existsSync(p)) return reply.code(404).send({ error: 'not_found', message: 'Document missing' });
    return { name, markdown: readFileSync(p, 'utf8') };
  });

  // ── projects
  app.get('/api/projects', async (req) => engine.listProjects(q(req).archived === '1').map((p) => ({ ...p, stats: engine.stats(p.id) })));
  app.post('/api/projects', async (req) => engine.createProject(body(req) as any, 'user'));
  app.get('/api/projects/:id', async (req) => ({ project: engine.getProject((req.params as any).id), stats: engine.stats((req.params as any).id) }));
  app.patch('/api/projects/:id', async (req) => engine.updateProject((req.params as any).id, body(req)));
  app.delete('/api/projects/:id', async (req) => {
    engine.deleteProject((req.params as any).id, String(q(req).confirm ?? ''));
    return { ok: true };
  });
  app.get('/api/projects/:id/export', async (req, reply) => {
    const data = engine.exportProject((req.params as any).id);
    reply.header('content-disposition', `attachment; filename="contextgraph-${data.project.name.replace(/[^\w.-]+/g, '_')}.json"`);
    return data;
  });

  // ── sessions
  app.get('/api/sessions', async (req) => {
    const x = q(req);
    return engine.listSessions({ projectId: x.projectId, unassigned: x.unassigned === '1', limit: Number(x.limit ?? 200), offset: Number(x.offset ?? 0) });
  });
  app.get('/api/sessions/:id/events', async (req) => engine.listEvents((req.params as any).id, { limit: Number(q(req).limit ?? 500), offset: Number(q(req).offset ?? 0) }));
  app.post('/api/sessions/:id/assign', async (req) => engine.assignSession((req.params as any).id, body(req).projectId ?? null));
  app.post('/api/projects/:id/session-links/suggest', async (req) => engine.suggestSessionLinks((req.params as any).id));
  app.get('/api/sessions/:id/workstreams', async (req) => engine.listWorkstreams((req.params as any).id));
  const modeAction = z.object({ modeId: z.string().min(1).nullable(), deliver: z.boolean().optional() }).strict();
  app.post('/api/sessions/:id/mode', async (req) => {
    const b = modeAction.parse(body(req));
    const session = engine.getSession((req.params as any).id);
    if (!session.projectId) throw new EngineError('invalid', 'Assign the conversation to a project first');
    const mode = engine.activateMode(session.projectId, b.modeId, 'user', session.id);
    const checkpoint = engine.createCheckpoint(session.projectId, { sessionId: session.id, title: `Focus: ${mode?.name ?? 'none'}`, trigger: 'mode_switch', modeIds: mode ? [mode.id] : [], provenance: 'explicit user mode action' }, 'user');
    if (b.deliver) {
      if (!mode) throw new EngineError('invalid', 'Select a mode before sending instructions');
      return { mode, checkpoint, delivery: await codex.deliverMode(session.id, mode.id) };
    }
    return { mode, checkpoint, delivery: { status: 'local-only', detail: 'Organized in ContextGraph. No instructions sent to the agent.' } };
  });

  // A prompt owns requirements independently of task splitting and topic changes.
  app.get('/api/projects/:id/requests', async (req) => engine.listRequests((req.params as any).id, q(req).sessionId));
  app.post('/api/projects/:id/requests/rebuild', async (req) => {
    const b = z.object({ sessionId: z.string().optional() }).strict().parse(body(req));
    return engine.rebuildRequests((req.params as any).id, b.sessionId);
  });
  app.patch('/api/requirements/:id', async (req) => {
    const b = z.object({ status: z.enum(REQUIREMENT_STATUSES).optional(), text: z.string().trim().min(1).max(10000).optional(), evidence: z.array(z.string().trim().min(1).max(4000)).max(50).optional(), note: z.string().max(4000).optional() }).strict().parse(body(req));
    return engine.updateRequirement((req.params as any).id, b, 'user');
  });
  app.get('/api/requirements/:id/history', async (req) => engine.requirementHistory((req.params as any).id));
  app.post('/api/requests/:id/requirements', async (req) => {
    const b = z.object({ text: z.string().trim().min(1).max(10000) }).strict().parse(body(req));
    return engine.addRequirement((req.params as any).id, b.text);
  });

  // ── modes
  app.get('/api/projects/:id/modes', async (req) => ({ modes: engine.listModesWithCounts((req.params as any).id), duplicates: engine.suggestModeDuplicates((req.params as any).id) }));
  app.post('/api/projects/:id/modes', async (req) => engine.createMode((req.params as any).id, { ...(body(req) as any), origin: 'manual' }, 'user'));
  app.patch('/api/modes/:id', async (req) => engine.updateMode((req.params as any).id, body(req), 'user'));
  app.post('/api/modes/:id/activate', async (req) => {
    const m = engine.getMode((req.params as any).id);
    const b = z.object({ sessionId: z.string().optional() }).strict().parse(body(req));
    return engine.activateMode(m.projectId, m.id, 'user', b.sessionId);
  });
  app.post('/api/projects/:id/modes/deactivate', async (req) => engine.activateMode((req.params as any).id, null, 'user') ?? { ok: true });
  app.post('/api/modes/:id/merge', async (req) => engine.mergeModes((req.params as any).id, String(body(req).targetId), 'user'));
  app.post('/api/correct-modes', async (req) => {
    const b = body(req);
    return engine.correctModes(b.entityType as EntityType, String(b.entityId), b.modeIds ?? [], b.note ?? '', 'user');
  });
  app.post('/api/clear-correction', async (req) => {
    const b = body(req);
    engine.clearCorrection(b.entityType as EntityType, String(b.entityId));
    return { ok: true };
  });

  // ── tasks / unfinished
  app.get('/api/projects/:id/tasks', async (req) => engine.listTasks((req.params as any).id, { status: list(q(req).status), modeId: q(req).modeId, unfinished: q(req).unfinished === '1' }));
  app.post('/api/projects/:id/tasks', async (req) => {
    const b = body(req);
    return engine.createTask((req.params as any).id, { title: b.title, description: b.description, modeIds: b.modeIds, status: b.status ?? 'identified', nextAction: b.nextAction, dependsOn: b.dependsOn, method: 'user' }, 'user');
  });
  app.patch('/api/tasks/:id', async (req) => engine.updateTask((req.params as any).id, body(req), { source: 'user', actor: 'user' }));
  app.get('/api/projects/:id/unfinished', async (req) => engine.unfinishedWork((req.params as any).id));

  // ── relationships
  app.get('/api/projects/:id/relationships', async (req) => engine.listRelationships((req.params as any).id, { includeRejected: q(req).rejected === '1' }));
  app.post('/api/relationships', async (req) => engine.linkEntities(body(req) as any, 'user', 'user'));
  app.patch('/api/relationships/:id', async (req) => engine.setRelationshipStatus((req.params as any).id, body(req).status, 'user'));

  // ── checkpoints / decisions / branches
  app.get('/api/projects/:id/checkpoints', async (req) => engine.listCheckpoints((req.params as any).id));
  app.post('/api/projects/:id/checkpoints', async (req) => engine.createCheckpoint((req.params as any).id, { ...(body(req) as any), trigger: 'manual', provenance: 'manual (user)' }, 'user'));
  app.get('/api/projects/:id/decisions', async (req) => engine.listDecisions((req.params as any).id));
  app.post('/api/projects/:id/decisions', async (req) => engine.recordDecision((req.params as any).id, { ...(body(req) as any), method: 'user' } as any, 'user'));
  app.get('/api/projects/:id/branches', async (req) => engine.listBranches((req.params as any).id));
  app.post('/api/projects/:id/branches', async (req) => engine.createBranch((req.params as any).id, body(req) as any, 'user'));
  app.post('/api/projects/:id/branches/exploratory', async (req) => {
    // Create several alternatives from one checkpoint in one action.
    const b = body(req);
    const names: string[] = (b.names ?? []).map((n: string) => String(n).trim()).filter(Boolean);
    if (names.length < 1) throw new EngineError('invalid', 'Provide at least one alternative name');
    const alternativeGroup = `alternatives_${crypto.randomUUID()}`;
    return engine.db.tx(() => names.map((name) => engine.createBranch((req.params as any).id, { kind: 'exploratory', name, fromCheckpointId: b.fromCheckpointId, continuation: 'context-based', alternativeGroup }, 'user')));
  });
  app.patch('/api/branches/:id', async (req) => engine.updateBranch((req.params as any).id, body(req), 'user'));
  app.post('/api/branches/:id/select', async (req) => {
    const b = z.object({ archiveAlternatives: z.boolean().optional() }).strict().parse(body(req));
    return engine.selectBranch((req.params as any).id, 'user', !!b.archiveAlternatives);
  });
  app.post('/api/branches/compare', async (req) => engine.compareBranches(body(req).ids ?? []));

  // ── graph, detail, search, context
  app.get('/api/projects/:id/graph', async (req) => {
    const x = q(req);
    const view = (GRAPH_VIEWS as readonly string[]).includes(x.view ?? '') ? (x.view as any) : 'project';
    return buildGraph(engine, (req.params as any).id, {
      view, depth: x.depth ? Number(x.depth) : undefined, modeId: x.modeId, sessionId: x.sessionId, from: x.from, to: x.to,
      statuses: list(x.status), nodeTypes: list(x.types), includeSuggested: x.suggested !== '0', collapsedModes: list(x.collapsed),
    });
  });
  app.get('/api/detail/:type/:id', async (req, reply) => {
    const d = nodeDetail(engine, (req.params as any).type, (req.params as any).id);
    return d ?? reply.code(404).send({ error: 'not_found', message: 'No detail for that node' });
  });
  app.get('/api/projects/:id/search', async (req) => {
    const x = q(req);
    return engine.search({ projectId: (req.params as any).id, q: x.q, from: x.from, to: x.to, sessionId: x.sessionId, modeId: x.modeId, taskId: x.taskId, status: x.status, nodeType: x.nodeType, limit: Number(x.limit ?? 50), offset: Number(x.offset ?? 0) });
  });
  app.post('/api/projects/:id/context', async (req) => {
    const b = z.object({ taskId: z.string().nullable().optional(), modeId: z.string().nullable().optional(), sessionId: z.string().nullable().optional(), branchId: z.string().nullable().optional(), requestId: z.string().nullable().optional(), checkpointId: z.string().nullable().optional(), from: z.string().optional(), to: z.string().optional(), save: z.boolean().optional() }).strict().parse(body(req));
    const pkg = buildContextPackage(engine, (req.params as any).id, b);
    engine.noteContextRetrieved((req.params as any).id, { via: 'ui', taskId: b.taskId ?? null }, 'user');
    return pkg;
  });
  app.get('/api/projects/:id/context-packages', async (req) => engine.listPackages((req.params as any).id));

  // ── integrations & settings
  app.get('/api/integrations/codex', async () => codex.status());
  app.post('/api/integrations/codex/detect', async () => {
    codex.detect(true);
    return codex.status();
  });
  app.patch('/api/integrations/codex/settings', async (req) => {
    codex.setPrefs(body(req));
    return codex.status();
  });
  app.post('/api/integrations/codex/import', async () => ({ report: await codex.importNow(false), status: codex.status() }));
  app.post('/api/integrations/codex/disconnect', async () => {
    codex.disconnect();
    return codex.status();
  });
  app.post('/api/integrations/codex/reconnect', async () => {
    codex.reconnect();
    return codex.status();
  });
  app.post('/api/integrations/codex/validate-app-server', async (req) => ({ result: await codex.validateAppServer(body(req).cwd), status: codex.status() }));
  app.get('/api/integrations/mcp', async () => {
    const d = codex.detect();
    const args = process.env.CONTEXTGRAPH_MCP_ENTRY ? [process.env.CONTEXTGRAPH_MCP_ENTRY] : ['--import', pathToFileURL(join(repoRoot, 'node_modules/tsx/dist/loader.mjs')).href, join(repoRoot, 'packages/mcp/src/stdio.ts')];
    const nodeBinary = process.env.CONTEXTGRAPH_NODE_BINARY || process.execPath;
    const quoted = (s: string) => `"${s.replace(/"/g, '\\"')}"`;
    const cmd = `codex mcp add contextgraph --env ${quoted(`CONTEXTGRAPH_DB=${engine.db.path}`)} -- ${[nodeBinary, ...args].map(quoted).join(' ')}`;
    return { command: cmd, registered: d.mcpRegistered, detail: d.mcpDetail, dbPath: engine.db.path, stdioEntry: process.env.CONTEXTGRAPH_MCP_ENTRY || join(repoRoot, 'packages/mcp/src/stdio.ts'), claudeConfig: { mcpServers: { contextgraph: { command: nodeBinary, args, env: { CONTEXTGRAPH_DB: engine.db.path } } } } };
  });
  app.post('/api/integrations/mcp/register', async () => {
    const d = codex.detect(true);
    if (!d.binary) throw new EngineError('invalid', 'Codex CLI not found; cannot register automatically. Copy the command instead.');
    const { execFileSync } = await import('node:child_process');
    // Modifies the user's global Codex config — only runs on an explicit click in the UI.
    const mcpArgs = process.env.CONTEXTGRAPH_MCP_ENTRY ? [process.env.CONTEXTGRAPH_MCP_ENTRY] : ['--import', pathToFileURL(join(repoRoot, 'node_modules/tsx/dist/loader.mjs')).href, join(repoRoot, 'packages/mcp/src/stdio.ts')];
    execFileSync(d.binary, ['mcp', 'add', 'contextgraph', '--env', `CONTEXTGRAPH_DB=${engine.db.path}`, '--', process.env.CONTEXTGRAPH_NODE_BINARY || process.execPath, ...mcpArgs], { encoding: 'utf8', timeout: 20000, windowsHide: true });
    return { ok: true, status: codex.detect(true) };
  });
  app.get('/api/settings', async () => ({ dataDir: dirname(engine.db.path), dbPath: engine.db.path, host: opts.host, port: opts.port, providers: engine.providers.map((p) => ({ name: p.name, method: p.method, external: p.external, ...p.status() })), prefs: { theme: engine.getPref('theme', 'system') } }));
  app.patch('/api/settings', async (req) => {
    const b = body(req);
    if (b.theme) engine.setPref('theme', b.theme);
    return { ok: true };
  });

  // ── managed sessions (unified workspace)
  app.post('/api/managed/threads', async (req) => {
    const b = body(req);
    return codex.createThread(b.projectId, { branchId: b.branchId, forkFromSessionId: b.forkFromSessionId, title: b.title });
  });
  app.post('/api/managed/threads/:id/resume', async (req) => codex.resumeThread((req.params as any).id));
  app.post('/api/managed/threads/:id/prompt', async (req) => {
    const b = body(req);
    let ctx: string | undefined;
    if (b.attachContext) {
      const s = engine.getSession((req.params as any).id);
      if (s.projectId) ctx = codex.contextFor(s.projectId, b.taskId, s.id).markdown;
    }
    return codex.submitPrompt((req.params as any).id, String(b.text ?? ''), { contextMarkdown: ctx });
  });
  app.post('/api/managed/approvals/:id', async (req) => {
    const decision = body(req).decision;
    if (!['accept', 'decline', 'cancel'].includes(decision)) throw new EngineError('invalid', 'decision must be accept, decline or cancel');
    codex.appServer?.respondApproval((req.params as any).id, decision);
    return { ok: true };
  });

  // ── demo data (explicitly labelled, isolated in its own project)
  app.post('/api/demo', async () => seedDemo(engine));

  // ── live events (SSE) with Last-Event-ID replay
  app.get('/api/events', async (req, reply) => {
    reply.hijack();
    const res = reply.raw;
    const origin = req.headers.origin as string | undefined;
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive', 'x-accel-buffering': 'no', ...(origin && allowedOrigins.has(origin) ? { 'access-control-allow-origin': origin } : {}) });
    const projectId = q(req).projectId;
    const last = Number(req.headers['last-event-id'] ?? q(req).since ?? NaN);
    const send = (e: any) => {
      if (projectId && e.projectId && e.projectId !== projectId) return;
      res.write(`${e.id ? `id: ${e.id}\n` : ''}event: workflow\ndata: ${JSON.stringify(e)}\n\n`);
    };
    res.write(`retry: 2000\n\n`);
    if (Number.isFinite(last)) for (const e of eventsSince(engine.db, last, 1000)) send(e);
    const on = (e: any) => send(e);
    tailer.on('event', on);
    const ping = setInterval(() => res.write(': ping\n\n'), 15000);
    req.raw.on('close', () => {
      clearInterval(ping);
      tailer.off('event', on);
    });
  });
  app.get('/api/events/recent', async (req) => eventsSince(engine.db, Math.max(0, Number(q(req).after ?? 0)), 200).filter((e) => !q(req).projectId || !e.projectId || e.projectId === q(req).projectId));

  // ── static UI
  const dist = opts.webDist ?? join(repoRoot, 'apps/web/dist');
  if (existsSync(dist)) {
    await app.register(fastifyStatic, { root: dist, wildcard: false });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/')) return reply.code(404).send({ error: 'not_found', message: 'Unknown API route' });
      return reply.sendFile('index.html');
    });
  } else {
    app.get('/', async (_req, reply) => reply.type('text/html').send('<h1>ContextGraph server is running</h1><p>The web UI is not built yet. Run <code>pnpm build</code> then reload.</p>'));
  }

  app.addHook('onClose', async () => {
    tailer.stop();
    codex.stop();
  });
  return { app, codex, tailer };
}
