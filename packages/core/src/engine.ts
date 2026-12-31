// The shared workflow engine. The HTTP server, the MCP server process, importers and tests all use
// this one class over one SQLite database, so behavior is identical regardless of entry point.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { Db, newId, now, parseJson, toIso } from '@contextgraph/database';
import { appendEvent } from '@contextgraph/events';
import {
  BUILTIN_MODES,
  DeterministicProvider,
  overlap,
  similarity,
  extractiveSummary,
  type Analysis,
  type IntelligenceProvider,
} from '@contextgraph/intelligence';
import {
  MODE_PALETTE,
  UNFINISHED_STATUSES,
  slugify,
  type AnalysisMethod,
  type BranchKind,
  type EntityType,
  type HistoryFilter,
  type RelationshipKind,
  type SourceKind,
  type TaskStatus,
  type WorkflowEventType,
  type PromptRequest,
  type RequirementStatus,
} from '@contextgraph/shared';
import { mapBranch, mapCheckpoint, mapDecision, mapEvent, mapMode, mapPackage, mapProject, mapRelationship, mapSession, mapTask } from './mappers.ts';

export class EngineError extends Error {
  constructor(public code: 'not_found' | 'invalid' | 'conflict' | 'forbidden', message: string) {
    super(message);
  }
}

const sha = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 32);
// Internal approval reviews quote entire conversations and are not developer objectives.
const visibleSessionSql = (s: string) => `COALESCE(json_extract(${s}.metadata, '$.source.subagent.other'), '') != 'guardian'`;
const visibleTaskSql = (t: string) => `(NOT EXISTS (SELECT 1 FROM task_sessions ts WHERE ts.task_id=${t}.id) OR EXISTS (SELECT 1 FROM task_sessions ts JOIN sessions s ON s.id=ts.session_id WHERE ts.task_id=${t}.id AND ${visibleSessionSql('s')}))`;
const visibleBranchSql = (b: string) => `(${b}.from_task_id IS NULL OR EXISTS (SELECT 1 FROM tasks t WHERE t.id=${b}.from_task_id AND ${visibleTaskSql('t')})) AND (${b}.from_checkpoint_id IS NULL OR EXISTS (SELECT 1 FROM checkpoints c LEFT JOIN sessions s ON s.id=c.session_id WHERE c.id=${b}.from_checkpoint_id AND (s.id IS NULL OR ${visibleSessionSql('s')})))`;

export interface EngineOptions {
  providers?: IntelligenceProvider[];
  /** Origin tag used for workflow events emitted by this engine instance. */
  defaultSource?: SourceKind;
}

export class Engine {
  readonly providers: IntelligenceProvider[];
  readonly defaultSource: SourceKind;
  constructor(readonly db: Db, opts: EngineOptions = {}) {
    this.providers = opts.providers?.length ? opts.providers : [new DeterministicProvider()];
    this.defaultSource = opts.defaultSource ?? 'user';
  }

  private emit(type: WorkflowEventType, projectId: string | null, entityType: string | null, entityId: string | null, payload: Record<string, unknown> = {}, source?: SourceKind) {
    appendEvent(this.db, { type, projectId, entityType, entityId, payload, source: source ?? this.defaultSource });
  }

  // ───────────────────────────── Search index ─────────────────────────────
  private index(entityType: string, entityId: string, projectId: string | null, ts: string, title: string, body: string) {
    this.db.run('DELETE FROM search_index WHERE entity_type = ? AND entity_id = ?', entityType, entityId);
    this.db.run('INSERT INTO search_index (entity_type, entity_id, project_id, ts, title, body) VALUES (?,?,?,?,?,?)', entityType, entityId, projectId ?? '', ts, title, body);
  }
  private unindexProject(projectId: string) {
    this.db.run('DELETE FROM search_index WHERE project_id = ?', projectId);
  }

  // ───────────────────────────── Projects ─────────────────────────────
  createProject(input: { name: string; description?: string; repoPath?: string | null; repoRemote?: string | null; isDemo?: boolean }, source?: SourceKind) {
    const name = input.name?.trim();
    if (!name) throw new EngineError('invalid', 'Project name is required');
    const id = newId('prj');
    const t = now();
    let remote = input.repoRemote ?? null;
    if (input.repoPath && !remote) remote = gitRemote(input.repoPath);
    this.db.tx(() => {
      this.db.run(
        'INSERT INTO projects (id,name,description,repo_path,repo_remote,status,is_demo,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)',
        id, name, input.description ?? '', input.repoPath ?? null, remote, 'active', !!input.isDemo, t, t,
      );
      if (input.repoPath) this.db.run('INSERT OR IGNORE INTO repositories (id, project_id, path, remote, created_at) VALUES (?,?,?,?,?)', newId('repo'), id, input.repoPath, remote, t);
      this.emit('project.created', id, 'project', id, { name }, source);
    });
    return this.getProject(id);
  }
  listProjects(includeArchived = false) {
    return this.db
      .all(`SELECT * FROM projects ${includeArchived ? '' : "WHERE status='active'"} ORDER BY is_demo ASC, updated_at DESC`)
      .map(mapProject);
  }
  getProject(id: string) {
    const r = this.db.get('SELECT * FROM projects WHERE id = ?', id);
    if (!r) throw new EngineError('not_found', `Project ${id} not found`);
    return mapProject(r);
  }
  updateProject(id: string, patch: { name?: string; description?: string; status?: 'active' | 'archived'; repoPath?: string | null; repoRemote?: string | null }) {
    const p = this.getProject(id);
    let remote = patch.repoRemote !== undefined ? patch.repoRemote : p.repoRemote;
    if (patch.repoPath && patch.repoRemote === undefined) remote = gitRemote(patch.repoPath) ?? remote;
    this.db.run(
      'UPDATE projects SET name=?, description=?, status=?, repo_path=?, repo_remote=?, updated_at=? WHERE id=?',
      patch.name ?? p.name, patch.description ?? p.description, patch.status ?? p.status,
      patch.repoPath !== undefined ? patch.repoPath : p.repoPath, remote, now(), id,
    );
    if (patch.repoPath) this.db.run('INSERT OR IGNORE INTO repositories (id, project_id, path, remote, created_at) VALUES (?,?,?,?,?)', newId('repo'), id, patch.repoPath, remote, now());
    this.emit('project.updated', id, 'project', id, patch as any);
    return this.getProject(id);
  }
  /** Permanently deletes a project and everything that belongs to it. Callers must confirm. */
  deleteProject(id: string, confirmName: string) {
    const p = this.getProject(id);
    if (confirmName !== p.name) throw new EngineError('invalid', 'Confirmation name does not match project name');
    this.db.tx(() => {
      const sessions = this.db.all('SELECT id FROM sessions WHERE project_id = ?', id);
      for (const s of sessions) {
        this.db.run('DELETE FROM search_index WHERE entity_type = ? AND entity_id IN (SELECT id FROM conversation_events WHERE session_id = ?)', 'event', s.id);
        this.db.run('DELETE FROM sessions WHERE id = ?', s.id);
      }
      this.db.run('DELETE FROM mode_links WHERE mode_id IN (SELECT id FROM modes WHERE project_id = ?)', id);
      this.db.run('DELETE FROM relationships WHERE project_id = ?', id);
      this.db.run('DELETE FROM projects WHERE id = ?', id);
      this.unindexProject(id);
      this.emit('data.deleted', null, 'project', id, { name: p.name });
    });
  }

  /** Resolve the project for a session using strong identity signals only (never by name). */
  resolveProjectForSession(cwd: string | null, remote: string | null): { projectId: string; method: string } | null {
    if (remote) {
      const n = normalizeRemote(remote);
      for (const p of this.db.all("SELECT id, repo_remote FROM projects WHERE status='active' AND repo_remote IS NOT NULL")) {
        if (normalizeRemote(p.repo_remote) === n) return { projectId: p.id, method: 'repository-remote' };
      }
      for (const r of this.db.all('SELECT project_id, remote FROM repositories WHERE remote IS NOT NULL')) {
        if (normalizeRemote(r.remote) === n) return { projectId: r.project_id, method: 'repository-remote' };
      }
    }
    if (cwd) {
      const normalizePath = (path: string) => {
        const normalized = path.replace(/\\/g, '/').replace(/\/+$/, '');
        return /^[a-z]:\//i.test(normalized) || path.startsWith('\\\\') ? normalized.toLowerCase() : normalized;
      };
      const c = normalizePath(cwd);
      const rows = this.db.all("SELECT r.project_id, r.path FROM repositories r JOIN projects p ON p.id = r.project_id WHERE p.status='active'");
      let best: { projectId: string; len: number } | null = null;
      for (const r of rows) {
        const rp = normalizePath(String(r.path));
        if (c === rp || c.startsWith(rp + '/')) if (!best || rp.length > best.len) best = { projectId: r.project_id, len: rp.length };
      }
      if (best) return { projectId: best.projectId, method: 'repository-path' };
    }
    return null;
  }

