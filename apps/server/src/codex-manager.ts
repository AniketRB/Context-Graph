// Owns everything Codex-related for the running server: detection, opt-in history import and
// incremental watching, and managed App Server threads (unified workspace).
import type { Engine } from '@contextgraph/core';
import { buildContextPackage } from '@contextgraph/core';
import type { EventTailer } from '@contextgraph/events';
import { CodexAppServer, codexCapabilities, codexHome, detectCodex, importCodexHistory, type CodexDetection, type ImportReport } from '@contextgraph/adapter-codex';
import type { IntegrationStatus } from '@contextgraph/shared';

export class CodexManager {
  private detection: CodexDetection | null = null;
  private watchTimer: NodeJS.Timeout | null = null;
  private importing = false;
  lastReport: ImportReport | null = null;
  lastImportError: string | null = null;
  appServer: CodexAppServer | null = null;
  private threadToSession = new Map<string, string>();
  private buffers = new Map<string, { sessionId: string; text: string }>();

  constructor(private engine: Engine, private tailer: EventTailer) {}

  get prefs() {
    return this.engine.getPref('codex', { historyOptIn: false, watch: false, autoCreateProjects: false, disconnected: false, projectId: null as string | null, pollMs: 5000 });
  }
  setPrefs(patch: Partial<{ historyOptIn: boolean; watch: boolean; autoCreateProjects: boolean; disconnected: boolean; projectId: string | null; pollMs: number }>) {
    const p = { ...this.prefs, ...patch };
    if (p.pollMs < 1000) p.pollMs = 1000;
    this.engine.setPref('codex', p);
    this.applyWatch();
    this.publish();
    return p;
  }

  detect(force = false) {
    if (!this.detection || force) this.detection = detectCodex(this.detection ?? undefined);
    return this.detection;
  }

  status(): IntegrationStatus {
    const d = this.detect();
    const p = this.prefs;
    const caps = codexCapabilities(d, { historyOptIn: p.historyOptIn, watching: p.watch && !p.disconnected, appServerRunning: !!this.appServer?.running });
    const status = p.disconnected ? 'disconnected' : d.binary || d.homeExists ? 'connected' : 'unavailable';
    return {
      kind: 'codex',
      status,
      detail: p.disconnected ? 'Disconnected by user. Existing data is preserved.' : d.binary ? `Codex ${d.version ?? ''} detected` : d.homeExists ? 'Codex history found but CLI not on PATH' : 'Codex not detected',
      version: d.version,
      capabilities: caps,
      lastSyncAt: this.engine.getIntegration('codex')?.lastSyncAt ?? null,
      config: { ...p, home: d.home, binary: d.binary, authenticated: d.authenticated, authDetail: d.authDetail, lastReport: this.lastReport, lastImportError: this.lastImportError, importing: this.importing, appServerRunning: !!this.appServer?.running, pendingApprovals: [...(this.appServer?.approvals.values() ?? [])] },
    };
  }

  private publish() {
    const s = this.status();
    this.engine.setIntegration('codex', s.status, s.detail, s.version, { historyOptIn: this.prefs.historyOptIn, watch: this.prefs.watch });
  }

  init() {
    this.detect(true);
    this.publish();
    this.applyWatch();
  }

  private applyWatch() {
    const p = this.prefs;
    const should = p.historyOptIn && p.watch && !p.disconnected;
    if (should && !this.watchTimer) {
      this.watchTimer = setInterval(() => void this.importNow(true).catch((error) => { this.lastImportError = String(error?.message ?? error); }), p.pollMs);
      this.watchTimer.unref?.();
    } else if (!should && this.watchTimer) {
      clearInterval(this.watchTimer);
      this.watchTimer = null;
    }
  }

  async importNow(observeLive = false) {
    const p = this.prefs;
    if (!p.historyOptIn) throw new Error('Codex history import is opt-in. Enable it in Integration settings first.');
    if (p.disconnected) throw new Error('Codex integration is disconnected. Reconnect it first.');
    if (this.importing) return this.lastReport;
    this.importing = true;
    try {
      const report = await importCodexHistory(this.engine, codexHome(), { observeLive, projectId: p.projectId, autoCreateProjects: p.autoCreateProjects, onProgress: (report) => { this.lastReport = report; } });
      this.lastImportError = null;
      this.lastReport = report;
      this.engine.markSynced('codex');
      return report;
    } finally {
      this.importing = false;
    }
  }

