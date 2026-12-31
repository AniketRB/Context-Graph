import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { GRAPH_VIEWS, TASK_STATUSES, type GraphNode, type GraphPayload, type GraphView, type WorkflowEvent } from '@contextgraph/shared';
import { api, fmt, qs, useAsync, useLive } from './api';
import { GraphCanvas } from './Graph';
import { DetailPanel } from './Panel';
import { BranchesPage, CheckpointsPage, ContextPage, HelpPage, HistoryPage, IntegrationsPage, ModesPage, ProjectsPage, SessionsPage, SettingsPage, UnfinishedPage } from './pages';
import { Empty, ErrorBox, Quote, STATUS_ICON, copy } from './ui';
import { GuidedTour, RequestsPage } from './Workflow';

type Page = 'requests' | 'graph' | 'unfinished' | 'sessions' | 'modes' | 'checkpoints' | 'branches' | 'history' | 'context' | 'integrations' | 'settings' | 'help' | 'projects';

const NAV: { id: Page; label: string; icon: string }[] = [
  { id: 'requests', label: 'Requests & outcomes', icon: '☷' },
  { id: 'graph', label: 'Graph', icon: '◈' },
  { id: 'unfinished', label: 'Unfinished work', icon: '⏸' },
  { id: 'sessions', label: 'Sessions', icon: '◷' },
  { id: 'modes', label: 'Modes', icon: '◐' },
  { id: 'checkpoints', label: 'Checkpoints', icon: '⚑' },
  { id: 'branches', label: 'Branches', icon: '⑂' },
  { id: 'history', label: 'History & search', icon: '⌕' },
  { id: 'context', label: 'Context package', icon: '❐' },
];

const LS = {
  get: (k: string, d: string) => {
    try {
      return localStorage.getItem(k) ?? d;
    } catch {
      return d;
    }
  },
  set: (k: string, v: string) => {
    try {
      localStorage.setItem(k, v);
    } catch {}
  },
};

