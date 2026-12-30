// Builds semantic graph payloads for the UI. Raw events are preserved in the DB; by default the graph
// shows semantic entities (modes, tasks, checkpoints, decisions, branches) and only includes prompt
// nodes at depth >= 4 or in the session view.
import { parseJson } from '@contextgraph/database';
import { UNFINISHED_STATUSES, type GraphEdge, type GraphNode, type GraphPayload, type GraphView } from '@contextgraph/shared';
import type { Engine } from './engine.ts';
import { EngineError } from './engine.ts';

export interface GraphOptions {
  view?: GraphView;
  depth?: number;
  modeId?: string;
  sessionId?: string;
  from?: string;
  to?: string;
  statuses?: string[];
  nodeTypes?: string[];
  includeSuggested?: boolean;
  collapsedModes?: string[];
  maxNodes?: number;
}

export function buildGraph(engine: Engine, projectId: string, opts: GraphOptions = {}): GraphPayload {
  const db = engine.db;
  const view = opts.view ?? 'project';
  const depth = opts.depth ?? 3;
  const maxNodes = opts.maxNodes ?? 600;
  const project = engine.getProject(projectId);
  if (opts.sessionId && engine.getSession(opts.sessionId).projectId !== projectId) throw new EngineError('forbidden', 'Session belongs to a different project');
  const nodes = new Map<string, GraphNode>();
  const edges = new Map<string, GraphEdge>();
  const inRange = (ts?: string | null) => (!opts.from || (ts ?? '') >= opts.from) && (!opts.to || (ts ?? '') <= opts.to);
  const typeOk = (t: string) => !opts.nodeTypes?.length || opts.nodeTypes.includes(t);
  const add = (n: GraphNode) => {
    if (!nodes.has(n.id)) nodes.set(n.id, n);
  };
  const edge = (source: string, target: string, kind: string, extra: Partial<GraphEdge> = {}) => {
    if (source === target) return;
    const id = `${source}|${kind}|${target}`;
    if (!edges.has(id)) edges.set(id, { id, source, target, kind, ...extra });
  };
  const modes = engine.listModes(projectId).filter((m) => m.status !== 'archived');
  const modeById = new Map(modes.map((m) => [m.id, m]));
  const linksFor = (type: string, id: string) =>
    db.all('SELECT mode_id, confidence FROM mode_links WHERE entity_type = ? AND entity_id = ? AND removed = 0', type, id).filter((l) => modeById.has(l.mode_id));

  let tasks = engine.listTasks(projectId, { limit: 2000 });
  if (opts.statuses?.length) tasks = tasks.filter((t) => opts.statuses!.includes(t.status));
  if (view === 'unfinished') tasks = tasks.filter((t) => UNFINISHED_STATUSES.includes(t.status));
  if (opts.modeId) tasks = tasks.filter((t) => t.modeIds.includes(opts.modeId!));
  if (opts.sessionId) tasks = tasks.filter((t) => t.sessionIds.includes(opts.sessionId!));
  tasks = tasks.filter((t) => inRange(t.createdAt) || inRange(t.updatedAt));
  const collapsed = new Set(opts.collapsedModes ?? []);

  const projectNode: GraphNode = { id: `project:${project.id}`, type: 'project', entityId: project.id, label: project.name, sublabel: project.isDemo ? 'DEMO DATA' : project.repoPath ?? undefined };

  if (view === 'session') {
    add(projectNode);
    const sessions = engine.listSessions({ projectId, limit: 300 }).filter((s) => (!opts.sessionId || s.id === opts.sessionId) && (inRange(s.startedAt) || inRange(s.lastEventAt)));
    for (const s of sessions) {
      add({ id: `session:${s.id}`, type: 'session', entityId: s.id, label: s.title?.slice(0, 60) || s.externalId || s.id, sublabel: `${s.agent} · ${s.sourceKind} · ${s.eventCount} events`, ts: s.startedAt, status: s.sourceKind });
      edge(projectNode.id, `session:${s.id}`, 'contains');
      if (depth >= 2) {
        const prompts = db.all("SELECT id, content, ts FROM conversation_events WHERE session_id = ? AND role = 'user' ORDER BY seq LIMIT ?", s.id, maxNodes + 1).filter((p) => inRange(p.ts));
        let prev: string | null = null;
        for (const p of prompts) {
          const pid = `prompt:${p.id}`;
          const pm = linksFor('event', p.id).map((l) => l.mode_id);
          if (opts.modeId && !pm.includes(opts.modeId)) continue;
          add({ id: pid, type: 'prompt', entityId: p.id, label: String(p.content).slice(0, 70), ts: p.ts, modeIds: pm, color: modeById.get(pm[0])?.color, parent: `session:${s.id}` });
          edge(prev ?? `session:${s.id}`, pid, prev ? 'next' : 'contains');
          prev = pid;
          if (depth >= 3) for (const t of db.all('SELECT id FROM tasks WHERE origin_event_id = ?', p.id)) addTask(t.id, pid, 'originated');
        }
      }
    }
    for (const r of engine.listRelationships(projectId)) {
      if (r.sourceType === 'session' && r.targetType === 'session' && (r.status === 'accepted' || opts.includeSuggested !== false))
        edge(`session:${r.sourceId}`, `session:${r.targetId}`, r.kind, { status: r.status, confidence: r.confidence, label: r.status === 'suggested' ? `suggested ${Math.round(r.confidence * 100)}%` : r.kind });
    }
    return finish();
  }

  function addTask(id: string, parentId: string | null, kind: string) {
    const t = tasks.find((x) => x.id === id);
    if (!t || !typeOk('task')) return;
    add({ id: `task:${t.id}`, type: 'task', entityId: t.id, label: t.title, status: t.status, ts: t.createdAt, modeIds: t.modeIds, color: modeById.get(t.modeIds[0])?.color, sublabel: t.nextAction || undefined, meta: { phase: t.phase, branchId: (t as any).branchId } });
    if (parentId) edge(parentId, `task:${t.id}`, kind);
  }

  if (view !== 'timeline') add(projectNode);
  // Modes
  const sessionModeIds = opts.sessionId ? new Set(db.all("SELECT DISTINCT ml.mode_id FROM mode_links ml JOIN conversation_events e ON e.id = ml.entity_id WHERE ml.entity_type = 'event' AND ml.removed = 0 AND e.session_id = ?", opts.sessionId).map((r) => r.mode_id)) : null;
  const visibleModes = modes.filter((m) => (!opts.modeId || m.id === opts.modeId) && (!sessionModeIds || sessionModeIds.has(m.id) || tasks.some((t) => t.modeIds.includes(m.id))));
  if (view !== 'timeline' && typeOk('mode')) {
    for (const m of visibleModes) {
      const taskCount = tasks.filter((t) => t.modeIds.includes(m.id)).length;
      if (view === 'unfinished' && !taskCount) continue;
      add({ id: `mode:${m.id}`, type: 'mode', entityId: m.id, label: m.name, color: m.color, status: m.isActive ? 'active-focus' : m.status, childCount: taskCount, sublabel: `${taskCount} task${taskCount === 1 ? '' : 's'}${m.isActive ? ' · ACTIVE' : ''}` });
      edge(projectNode.id, `mode:${m.id}`, 'contains');
    }
  }
  // Tasks
  if (depth >= 2 || view === 'unfinished' || view === 'timeline') {
    for (const t of tasks) {
      const mids = t.modeIds.filter((m) => modeById.has(m) && (!opts.modeId || m === opts.modeId));
      if (view !== 'timeline' && mids.length && mids.every((m) => collapsed.has(m))) continue;
      addTask(t.id, null, '');
      if (view === 'timeline') continue;
      if (mids.length) for (const m of mids) if (!collapsed.has(m) && nodes.has(`mode:${m}`)) edge(`mode:${m}`, `task:${t.id}`, 'in-mode', { confidence: linksFor('task', t.id).find((l) => l.mode_id === m)?.confidence });
      if (!mids.length || !mids.some((m) => nodes.has(`mode:${m}`))) edge(projectNode.id, `task:${t.id}`, 'contains');
    }
  }
  const taskIds = new Set(tasks.map((t) => t.id));
  // Checkpoints, decisions, branches
  if (depth >= 3 || view === 'timeline' || view === 'unfinished') {
    if (typeOk('checkpoint')) {
      for (const c of engine.listCheckpoints(projectId, { limit: 400 })) {
        if (!inRange(c.createdAt)) continue;
        if (opts.modeId && !c.modeIds.includes(opts.modeId) && !(c.taskId && taskIds.has(c.taskId))) continue;
        if (opts.sessionId && c.sessionId !== opts.sessionId) continue;
        if (view === 'unfinished' && !(c.taskId && taskIds.has(c.taskId))) continue;
        add({ id: `checkpoint:${c.id}`, type: 'checkpoint', entityId: c.id, label: c.title, sublabel: c.trigger, ts: c.createdAt, modeIds: c.modeIds, status: c.trigger });
        if (view === 'timeline') continue;
        if (c.taskId && nodes.has(`task:${c.taskId}`)) edge(`task:${c.taskId}`, `checkpoint:${c.id}`, 'checkpoint');
        else if (c.modeIds[0] && nodes.has(`mode:${c.modeIds[0]}`)) edge(`mode:${c.modeIds[0]}`, `checkpoint:${c.id}`, 'checkpoint');
        else edge(projectNode.id, `checkpoint:${c.id}`, 'checkpoint');
      }
    }
    if (typeOk('decision') && view !== 'unfinished') {
      for (const d of engine.listDecisions(projectId)) {
        if (!inRange(d.createdAt)) continue;
        if (opts.modeId && !d.modeIds.includes(opts.modeId) && !(d.taskId && taskIds.has(d.taskId))) continue;
        if (opts.sessionId && d.sessionId !== opts.sessionId) continue;
        add({ id: `decision:${d.id}`, type: 'decision', entityId: d.id, label: d.title.slice(0, 90), ts: d.createdAt, modeIds: d.modeIds });
        if (view === 'timeline') continue;
        if (d.taskId && nodes.has(`task:${d.taskId}`)) edge(`task:${d.taskId}`, `decision:${d.id}`, 'decided');
        else if (d.modeIds[0] && nodes.has(`mode:${d.modeIds[0]}`)) edge(`mode:${d.modeIds[0]}`, `decision:${d.id}`, 'decided');
        else edge(projectNode.id, `decision:${d.id}`, 'decided');
      }
    }
    if (typeOk('branch') && view !== 'unfinished') {
      for (const b of engine.listBranches(projectId)) {
        if (opts.sessionId) {
          const hasTask = b.fromTaskId && db.get('SELECT 1 FROM task_sessions WHERE task_id = ? AND session_id = ?', b.fromTaskId, opts.sessionId);
          const hasCheckpoint = b.fromCheckpointId && db.get('SELECT 1 FROM checkpoints WHERE id = ? AND session_id = ?', b.fromCheckpointId, opts.sessionId);
          if (!hasTask && !hasCheckpoint) continue;
        }
        if (!inRange(b.createdAt)) continue;
        if (opts.modeId && !(b.fromTaskId && taskIds.has(b.fromTaskId)) && !(b.fromCheckpointId && nodes.has(`checkpoint:${b.fromCheckpointId}`))) continue;
        add({ id: `branch:${b.id}`, type: 'branch', entityId: b.id, label: b.name, sublabel: `${b.kind} · ${b.status}${b.continuation !== 'none' ? ' · ' + b.continuation : ''}`, status: b.status, ts: b.createdAt });
        if (view === 'timeline') continue;
        if (b.fromCheckpointId && nodes.has(`checkpoint:${b.fromCheckpointId}`)) edge(`checkpoint:${b.fromCheckpointId}`, `branch:${b.id}`, 'branch');
        else if (b.fromTaskId && nodes.has(`task:${b.fromTaskId}`)) edge(`task:${b.fromTaskId}`, `branch:${b.id}`, 'branch');
        for (const t of db.all('SELECT id FROM tasks WHERE branch_id = ?', b.id)) if (nodes.has(`task:${t.id}`)) edge(`branch:${b.id}`, `task:${t.id}`, 'explores');
      }
    }
  }
  // Origin prompts (depth 4 / unfinished view shows where each unfinished objective came from)
  if ((depth >= 4 || view === 'unfinished') && typeOk('prompt') && view !== 'timeline') {
    for (const t of tasks) {
      if (!t.originEventId || !nodes.has(`task:${t.id}`)) continue;
      const e = db.get('SELECT id, content, ts, session_id FROM conversation_events WHERE id = ?', t.originEventId);
      if (!e) continue;
      if (opts.sessionId && e.session_id !== opts.sessionId) continue;
      add({ id: `prompt:${e.id}`, type: 'prompt', entityId: e.id, label: String(e.content).slice(0, 70), ts: e.ts, modeIds: linksFor('event', e.id).map((l) => l.mode_id) });
      edge(`prompt:${e.id}`, `task:${t.id}`, 'originated');
    }
  }
  if (view === 'timeline' && depth >= 4 && typeOk('prompt')) {
    const rows = db.all(
      "SELECT e.id, e.content, e.ts FROM conversation_events e JOIN sessions s ON s.id = e.session_id WHERE s.project_id = ? AND e.role = 'user' AND (? IS NULL OR e.session_id = ?) ORDER BY e.ts DESC LIMIT 200",
      projectId, opts.sessionId ?? null, opts.sessionId ?? null,
    );
    for (const e of rows) {
      if (!inRange(e.ts)) continue;
      const pm = linksFor('event', e.id).map((l) => l.mode_id);
      if (opts.modeId && !pm.includes(opts.modeId)) continue;
      add({ id: `prompt:${e.id}`, type: 'prompt', entityId: e.id, label: String(e.content).slice(0, 70), ts: e.ts, modeIds: pm });
    }
  }
  // Semantic relationships between visible entities
  for (const r of engine.listRelationships(projectId)) {
    if (r.status === 'suggested' && opts.includeSuggested === false) continue;
    const s = `${r.sourceType}:${r.sourceId}`;
    const t = `${r.targetType}:${r.targetId}`;
    if (nodes.has(s) && nodes.has(t)) edge(s, t, r.kind, { status: r.status, confidence: r.confidence, label: r.kind });
  }
  return finish();

  function finish(): GraphPayload {
    let list = [...nodes.values()];
    const truncated = list.length > maxNodes;
    if (truncated) list = list.slice(0, maxNodes);
    const ids = new Set(list.map((n) => n.id));
    // Attach mode colors where missing
    for (const n of list) if (!n.color && n.modeIds?.length) n.color = modeById.get(n.modeIds[0])?.color;
    return { nodes: list, edges: [...edges.values()].filter((e) => ids.has(e.source) && ids.has(e.target)), view, truncated };
  }
}