  disconnect() {
    this.appServer?.stop();
    this.appServer = null;
    return this.setPrefs({ disconnected: true });
  }
  reconnect() {
    this.detect(true);
    return this.setPrefs({ disconnected: false });
  }

  // ───────────── Managed sessions (unified workspace) ─────────────
  async ensureAppServer() {
    const d = this.detect();
    if (this.prefs.disconnected) throw new Error('Codex integration is disconnected.');
    if (!d.binary) throw new Error('Codex CLI not found. Install it (npm i -g @openai/codex) or set CODEX_BIN.');
    if (this.appServer?.running && this.appServer.initialized) return this.appServer;
    const as = new CodexAppServer(d.binary);
    as.on('notification', (m) => this.onNotification(m));
    as.on('approval', (a) => {
      const sessionId = this.threadToSession.get(a.params?.threadId) ?? null;
      this.tailer.emitEphemeral({ type: 'managed.approval', projectId: null, entityType: 'session', entityId: sessionId, source: 'managed', payload: { approval: a } });
    });
    as.on('exit', () => this.tailer.emitEphemeral({ type: 'integration.updated', projectId: null, entityType: 'integration', entityId: 'codex', source: 'managed', payload: { appServer: 'exited', stderr: as.stderrTail.slice(-3) } }));
    this.appServer = as;
    await as.start();
    return as;
  }

  /** Validate App Server connectivity (initialize + thread/start without sending a prompt). */
  async validateAppServer(cwd?: string) {
    const d = this.detect();
    try {
      const as = await this.ensureAppServer();
      const t = await as.startThread(cwd ? { cwd } : {});
      const detail = `initialize OK; thread/start OK (thread ${t?.thread?.id ?? '?'}) at ${new Date().toISOString()}`;
      d.appServerValidated = { ok: true, at: new Date().toISOString(), detail };
      this.publish();
      return { ok: true, detail, initialize: as.initResult, thread: t?.thread ? { id: t.thread.id } : null };
    } catch (e: any) {
      const detail = `${e?.message ?? e}${this.appServer?.stderrTail.length ? ' — stderr: ' + this.appServer.stderrTail.slice(-2).join(' ').slice(0, 400) : ''}`;
      d.appServerValidated = { ok: false, at: new Date().toISOString(), detail };
      this.publish();
      return { ok: false, detail };
    }
  }

  private onNotification(m: { method: string; params: any }) {
    const p = m.params ?? {};
    const sessionId = this.threadToSession.get(p.threadId);
    if (!sessionId) return;
    const projectId = this.engine.getSession(sessionId).projectId;
    if (m.method === 'item/agentMessage/delta') {
      const key = `${p.threadId}|${p.itemId}`;
      const b = this.buffers.get(key) ?? { sessionId, text: '' };
      b.text += p.delta ?? '';
      this.buffers.set(key, b);
      this.tailer.emitEphemeral({ type: 'managed.delta', projectId, entityType: 'session', entityId: sessionId, source: 'live', payload: { itemId: p.itemId, delta: p.delta, turnId: p.turnId } });
    } else if (m.method === 'item/completed' && p.item?.type === 'agentMessage') {
      const key = `${p.threadId}|${p.item.id}`;
      this.buffers.delete(key);
      void this.recordAssistant(sessionId, p.item.text ?? '', p.item.id);
    } else if (m.method === 'turn/completed') {
      for (const [key, b] of this.buffers) if (key.startsWith(p.threadId + '|') && b.text) void this.recordAssistant(sessionId, b.text, key);
      for (const key of [...this.buffers.keys()]) if (key.startsWith(p.threadId + '|')) this.buffers.delete(key);
      this.tailer.emitEphemeral({ type: 'managed.delta', projectId, entityType: 'session', entityId: sessionId, source: 'live', payload: { turnCompleted: true, turnId: p.turn?.id, status: p.turn?.status } });
    } else if (m.method === 'item/started' || m.method === 'turn/started') {
      this.tailer.emitEphemeral({ type: 'managed.delta', projectId, entityType: 'session', entityId: sessionId, source: 'live', payload: { activity: m.method, itemType: p.item?.type ?? null } });
    }
  }