export default function App() {
  const [theme, setTheme] = useState(LS.get('cg.theme', 'system'));
  useEffect(() => {
    const dark = theme === 'dark' || (theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    LS.set('cg.theme', theme);
  }, [theme]);

  const [version, setVersion] = useState(0);
  const bump = useCallback(() => setVersion((v) => v + 1), []);
  const projects = useAsync(() => api<any[]>('/api/projects'), [version]);
  const [onboardingInProgress, setOnboardingInProgress] = useState(false);
  useEffect(() => { if (projects.data && !projects.data.length) setOnboardingInProgress(true); }, [projects.data]);
  const [projectId, setProjectId] = useState<string | null>(LS.get('cg.project', '') || null);
  const [page, setPage] = useState<Page>('requests');
  const [guideOpen, setGuideOpen] = useState(LS.get('cg.guide.v02', '') !== 'done');
  const [navOpen, setNavOpen] = useState(false);
  const closeGuide = () => { LS.set('cg.guide.v02', 'done'); setGuideOpen(false); };
  useEffect(() => { setNavOpen(false); }, [page]);
  const [graphSessionId, setGraphSessionId] = useState('');
  const [sel, setSel] = useState<{ type: string; id: string } | null>(null);
  const [ctxReq, setCtxReq] = useState<any>(null);
  const [chat, setChat] = useState(false);
  const [lastLive, setLastLive] = useState<WorkflowEvent | null>(null);
  const streamBus = useRef<((e: WorkflowEvent) => void) | null>(null);

  useEffect(() => {
    if (!projects.data) return;
    if (projectId && projects.data.some((p) => p.id === projectId)) return;
    const first = projects.data.find((p) => !p.isDemo) ?? projects.data[0];
    setGraphSessionId('');
    setProjectId(first?.id ?? null);
  }, [projects.data, projectId]);
  useEffect(() => {
    if (projectId) LS.set('cg.project', projectId);
  }, [projectId]);

  // Live updates: any persisted workflow event refreshes data (debounced).
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const live = useLive(projectId, (e) => {
    setLastLive(e);
    streamBus.current?.(e);
    if (e.id === 0) return; // ephemeral streaming deltas do not trigger refetches
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(bump, 250);
  });

  const modes = useAsync(() => (projectId ? api<any>(`/api/projects/${projectId}/modes`) : Promise.resolve(null)), [projectId, version]);
  const integ = useAsync(() => api<any>('/api/integrations/codex'), [version]);
  const project = projects.data?.find((p) => p.id === projectId) ?? null;
  const activeMode = modes.data?.modes.find((m: any) => m.isActive);
  const modeList = modes.data?.modes ?? [];

  const select = useCallback((type: string, id: string) => {
    setSel({ type, id });
    setPage((p) => (p === 'graph' ? p : p));
  }, []);
  const openContext = (o: any) => {
    setCtxReq(o);
    setPage('context');
  };
  const goto = (p: string) => setPage(p as Page);

  if (projects.error) return <ErrorBox error={projects.error} onRetry={projects.reload} />;
  if (projects.loading && !projects.data) return <div className="p-6 text-muted">Loading…</div>;
  if (!projects.data?.length || onboardingInProgress) return <Onboarding done={(id) => { setOnboardingInProgress(false); setProjectId(id); setGraphSessionId(''); bump(); }} theme={theme} setTheme={setTheme} />;

  if (!projectId || !projects.data.some((p) => p.id === projectId)) return <div className="p-6 text-muted">Loading…</div>;
  const changeProject = (id: string) => { setProjectId(id); setGraphSessionId(''); setSel(null); };
  const pageProps = { projectId: projectId!, version, refresh: bump, select, openContext, goto, openSessionGraph: (id: string, sessionProjectId: string) => { changeProject(sessionProjectId); setGraphSessionId(id); setPage('graph'); } };
  const showPanel = !!sel && !['integrations', 'settings', 'help', 'projects'].includes(page);

  return (
    <><div className="h-full flex flex-col app-shell" inert={guideOpen}>
      <a href="#workspace-main" className="skip-link">Skip to workspace</a>
      <header className="app-header flex items-center gap-3 px-3 py-1.5 border-b border-line bg-panel flex-wrap">
        <button className="btn mobile-menu" aria-label="Toggle navigation" aria-expanded={navOpen} onClick={() => setNavOpen(!navOpen)}>☰</button>
        <b className="app-brand"><span aria-hidden>◈</span> ContextGraph</b>
        <select className="inp max-w-60" aria-label="Project" value={projectId ?? ''} onChange={(e) => changeProject(e.target.value)}>
          {projects.data.map((p) => <option key={p.id} value={p.id}>{p.isDemo ? '[DEMO] ' : ''}{p.name}</option>)}
        </select>
        {project?.isDemo && <span className="chip text-warn" title="Sample data, isolated from real projects">DEMO DATA</span>}
        <span className="chip project-mode-indicator" title="Project default mode. Individual conversations have their own workstream focus.">◐ {activeMode ? activeMode.name : 'Automatic modes'}</span>
        <button className="chip cursor-pointer" onClick={() => setPage('integrations')} title="Open integration settings">
          Codex: {integ.data ? (integ.data.status === 'connected' ? '● detected' : integ.data.status === 'disconnected' ? '○ disconnected' : '⛔ unavailable') : '…'}
        </button>
        <span className={`chip ${live === 'live' ? 'text-good' : 'text-warn'}`} title="Connection to the local ContextGraph server's live event stream">{live === 'live' ? '● live updates' : live === 'connecting' ? '… connecting' : '⚠ reconnecting'}</span>
        {lastLive && lastLive.id !== 0 && <span className="text-[11px] text-muted hidden xl:inline" aria-live="polite">last: {lastLive.type}{lastLive.source !== 'user' ? ` (${lastLive.source})` : ''}</span>}
        <div className="header-actions ml-auto flex gap-1">
          <button className="btn" onClick={() => setChat(!chat)} aria-pressed={chat}>💬 Managed chat</button>
          <button className="btn" onClick={() => setPage('integrations')}>Integrations</button>
          <button className="btn" onClick={() => setPage('settings')}>Settings</button>
          <button className="btn" onClick={() => setPage('help')}>Help</button>
        </div>
      </header>
      <div className="flex-1 flex min-h-0">
        <nav className={`app-navigation w-48 shrink-0 border-r border-line bg-panel p-2 overflow-auto ${navOpen ? 'is-open' : ''}`} aria-label="Main" onClick={(e) => { if ((e.target as Element).closest('button')) setNavOpen(false); }}>
          <button className={`w-full text-left px-2 py-1 rounded ${page === 'projects' ? 'bg-panel2 font-semibold' : 'hover:bg-panel2'}`} onClick={() => setPage('projects')}>▤ Projects</button>
          <div className="h-1" />
          {NAV.map((n) => (
            <button key={n.id} className={`w-full text-left px-2 py-1 rounded flex gap-2 items-center ${page === n.id ? 'bg-panel2 font-semibold' : 'hover:bg-panel2'}`} aria-current={page === n.id ? 'page' : undefined} onClick={() => setPage(n.id)}>
              <span aria-hidden>{n.icon}</span>{n.label}
              {n.id === 'unfinished' && project?.stats.unfinished > 0 && <span className="chip ml-auto">{project.stats.unfinished}</span>}
            </button>
          ))}
          <div className="mt-3 text-[10px] uppercase tracking-wide text-muted px-2">Modes</div>
          {modeList.filter((m: any) => m.status !== 'archived').map((m: any) => (
            <button key={m.id} className="w-full text-left px-2 py-0.5 rounded hover:bg-panel2 flex items-center gap-1" onClick={() => { setSel({ type: 'mode', id: m.id }); setPage('graph'); }}>
              <span style={{ color: m.color }} aria-hidden>◐</span><span className="truncate">{m.name}</span>{m.isActive && <span className="text-accent" title="active">●</span>}<span className="ml-auto text-muted">{m.counts.tasks}</span>
            </button>
          ))}
          {!modeList.length && <div className="px-2 text-muted text-[12px]">None yet</div>}
        </nav>
        <main id="workspace-main" tabIndex={-1} className="flex-1 min-w-0 overflow-auto relative">
          {page === 'requests' && <RequestsPage {...pageProps} modes={modeList} replayGuide={() => setGuideOpen(true)} />}
          {page === 'graph' && <GraphPage {...pageProps} modes={modeList} sel={sel} sessionId={graphSessionId} setSessionId={setGraphSessionId} />}
          {page === 'unfinished' && <UnfinishedPage {...pageProps} />}
          {page === 'sessions' && <SessionsPage {...pageProps} />}
          {page === 'modes' && <ModesPage {...pageProps} />}
          {page === 'checkpoints' && <CheckpointsPage {...pageProps} />}
          {page === 'branches' && <BranchesPage {...pageProps} />}
          {page === 'history' && <HistoryPage {...pageProps} modes={modeList} />}
          {page === 'context' && <ContextPage {...pageProps} request={ctxReq} managedSessions={() => setChat(true)} />}
          {page === 'integrations' && <IntegrationsPage projectId={projectId} version={version} refresh={bump} />}
          {page === 'settings' && <SettingsPage projectId={projectId} theme={theme} setTheme={setTheme} refresh={bump} />}
          {page === 'help' && <HelpPage replayGuide={() => setGuideOpen(true)} />}
          {page === 'projects' && <ProjectsPage projects={projects.data} current={projectId} pick={(id) => { changeProject(id); setPage('requests'); }} refresh={bump} />}
        </main>
        {showPanel && (
          <aside className="selection-details w-[380px] shrink-0 border-l border-line bg-panel overflow-auto" aria-label="Selection details">
            <div className="flex justify-end p-1"><button className="btn" aria-label="Close details" onClick={() => setSel(null)}>✕</button></div>
            <DetailPanel type={sel!.type} id={sel!.id} ctx={{ projectId: projectId!, modes: modeList, refresh: bump, openContext, select, goto }} key={sel!.type + sel!.id + version} />
          </aside>
        )}
        {chat && <ManagedChat projectId={projectId!} version={version} integ={integ.data} bus={streamBus} close={() => setChat(false)} refresh={bump} />}
      </div>
    </div>{guideOpen && <GuidedTour close={closeGuide} />}</>
  );
}

// ───────────────────────────── Graph page ─────────────────────────────
function GraphPage(p: { projectId: string; version: number; modes: any[]; sel: { type: string; id: string } | null; select: (t: string, id: string) => void; goto: (p: string) => void; refresh: () => void; sessionId: string; setSessionId: (id: string) => void }) {
  const [view, setView] = useState<GraphView>('project');
  const [depth, setDepth] = useState(3);
  const [modeId, setModeId] = useState('');
  const [statuses, setStatuses] = useState<string[]>([]);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [search, setSearch] = useState('');
  const [focus, setFocus] = useState(false);
  const [showRel, setShowRel] = useState(true);
  const [suggested, setSuggested] = useState(true);
  const [collapsed, setCollapsed] = useState<string[]>([]);
  const sessions = useAsync(() => api<any[]>(`/api/sessions${qs({ projectId: p.projectId })}`), [p.projectId, p.version]);
  const selectedSessionId = sessions.data?.some((session) => session.id === p.sessionId) ? p.sessionId : '';
  const params = { view, depth, modeId, sessionId: selectedSessionId, status: statuses, from: from ? new Date(from).toISOString() : '', to: to ? new Date(to + 'T23:59:59').toISOString() : '', suggested: suggested ? '' : '0', collapsed };
  const { data, error, loading, reload } = useAsync(() => api<GraphPayload>(`/api/projects/${p.projectId}/graph${qs(params)}`), [p.projectId, p.version, JSON.stringify(params)]);
  const selNode = data?.nodes.find((n) => n.entityId === p.sel?.id);
  const VIEW_LABEL: Record<GraphView, string> = { project: 'Project', mode: 'By mode', session: 'Sessions', timeline: 'Timeline', unfinished: 'Unfinished' };
  return (
    <div className="h-full flex flex-col">
      <div className="flex gap-2 items-center px-2 py-1 border-b border-line bg-panel flex-wrap" role="toolbar" aria-label="Graph controls">
        <div role="tablist" aria-label="View" className="flex">
          {GRAPH_VIEWS.map((v) => <button key={v} role="tab" aria-selected={view === v} className={`btn rounded-none first:rounded-l-md last:rounded-r-md ${view === v ? 'btn-primary' : ''}`} onClick={() => setView(v)}>{VIEW_LABEL[v]}</button>)}
        </div>
        <label className="flex items-center gap-1" title="1 = modes · 2 = + tasks · 3 = + checkpoints/decisions/branches · 4 = + originating prompts">Depth <input type="range" min={1} max={4} value={depth} onChange={(e) => setDepth(+e.target.value)} aria-label="Depth" /><b>{depth}</b></label>
        <select className="inp" aria-label="Filter by mode" value={modeId} onChange={(e) => setModeId(e.target.value)}><option value="">all modes</option>{p.modes.filter((m) => m.status !== 'archived').map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select>
        <select className="inp max-w-xs" aria-label="Filter by session" value={selectedSessionId} onChange={(e) => p.setSessionId(e.target.value)}><option value="">all sessions</option>{sessions.data?.map((s) => <option key={s.id} value={s.id}>{s.agent} · {s.title || s.externalId || s.id}</option>)}</select>
        <details className="relative">
          <summary className="btn cursor-pointer list-none">Status{statuses.length ? ` (${statuses.length})` : ''} ▾</summary>
          <div className="absolute z-20 card p-2 grid gap-1 mt-1 w-44">
            {TASK_STATUSES.map((s) => <label key={s} className="flex gap-1"><input type="checkbox" checked={statuses.includes(s)} onChange={(e) => setStatuses(e.target.checked ? [...statuses, s] : statuses.filter((x) => x !== s))} />{STATUS_ICON[s]} {s.replace('_', ' ')}</label>)}
            {statuses.length > 0 && <button className="btn" onClick={() => setStatuses([])}>Clear</button>}
          </div>
        </details>
        <input className="inp w-40" type="search" aria-label="Search graph" placeholder="Search nodes…" value={search} onChange={(e) => setSearch(e.target.value)} />
        <details className="relative graph-display-options"><summary className="btn cursor-pointer list-none">Display & dates ▾</summary><div className="absolute right-0 z-20 card p-3 grid gap-3 mt-1 w-60"><label className="grid gap-1">From <input className="inp" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label><label className="grid gap-1">To <input className="inp" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label><label className="flex gap-2"><input type="checkbox" checked={focus} onChange={(e) => setFocus(e.target.checked)} disabled={!p.sel} />Focus selection</label><label className="flex gap-2"><input type="checkbox" checked={showRel} onChange={(e) => setShowRel(e.target.checked)} />Relationships</label><label className="flex gap-2"><input type="checkbox" checked={suggested} onChange={(e) => setSuggested(e.target.checked)} />Suggested links</label></div></details>
        {selNode?.type === 'mode' && <button className="btn" onClick={() => setCollapsed(collapsed.includes(selNode.entityId) ? collapsed.filter((x) => x !== selNode.entityId) : [...collapsed, selNode.entityId])}>{collapsed.includes(selNode.entityId) ? 'Expand' : 'Collapse'} “{selNode.label}”</button>}
        {collapsed.length > 0 && <button className="btn" onClick={() => setCollapsed([])}>Expand all</button>}
      </div>
      <div className="flex-1 min-h-0 relative" data-testid="graph-canvas">
        {error && <ErrorBox error={error} onRetry={reload} />}
        {data && data.nodes.length <= 1 && !loading && (
          <div className="absolute inset-0 z-10 flex items-center justify-center pointer-events-none">
            <div className="pointer-events-auto card"><Empty title="Nothing to show yet" hint={view === 'unfinished' ? 'No unfinished work matches the current filters.' : 'Import Codex history, connect the MCP server, create a mode or task manually — or load the labelled demo project to explore.'}>
              <button className="btn btn-primary" onClick={() => p.goto('integrations')}>Open Integrations</button>
              <button className="btn" onClick={async () => { await api('/api/demo', { body: {} }); p.refresh(); }}>Load demo data</button>
            </Empty></div>
          </div>
        )}
        {data?.truncated && <div className="absolute top-1 left-1/2 -translate-x-1/2 z-10 chip text-warn">Showing first 600 nodes — narrow with filters</div>}
        {data && <GraphCanvas graph={data} view={view} selectedId={selNode?.id ?? null} onSelect={(n) => n && p.select(n.type, n.entityId)} search={search} focus={focus} showRel={showRel} />}
        <Legend />
      </div>
    </div>
  );
}

function Legend() {
  return (
    <details className="absolute bottom-2 left-2 z-10 card p-2 text-[11px]" aria-label="Legend">
      <summary className="cursor-pointer font-semibold">Legend</summary>
      <div className="grid grid-cols-2 gap-x-4 gap-y-0.5 mt-1">
        {[['◈', 'project'], ['◐', 'mode (round)'], ['☐', 'task'], ['⚑', 'checkpoint'], ['✦', 'decision'], ['⑂', 'branch (dashed)'], ['❝', 'prompt'], ['◷', 'session']].map(([i, l]) => <span key={l}>{i} {l}</span>)}
      </div>
      <div className="mt-1 text-muted">Solid grey = structure · blue = semantic relationship · dashed/animated = suggested (needs your accept/reject). Left stripe colour = mode. Status icons: ○ identified ◔ planned ◑ in progress ❚❚ paused ⛔ blocked ◕ implemented ✔ verified ✔✔ completed ✕ abandoned.</div>
    </details>
  );
}

// ───────────────────────────── Onboarding ─────────────────────────────
function Onboarding({ done, theme, setTheme }: { done: (id: string) => void; theme: string; setTheme: (t: string) => void }) {
  const [step, setStep] = useState(0);
  const [name, setName] = useState('');
  const [repo, setRepo] = useState('');
  const [err, setErr] = useState('');
  const [projectId, setProjectId] = useState<string | null>(null);
  const integ = useAsync(() => api<any>('/api/integrations/codex'), [step]);
  const mcp = useAsync(() => api<any>('/api/integrations/mcp'), [step]);
  const steps = ['Welcome', 'Project', 'Codex', 'MCP', 'Import', 'Finish'];
  const c = integ.data?.config;
  const run = async (fn: () => Promise<any>) => {
    try {
      setErr('');
      await fn();
    } catch (e: any) {
      setErr(e.message);
    }
  };
  return (
    <div className="h-full overflow-auto flex items-start justify-center p-6">
      <div className="card p-6 max-w-2xl w-full" data-testid="onboarding">
        <div className="flex gap-1 text-[11px] text-muted mb-3">{steps.map((s, i) => <span key={s} className={i === step ? 'font-bold text-fg' : ''}>{i + 1}. {s}{i < steps.length - 1 ? ' ›' : ''}</span>)}</div>
        {step === 0 && (
          <>
            <h1 className="text-2xl font-bold">◈ ContextGraph</h1>
            <p className="mt-2"><i>The conversation is linear, but the work itself is not.</i></p>
            <p className="mt-2 text-muted">ContextGraph turns your AI conversations into a map of workstreams — UI, backend, debugging, planning — with the objectives you left unfinished, the decisions you made, checkpoints you can return to, and alternatives you can compare. Everything stays on this machine: no account, no telemetry, no cloud upload.</p>
            <div className="mt-4 flex gap-2"><button className="btn btn-primary" onClick={() => setStep(1)}>Get started</button>
              <button className="btn" onClick={() => run(async () => { const r = await api('/api/demo', { body: {} }); done(r.project.id); })}>Explore labelled demo data instead</button>
              <select className="inp ml-auto" aria-label="Theme" value={theme} onChange={(e) => setTheme(e.target.value)}><option value="system">System</option><option value="light">Light</option><option value="dark">Dark</option></select></div>
          </>
        )}
        {step === 1 && (
          <>
            <h2 className="text-lg font-semibold">Create your first project</h2>
            <p className="text-muted my-2">A project is usually one repository. Sessions join it by repository path or Git remote — never by similar names.</p>
            <div className="grid gap-2"><input className="inp" aria-label="Project name" placeholder="Project name" value={name} onChange={(e) => setName(e.target.value)} />
              <input className="inp" aria-label="Repository path" placeholder="Absolute path of your local repository (optional)" value={repo} onChange={(e) => setRepo(e.target.value)} /></div>
            {err && <div role="alert" className="text-bad mt-2">{err}</div>}
            <div className="mt-4 flex gap-2"><button className="btn" onClick={() => setStep(0)}>Back</button>
              <button className="btn btn-primary" disabled={!name.trim()} onClick={() => run(async () => { const pr = await api('/api/projects', { body: { name, repoPath: repo || null } }); setProjectId(pr.id); setStep(2); })}>Create project</button></div>
          </>
        )}
        {step === 2 && (
          <>
            <h2 className="text-lg font-semibold">Detect Codex</h2>
            {integ.data && (
              <div className="grid gap-1 my-2">
                {integ.data.capabilities.slice(0, 2).map((k: any) => <div key={k.key} className="card p-2"><b>{k.state === 'supported' ? '✔' : k.state === 'opt-in' ? '◌' : '⛔'} {k.label}</b><div className="text-[12px] text-muted">{k.detail}</div></div>)}
                {c && !c.binary && <div className="text-warn">Codex CLI was not found. You can skip this: you can still create modes and tasks manually and use the MCP server with another agent.</div>}
              </div>
            )}
            <div className="mt-4 flex gap-2"><button className="btn" onClick={() => setStep(1)}>Back</button><button className="btn" onClick={() => run(() => api('/api/integrations/codex/detect', { body: {} }).then(() => integ.reload()))}>Re-detect</button><button className="btn btn-primary" onClick={() => setStep(3)}>Next</button></div>
          </>
        )}
        {step === 3 && (
          <>
            <h2 className="text-lg font-semibold">Connect the MCP server (optional)</h2>
            <p className="text-muted my-2">Lets Codex read your context and record decisions and tasks into ContextGraph. Run this in a terminal (or click register — it modifies your global Codex config, so it only runs on your click):</p>
            <pre className="bg-panel2 p-2 rounded text-[12px] whitespace-pre-wrap break-all">{mcp.data?.command}</pre>
            {err && <div role="alert" className="text-bad mt-1">{err}</div>}
            <div className="mt-4 flex gap-2"><button className="btn" onClick={() => setStep(2)}>Back</button>
              <button className="btn" onClick={() => copy(mcp.data.command)}>Copy command</button>
              <button className="btn" disabled={!c?.binary} title={!c?.binary ? 'Codex CLI not found' : ''} onClick={() => confirm('This changes your global Codex configuration. Continue?') && run(() => api('/api/integrations/mcp/register', { body: {} }).then(() => mcp.reload()))}>Register with Codex</button>
              <button className="btn btn-primary" onClick={() => setStep(4)}>{'Next / skip'}</button></div>
          </>
        )}
        {step === 4 && (
          <>
            <h2 className="text-lg font-semibold">Import Codex history (optional)</h2>
            <p className="text-muted my-2">Read-only. ContextGraph reads Codex's local session files and never modifies them. Sessions are added to your project only when the repository path or remote matches — otherwise they stay unassigned until you choose.</p>
            <label className="flex gap-2 items-center"><input type="checkbox" checked={!!c?.historyOptIn} disabled={!integ.data} onChange={(e) => run(() => api('/api/integrations/codex/settings', { method: 'PATCH', body: { historyOptIn: e.target.checked, projectId: e.target.checked ? undefined : null } }).then(() => integ.reload()))} /> Allow reading <code>{c?.home}/sessions</code></label>
            {c?.historyOptIn && <div className="mt-2 flex gap-2 items-center"><button className="btn" onClick={() => run(async () => { await api('/api/integrations/codex/import', { body: {} }); integ.reload(); })}>Import now</button>{c.lastReport && <span className="text-muted text-[12px]">{c.lastReport.sessionsCreated} sessions, {c.lastReport.eventsAdded} events{c.lastReport.unassignedSessions ? `, ${c.lastReport.unassignedSessions} unassigned` : ''}</span>}</div>}
            {err && <div role="alert" className="text-bad mt-1">{err}</div>}
            <div className="mt-4 flex gap-2"><button className="btn" onClick={() => setStep(3)}>Back</button><button className="btn btn-primary" onClick={() => setStep(5)}>Next / skip</button></div>
          </>
        )}
        {step === 5 && (
          <>
            <h2 className="text-lg font-semibold">All set</h2>
            <p className="text-muted my-2">Your workspace starts with requested outcomes and unfinished work. A short interactive guide explains modes, evidence and how to continue.</p>
            <button className="btn btn-primary" onClick={() => done(projectId!)}>Open the workspace</button>
          </>
        )}
      </div>
    </div>
  );
}

// ───────────────────────────── Managed chat (unified workspace) ─────────────────────────────
function ManagedChat({ projectId, version, integ, bus, close, refresh }: { projectId: string; version: number; integ: any; bus: React.MutableRefObject<((e: WorkflowEvent) => void) | null>; close: () => void; refresh: () => void }) {
  const sessions = useAsync(() => api<any[]>(`/api/sessions${qs({ projectId })}`), [projectId, version]);
  const [sid, setSid] = useState('');
  const [events, setEvents] = useState<any[]>([]);
  const [stream, setStream] = useState<Record<string, string>>({});
  const [approvals, setApprovals] = useState<any[]>([]);
  const [text, setText] = useState('');
  const [attach, setAttach] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const cap = (k: string) => integ?.capabilities?.find((c: any) => c.key === k);
  const create = cap('thread_create');
  const canCreate = create && create.state !== 'unavailable' && integ?.status === 'connected';
  const managed = sessions.data?.filter((s) => s.agent === 'codex') ?? [];
  const load = useCallback(() => sid && api<any[]>(`/api/sessions/${sid}/events`).then(setEvents).catch(() => {}), [sid]);
  useEffect(() => { void load(); }, [load, version]);
  useEffect(() => {
    bus.current = (e) => {
      if (e.entityId !== sid) return;
      if (e.type === 'managed.delta') {
        const pl: any = e.payload;
        if (pl.delta) setStream((s) => ({ ...s, [pl.itemId]: (s[pl.itemId] ?? '') + pl.delta }));
        if (pl.turnCompleted) {
          setStream({});
          void load();
          refresh();
        }
      } else if (e.type === 'managed.approval') setApprovals((a) => [...a, (e.payload as any).approval]);
    };
    return () => { bus.current = null; };
  }, [sid, bus, load, refresh]);
  const run = async (fn: () => Promise<any>) => {
    setBusy(true);
    setErr('');
    try {
      await fn();
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <aside className="w-[360px] shrink-0 border-l border-line bg-panel flex flex-col" aria-label="Managed conversation" data-testid="managed-chat">
      <div className="flex items-center p-2 border-b border-line"><b>💬 Managed Codex thread</b><button className="btn ml-auto" onClick={close} aria-label="Close chat">✕</button></div>
      <div className="p-2 text-[12px] text-muted border-b border-line">Runs through the official Codex App Server with Codex's own authentication, sandbox and approvals. It cannot control Codex sessions you started elsewhere.</div>
      {!canCreate ? (
        <Empty title="Managed threads unavailable" hint={create?.detail ?? 'Codex integration not detected. Open Integrations for details. You can still copy a context package and paste it into Codex.'} />
      ) : (
        <>
          <div className="p-2 flex gap-1 border-b border-line">
            <select className="inp flex-1" aria-label="Thread" value={sid} onChange={(e) => setSid(e.target.value)}><option value="">choose a thread…</option>{managed.map((s) => <option key={s.id} value={s.id}>{(s.title || s.id).slice(0, 40)} · {s.sourceKind}</option>)}</select>
            <button className="btn" disabled={busy} onClick={() => run(async () => { const s = await api('/api/managed/threads', { body: { projectId } }); refresh(); setSid(s.id); })}>New</button>
            <button className="btn" disabled={busy || !sid} title="Fork this thread natively (thread/fork)" onClick={() => run(async () => { const s = await api('/api/managed/threads', { body: { projectId, forkFromSessionId: sid, title: 'Fork' } }); refresh(); setSid(s.id); })}>Fork</button>
          </div>
          <div className="flex-1 overflow-auto p-2" aria-live="polite">
            {!sid && <div className="text-muted">Pick or create a thread. Imported sessions can be resumed (thread/resume) when you send a prompt.</div>}
            {events.map((e) => <Quote key={e.id} text={e.content} label={`${e.role} · ${fmt(e.ts)} · ${e.source}`} />)}
            {Object.entries(stream).map(([k, v]) => <Quote key={k} text={v + ' ▍'} label="assistant · streaming (live)" />)}
            {approvals.map((a) => (
              <div key={a.requestId} className="card p-2 my-1 border-warn" role="alertdialog" aria-label="Approval request">
                <b>Approval requested</b> <span className="chip">{a.method.replace('item/', '').replace('/requestApproval', '')}</span>
                <pre className="text-[11px] whitespace-pre-wrap break-all bg-panel2 p-1 rounded my-1">{JSON.stringify(a.params?.command ?? a.params?.reason ?? a.params, null, 1)?.slice(0, 600)}</pre>
                <div className="flex gap-1"><button className="btn btn-primary" onClick={() => run(async () => { await api(`/api/managed/approvals/${a.requestId}`, { body: { decision: 'accept' } }); setApprovals((x) => x.filter((y) => y.requestId !== a.requestId)); })}>Accept</button>
                  <button className="btn" onClick={() => run(async () => { await api(`/api/managed/approvals/${a.requestId}`, { body: { decision: 'decline' } }); setApprovals((x) => x.filter((y) => y.requestId !== a.requestId)); })}>Decline</button>
                  <button className="btn btn-danger" onClick={() => run(async () => { await api(`/api/managed/approvals/${a.requestId}`, { body: { decision: 'cancel' } }); setApprovals((x) => x.filter((y) => y.requestId !== a.requestId)); })}>Cancel turn</button></div>
              </div>
            ))}
          </div>
          {err && <div role="alert" className="px-2 text-bad text-[12px]">{err}</div>}
          <form className="p-2 border-t border-line grid gap-1" onSubmit={(e) => { e.preventDefault(); if (!text.trim() || !sid) return; const t = text; run(async () => { setText(''); await api(`/api/managed/threads/${sid}/prompt`, { body: { text: t, attachContext: attach } }); await load(); }); }}>
            <textarea className="inp" rows={3} aria-label="Prompt" placeholder={sid ? 'Message Codex…' : 'Choose a thread first'} disabled={!sid || busy} value={text} onChange={(e) => setText(e.target.value)} />
            <div className="flex items-center gap-2"><label className="flex gap-1 items-center text-[12px]"><input type="checkbox" checked={attach} onChange={(e) => setAttach(e.target.checked)} />Attach project context</label><button className="btn btn-primary ml-auto" disabled={!sid || !text.trim() || busy}>Send</button></div>
          </form>
        </>
      )}
    </aside>
  );
}