/** Full detail for a selected graph node (lazy-loaded by the UI). */
export function nodeDetail(engine: Engine, type: string, id: string) {
  const db = engine.db;
  switch (type) {
    case 'task': {
      const task = engine.getTask(id);
      const origin = task.originEventId ? engine.getEvent(task.originEventId) : null;
      let response = null;
      if (origin) {
        const r = db.get("SELECT * FROM conversation_events WHERE session_id = ? AND seq > ? AND role = 'assistant' ORDER BY seq LIMIT 1", origin.sessionId, origin.seq);
        response = r ? { id: r.id, content: r.content, ts: r.ts } : null;
      }
      return {
        type,
        task,
        modes: engine.modeLinks('task', id, true),
        history: engine.taskHistory(id),
        origin,
        response,
        intents: task.originEventId ? engine.listIntents(task.projectId, { eventId: task.originEventId }) : [],
        sessions: task.sessionIds.map((s) => engine.getSession(s)),
        checkpoints: engine.listCheckpoints(task.projectId, { taskId: id }),
        decisions: engine.listDecisions(task.projectId).filter((d) => d.taskId === id),
        relationships: engine.listRelationships(task.projectId, { entityId: id, includeRejected: true }).map((r) => ({ ...r, otherLabel: labelOf(engine, r.sourceId === id ? r.targetType : r.sourceType, r.sourceId === id ? r.targetId : r.sourceId) })),
      };
    }
    case 'prompt':
    case 'event': {
      const ev = engine.getEvent(id);
      const session = engine.getSession(ev.sessionId);
      const response = db.get("SELECT * FROM conversation_events WHERE session_id = ? AND seq > ? AND role = 'assistant' ORDER BY seq LIMIT 1", ev.sessionId, ev.seq);
      return {
        type: 'prompt',
        event: ev,
        session,
        response: response ? { id: response.id, content: response.content, ts: response.ts } : null,
        modes: engine.modeLinks('event', id, true),
        intents: session.projectId ? engine.listIntents(session.projectId, { eventId: id }) : [],
        tasks: db.all('SELECT id FROM tasks WHERE origin_event_id = ?', id).map((r) => engine.getTask(r.id)),
      };
    }
    case 'mode': {
      const mode = engine.getMode(id);
      return { type, mode, tasks: engine.listTasks(mode.projectId, { modeId: id }), checkpoints: engine.listCheckpoints(mode.projectId).filter((c) => c.modeIds.includes(id)), decisions: engine.listDecisions(mode.projectId).filter((d) => d.modeIds.includes(id)) };
    }
    case 'checkpoint': {
      const checkpoint = engine.getCheckpoint(id);
      return {
        type,
        checkpoint,
        sourceEvents: checkpoint.sourceEventIds.map((e) => {
          try {
            return engine.getEvent(e);
          } catch {
            return null;
          }
        }).filter(Boolean),
        branches: engine.listBranches(checkpoint.projectId).filter((b) => b.fromCheckpointId === id),
        task: checkpoint.taskId ? engine.getTask(checkpoint.taskId) : null,
        modes: engine.modeLinks('checkpoint', id),
      };
    }
    case 'decision': {
      const r = db.get('SELECT * FROM decisions WHERE id = ?', id);
      if (!r) return null;
      const d = engine.listDecisions(r.project_id).find((x) => x.id === id)!;
      return { type, decision: d, source: d.sourceEventId ? engine.getEvent(d.sourceEventId) : null, task: d.taskId ? engine.getTask(d.taskId) : null, modes: engine.modeLinks('decision', id, true) };
    }
    case 'branch':
      return { type, ...engine.branchContents(id) };
    case 'session': {
      const session = engine.getSession(id);
      return { type, session, events: engine.listEvents(id, { limit: 200 }), relationships: session.projectId ? engine.listRelationships(session.projectId, { entityId: id, includeRejected: true }).map((r) => ({ ...r, otherLabel: labelOf(engine, r.sourceId === id ? r.targetType : r.sourceType, r.sourceId === id ? r.targetId : r.sourceId) })) : [] };
    }
    case 'project':
      return { type, project: engine.getProject(id), stats: engine.stats(id) };
  }
  return null;
}

export function labelOf(engine: Engine, type: string, id: string): string {
  const db = engine.db;
  const t: Record<string, [string, string]> = { task: ['tasks', 'title'], mode: ['modes', 'name'], checkpoint: ['checkpoints', 'title'], decision: ['decisions', 'title'], branch: ['branches', 'name'], session: ['sessions', 'title'], project: ['projects', 'name'] };
  if (type === 'event') return String(db.get('SELECT content FROM conversation_events WHERE id = ?', id)?.content ?? id).slice(0, 60);
  const m = t[type];
  if (!m) return id;
  return String(db.get(`SELECT ${m[1]} AS l FROM ${m[0]} WHERE id = ?`, id)?.l ?? id);
}