  private async recordAssistant(sessionId: string, text: string, key: string) {
    if (!text.trim()) return;
    const ev = this.engine.addEvent(sessionId, { role: 'assistant', content: text, source: 'managed', kind: 'agentMessage', dedupeKey: `managed|${key}` });
    if (ev) await this.engine.analyzeEvent(ev.id);
  }

  async createThread(projectId: string, opts: { branchId?: string | null; forkFromSessionId?: string | null; title?: string } = {}) {
    const project = this.engine.getProject(projectId);
    const as = await this.ensureAppServer();
    let res: any;
    let continuation: 'native-fork' | 'none' = 'none';
    if (opts.forkFromSessionId) {
      const parent = this.engine.getSession(opts.forkFromSessionId);
      if (!parent.externalId) throw new Error('Parent session has no Codex thread id');
      res = await as.forkThread(parent.externalId);
      continuation = 'native-fork';
    } else res = await as.startThread(project.repoPath ? { cwd: project.repoPath } : {});
    const threadId = res?.thread?.id;
    if (!threadId) throw new Error('App Server did not return a thread id');
    const parentExt = opts.forkFromSessionId ? this.engine.getSession(opts.forkFromSessionId).externalId : null;
    const { session } = this.engine.upsertSession({ agent: 'codex', externalId: threadId, projectId, title: opts.title ?? 'Managed Codex thread', cwd: project.repoPath, sourceKind: 'managed', forkedFromExternalId: parentExt, branchId: opts.branchId ?? null, metadata: { managed: true } });
    this.threadToSession.set(threadId, session.id);
    if (opts.branchId) this.engine.updateBranch(opts.branchId, { continuation: continuation === 'native-fork' ? 'native-fork' : 'context-based', externalThreadId: threadId });
    return session;
  }

  async resumeThread(sessionId: string) {
    const s = this.engine.getSession(sessionId);
    if (s.agent !== 'codex' || !s.externalId) throw new Error('Not a Codex session');
    const as = await this.ensureAppServer();
    await as.resumeThread(s.externalId);
    this.threadToSession.set(s.externalId, s.id);
    return s;
  }

  async submitPrompt(sessionId: string, text: string, opts: { contextMarkdown?: string } = {}) {
    const s = this.engine.getSession(sessionId);
    if (!s.externalId) throw new Error('Session has no Codex thread');
    const as = await this.ensureAppServer();
    if (!this.threadToSession.has(s.externalId)) await this.resumeThread(sessionId);
    const full = opts.contextMarkdown ? `${opts.contextMarkdown}\n\n---\n\n${text}` : text;
    const ev = this.engine.addEvent(sessionId, { role: 'user', content: text, source: 'managed', kind: opts.contextMarkdown ? 'prompt+context' : 'prompt' });
    if (ev) await this.engine.analyzeEvent(ev.id);
    const res = await as.startTurn(s.externalId, full);
    return { turnId: res?.turn?.id ?? null, eventId: ev?.id ?? null };
  }

  async deliverMode(sessionId: string, modeId: string) {
    const session = this.engine.getSession(sessionId);
    const mode = this.engine.getMode(modeId);
    if (!session.projectId || mode.projectId !== session.projectId) throw new Error('Mode does not belong to this conversation project');
    const key = `mode_delivery:${sessionId}`;
    this.engine.setPref(key, { status: 'pending', modeId, at: new Date().toISOString() });
    try {
      const context = buildContextPackage(this.engine, session.projectId, { sessionId, modeId });
      const result = await this.submitPrompt(sessionId, `Focus on the ${mode.name} workstream. ${mode.description}\nPreserve other workstreams and their unfinished commitments. Continue only work relevant to this mode; report dependencies explicitly.`, { contextMarkdown: context.markdown });
      const delivery = { status: 'submitted', modeId, turnId: result.turnId, at: new Date().toISOString(), detail: 'Codex accepted a turn. This does not prove the agent followed the mode instructions.' };
      this.engine.setPref(key, delivery);
      return delivery;
    } catch (error: any) {
      this.engine.setPref(key, { status: 'failed', modeId, at: new Date().toISOString(), detail: String(error.message ?? error) });
      throw error;
    }
  }

  contextFor(projectId: string, taskId?: string, sessionId?: string) {
    return buildContextPackage(this.engine, projectId, { taskId, sessionId });
  }

  stop() {
    if (this.watchTimer) clearInterval(this.watchTimer);
    this.appServer?.stop();
  }
}