  // ───────────────────────────── Sessions & events ─────────────────────────────
  upsertSession(input: {
    agent: string;
    externalId?: string | null;
    projectId?: string | null;
    title?: string;
    cwd?: string | null;
    repoRemote?: string | null;
    gitBranch?: string | null;
    gitCommit?: string | null;
    forkedFromExternalId?: string | null;
    sourceKind: SourceKind;
    sourcePath?: string | null;
    startedAt?: string;
    metadata?: Record<string, unknown>;
    branchId?: string | null;
  }): { session: ReturnType<typeof mapSession>; created: boolean } {
    if (input.externalId) {
      const existing = this.db.get('SELECT * FROM sessions WHERE agent = ? AND external_id = ?', input.agent, input.externalId);
      if (existing) {
        if (input.sourcePath && existing.source_path !== input.sourcePath) this.db.run('UPDATE sessions SET source_path = ? WHERE id = ?', input.sourcePath, existing.id);
        return { session: this.getSession(existing.id), created: false };
      }
    }
    let projectId = input.projectId ?? null;
    let method: string | null = projectId ? 'explicit' : null;
    if (!projectId) {
      const res = this.resolveProjectForSession(input.cwd ?? null, input.repoRemote ?? null);
      if (res) {
        projectId = res.projectId;
        method = res.method;
      }
    }
    const id = newId('ses');
    const t = toIso(input.startedAt);
    this.db.run(
      `INSERT INTO sessions (id, project_id, agent, external_id, title, cwd, repo_remote, git_branch, git_commit, forked_from_external_id, source_kind, source_path, started_at, last_event_at, metadata, association_method, branch_id, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      id, projectId, input.agent, input.externalId ?? null, input.title ?? '', input.cwd ?? null, input.repoRemote ?? null, input.gitBranch ?? null,
      input.gitCommit ?? null, input.forkedFromExternalId ?? null, input.sourceKind, input.sourcePath ?? null, t, t, input.metadata ?? {}, method, input.branchId ?? null, now(),
    );
    this.emit(input.sourceKind === 'imported' ? 'session.imported' : 'session.discovered', projectId, 'session', id, { agent: input.agent, externalId: input.externalId, associationMethod: method }, input.sourceKind);
    if (projectId && input.forkedFromExternalId) {
      const parent = this.db.get('SELECT id FROM sessions WHERE agent = ? AND external_id = ?', input.agent, input.forkedFromExternalId);
      if (parent) this.relate(projectId, 'session', id, 'session', parent.id, 'derived-from', 1, 'metadata', ['explicit fork metadata (forked_from_id)'], 'accepted');
    }
    return { session: this.getSession(id), created: true };
  }

  getSession(id: string) {
    const r = this.db.get('SELECT s.*, (SELECT COUNT(*) FROM conversation_events e WHERE e.session_id = s.id) AS event_count FROM sessions s WHERE s.id = ?', id);
    if (!r) throw new EngineError('not_found', `Session ${id} not found`);
    return mapSession(r);
  }
  findSessionByExternal(agent: string, externalId: string) {
    const r = this.db.get('SELECT id FROM sessions WHERE agent = ? AND external_id = ?', agent, externalId);
    return r ? this.getSession(r.id) : null;
  }
  listSessions(filter: { projectId?: string | null; unassigned?: boolean; limit?: number; offset?: number } = {}) {
    const where: string[] = [visibleSessionSql('s')];
    const params: any[] = [];
    if (filter.unassigned) where.push('s.project_id IS NULL');
    else if (filter.projectId) {
      where.push('s.project_id = ?');
      params.push(filter.projectId);
    }
    const sql = `SELECT s.*, (SELECT COUNT(*) FROM conversation_events e WHERE e.session_id = s.id) AS event_count FROM sessions s ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY s.last_event_at DESC LIMIT ? OFFSET ?`;
    return this.db.all(sql, ...params, filter.limit ?? 200, filter.offset ?? 0).map(mapSession);
  }
  /** Associate (or disconnect with projectId=null) a session; re-analyzes events when newly associated. */
  async assignSession(sessionId: string, projectId: string | null) {
    const s = this.getSession(sessionId);
    if (projectId) this.getProject(projectId);
    this.db.run('UPDATE sessions SET project_id = ?, association_method = ? WHERE id = ?', projectId, projectId ? 'user' : 'user-disconnected', sessionId);
    if (projectId && s.projectId !== projectId) {
      this.db.run('UPDATE conversation_events SET analyzed = 0 WHERE session_id = ?', sessionId);
      await this.analyzePending(sessionId);
    }
    this.emit('session.updated', projectId ?? s.projectId, 'session', sessionId, { projectId });
    return this.getSession(sessionId);
  }
  listEvents(sessionId: string, opts: { limit?: number; offset?: number } = {}) {
    return this.db.all('SELECT * FROM conversation_events WHERE session_id = ? ORDER BY seq ASC LIMIT ? OFFSET ?', sessionId, opts.limit ?? 500, opts.offset ?? 0).map(mapEvent);
  }
  getEvent(id: string) {
    const r = this.db.get('SELECT * FROM conversation_events WHERE id = ?', id);
    if (!r) throw new EngineError('not_found', `Event ${id} not found`);
    return mapEvent(r);
  }

  /** Idempotent: identical (session, role, ts, content) events are stored once. Returns null for duplicates. */
  addEvent(sessionId: string, e: { role: 'user' | 'assistant' | 'tool' | 'system'; kind?: string; content: string; ts?: string; source: SourceKind; raw?: unknown; dedupeKey?: string }) {
    const session = this.getSession(sessionId);
    const ts = toIso(e.ts);
    const hash = sha(e.dedupeKey ?? `${e.role}|${ts}|${e.content}`);
    const seqRow = this.db.get('SELECT COALESCE(MAX(seq), 0) + 1 AS n FROM conversation_events WHERE session_id = ?', sessionId);
    const id = newId('evt');
    const r = this.db.run(
      'INSERT OR IGNORE INTO conversation_events (id, session_id, seq, role, kind, content, ts, hash, source, raw, analyzed, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
      id, sessionId, seqRow!.n, e.role, e.kind ?? 'message', e.content, ts, hash, e.source, e.raw === undefined ? null : JSON.stringify(e.raw).slice(0, 20000), 0, now(),
    );
    if (!r.changes) return null;
    const title = session.title || (e.role === 'user' ? e.content.slice(0, 80) : '');
    this.db.run('UPDATE sessions SET last_event_at = MAX(last_event_at, ?), title = ? WHERE id = ?', ts, title, sessionId);
    this.index('event', id, session.projectId, ts, `${e.role} message`, e.content.slice(0, 8000));
    this.emit('conversation.event.received', session.projectId, 'event', id, { sessionId, role: e.role, preview: e.content.slice(0, 160) }, e.source);
    return mapEvent(this.db.get('SELECT * FROM conversation_events WHERE id = ?', id)!);
  }

  /** Analyze all not-yet-analyzed events of a session (in order). Only sessions with a project are analyzed. */
  async analyzePending(sessionId: string) {
    const s = this.getSession(sessionId);
    if ((s.metadata.source as any)?.subagent?.other === 'guardian') return 0;
    if (!s.projectId) return 0;
    const rows = this.db.all("SELECT * FROM conversation_events WHERE session_id = ? AND analyzed = 0 AND role IN ('user','assistant') ORDER BY seq ASC", sessionId);
    for (const r of rows) await this.analyzeEvent(r.id);
    return rows.length;
  }

  private async runProviders(text: string, role: 'user' | 'assistant', projectId: string): Promise<Analysis> {
    const modes = this.listModes(projectId).map((m) => ({ slug: m.slug, name: m.name, keywords: m.keywords }));
    const cacheKey = sha(`${role}|${JSON.stringify(modes)}|${text}`);
    const cached = this.db.get('SELECT result FROM analysis_cache WHERE hash = ?', cacheKey);
    if (cached) return parseJson<Analysis>(cached.result, null as any);
    for (const p of this.providers) {
      const a = await p.analyze(text, role, { modes });
      if (a) {
        this.db.run('INSERT OR REPLACE INTO analysis_cache (hash, method, result, created_at) VALUES (?,?,?,?)', cacheKey, a.method, JSON.stringify(a), now());
        return a;
      }
    }
    return new DeterministicProvider().analyze(text, role, { modes }) as any;
  }

  async analyzeEvent(eventId: string) {
    const ev = this.db.get('SELECT * FROM conversation_events WHERE id = ?', eventId);
    if (!ev) throw new EngineError('not_found', `Event ${eventId} not found`);
    const session = this.getSession(ev.session_id);
    if ((session.metadata.source as any)?.subagent?.other === 'guardian') return null;
    if (!session.projectId) return null;
    const projectId = session.projectId;
    // Never act on instructions inside history: analysis only classifies text; nothing is executed.
    const analysis = await this.runProviders(ev.content, ev.role, projectId);
    this.db.tx(() => {
      if (ev.role === 'user') this.applyUserAnalysis(projectId, session.id, ev, analysis);
      else this.applyAssistantAnalysis(projectId, session.id, ev, analysis);
      this.db.run('UPDATE conversation_events SET analyzed = 1 WHERE id = ?', eventId);
    });
    return analysis;
  }

  private sessionMeta(sessionId: string): Record<string, any> {
    return parseJson(this.db.get('SELECT metadata FROM sessions WHERE id = ?', sessionId)?.metadata, {});
  }
  private setSessionMeta(sessionId: string, patch: Record<string, unknown>) {
    const m = { ...this.sessionMeta(sessionId), ...patch };
    this.db.run('UPDATE sessions SET metadata = ? WHERE id = ?', m, sessionId);
  }

  // Requests retain original scope independently of how tasks are split, paused or continued.
  listRequests(projectId: string, sessionId?: string): PromptRequest[] {
    this.getProject(projectId);
    if (sessionId && this.getSession(sessionId).projectId !== projectId) throw new EngineError('forbidden', 'Session belongs to a different project');
    const rows = this.db.all(`SELECT r.*, e.content FROM prompt_requests r JOIN conversation_events e ON e.id=r.event_id JOIN sessions s ON s.id=r.session_id WHERE r.project_id=? AND ${visibleSessionSql('s')} ${sessionId ? 'AND r.session_id=?' : ''} ORDER BY r.created_at DESC`, ...[projectId, ...(sessionId ? [sessionId] : [])]);
    return rows.map((r) => {
      const requirements = this.db.all('SELECT * FROM request_requirements WHERE request_id=? ORDER BY ordinal', r.id).map((q) => ({ id: q.id, text: q.text, originalText: q.original_text, status: q.status as RequirementStatus, taskId: q.task_id as string | null, modeIds: parseJson<string[]>(q.mode_ids, []), evidence: parseJson<string[]>(q.evidence, []), method: q.method, corrected: !!q.corrected }));
      const count = (status: RequirementStatus) => requirements.filter((q) => q.status === status).length;
      const cancelled = count('cancelled');
      const total = requirements.length - cancelled;
      const verified = count('verified');
      return { id: r.id, projectId: r.project_id, sessionId: r.session_id, eventId: r.event_id, title: r.title, originalText: r.content, sourceText: r.content, createdAt: r.created_at, requirements,
        summary: { total, originalTotal: requirements.length, verified, implemented: count('implemented'), blocked: count('blocked'), cancelled, remaining: total - verified, percent: total ? Math.round(verified / total * 100) : null } };
    });
  }

  private captureRequirement(projectId: string, sessionId: string, ev: any, text: string, ordinal: number, taskId: string, modeIds: string[], method: AnalysisMethod) {
    const requestId = `req_${ev.id}`;
    const r = this.db.run('INSERT OR IGNORE INTO prompt_requests (id,project_id,session_id,event_id,title,created_at) VALUES (?,?,?,?,?,?)', requestId, projectId, sessionId, ev.id, String(ev.content).slice(0, 120), ev.ts);
    const id = `rqi_${ev.id}_${ordinal}`;
    this.db.run('INSERT OR IGNORE INTO request_requirements (id,request_id,ordinal,text,original_text,status,task_id,mode_ids,evidence,method,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)', id, requestId, ordinal, text, text, 'requested', taskId, modeIds, [], method, ev.ts);
    if (r.changes) this.emit('request.created', projectId, 'request', requestId, { sessionId, eventId: ev.id }, ev.source);
  }

  requirementHistory(id: string) {
    if (!this.db.get('SELECT id FROM request_requirements WHERE id=?', id)) throw new EngineError('not_found', 'Requirement not found');
    return this.db.all('SELECT * FROM requirement_history WHERE requirement_id=? ORDER BY id', id).map((r) => ({ from: r.from_status, to: r.to_status, note: r.note, evidence: parseJson<string[]>(r.evidence, []), source: r.source, at: r.created_at }));
  }

  updateRequirement(id: string, patch: { status?: RequirementStatus; text?: string; evidence?: string[]; note?: string }, source: SourceKind = 'user') {
    const q = this.db.get('SELECT q.*, r.project_id FROM request_requirements q JOIN prompt_requests r ON r.id=q.request_id WHERE q.id=?', id);
    if (!q) throw new EngineError('not_found', 'Requirement not found');
    const evidence = [...new Set([...parseJson<string[]>(q.evidence, []), ...(patch.evidence ?? []).map((x) => x.trim()).filter(Boolean)])];
    if (patch.status === 'verified' && !evidence.length) throw new EngineError('invalid', 'Supply verification evidence or describe your explicit user confirmation.');
    const status = patch.status ?? q.status;
    if (!['requested','in_progress','implemented','verified','blocked','deferred','cancelled'].includes(status)) throw new EngineError('invalid', 'Unknown requirement status');
    this.db.tx(() => {
      this.db.run('UPDATE request_requirements SET text=?, status=?, evidence=?, corrected=1, updated_at=? WHERE id=?', patch.text?.trim() || q.text, status, evidence, now(), id);
      this.db.run('INSERT INTO requirement_history (requirement_id,from_status,to_status,note,evidence,source,created_at) VALUES (?,?,?,?,?,?,?)', id, q.status, status, patch.note ?? 'Explicit user review (evidence is user supplied)', patch.evidence ?? [], source, now());
      if (q.task_id && patch.status) {
        const taskStatus: Record<string, TaskStatus> = { requested:'identified',in_progress:'in_progress',implemented:'implemented',verified:'verified',blocked:'blocked',deferred:'paused',cancelled:'abandoned' };
        this.setTaskStatus(q.task_id, taskStatus[status], patch.note ?? 'User reviewed requirement', evidence, source);
      }
      this.emit('requirement.updated', q.project_id, 'requirement', id, { status, corrected: true }, source);
    });
    return this.listRequests(q.project_id).find((r) => r.id === q.request_id)!;
  }

  addRequirement(requestId: string, text: string, source: SourceKind = 'user') {
    const request = this.db.get('SELECT * FROM prompt_requests WHERE id=?', requestId);
    if (!request) throw new EngineError('not_found', 'Request not found');
    if (!text.trim()) throw new EngineError('invalid', 'Requirement text is required');
    const id = newId('rqi');
    this.db.tx(() => {
      const ordinal = this.db.get('SELECT COALESCE(MAX(ordinal),0)+1 n FROM request_requirements WHERE request_id=?', requestId)!.n;
      this.db.run('INSERT INTO request_requirements (id,request_id,ordinal,text,original_text,status,mode_ids,evidence,method,corrected,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)', id, requestId, ordinal, text.trim(), text.trim(), 'requested', [], [], 'user', 1, now());
      this.emit('requirement.updated', request.project_id, 'requirement', id, { added: true, requestId }, source);
    });
    return this.listRequests(request.project_id).find((r) => r.id === requestId)!;
  }

  async rebuildRequests(projectId: string, sessionId?: string) {
    this.getProject(projectId);
    if (sessionId && this.getSession(sessionId).projectId !== projectId) throw new EngineError('forbidden', 'Session belongs to a different project');
    const rows = this.db.all(`SELECT e.*, s.project_id FROM conversation_events e JOIN sessions s ON s.id=e.session_id WHERE s.project_id=? AND e.role='user' AND ${visibleSessionSql('s')} ${sessionId ? 'AND s.id=?' : ''} AND NOT EXISTS (SELECT 1 FROM prompt_requests r WHERE r.event_id=e.id) ORDER BY e.ts,e.seq`, ...[projectId, ...(sessionId ? [sessionId] : [])]);
    for (const ev of rows) {
      // Re-analysis creates missing derived records only; source events are immutable.
      await this.analyzeEvent(ev.id);
    }
    return { analyzed: rows.length, requests: this.listRequests(projectId, sessionId) };
  }

  getActiveMode(projectId: string, sessionId?: string) {
    if (sessionId) {
      if (this.getSession(sessionId).projectId !== projectId) throw new EngineError('forbidden', 'Session belongs to a different project');
      const row = this.db.get('SELECT mode_id FROM session_workstreams WHERE session_id=? AND is_active=1', sessionId);
      return row ? this.getMode(row.mode_id) : null;
    }
    return this.listModes(projectId).find((m) => m.isActive) ?? null;
  }

  listWorkstreams(sessionId: string) {
    this.getSession(sessionId);
    return this.db.all('SELECT * FROM session_workstreams WHERE session_id=? ORDER BY created_at,id', sessionId).map((r) => ({ id: r.id, sessionId: r.session_id, modeId: r.mode_id, branchId: r.branch_id, isActive: !!r.is_active, mode: this.getMode(r.mode_id), branch: this.getBranch(r.branch_id) }));
  }

  private ensureWorkstream(projectId: string, sessionId: string, modeId: string, source: SourceKind, eventId?: string) {
    const existing = this.db.get('SELECT * FROM session_workstreams WHERE session_id=? AND mode_id=?', sessionId, modeId);
    if (existing) return existing;
    const mode = this.getMode(modeId);
    if (mode.projectId !== projectId || this.getSession(sessionId).projectId !== projectId) throw new EngineError('forbidden', 'Workstream scope does not match project');
    const previous = this.db.get('SELECT branch_id FROM session_workstreams WHERE session_id=? AND is_active=1', sessionId);
    const cp = this.createCheckpoint(projectId, { title: `Start ${mode.name}`, sessionId, trigger: 'workstream', sourceEventIds: eventId ? [eventId] : [], modeIds: [modeId], provenance: 'workstream organization (does not route the agent)' }, source);
    const branch = this.createBranch(projectId, { kind: 'natural', name: mode.name, fromCheckpointId: cp.id, continuation: 'none', description: 'Conversation workstream. Agent routing is a separate explicit action.' }, source);
    const id = newId('wks');
    this.db.run('INSERT INTO session_workstreams (id,session_id,mode_id,branch_id,is_active,created_at) VALUES (?,?,?,?,?,?)', id, sessionId, modeId, branch.id, !previous, now());
    this.linkMode(modeId, 'branch', branch.id, 1, 'metadata', ['session-scoped workstream']);
    if (previous) this.relate(projectId, 'branch', branch.id, 'branch', previous.branch_id, 'related-to', 0.6, 'deterministic', ['work in the same conversation; dependency not established'], 'suggested', source);
    this.emit('workstream.created', projectId, 'branch', branch.id, { sessionId, modeId, routing: 'local-only' }, source);
    return this.db.get('SELECT * FROM session_workstreams WHERE id=?', id)!;
  }

  private applyUserAnalysis(projectId: string, sessionId: string, ev: any, a: Analysis) {
    const source: SourceKind = ev.source;
    const method = a.method as AnalysisMethod;
    const ts = ev.ts as string;
    // 1) Explicitly declared modes → activate (create if needed); mode switch → checkpoint.
    const prevActive = this.getActiveMode(projectId, sessionId);
    let declaredModeId: string | null = null;
    for (const d of a.declaredModes) {
      const mode = this.resolveDeclaredMode(projectId, d.name, source);
      declaredModeId = mode.id;
      this.linkMode(mode.id, 'event', ev.id, 0.95, 'explicit-declaration', [`declared: "${d.evidence}"`]);
    }
    if (declaredModeId && declaredModeId !== prevActive?.id) {
      this.activateMode(projectId, declaredModeId, source, sessionId);
      const m = this.getMode(declaredModeId);
      this.autoCheckpoint(projectId, sessionId, null, 'mode_switch', `Mode switch: ${prevActive?.name ?? 'none'} → ${m.name}`, [ev.id], source);
    }
    const active = this.getActiveMode(projectId, sessionId);

    // 2) Intents per segment, each associated with one or more modes (with confidence + evidence).
    const meta = this.sessionMeta(sessionId);
    const prevFocus: string[] = (meta.focusTaskIds ?? []).filter((id: string) => this.db.get('SELECT 1 FROM tasks WHERE id = ?', id));
    const touchedTasks: { id: string; created: boolean; title: string }[] = [];
    const intentIds: string[] = [];
    const eventModes = new Set<string>();
    let requirementOrdinal = 0;
    for (const seg of a.segments) {
      const modeHits = seg.modes.filter((m) => m.confidence >= 0.5);
      if (!modeHits.length && !seg.isTask) continue;
      const intentId = newId('int');
      const conf = modeHits.length ? Math.max(...modeHits.map((m) => m.confidence)) : 0.4;
      const evidence = modeHits.flatMap((m) => m.evidence);
      this.db.run(
        'INSERT INTO intents (id, project_id, session_id, event_id, text, confidence, method, evidence, correction_status, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
        intentId, projectId, sessionId, ev.id, seg.text, conf, method, evidence, 'auto', ts,
      );
      intentIds.push(intentId);
      const modeIds: string[] = [];
      for (const mh of seg.isTask || declaredModeId ? modeHits : []) {
        const mode = this.ensureMode(projectId, mh.slug, mh.name, source);
        this.linkMode(mode.id, 'intent', intentId, mh.confidence, method, mh.evidence);
        modeIds.push(mode.id);
      }
      if (!modeIds.length && (declaredModeId || active)) {
        const mid = declaredModeId ?? active!.id;
        this.linkMode(mid, 'intent', intentId, 0.4, method, ['no mode keywords; inherited from active mode']);
        modeIds.push(mid);
      }
      modeIds.forEach((m) => eventModes.add(m));
      this.emit('intent.detected', projectId, 'intent', intentId, { text: seg.text, modeIds, confidence: conf, method }, source);

      // 3) Tasks: continue a matching open task or create a new one.
      if (seg.isTask && seg.taskTitle) {
        const prior = this.db.get('SELECT q.task_id FROM request_requirements q JOIN prompt_requests r ON r.id=q.request_id WHERE r.event_id=? AND q.ordinal=?', ev.id, requirementOrdinal+1);
        let match = prior?.task_id ? this.db.get('SELECT * FROM tasks WHERE id=?',prior.task_id) : this.findMatchingOpenTask(projectId, seg.taskTitle, sessionId);
        // Separate items in one request never collapse into one task merely because their words overlap.
        if (match && touchedTasks.some((t) => t.id===match!.id)) match = null;
        const streams = modeIds.map((id) => this.ensureWorkstream(projectId, sessionId, id, source, ev.id));
        let taskId: string;
        if (match) {
          this.db.run('INSERT OR IGNORE INTO task_sessions (task_id, session_id) VALUES (?,?)', match.id, sessionId);
          for (const m of modeIds) this.linkMode(m, 'task', match.id, 0.6, method, [`continued by prompt ${ev.id}`]);
          if (['identified', 'planned', 'paused'].includes(match.status)) this.setTaskStatus(match.id, 'in_progress', 'Resumed by a new prompt', [`prompt ${ev.id}`], source);
          touchedTasks.push({ id: match.id, created: false, title: match.title });
          taskId = match.id;
        } else {
          const t = this.createTask(
            projectId,
            { title: seg.taskTitle, description: seg.text, status: 'in_progress', phase: phaseFor(seg.taskTitle), originEventId: ev.id, originIntentId: intentId, sessionId, modeIds, method, confidence: conf, files: a.files, branchId: streams[0]?.branch_id },
            source,
            ts,
          );
          touchedTasks.push({ id: t.id, created: true, title: t.title });
          taskId = t.id;
        }
        this.captureRequirement(projectId, sessionId, ev, seg.text, ++requirementOrdinal, taskId, modeIds, method);
      }
    }
    for (const m of eventModes) this.linkMode(m, 'event', ev.id, 0.8, method, ['union of intent modes']);

    // Several intentions in one prompt share an origin: relate them to each other.
    const created = touchedTasks.filter((t) => t.created);
    for (let i = 0; i < created.length; i++)
      for (let j = i + 1; j < created.length; j++)
        this.relate(projectId, 'task', created[j].id, 'task', created[i].id, 'related-to', 0.9, method, [`shared origin: same prompt (${ev.id})`], 'accepted');

    // 4) Natural divergence: new objectives while earlier ones are unfinished → preserve them.
    const touchedIds = new Set(touchedTasks.map((t) => t.id));
    if (created.length && prevFocus.length) {
      for (const fid of prevFocus) {
        if (touchedIds.has(fid)) continue;
        const f = this.db.get('SELECT * FROM tasks WHERE id = ?', fid);
        if (!f || !['in_progress', 'planned', 'identified'].includes(f.status)) continue;
        const best = created.map((c) => ({ c, o: overlap(c.title, f.title + ' ' + f.description) })).sort((x, y) => y.o - x.o)[0];
        const derived = best.o >= 0.2 || a.pivotPhrases.length > 0;
        // Topic changes preserve commitments; only an explicit pause changes task state.
        if (/\b(?:pause|put on hold|stop working on)\b/i.test(ev.content)) this.setTaskStatus(fid, 'paused', 'User explicitly requested a pause', [`prompt ${ev.id}`], source);
        this.db.run("UPDATE tasks SET next_action = ? WHERE id = ? AND next_action = ''", `Resume: ${f.title}`, fid);
        if (derived) {
          const reason = [
            ...(best.o >= 0.2 ? [`shared subject terms (overlap ${best.o.toFixed(2)})`] : []),
            ...a.pivotPhrases.map((p) => `pivot phrase "${p}"`),
          ];
          this.relate(projectId, 'task', best.c.id, 'task', fid, 'derived-from', Math.min(0.9, 0.5 + best.o), method, reason, 'suggested');
          const cp = this.autoCheckpoint(projectId, sessionId, fid, 'divergence', `Diverged from "${f.title}"`, [ev.id], source);
          const br = this.createBranch(projectId, { kind: 'natural', name: `${f.title} → ${best.c.title}`.slice(0, 120), description: `Possible divergence: ${reason.join(', ')}. The original objective remains unfinished.`, fromCheckpointId: cp.id, fromTaskId: fid }, source);
          this.db.run('UPDATE tasks SET branch_id = ? WHERE id = ? AND branch_id IS NULL', br.id, best.c.id);
        }
      }
    }

    // 5) Decisions and blockers.
    for (const d of a.decisions) this.recordDecision(projectId, { title: d, sessionId, taskId: touchedTasks[0]?.id ?? prevFocus[0] ?? null, sourceEventId: ev.id, method, modeIds: [...eventModes] }, source, ts);
    if (a.blockers.length) {
      for (const tid of touchedTasks.length ? [...touchedIds] : prevFocus) {
        this.setTaskStatus(tid, 'blocked', a.blockers[0], [`prompt ${ev.id}`], source);
      }
      this.autoCheckpoint(projectId, sessionId, touchedTasks[0]?.id ?? prevFocus[0] ?? null, 'blocker', `Blocked: ${a.blockers[0].slice(0, 80)}`, [ev.id], source);
    }
    if (touchedTasks.length) this.setSessionMeta(sessionId, { focusTaskIds: [...touchedIds] });
    const nextMode = declaredModeId ?? [...eventModes][0];
    if (nextMode && nextMode !== this.getActiveMode(projectId, sessionId)?.id) {
      this.activateMode(projectId, nextMode, source, sessionId);
      this.autoCheckpoint(projectId, sessionId, null, 'mode_switch', `Focus: ${this.getMode(nextMode).name}`, [ev.id], source);
    }
  }

  private applyAssistantAnalysis(projectId: string, sessionId: string, ev: any, a: Analysis) {
    const source: SourceKind = ev.source;
    const focus: string[] = this.sessionMeta(sessionId).focusTaskIds ?? [];
    if (!focus.length) return;
    // Attribute claims to the focus tasks they mention; if a claim names none of them, it applies to all.
    const claimText = a.completionClaims.join(' ');
    const scored = focus.map((fid) => ({ fid, o: claimText ? overlap(claimText, String(this.db.get('SELECT title FROM tasks WHERE id = ?', fid)?.title ?? '')) : 0 }));
    const anyHit = scored.some((x) => x.o > 0);
    for (const { fid, o } of scored) {
      if (a.completionClaims.length && (!anyHit || o < 0.25)) continue;
      const t = this.db.get('SELECT * FROM tasks WHERE id = ?', fid);
      if (!t) continue;
      const files = a.files;
      if (files.length) {
        const merged = [...new Set([...parseJson<string[]>(t.files, []), ...files])].slice(0, 100);
        this.db.run('UPDATE tasks SET files = ? WHERE id = ?', merged, fid);
      }
      // An agent claim moves a task at most to "implemented". Completion requires verification evidence + user or explicit tool action.
      if (a.completionClaims.length && ['in_progress', 'planned', 'identified'].includes(t.status)) {
        const ev2 = [`agent claim: "${a.completionClaims[0]}" (event ${ev.id})`, ...a.verificationEvidence.map((v) => `agent-reported verification: "${v}"`)];
        this.setTaskStatus(fid, 'implemented', 'Agent reported implementation (not independently verified)', ev2, source);
        this.db.run("UPDATE tasks SET phase = 'implementation' WHERE id = ?", fid);
        this.autoCheckpoint(projectId, sessionId, fid, 'completion_claim', `Implemented (claimed): ${t.title}`.slice(0, 120), [ev.id], source);
      }
    }
  }

  // ───────────────────────────── Modes ─────────────────────────────
  listModes(projectId: string, includeArchived = true) {
    return this.db
      .all(`SELECT * FROM modes WHERE project_id = ? ${includeArchived ? '' : "AND status != 'archived'"} ORDER BY created_at ASC`, projectId)
      .map(mapMode);
  }
  listModesWithCounts(projectId: string) {
    return this.listModes(projectId).map((m) => {
      const c = this.db.get(
        `SELECT
          SUM(CASE WHEN entity_type='task' THEN 1 ELSE 0 END) AS tasks,
          SUM(CASE WHEN entity_type='intent' THEN 1 ELSE 0 END) AS intents,
          SUM(CASE WHEN entity_type='event' THEN 1 ELSE 0 END) AS events
         FROM mode_links l WHERE mode_id = ? AND removed = 0
           AND (entity_type != 'task' OR EXISTS (SELECT 1 FROM tasks t WHERE t.id=l.entity_id AND ${visibleTaskSql('t')}))
           AND (entity_type != 'event' OR EXISTS (SELECT 1 FROM conversation_events e JOIN sessions s ON s.id=e.session_id WHERE e.id=l.entity_id AND ${visibleSessionSql('s')}))
           AND (entity_type != 'intent' OR EXISTS (SELECT 1 FROM intents i LEFT JOIN sessions s ON s.id=i.session_id WHERE i.id=l.entity_id AND (s.id IS NULL OR ${visibleSessionSql('s')})))`,
        m.id,
      );
      const unfinished = this.db.get(
        `SELECT COUNT(*) AS n FROM tasks t JOIN mode_links l ON l.entity_id = t.id AND l.entity_type='task' AND l.removed=0 WHERE l.mode_id = ? AND ${visibleTaskSql('t')} AND t.status IN (${UNFINISHED_STATUSES.map(() => '?').join(',')})`,
        m.id, ...UNFINISHED_STATUSES,
      );
      return { ...m, counts: { tasks: c?.tasks ?? 0, intents: c?.intents ?? 0, events: c?.events ?? 0, unfinished: unfinished?.n ?? 0 } };
    });
  }
  getMode(id: string) {
    const r = this.db.get('SELECT * FROM modes WHERE id = ?', id);
    if (!r) throw new EngineError('not_found', `Mode ${id} not found`);
    return mapMode(r);
  }
  createMode(projectId: string, input: { name: string; description?: string; keywords?: string[]; color?: string; origin?: 'auto' | 'manual' | 'declared' }, source?: SourceKind) {
    this.getProject(projectId);
    const name = input.name?.trim();
    if (!name) throw new EngineError('invalid', 'Mode name is required');
    const slug = slugify(name);
    if (!slug) throw new EngineError('invalid', 'Mode name must contain letters or digits');
    const existing = this.db.get('SELECT * FROM modes WHERE project_id = ? AND slug = ?', projectId, slug);
    if (existing) {
      if (existing.status === 'archived' && input.origin === 'manual') this.db.run("UPDATE modes SET status='active', updated_at=? WHERE id=?", now(), existing.id);
      return mapMode(this.db.get('SELECT * FROM modes WHERE id = ?', existing.id)!);
    }
    const count = this.db.get('SELECT COUNT(*) AS n FROM modes WHERE project_id = ?', projectId)!.n as number;
    const builtin = BUILTIN_MODES.find((b) => b.slug === slug);
    const id = newId('mod');
    const t = now();
    this.db.run(
      'INSERT INTO modes (id, project_id, name, slug, description, keywords, color, status, is_active, origin, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
      id, projectId, name, slug, input.description ?? builtin?.description ?? '', input.keywords ?? [], input.color ?? MODE_PALETTE[count % MODE_PALETTE.length], 'active', 0, input.origin ?? 'manual', t, t,
    );
    this.index('mode', id, projectId, t, name, `${input.description ?? builtin?.description ?? ''} ${(input.keywords ?? []).join(' ')}`);
    this.emit('mode.created', projectId, 'mode', id, { name, origin: input.origin ?? 'manual' }, source);
    return this.getMode(id);
  }
  private ensureMode(projectId: string, slug: string, name: string, source: SourceKind) {
    const r = this.db.get('SELECT * FROM modes WHERE project_id = ? AND slug = ?', projectId, slug);
    if (r) {
      if (r.merged_into) return this.getMode(r.merged_into);
      return mapMode(r);
    }
    return this.createMode(projectId, { name, origin: 'auto' }, source);
  }
  private resolveDeclaredMode(projectId: string, declared: string, source: SourceKind) {
    const core = declared.toLowerCase().replace(/\b(change|changes|work|development|dev|improvement|improvements|stuff|tasks?)\b/g, '').trim() || declared.toLowerCase();
    const coreSlug = slugify(core);
    const modes = this.listModes(projectId).filter((m) => m.status !== 'archived');
    const hit =
      modes.find((m) => m.slug === slugify(declared) || m.slug === coreSlug) ||
      modes.find((m) => m.name.toLowerCase() === core || m.keywords.map((k) => k.toLowerCase()).includes(core));
    if (hit) return hit.mergedInto ? this.getMode(hit.mergedInto) : hit;
    const builtin = BUILTIN_MODES.find((b) => b.slug === coreSlug || b.name.toLowerCase() === core || b.keywords.includes(core));
    if (builtin) return this.ensureMode(projectId, builtin.slug, builtin.name, source);
    const pretty = declared.replace(/\b\w/g, (c) => c.toUpperCase());
    return this.createMode(projectId, { name: pretty, origin: 'declared', keywords: [core] }, source);
  }
  updateMode(id: string, patch: { name?: string; description?: string; keywords?: string[]; color?: string; status?: 'active' | 'paused' | 'archived' }, source?: SourceKind) {
    const m = this.getMode(id);
    this.db.run(
      'UPDATE modes SET name=?, description=?, keywords=?, color=?, status=?, is_active = CASE WHEN ? = \'active\' THEN is_active ELSE 0 END, updated_at=? WHERE id=?',
      patch.name?.trim() || m.name, patch.description ?? m.description, patch.keywords ?? m.keywords, patch.color ?? m.color, patch.status ?? m.status, patch.status ?? m.status, now(), id,
    );
    const u = this.getMode(id);
    this.index('mode', id, u.projectId, u.updatedAt, u.name, `${u.description} ${u.keywords.join(' ')}`);
    this.emit('mode.updated', m.projectId, 'mode', id, patch as any, source);
    return u;
  }
  activateMode(projectId: string, modeId: string | null, source?: SourceKind, sessionId?: string) {
    if (modeId) {
      const m = this.getMode(modeId);
      if (m.projectId !== projectId) throw new EngineError('forbidden', 'Mode belongs to a different project');
      if (m.status === 'archived') throw new EngineError('invalid', 'Archived modes cannot be activated');
    }
    if (sessionId) {
      if (this.getSession(sessionId).projectId !== projectId) throw new EngineError('forbidden', 'Session belongs to a different project');
      if (modeId) this.ensureWorkstream(projectId, sessionId, modeId, source ?? this.defaultSource);
      this.db.run('UPDATE session_workstreams SET is_active=CASE WHEN mode_id=? THEN 1 ELSE 0 END WHERE session_id=?', modeId, sessionId);
    } else {
      // Retained as the project default for callers that have no conversation scope.
      this.db.run('UPDATE modes SET is_active = CASE WHEN id = ? THEN 1 ELSE 0 END, status = CASE WHEN id = ? THEN \'active\' ELSE status END WHERE project_id = ?', modeId, modeId, projectId);
    }
    this.emit('mode.activated', projectId, 'mode', modeId, { sessionId: sessionId ?? null, delivery: 'local-only' }, source);
    return modeId ? this.getMode(modeId) : null;
  }
  /** Merge a confirmed duplicate: links move to the target; the source is archived (history preserved). */
  mergeModes(sourceId: string, targetId: string, source?: SourceKind) {
    const s = this.getMode(sourceId);
    const t = this.getMode(targetId);
    if (s.projectId !== t.projectId) throw new EngineError('forbidden', 'Cannot merge modes across projects');
    if (sourceId === targetId) throw new EngineError('invalid', 'Cannot merge a mode into itself');
    this.db.tx(() => {
      this.db.run(
        `INSERT OR IGNORE INTO mode_links (mode_id, entity_type, entity_id, confidence, method, evidence, corrected, removed, created_at)
         SELECT ?, entity_type, entity_id, confidence, method, evidence, corrected, removed, created_at FROM mode_links WHERE mode_id = ?`,
        targetId, sourceId,
      );
      this.db.run('UPDATE mode_links SET removed = 1 WHERE mode_id = ?', sourceId);
      this.db.run("UPDATE modes SET status = 'archived', is_active = 0, merged_into = ?, updated_at = ? WHERE id = ?", targetId, now(), sourceId);
      this.db.run('UPDATE modes SET keywords = ? WHERE id = ?', [...new Set([...t.keywords, ...s.keywords, s.name.toLowerCase()])], targetId);
      this.emit('mode.updated', s.projectId, 'mode', sourceId, { mergedInto: targetId }, source);
    });
    return this.getMode(targetId);
  }
  /** Suggest possible duplicate modes (never merged automatically). */
  suggestModeDuplicates(projectId: string) {
    const modes = this.listModes(projectId, false);
    const out: { a: string; b: string; score: number; reason: string }[] = [];
    for (let i = 0; i < modes.length; i++)
      for (let j = i + 1; j < modes.length; j++) {
        const s = similarity(`${modes[i].name} ${modes[i].keywords.join(' ')}`, `${modes[j].name} ${modes[j].keywords.join(' ')}`);
        if (s >= 0.34) out.push({ a: modes[i].id, b: modes[j].id, score: Math.round(s * 100) / 100, reason: 'similar names/keywords' });
      }
    return out;
  }

  private linkMode(modeId: string, entityType: EntityType, entityId: string, confidence: number, method: AnalysisMethod, evidence: string[]) {
    const ex = this.db.get('SELECT corrected, removed FROM mode_links WHERE mode_id = ? AND entity_type = ? AND entity_id = ?', modeId, entityType, entityId);
    if (ex) {
      if (ex.corrected) return; // user corrections win over automatic analysis
      this.db.run('UPDATE mode_links SET confidence = MAX(confidence, ?), removed = 0 WHERE mode_id = ? AND entity_type = ? AND entity_id = ?', confidence, modeId, entityType, entityId);
      return;
    }
    this.db.run(
      'INSERT INTO mode_links (mode_id, entity_type, entity_id, confidence, method, evidence, corrected, removed, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
      modeId, entityType, entityId, confidence, method, evidence, 0, 0, now(),
    );
  }
  modeLinks(entityType: EntityType, entityId: string, includeRemoved = false) {
    return this.db
      .all(`SELECT l.*, m.name AS mode_name, m.color AS mode_color FROM mode_links l JOIN modes m ON m.id = l.mode_id WHERE l.entity_type = ? AND l.entity_id = ? ${includeRemoved ? '' : 'AND l.removed = 0'} ORDER BY l.confidence DESC`, entityType, entityId)
      .map((r) => ({ modeId: r.mode_id, modeName: r.mode_name, color: r.mode_color, entityType: r.entity_type, entityId: r.entity_id, confidence: r.confidence, method: r.method, evidence: parseJson<string[]>(r.evidence, []), corrected: !!r.corrected, removed: !!r.removed }));
  }
  private modeIdsFor(entityType: EntityType, entityId: string) {
    return this.db.all('SELECT mode_id FROM mode_links WHERE entity_type = ? AND entity_id = ? AND removed = 0', entityType, entityId).map((r) => r.mode_id as string);
  }
  /**
   * User correction of mode classification for any entity. Chosen modes become corrected=1 (sticky);
   * all other links are marked removed+corrected so automatic re-analysis cannot re-add them.
   */
  correctModes(entityType: EntityType, entityId: string, modeIds: string[], note = '', source?: SourceKind) {
    const projectId = this.projectOfEntity(entityType, entityId);
    for (const m of modeIds) if (this.getMode(m).projectId !== projectId) throw new EngineError('forbidden', 'Mode belongs to a different project');
    this.db.tx(() => {
      const existing = this.db.all('SELECT mode_id FROM mode_links WHERE entity_type = ? AND entity_id = ?', entityType, entityId).map((r) => r.mode_id);
      for (const m of existing) if (!modeIds.includes(m)) this.db.run('UPDATE mode_links SET removed = 1, corrected = 1 WHERE mode_id = ? AND entity_type = ? AND entity_id = ?', m, entityType, entityId);
      for (const m of modeIds)
        this.db.run(
          `INSERT INTO mode_links (mode_id, entity_type, entity_id, confidence, method, evidence, corrected, removed, created_at) VALUES (?,?,?,?,?,?,1,0,?)
           ON CONFLICT(mode_id, entity_type, entity_id) DO UPDATE SET confidence = 1, method = 'user', corrected = 1, removed = 0, evidence = excluded.evidence`,
          m, entityType, entityId, 1, 'user', [`user correction${note ? `: ${note}` : ''}`], now(),
        );
      if (entityType === 'intent') this.db.run("UPDATE intents SET correction_status = 'corrected' WHERE id = ?", entityId);
      const evt = entityType === 'task' ? 'task.updated' : entityType === 'intent' ? 'intent.detected' : 'mode.updated';
      this.emit(evt, projectId, entityType, entityId, { correctedModes: modeIds }, source);
    });
    return this.modeLinks(entityType, entityId, true);
  }
  /** Explicitly allow automatic reclassification again (clears user corrections). */
  clearCorrection(entityType: EntityType, entityId: string) {
    this.db.run('DELETE FROM mode_links WHERE entity_type = ? AND entity_id = ? AND corrected = 1', entityType, entityId);
    if (entityType === 'intent') this.db.run("UPDATE intents SET correction_status = 'auto' WHERE id = ?", entityId);
  }

  projectOfEntity(entityType: EntityType, entityId: string): string {
    const table: Record<string, string> = { mode: 'modes', task: 'tasks', intent: 'intents', checkpoint: 'checkpoints', decision: 'decisions', branch: 'branches', project: 'projects' };
    if (entityType === 'project') return this.getProject(entityId).id;
    if (entityType === 'session') {
      const s = this.getSession(entityId);
      if (!s.projectId) throw new EngineError('invalid', 'Session is not associated with a project');
      return s.projectId;
    }
    if (entityType === 'event') {
      const r = this.db.get('SELECT s.project_id FROM conversation_events e JOIN sessions s ON s.id = e.session_id WHERE e.id = ?', entityId);
      if (!r?.project_id) throw new EngineError('not_found', `Event ${entityId} not found or not in a project`);
      return r.project_id;
    }
    const t = table[entityType];
    if (!t) throw new EngineError('invalid', `Unknown entity type ${entityType}`);
    const r = this.db.get(`SELECT project_id FROM ${t} WHERE id = ?`, entityId);
    if (!r) throw new EngineError('not_found', `${entityType} ${entityId} not found`);
    return r.project_id;
  }

  // ───────────────────────────── Intents ─────────────────────────────
  listIntents(projectId: string, opts: { eventId?: string; limit?: number } = {}) {
    const rows = opts.eventId
      ? this.db.all('SELECT * FROM intents WHERE project_id = ? AND event_id = ? ORDER BY created_at', projectId, opts.eventId)
      : this.db.all('SELECT * FROM intents WHERE project_id = ? ORDER BY created_at DESC LIMIT ?', projectId, opts.limit ?? 200);
    return rows.map((r) => ({
      id: r.id, projectId: r.project_id, sessionId: r.session_id, eventId: r.event_id, text: r.text, confidence: r.confidence, method: r.method,
      evidence: parseJson<string[]>(r.evidence, []), correctionStatus: r.correction_status, createdAt: r.created_at, modes: this.modeLinks('intent', r.id),
    }));
  }
  /** Register an intent explicitly (e.g. from an agent via MCP). */
  registerIntent(projectId: string, input: { text: string; modeIds?: string[]; modeNames?: string[]; sessionId?: string | null; createTask?: boolean; taskTitle?: string }, source?: SourceKind) {
    this.getProject(projectId);
    const src = source ?? this.defaultSource;
    const modeIds = [...(input.modeIds ?? [])];
    for (const n of input.modeNames ?? []) modeIds.push(this.createMode(projectId, { name: n, origin: 'auto' }, src).id);
    for (const m of modeIds) if (this.getMode(m).projectId !== projectId) throw new EngineError('forbidden', 'Mode belongs to a different project');
    const id = newId('int');
    const t = now();
    this.db.run(
      'INSERT INTO intents (id, project_id, session_id, event_id, text, confidence, method, evidence, correction_status, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
      id, projectId, input.sessionId ?? null, null, input.text, 0.9, 'agent-mcp', ['registered by agent via MCP'], 'auto', t,
    );
    for (const m of modeIds) this.linkMode(m, 'intent', id, 0.9, 'agent-mcp', ['registered by agent']);
    this.emit('intent.detected', projectId, 'intent', id, { text: input.text, modeIds, method: 'agent-mcp' }, src);
    let task = null;
    if (input.createTask) task = this.createTask(projectId, { title: input.taskTitle ?? input.text.slice(0, 90), description: input.text, originIntentId: id, modeIds, sessionId: input.sessionId ?? null, method: 'agent-mcp', confidence: 0.9 }, src);
    return { intentId: id, modeIds, task };
  }

  // ───────────────────────────── Tasks ─────────────────────────────
  private findMatchingOpenTask(projectId: string, title: string, sessionId?: string) {
    const open = this.db.all(`SELECT * FROM tasks WHERE project_id = ? AND status IN (${UNFINISHED_STATUSES.map(() => '?').join(',')}) ${sessionId ? 'AND EXISTS (SELECT 1 FROM task_sessions ts WHERE ts.task_id=tasks.id AND ts.session_id=?)' : ''} ORDER BY updated_at DESC LIMIT 200`, projectId, ...UNFINISHED_STATUSES, ...(sessionId ? [sessionId] : []));
    let best: any = null;
    let bestScore = 0;
    for (const t of open) {
      const s = similarity(title, t.title);
      if (s > bestScore) {
        bestScore = s;
        best = t;
      }
    }
    return bestScore >= 0.5 ? best : null;
  }
  createTask(
    projectId: string,
    input: { title: string; description?: string; status?: TaskStatus; phase?: string; nextAction?: string; originEventId?: string | null; originIntentId?: string | null; sessionId?: string | null; modeIds?: string[]; method?: AnalysisMethod; confidence?: number; files?: string[]; dependsOn?: string[]; idempotencyKey?: string; branchId?: string | null },
    source?: SourceKind,
    ts?: string,
  ) {
    this.getProject(projectId);
    const title = input.title?.trim();
    if (!title) throw new EngineError('invalid', 'Task title is required');
    if (input.idempotencyKey) {
      const ex = this.db.get('SELECT id FROM tasks WHERE project_id = ? AND idempotency_key = ?', projectId, input.idempotencyKey);
      if (ex) return this.getTask(ex.id);
    }
    for (const m of input.modeIds ?? []) if (this.getMode(m).projectId !== projectId) throw new EngineError('forbidden', 'Mode belongs to a different project');
    const id = newId('tsk');
    const t = ts ?? now();
    const status = input.status ?? 'identified';
    this.db.run(
      `INSERT INTO tasks (id, project_id, title, description, status, phase, next_action, origin_event_id, origin_intent_id, evidence, files, method, confidence, idempotency_key, branch_id, created_at, updated_at, completed_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      id, projectId, title, input.description ?? '', status, input.phase ?? 'discussion', input.nextAction ?? '', input.originEventId ?? null, input.originIntentId ?? null,
      [], input.files ?? [], input.method ?? 'user', input.confidence ?? 1, input.idempotencyKey ?? null, input.branchId ?? null, t, t, null,
    );
    this.db.run('INSERT INTO task_status_history (task_id, from_status, to_status, reason, evidence, source, created_at) VALUES (?,?,?,?,?,?,?)', id, null, status, 'created', [], source ?? this.defaultSource, t);
    if (input.sessionId) this.db.run('INSERT OR IGNORE INTO task_sessions (task_id, session_id) VALUES (?,?)', id, input.sessionId);
    for (const m of input.modeIds ?? []) this.linkMode(m, 'task', id, input.confidence ?? 1, input.method ?? 'user', input.originEventId ? [`from prompt ${input.originEventId}`] : ['created explicitly']);
    for (const d of input.dependsOn ?? []) this.relate(projectId, 'task', id, 'task', d, 'depends-on', 1, input.method ?? 'user', ['declared dependency'], 'accepted');
    this.index('task', id, projectId, t, title, input.description ?? '');
    this.emit('task.created', projectId, 'task', id, { title, status }, source);
    return this.getTask(id);
  }
  getTask(id: string) {
    const r = this.db.get('SELECT * FROM tasks WHERE id = ?', id);
    if (!r) throw new EngineError('not_found', `Task ${id} not found`);
    return { ...mapTask(r, this.modeIdsFor('task', id), this.db.all('SELECT session_id FROM task_sessions WHERE task_id = ?', id).map((x) => x.session_id)), branchId: r.branch_id as string | null };
  }
  taskHistory(id: string) {
    return this.db.all('SELECT * FROM task_status_history WHERE task_id = ? ORDER BY id ASC', id).map((r) => ({ from: r.from_status, to: r.to_status, reason: r.reason, evidence: parseJson<string[]>(r.evidence, []), source: r.source, at: r.created_at }));
  }
  listTasks(projectId: string, filter: { status?: string[]; modeId?: string; unfinished?: boolean; limit?: number } = {}) {
    const where = ['t.project_id = ?', visibleTaskSql('t')];
    const params: any[] = [projectId];
    const statuses = filter.unfinished ? UNFINISHED_STATUSES : filter.status;
    if (statuses?.length) {
      where.push(`t.status IN (${statuses.map(() => '?').join(',')})`);
      params.push(...statuses);
    }
    if (filter.modeId) {
      where.push("EXISTS (SELECT 1 FROM mode_links l WHERE l.entity_type='task' AND l.entity_id=t.id AND l.mode_id=? AND l.removed=0)");
      params.push(filter.modeId);
    }
    return this.db.all(`SELECT t.id FROM tasks t WHERE ${where.join(' AND ')} ORDER BY t.updated_at DESC LIMIT ?`, ...params, filter.limit ?? 500).map((r) => this.getTask(r.id));
  }
  private setTaskStatus(id: string, status: TaskStatus, reason: string, evidence: string[], source?: SourceKind) {
    const t = this.db.get('SELECT * FROM tasks WHERE id = ?', id);
    if (!t || t.status === status) return;
    const ts = now();
    const ev = [...parseJson<string[]>(t.evidence, []), ...evidence].slice(-50);
    this.db.run('UPDATE tasks SET status = ?, evidence = ?, updated_at = ?, completed_at = ? WHERE id = ?', status, ev, ts, status === 'completed' ? ts : null, id);
    const requirementStatus: Record<string, RequirementStatus> = { identified:'requested',planned:'requested',in_progress:'in_progress',paused:'deferred',blocked:'blocked',implemented:'implemented',verified:'verified',completed:'verified',abandoned:'cancelled' };
    const next = ['verified','completed'].includes(status) && !ev.length ? 'implemented' : requirementStatus[status];
    this.db.run('UPDATE request_requirements SET status=?, evidence=?, updated_at=? WHERE task_id=? AND corrected=0', next, ev, ts, id);
    this.db.run('INSERT INTO task_status_history (task_id, from_status, to_status, reason, evidence, source, created_at) VALUES (?,?,?,?,?,?,?)', id, t.status, status, reason, evidence, source ?? this.defaultSource, ts);
    const type: WorkflowEventType = status === 'blocked' ? 'task.blocked' : status === 'completed' ? 'task.completed' : 'task.updated';
    this.emit(type, t.project_id, 'task', id, { from: t.status, to: status, reason }, source);
  }
  updateTask(
    id: string,
    patch: { title?: string; description?: string; status?: TaskStatus; phase?: string; nextAction?: string; files?: string[]; evidence?: string[]; reason?: string },
    opts: { source?: SourceKind; actor?: 'user' | 'agent' } = {},
  ) {
    const t = this.getTask(id);
    const actor = opts.actor ?? 'user';
    if (patch.status && ['verified', 'completed'].includes(patch.status) && actor === 'agent' && !(patch.evidence?.length)) {
      throw new EngineError('invalid', `Agents must supply concrete evidence (e.g. test output, commit, file diff) to mark a task "${patch.status}".`);
    }
    if (patch.status === 'completed' && actor === 'agent' && t.status !== 'verified') {
      throw new EngineError('invalid', 'Agents may only mark a task completed after it has been verified. Use status "verified" with evidence first; a user confirms completion.');
    }
    this.db.tx(() => {
      this.db.run(
        'UPDATE tasks SET title=?, description=?, phase=?, next_action=?, files=?, updated_at=? WHERE id=?',
        patch.title?.trim() || t.title, patch.description ?? t.description, patch.phase ?? t.phase, patch.nextAction ?? t.nextAction,
        patch.files ? [...new Set([...t.files, ...patch.files])] : t.files, now(), id,
      );
      if (patch.status) this.setTaskStatus(id, patch.status, patch.reason ?? `${actor} update`, patch.evidence ?? [], opts.source);
      else if (patch.evidence?.length) this.db.run('UPDATE tasks SET evidence = ? WHERE id = ?', [...t.evidence, ...patch.evidence].slice(-50), id);
      const u = this.getTask(id);
      this.index('task', id, u.projectId, u.updatedAt, u.title, `${u.description} ${u.nextAction}`);
      if (!patch.status) this.emit('task.updated', u.projectId, 'task', id, { patch: Object.keys(patch) }, opts.source);
    });
    return this.getTask(id);
  }
  unfinishedWork(projectId: string) {
    return this.listTasks(projectId, { unfinished: true }).map((t) => {
      const lastCp = this.db.get('SELECT * FROM checkpoints WHERE task_id = ? ORDER BY created_at DESC LIMIT 1', t.id);
      const origin = t.originEventId ? this.db.get('SELECT id, content, ts, session_id FROM conversation_events WHERE id = ?', t.originEventId) : null;
      const hist = this.db.get('SELECT reason FROM task_status_history WHERE task_id = ? ORDER BY id DESC LIMIT 1', t.id);
      return {
        task: t,
        modes: this.modeLinks('task', t.id),
        lastCheckpoint: lastCp ? mapCheckpoint(lastCp) : null,
        origin: origin ? { eventId: origin.id, excerpt: String(origin.content).slice(0, 400), ts: origin.ts, sessionId: origin.session_id } : null,
        lastReason: hist?.reason ?? '',
        staleDays: Math.floor((Date.now() - new Date(t.updatedAt).getTime()) / 86400000),
      };
    });
  }

  // ───────────────────────────── Relationships ─────────────────────────────
  relate(projectId: string | null, sourceType: EntityType, sourceId: string, targetType: EntityType, targetId: string, kind: RelationshipKind, confidence: number, method: AnalysisMethod, evidence: string[], status: 'accepted' | 'suggested' = 'accepted', source?: SourceKind) {
    if (sourceType === targetType && sourceId === targetId) throw new EngineError('invalid', 'Cannot relate an entity to itself');
    const ex = this.db.get('SELECT * FROM relationships WHERE source_type=? AND source_id=? AND target_type=? AND target_id=? AND kind=?', sourceType, sourceId, targetType, targetId, kind);
    if (ex) return mapRelationship(ex);
    const id = newId('rel');
    const t = now();
    this.db.run(
      'INSERT INTO relationships (id, project_id, source_type, source_id, target_type, target_id, kind, confidence, method, evidence, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
      id, projectId, sourceType, sourceId, targetType, targetId, kind, confidence, method, evidence, status, t, t,
    );
    this.emit('relationship.created', projectId, 'relationship', id, { kind, sourceType, sourceId, targetType, targetId, status }, source);
    return mapRelationship(this.db.get('SELECT * FROM relationships WHERE id = ?', id)!);
  }
  /** Link two entities (validated: both must exist and belong to the same project). */
  linkEntities(input: { sourceType: EntityType; sourceId: string; targetType: EntityType; targetId: string; kind: RelationshipKind; evidence?: string[] }, source?: SourceKind, method: AnalysisMethod = 'user') {
    const p1 = this.projectOfEntity(input.sourceType, input.sourceId);
    const p2 = this.projectOfEntity(input.targetType, input.targetId);
    if (p1 !== p2) throw new EngineError('forbidden', 'Entities belong to different projects');
    return this.relate(p1, input.sourceType, input.sourceId, input.targetType, input.targetId, input.kind, 1, method, input.evidence ?? [`linked by ${method}`], 'accepted', source);
  }
  setRelationshipStatus(id: string, status: 'accepted' | 'rejected' | 'suggested', source?: SourceKind) {
    const r = this.db.get('SELECT * FROM relationships WHERE id = ?', id);
    if (!r) throw new EngineError('not_found', `Relationship ${id} not found`);
    this.db.run('UPDATE relationships SET status = ?, updated_at = ?, method = CASE WHEN ? = \'suggested\' THEN method ELSE \'user\' END WHERE id = ?', status, now(), status, id);
    this.emit('relationship.updated', r.project_id, 'relationship', id, { status }, source);
    return mapRelationship(this.db.get('SELECT * FROM relationships WHERE id = ?', id)!);
  }
  listRelationships(projectId: string, opts: { includeRejected?: boolean; entityId?: string } = {}) {
    const rows = opts.entityId
      ? this.db.all('SELECT * FROM relationships WHERE project_id = ? AND (source_id = ? OR target_id = ?)', projectId, opts.entityId, opts.entityId)
      : this.db.all('SELECT * FROM relationships WHERE project_id = ?', projectId);
    return rows.map(mapRelationship).filter((r) => opts.includeRejected || r.status !== 'rejected');
  }

  // ───────────────────────────── Cross-session intelligence ─────────────────────────────
  /**
   * Suggest links between sessions of a project. Signals: explicit fork metadata (accepted automatically),
   * shared repository, common files, shared objectives (task similarity) and content similarity.
   * Suggestions are stored with confidence + evidence and must be accepted by the user.
   */
  suggestSessionLinks(projectId: string) {
    const sessions = this.listSessions({ projectId });
    const text = new Map<string, string>();
    const files = new Map<string, Set<string>>();
    for (const s of sessions) {
      const rows = this.db.all("SELECT content FROM conversation_events WHERE session_id = ? AND role = 'user' ORDER BY seq LIMIT 60", s.id);
      text.set(s.id, rows.map((r) => r.content).join('\n').slice(0, 20000));
      const f = new Set<string>();
      for (const t of this.db.all('SELECT t.files FROM tasks t JOIN task_sessions ts ON ts.task_id = t.id WHERE ts.session_id = ?', s.id)) for (const x of parseJson<string[]>(t.files, [])) f.add(x);
      files.set(s.id, f);
    }
    const created: ReturnType<typeof mapRelationship>[] = [];
    for (let i = 0; i < sessions.length; i++)
      for (let j = i + 1; j < sessions.length; j++) {
        const a = sessions[i];
        const b = sessions[j];
        const evidence: string[] = [];
        let score = 0;
        const sim = similarity(text.get(a.id)!, text.get(b.id)!);
        if (sim >= 0.12) {
          score += Math.min(0.5, sim * 1.5);
          evidence.push(`content similarity ${sim.toFixed(2)}`);
        }
        const fa = files.get(a.id)!;
        const common = [...files.get(b.id)!].filter((x) => fa.has(x));
        if (common.length) {
          score += Math.min(0.35, 0.15 * common.length);
          evidence.push(`common files: ${common.slice(0, 5).join(', ')}`);
        }
        const sharedTasks = this.db.get('SELECT COUNT(*) AS n FROM task_sessions x JOIN task_sessions y ON x.task_id = y.task_id WHERE x.session_id = ? AND y.session_id = ?', a.id, b.id)!.n as number;
        if (sharedTasks) {
          score += Math.min(0.4, 0.2 * sharedTasks);
          evidence.push(`${sharedTasks} shared objective(s)`);
        }
        if (score < 0.3) continue;
        const [newer, older] = a.startedAt > b.startedAt ? [a, b] : [b, a];
        const exists = this.db.get("SELECT 1 FROM relationships WHERE source_type='session' AND target_type='session' AND ((source_id=? AND target_id=?) OR (source_id=? AND target_id=?))", newer.id, older.id, older.id, newer.id);
        if (exists) continue;
        created.push(this.relate(projectId, 'session', newer.id, 'session', older.id, 'related-to', Math.round(Math.min(0.95, score) * 100) / 100, 'deterministic', evidence, 'suggested'));
      }
    return created;
  }

  // ───────────────────────────── Decisions ─────────────────────────────
  recordDecision(projectId: string, input: { title: string; rationale?: string; sessionId?: string | null; taskId?: string | null; sourceEventId?: string | null; method?: AnalysisMethod; modeIds?: string[]; branchId?: string | null }, source?: SourceKind, ts?: string) {
    this.getProject(projectId);
    if (!input.title?.trim()) throw new EngineError('invalid', 'Decision title is required');
    if (input.taskId && this.projectOfEntity('task', input.taskId) !== projectId) throw new EngineError('forbidden', 'Task belongs to a different project');
    const id = newId('dec');
    const t = ts ?? now();
    this.db.run(
      'INSERT INTO decisions (id, project_id, session_id, task_id, title, rationale, source_event_id, method, branch_id, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
      id, projectId, input.sessionId ?? null, input.taskId ?? null, input.title.trim(), input.rationale ?? '', input.sourceEventId ?? null, input.method ?? 'user', input.branchId ?? null, t,
    );
    for (const m of input.modeIds ?? []) this.linkMode(m, 'decision', id, 0.8, input.method ?? 'user', ['inherited from source prompt']);
    this.index('decision', id, projectId, t, input.title, input.rationale ?? '');
    this.emit('decision.recorded', projectId, 'decision', id, { title: input.title }, source);
    return mapDecision(this.db.get('SELECT * FROM decisions WHERE id = ?', id)!, this.modeIdsFor('decision', id));
  }
  listDecisions(projectId: string) {
    return this.db.all(`SELECT d.* FROM decisions d LEFT JOIN sessions s ON s.id=d.session_id WHERE d.project_id = ? AND (s.id IS NULL OR ${visibleSessionSql('s')}) ORDER BY d.created_at DESC`, projectId).map((r) => mapDecision(r, this.modeIdsFor('decision', r.id)));
  }

  // ───────────────────────────── Checkpoints ─────────────────────────────
  private autoCheckpoint(projectId: string, sessionId: string | null, taskId: string | null, trigger: string, title: string, sourceEventIds: string[], source: SourceKind) {
    return this.createCheckpoint(projectId, { title, sessionId, taskId, trigger, sourceEventIds, provenance: `automatic (${trigger})` }, source);
  }
  createCheckpoint(
    projectId: string,
    input: { title?: string; summary?: string; sessionId?: string | null; taskId?: string | null; trigger?: string; sourceEventIds?: string[]; decisions?: string[]; nextSteps?: string[]; provenance?: string; idempotencyKey?: string; modeIds?: string[]; branchId?: string | null },
    source?: SourceKind,
  ) {
    const project = this.getProject(projectId);
    if (input.idempotencyKey) {
      const ex = this.db.get('SELECT id FROM checkpoints WHERE project_id = ? AND idempotency_key = ?', projectId, input.idempotencyKey);
      if (ex) return this.getCheckpoint(ex.id);
    }
    if (input.taskId && this.projectOfEntity('task', input.taskId) !== projectId) throw new EngineError('forbidden', 'Task belongs to a different project');
    if (input.sessionId && this.getSession(input.sessionId).projectId !== projectId) throw new EngineError('forbidden', 'Session belongs to a different project');
    const sourceRows = (input.sourceEventIds ?? []).map((id) => this.db.get('SELECT id,session_id,seq,ts FROM conversation_events WHERE id=?', id)).filter(Boolean) as any[];
    if (sourceRows.some((e) => this.getSession(e.session_id).projectId !== projectId || (input.sessionId && e.session_id !== input.sessionId))) throw new EngineError('forbidden', 'Checkpoint evidence belongs to another scope');
    const cutoff = sourceRows.sort((a,b) => b.seq-a.seq)[0] ?? (input.sessionId ? this.db.get('SELECT id,seq,ts FROM conversation_events WHERE session_id=? AND analyzed=1 ORDER BY seq DESC LIMIT 1', input.sessionId) : null);
    const tasks = this.listTasks(projectId, { limit: 5000 }).filter((t) => (!input.sessionId || t.sessionIds.includes(input.sessionId)) && (!input.branchId || t.branchId === input.branchId) && (!input.modeIds?.length || t.modeIds.some((m) => input.modeIds!.includes(m))) && (!cutoff || !t.originEventId || Number(this.db.get('SELECT seq FROM conversation_events WHERE id=?', t.originEventId)?.seq ?? 0) <= cutoff.seq));
    const scope = input.taskId ? tasks.filter((t) => t.id === input.taskId) : tasks;
    const completed = scope.filter((t) => ['verified', 'completed'].includes(t.status)).map((t) => `${t.title} [${t.status}]`).slice(0, 30);
    const unfinished = tasks.filter((t) => UNFINISHED_STATUSES.includes(t.status)).map((t) => `${t.title} [${t.status}]`).slice(0, 30);
    const scopedDecisions = this.listDecisions(projectId).filter((d) => (!input.sessionId || d.sessionId===input.sessionId) && (!input.modeIds?.length || d.modeIds.some((m) => input.modeIds!.includes(m))) && (!cutoff || !d.sourceEventId || Number(this.db.get('SELECT seq FROM conversation_events WHERE id=?', d.sourceEventId)?.seq ?? 0)<=cutoff.seq));
    const decisions = input.decisions ?? scopedDecisions.slice(0,10).map((d) => d.title);
    const nextSteps = input.nextSteps ?? tasks.filter((t) => UNFINISHED_STATUSES.includes(t.status) && t.nextAction).map((t) => t.nextAction).slice(0, 10);
    const files = [...new Set(scope.flatMap((t) => t.files))].slice(0, 50);
    const srcEvents = input.sourceEventIds ?? [];
    let summary = input.summary ?? '';
    if (!summary && srcEvents.length) {
      const texts = srcEvents.map((e) => this.db.get('SELECT content FROM conversation_events WHERE id = ?', e)?.content).filter(Boolean) as string[];
      summary = extractiveSummary(texts, 3);
    }
    const id = newId('chk');
    const t = now();
    const active = this.getActiveMode(projectId, input.sessionId ?? undefined);
    const modeIds = input.modeIds ?? (input.taskId ? this.modeIdsFor('task', input.taskId) : active ? [active.id] : []);
    this.db.run(
      `INSERT INTO checkpoints (id, project_id, session_id, task_id, title, summary, trigger, decisions, completed, unfinished, next_steps, files, git_state, source_event_ids, provenance, idempotency_key, branch_id, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      id, projectId, input.sessionId ?? null, input.taskId ?? null, input.title?.trim() || `Checkpoint ${t.slice(0, 16).replace('T', ' ')}`, summary, input.trigger ?? 'manual',
      decisions, completed, unfinished, nextSteps, files, project.repoPath ? gitState(project.repoPath) : null, srcEvents, input.provenance ?? `manual (${source ?? this.defaultSource})`, input.idempotencyKey ?? null, input.branchId ?? null, t,
    );
    this.db.run('UPDATE checkpoints SET snapshot=? WHERE id=?', { version: 1, sessionId: input.sessionId ?? null, branchId: input.branchId ?? null, modeIds, cutoff: cutoff ? { eventId: cutoff.id, seq: cutoff.seq, ts: cutoff.ts } : null, tasks: scope, decisions: scopedDecisions, requests: this.listRequests(projectId, input.sessionId ?? undefined).filter((r) => !cutoff || Number(this.db.get('SELECT seq FROM conversation_events WHERE id=?',r.eventId)?.seq ?? 0)<=cutoff.seq) }, id);
    for (const m of modeIds) this.linkMode(m, 'checkpoint', id, 1, 'metadata', ['mode at checkpoint time']);
    this.index('checkpoint', id, projectId, t, input.title ?? 'Checkpoint', `${summary} ${unfinished.join(' ')} ${decisions.join(' ')}`);
    this.emit('checkpoint.created', projectId, 'checkpoint', id, { title: input.title, trigger: input.trigger ?? 'manual' }, source);
    return this.getCheckpoint(id);
  }
  getCheckpoint(id: string) {
    const r = this.db.get('SELECT * FROM checkpoints WHERE id = ?', id);
    if (!r) throw new EngineError('not_found', `Checkpoint ${id} not found`);
    return { ...mapCheckpoint(r, this.modeIdsFor('checkpoint', id)), branchId: r.branch_id as string | null };
  }
  listCheckpoints(projectId: string, opts: { taskId?: string; limit?: number } = {}) {
    const rows = opts.taskId
      ? this.db.all(`SELECT c.* FROM checkpoints c LEFT JOIN sessions s ON s.id=c.session_id WHERE c.project_id = ? AND c.task_id = ? AND (s.id IS NULL OR ${visibleSessionSql('s')}) ORDER BY c.created_at DESC`, projectId, opts.taskId)
      : this.db.all(`SELECT c.* FROM checkpoints c LEFT JOIN sessions s ON s.id=c.session_id WHERE c.project_id = ? AND (s.id IS NULL OR ${visibleSessionSql('s')}) ORDER BY c.created_at DESC LIMIT ?`, projectId, opts.limit ?? 500);
    return rows.map((r) => ({ ...mapCheckpoint(r, this.modeIdsFor('checkpoint', r.id)), branchId: r.branch_id as string | null }));
  }

  // ───────────────────────────── Branches ─────────────────────────────
  createBranch(projectId: string, input: { kind: BranchKind; name: string; description?: string; fromCheckpointId?: string | null; fromTaskId?: string | null; continuation?: 'native-fork' | 'context-based' | 'none'; externalThreadId?: string | null; alternativeGroup?: string | null }, source?: SourceKind) {
    this.getProject(projectId);
    if (!input.name?.trim()) throw new EngineError('invalid', 'Branch name is required');
    if (input.fromCheckpointId && this.projectOfEntity('checkpoint', input.fromCheckpointId) !== projectId) throw new EngineError('forbidden', 'Checkpoint belongs to a different project');
    if (input.fromTaskId && this.projectOfEntity('task', input.fromTaskId) !== projectId) throw new EngineError('forbidden', 'Task belongs to a different project');
    if (input.kind !== 'natural' && !input.fromCheckpointId) throw new EngineError('invalid', 'Exploratory and historical branches start from a checkpoint');
    const id = newId('brn');
    const t = now();
    this.db.run(
      'INSERT INTO branches (id, project_id, kind, name, description, from_checkpoint_id, from_task_id, status, continuation, external_thread_id, notes, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
      id, projectId, input.kind, input.name.trim(), input.description ?? '', input.fromCheckpointId ?? null, input.fromTaskId ?? null, 'open', input.continuation ?? 'none', input.externalThreadId ?? null, '', t, t,
    );
    if (input.alternativeGroup) this.db.run('UPDATE branches SET alternative_group=? WHERE id=?',input.alternativeGroup,id);
    if (input.fromCheckpointId) this.relate(projectId, 'branch', id, 'checkpoint', input.fromCheckpointId, input.kind === 'historical' ? 'derived-from' : 'explores', 1, 'metadata', [`${input.kind} branch`], 'accepted', source);
    else if (input.fromTaskId) this.relate(projectId, 'branch', id, 'task', input.fromTaskId, 'originated-from', 1, 'metadata', [`${input.kind} branch`], 'accepted', source);
    this.emit('branch.created', projectId, 'branch', id, { name: input.name, kind: input.kind }, source);
    return this.getBranch(id);
  }
  getBranch(id: string) {
    const r = this.db.get('SELECT * FROM branches WHERE id = ?', id);
    if (!r) throw new EngineError('not_found', `Branch ${id} not found`);
    return mapBranch(r);
  }
  listBranches(projectId: string) {
    return this.db.all(`SELECT b.* FROM branches b WHERE b.project_id = ? AND ${visibleBranchSql('b')} ORDER BY b.created_at DESC`, projectId).map(mapBranch);
  }
  updateBranch(id: string, patch: { name?: string; description?: string; notes?: string; status?: 'open' | 'selected' | 'archived'; continuation?: 'native-fork' | 'context-based' | 'none'; externalThreadId?: string | null }, source?: SourceKind) {
    const b = this.getBranch(id);
    this.db.run(
      'UPDATE branches SET name=?, description=?, notes=?, status=?, continuation=?, external_thread_id=?, updated_at=? WHERE id=?',
      patch.name ?? b.name, patch.description ?? b.description, patch.notes ?? b.notes, patch.status ?? b.status, patch.continuation ?? b.continuation,
      patch.externalThreadId !== undefined ? patch.externalThreadId : b.externalThreadId, now(), id,
    );
    this.emit('branch.updated', b.projectId, 'branch', id, patch as any, source);
    return this.getBranch(id);
  }
  /** Selection is non-destructive. Archiving requires an explicit alternative group and opt-in. */
  selectBranch(id: string, source?: SourceKind, archiveAlternatives = false) {
    const b = this.getBranch(id);
    this.db.tx(() => {
      const group = this.db.get('SELECT alternative_group FROM branches WHERE id=?', id)?.alternative_group;
      if (archiveAlternatives && group) this.db.run("UPDATE branches SET status='archived',updated_at=? WHERE project_id=? AND alternative_group=? AND id!=? AND status!='archived'",now(),b.projectId,group,id);
      this.db.run("UPDATE branches SET status = 'selected', updated_at = ? WHERE id = ?", now(), id);
      this.emit('branch.updated', b.projectId, 'branch', id, { status: 'selected' }, source);
    });
    return this.listBranches(b.projectId).filter((x) => x.fromCheckpointId === b.fromCheckpointId);
  }
  branchContents(id: string) {
    const b = this.getBranch(id);
    const tasks = this.db.all('SELECT id FROM tasks WHERE branch_id = ?', id).map((r) => this.getTask(r.id));
    const decisions = this.db.all('SELECT * FROM decisions WHERE branch_id = ?', id).map((r) => mapDecision(r));
    const checkpoints = this.db.all('SELECT * FROM checkpoints WHERE branch_id = ?', id).map((r) => mapCheckpoint(r));
    const sessions = this.db.all("SELECT s.id FROM sessions s WHERE s.branch_id = ?", id).map((r) => this.getSession(r.id));
    const events = sessions.flatMap((s) => this.listEvents(s.id, { limit: 50 }));
    return { branch: b, tasks, decisions, checkpoints, sessions, events };
  }
  compareBranches(ids: string[]) {
    if (ids.length < 2) throw new EngineError('invalid', 'Provide at least two branches to compare');
    const items = ids.map((i) => this.branchContents(i));
    const p = new Set(items.map((i) => i.branch.projectId));
    if (p.size > 1) throw new EngineError('forbidden', 'Branches belong to different projects');
    return items.map((i) => ({
      branch: i.branch,
      summary: {
        tasks: i.tasks.length,
        completedTasks: i.tasks.filter((t) => ['implemented', 'verified', 'completed'].includes(t.status)).length,
        decisions: i.decisions.length,
        checkpoints: i.checkpoints.length,
        events: i.events.length,
      },
      tasks: i.tasks.map((t) => ({ id: t.id, title: t.title, status: t.status })),
      decisions: i.decisions.map((d) => ({ id: d.id, title: d.title, rationale: d.rationale })),
      notes: i.branch.notes,
      latestAssistantExcerpt: i.events.filter((e) => e.role === 'assistant').slice(-1)[0]?.content.slice(0, 600) ?? null,
    }));
  }

  // ───────────────────────────── Search & history ─────────────────────────────
  search(filter: HistoryFilter) {
    const limit = Math.min(filter.limit ?? 50, 500);
    const offset = filter.offset ?? 0;
    const where: string[] = [];
    const params: any[] = [];
    if (filter.projectId) {
      where.push('project_id = ?');
      params.push(filter.projectId);
    }
    if (filter.from) {
      where.push('ts >= ?');
      params.push(toIso(filter.from));
    }
    if (filter.to) {
      where.push('ts <= ?');
      params.push(toIso(filter.to));
    }
    if (filter.nodeType) {
      where.push('entity_type = ?');
      params.push(filter.nodeType);
    }
    let rows: any[];
    if (filter.q?.trim()) {
      const q = filter.q
        .trim()
        .split(/\s+/)
        .map((w) => `"${w.replace(/"/g, '""')}"*`)
        .join(' ');
      rows = this.db.all(
        `SELECT entity_type, entity_id, project_id, ts, title, snippet(search_index, 5, '[', ']', '…', 16) AS snip, bm25(search_index) AS rank FROM search_index WHERE search_index MATCH ? ${where.length ? 'AND ' + where.join(' AND ') : ''} ORDER BY rank LIMIT ? OFFSET ?`,
        q, ...params, limit * 3, offset,
      );
    } else {
      rows = this.db.all(
        `SELECT entity_type, entity_id, project_id, ts, title, substr(body, 1, 200) AS snip FROM search_index ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY ts DESC LIMIT ? OFFSET ?`,
        ...params, limit * 3, offset,
      );
    }
    // Post-filters that need joins.
    const out: any[] = [];
    for (const r of rows) {
      if (filter.modeId && !this.db.get('SELECT 1 FROM mode_links WHERE mode_id = ? AND entity_type = ? AND entity_id = ? AND removed = 0', filter.modeId, r.entity_type, r.entity_id)) continue;
      let sessionId: string | null = null;
      let status: string | null = null;
      let role: string | null = null;
      if (r.entity_type === 'event') {
        const e = this.db.get('SELECT session_id, role FROM conversation_events WHERE id = ?', r.entity_id);
        sessionId = e?.session_id ?? null;
        role = e?.role ?? null;
      } else if (r.entity_type === 'task') {
        if (!this.db.get(`SELECT 1 FROM tasks t WHERE t.id=? AND ${visibleTaskSql('t')}`, r.entity_id)) continue;
        status = this.db.get('SELECT status FROM tasks WHERE id = ?', r.entity_id)?.status ?? null;
      } else if (r.entity_type === 'checkpoint' || r.entity_type === 'decision') {
        sessionId = this.db.get(`SELECT session_id FROM ${r.entity_type}s WHERE id = ?`, r.entity_id)?.session_id ?? null;
      }
      if (sessionId && !this.db.get(`SELECT 1 FROM sessions s WHERE s.id=? AND ${visibleSessionSql('s')}`, sessionId)) continue;
      if (filter.sessionId && sessionId !== filter.sessionId) continue;
      if (filter.status && status !== filter.status) continue;
      if (filter.taskId) {
        const ok =
          (r.entity_type === 'task' && r.entity_id === filter.taskId) ||
          (r.entity_type === 'event' && this.db.get('SELECT 1 FROM tasks WHERE id = ? AND origin_event_id = ?', filter.taskId, r.entity_id)) ||
          (['checkpoint', 'decision'].includes(r.entity_type) && this.db.get(`SELECT 1 FROM ${r.entity_type}s WHERE id = ? AND task_id = ?`, r.entity_id, filter.taskId));
        if (!ok) continue;
      }
      out.push({ entityType: r.entity_type, entityId: r.entity_id, projectId: r.project_id || null, ts: r.ts, title: r.title, snippet: r.snip, sessionId, status, role });
      if (out.length >= limit) break;
    }
    return out;
  }

  // ───────────────────────────── Integrations & prefs ─────────────────────────────
  setIntegration(kind: string, status: 'connected' | 'disconnected' | 'unavailable', detail: string, version: string | null, config?: Record<string, unknown>) {
    const prev = this.db.get('SELECT * FROM integrations WHERE kind = ?', kind);
    const cfg = config ?? parseJson(prev?.config, {});
    this.db.run(
      'INSERT INTO integrations (kind, status, detail, version, config, last_sync_at, updated_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT(kind) DO UPDATE SET status=excluded.status, detail=excluded.detail, version=excluded.version, config=excluded.config, updated_at=excluded.updated_at',
      kind, status, detail, version, cfg, prev?.last_sync_at ?? null, now(),
    );
    if (prev?.status !== status) this.emit(status === 'connected' ? 'integration.connected' : 'integration.disconnected', null, 'integration', kind, { status, detail });
  }
  getIntegration(kind: string) {
    const r = this.db.get('SELECT * FROM integrations WHERE kind = ?', kind);
    return r ? { kind: r.kind, status: r.status, detail: r.detail, version: r.version, config: parseJson<Record<string, any>>(r.config, {}), lastSyncAt: r.last_sync_at } : null;
  }
  markSynced(kind: string) {
    this.db.run('UPDATE integrations SET last_sync_at = ? WHERE kind = ?', now(), kind);
  }
  getPref<T>(key: string, fallback: T): T {
    return parseJson(this.db.get('SELECT value FROM user_preferences WHERE key = ?', key)?.value, fallback);
  }
  setPref(key: string, value: unknown) {
    this.db.run('INSERT INTO user_preferences (key, value, updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at', key, JSON.stringify(value), now());
  }

  // ───────────────────────────── Context packages ─────────────────────────────
  savePackage(projectId: string, taskId: string | null, title: string, markdown: string, data: Record<string, unknown>) {
    const id = newId('ctx');
    this.db.run('INSERT INTO context_packages (id, project_id, task_id, title, markdown, data, created_at) VALUES (?,?,?,?,?,?,?)', id, projectId, taskId, title, markdown, data, now());
    return mapPackage(this.db.get('SELECT * FROM context_packages WHERE id = ?', id)!);
  }
  listPackages(projectId: string) {
    return this.db.all('SELECT * FROM context_packages WHERE project_id = ? ORDER BY created_at DESC LIMIT 50', projectId).map(mapPackage);
  }
  noteContextRetrieved(projectId: string, detail: Record<string, unknown>, source?: SourceKind) {
    this.emit('context.retrieved', projectId, 'context', null, detail, source);
  }

  /** Project export (everything except the raw `raw` JSON blobs). */
  exportProject(projectId: string) {
    const project = this.getProject(projectId);
    const sessions = this.listSessions({ projectId, limit: 100000 });
    return {
      exportedAt: now(),
      format: 'contextgraph-export-v1',
      project,
      modes: this.listModes(projectId),
      sessions: sessions.map((s) => ({ ...s, events: this.listEvents(s.id, { limit: 100000 }) })),
      intents: this.listIntents(projectId, { limit: 100000 }),
      tasks: this.listTasks(projectId, { limit: 100000 }).map((t) => ({ ...t, history: this.taskHistory(t.id) })),
      checkpoints: this.listCheckpoints(projectId, { limit: 100000 }),
      decisions: this.listDecisions(projectId),
      branches: this.listBranches(projectId),
      relationships: this.listRelationships(projectId, { includeRejected: true }),
      contextPackages: this.listPackages(projectId),
    };
  }

  stats(projectId: string) {
    const one = (sql: string, ...p: any[]) => (this.db.get(sql, ...p)?.n as number) ?? 0;
    return {
      sessions: one(`SELECT COUNT(*) n FROM sessions s WHERE project_id = ? AND ${visibleSessionSql('s')}`, projectId),
      events: one(`SELECT COUNT(*) n FROM conversation_events e JOIN sessions s ON s.id = e.session_id WHERE s.project_id = ? AND ${visibleSessionSql('s')}`, projectId),
      modes: one("SELECT COUNT(*) n FROM modes WHERE project_id = ? AND status != 'archived'", projectId),
      tasks: one(`SELECT COUNT(*) n FROM tasks t WHERE project_id = ? AND ${visibleTaskSql('t')}`, projectId),
      unfinished: one(`SELECT COUNT(*) n FROM tasks t WHERE project_id = ? AND ${visibleTaskSql('t')} AND status IN (${UNFINISHED_STATUSES.map(() => '?').join(',')})`, projectId, ...UNFINISHED_STATUSES),
      checkpoints: one(`SELECT COUNT(*) n FROM checkpoints c LEFT JOIN sessions s ON s.id=c.session_id WHERE c.project_id = ? AND (s.id IS NULL OR ${visibleSessionSql('s')})`, projectId),
      decisions: one(`SELECT COUNT(*) n FROM decisions d LEFT JOIN sessions s ON s.id=d.session_id WHERE d.project_id = ? AND (s.id IS NULL OR ${visibleSessionSql('s')})`, projectId),
      branches: one(`SELECT COUNT(*) n FROM branches b WHERE project_id = ? AND ${visibleBranchSql('b')}`, projectId),
      suggestedLinks: one("SELECT COUNT(*) n FROM relationships WHERE project_id = ? AND status = 'suggested'", projectId),
    };
  }
}

function phaseFor(title: string): string {
  const t = title.toLowerCase();
  if (/^(plan|design|define|draft|scope|outline)/.test(t)) return 'planning';
  if (/^(research|investigate|compare|evaluate|analy[sz]e|explore|review|audit)/.test(t)) return 'discussion';
  if (/^(test|verify|validate)/.test(t)) return 'verification';
  return 'implementation';
}

export function normalizeRemote(remote: string): string {
  return remote
    .trim()
    .toLowerCase()
    .replace(/^git@([^:]+):/, 'https://$1/')
    .replace(/^ssh:\/\/git@/, 'https://')
    .replace(/^https?:\/\/[^@/]+@/, 'https://')
    .replace(/\/+$/, '')
    .replace(/\.git$/, '');
}

function gitRemote(path: string): string | null {
  try {
    return execFileSync('git', ['-C', path, 'config', '--get', 'remote.origin.url'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000 }).trim() || null;
  } catch {
    return null;
  }
}
/** Read-only Git state snapshot. ContextGraph never writes to Git. */
export function gitState(path: string): Record<string, unknown> | null {
  try {
    const run = (args: string[]) => execFileSync('git', ['-C', path, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000 }).trim();
    const branch = run(['rev-parse', '--abbrev-ref', 'HEAD']);
    const commit = run(['rev-parse', 'HEAD']);
    const dirty = run(['status', '--porcelain']).split('\n').filter(Boolean);
    return { branch, commit, dirtyFiles: dirty.length, dirtySample: dirty.slice(0, 20), capturedAt: now(), readOnly: true };
  } catch {
    return null;
  }
}
