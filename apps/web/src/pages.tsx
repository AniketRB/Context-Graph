import { useEffect, useState } from 'react';
import { api, fmt, qs, useAsync } from './api';
import { Empty, ErrorBox, Markdown, ModeChip, Quote, Section, Status, copy, download } from './ui';
import { TASK_STATUSES } from '@contextgraph/shared';

export interface PageProps {
  projectId: string;
  version: number;
  refresh: () => void;
  select: (type: string, id: string) => void;
  openContext: (o: { taskId?: string; modeId?: string; checkpointId?: string; sessionId?: string; branchId?: string; requestId?: string; from?: string; to?: string }) => void;
  goto: (page: string) => void;
  openSessionGraph: (id: string, projectId: string) => void;
}

const H = ({ children, right }: { children: React.ReactNode; right?: React.ReactNode }) => (
  <div className="flex items-center justify-between mb-3">
    <h1 className="text-lg font-semibold">{children}</h1>
    <div className="flex gap-2">{right}</div>
  </div>
);

// ───────────────────────────── Unfinished work ─────────────────────────────
export function UnfinishedPage(p: PageProps) {
  const { data, error, loading, reload } = useAsync(() => api<any[]>(`/api/projects/${p.projectId}/unfinished`), [p.projectId, p.version]);
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  return (
    <div className="p-4 max-w-4xl">
      <H>Unfinished work</H>
      <p className="text-muted mb-3">Objectives that were paused, blocked, planned or only claimed implemented. They stay here until you verify or complete them — diverging to other work never removes them.</p>
      {loading && !data && <div className="text-muted">Loading…</div>}
      {data && !data.length && <Empty title="No unfinished work" hint="Everything tracked is verified, completed or abandoned. New objectives appear here as soon as they are detected in a conversation or created manually." />}
      <div className="space-y-2">
        {data?.map((u) => (
          <div key={u.task.id} className="card p-3" data-testid="unfinished-item">
            <div className="flex items-start justify-between gap-2">
              <button className="text-left font-medium hover:underline" onClick={() => p.select('task', u.task.id)}>☐ {u.task.title}</button>
              <Status s={u.task.status} />
            </div>
            <div className="flex gap-1 flex-wrap my-1">
              {u.modes.map((m: any) => <ModeChip key={m.modeId} name={m.modeName} color={m.color} confidence={m.confidence} corrected={m.corrected} />)}
              <span className="chip">{u.staleDays === 0 ? 'updated today' : `idle ${u.staleDays}d`}</span>
            </div>
            {u.lastReason && <div className="text-[12px] text-muted">Why: {u.lastReason}</div>}
            {u.origin && <Quote text={u.origin.excerpt} label={`Originated from prompt · ${fmt(u.origin.ts)}`} />}
            <div className="flex gap-2 mt-2">
              <button className="btn btn-primary" onClick={() => p.openContext({ taskId: u.task.id })}>Get context to resume</button>
              <button className="btn" onClick={() => p.select('task', u.task.id)}>Open in graph panel</button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ───────────────────────────── Sessions ─────────────────────────────
export function SessionsPage(p: PageProps) {
  const sessions = useAsync(() => api<any[]>(`/api/sessions${qs({ projectId: p.projectId })}`), [p.projectId, p.version]);
  const unassigned = useAsync(() => api<any[]>(`/api/sessions?unassigned=1`), [p.version]);
  const rels = useAsync(() => api<any[]>(`/api/projects/${p.projectId}/relationships`), [p.projectId, p.version]);
  const [open, setOpen] = useState<string | null>(null);
  const [eventPage, setEventPage] = useState(0);
  const [events, setEvents] = useState<any[]>([]);
  const [msg, setMsg] = useState('');
  useEffect(() => {
    let active = true;
    setEvents([]);
    if (open) api<any[]>(`/api/sessions/${open}/events${qs({ limit: 100, offset: eventPage * 100 })}`).then((rows) => { if (active) setEvents(rows); }).catch(() => { if (active) setEvents([]); });
    return () => { active = false; };
  }, [open, eventPage, p.version]);
  const run = async (fn: () => Promise<unknown>) => {
    try {
      setMsg('');
      await fn();
      p.refresh();
    } catch (e: any) {
      setMsg(e.message);
    }
  };
  const suggested = rels.data?.filter((r) => r.status === 'suggested' && r.sourceType === 'session') ?? [];
  const title = (id: string) => sessions.data?.find((s) => s.id === id)?.title || id;
  return (
    <div className="p-4 max-w-5xl">
      <H right={<button className="btn" onClick={() => run(() => api(`/api/projects/${p.projectId}/session-links/suggest`, { body: {} }))}>Find related sessions</button>}>Sessions</H>
      {msg && <div role="alert" className="text-bad mb-2">{msg}</div>}
      {sessions.error && <ErrorBox error={sessions.error} onRetry={sessions.reload} />}
      {suggested.length > 0 && (
        <Section title="Suggested links between sessions">
          {suggested.map((r) => (
            <div key={r.id} className="card p-2 mb-1 flex items-center gap-2 flex-wrap">
              <span>“{title(r.sourceId).slice(0, 40)}”</span><span className="chip">related-to {Math.round(r.confidence * 100)}%</span><span>“{title(r.targetId).slice(0, 40)}”</span>
              <span className="text-[11px] text-muted">{r.evidence.join(' · ')}</span>
              <button className="btn ml-auto" onClick={() => run(() => api(`/api/relationships/${r.id}`, { method: 'PATCH', body: { status: 'accepted' } }))}>Accept</button>
              <button className="btn" onClick={() => run(() => api(`/api/relationships/${r.id}`, { method: 'PATCH', body: { status: 'rejected' } }))}>Reject</button>
            </div>
          ))}
        </Section>
      )}
      {sessions.data && !sessions.data.length && <Empty title="No sessions in this project" hint="Import Codex history in Integrations, or associate an unassigned session below." />}
      <div className="space-y-1">
        {sessions.data?.map((s) => (
          <div key={s.id} className="card p-2">
            <div className="flex items-center gap-2 flex-wrap">
              <button className="font-medium text-left hover:underline" onClick={() => { setOpen(open === s.id ? null : s.id); setEventPage(0); }}>◷ {s.title || s.externalId || s.id}</button>
              <span className="chip">{s.agent}</span>
              <span className={`chip ${s.sourceKind === 'live' || s.sourceKind === 'managed' ? 'text-good' : ''}`} title="How this session reached ContextGraph. Only genuinely live/managed sources are labelled live.">{s.sourceKind}</span>
              <span className="text-muted">{s.eventCount} events · {fmt(s.startedAt)}</span>
              <span className="text-[11px] text-muted">association: {s.metadata?.associationMethod ?? 'n/a'}</span>
              <button className="btn btn-primary" onClick={() => p.openSessionGraph(s.id, p.projectId)}>View workflow</button>
              <button className="btn" onClick={() => p.select('session', s.id)}>Session details</button>
              <button className="btn ml-auto" onClick={() => run(() => api(`/api/sessions/${s.id}/assign`, { body: { projectId: null } }))} title="Detach from this project; history is kept as an unassigned session">Disconnect</button>
            </div>
            {open === s.id && <><div className="mt-2 max-h-96 overflow-auto">{events.map((e) => <Quote key={e.id} text={e.content} label={`${e.role} · ${fmt(e.ts)} · ${e.source}`} />)}</div><div className="flex gap-2 items-center mt-2"><button className="btn" disabled={eventPage === 0} onClick={() => setEventPage(eventPage - 1)}>Previous messages</button><span className="text-muted">Messages {s.eventCount ? eventPage * 100 + 1 : 0}–{Math.min((eventPage + 1) * 100, s.eventCount)} of {s.eventCount}</span><button className="btn" disabled={(eventPage + 1) * 100 >= s.eventCount} onClick={() => setEventPage(eventPage + 1)}>Next messages</button></div></>}
          </div>
        ))}
      </div>
      <Section title="Unassigned sessions (not part of any project)">
        {unassigned.data && !unassigned.data.length && <div className="text-muted">None. Sessions that match no project by repository path or remote appear here — they are never merged by name similarity.</div>}
        {unassigned.data?.map((s) => (
          <div key={s.id} className="card p-2 mb-1 flex items-center gap-2 flex-wrap">
            <span className="font-medium">◷ {s.title || s.id}</span><span className="chip">{s.agent}</span><span className="text-muted">{s.cwd ?? 'no cwd'} · {s.eventCount} events</span>
            <button className="btn btn-primary ml-auto" onClick={() => run(() => api(`/api/sessions/${s.id}/assign`, { body: { projectId: p.projectId } }))}>Add to this project</button>
          </div>
        ))}
      </Section>
    </div>
  );
}

// ───────────────────────────── Modes ─────────────────────────────
export function ModesPage(p: PageProps) {
  const { data, error, reload } = useAsync(() => api<any>(`/api/projects/${p.projectId}/modes`), [p.projectId, p.version]);
  const [name, setName] = useState('');
  const [kw, setKw] = useState('');
  const [msg, setMsg] = useState('');
  const run = async (fn: () => Promise<unknown>) => {
    try {
      setMsg('');
      await fn();
      p.refresh();
    } catch (e: any) {
      setMsg(e.message);
    }
  };
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  const modes: any[] = data?.modes ?? [];
  const nameOf = (id: string) => modes.find((m) => m.id === id)?.name ?? id;
  return (
    <div className="p-4 max-w-4xl">
      <H>Modes</H>
      <p className="text-muted mb-3">Modes are categories of intent (not fixed): they are created automatically from prompts or by you. Items can belong to several modes. Activate a mode to mark your current focus.</p>
      <form className="card p-2 flex gap-2 flex-wrap mb-3" onSubmit={(e) => { e.preventDefault(); if (!name.trim()) return; run(async () => { await api(`/api/projects/${p.projectId}/modes`, { body: { name, keywords: kw.split(',').map((s) => s.trim()).filter(Boolean) } }); setName(''); setKw(''); }); }}>
        <input className="inp" aria-label="New mode name" placeholder="New mode name (e.g. Onboarding)" value={name} onChange={(e) => setName(e.target.value)} />
        <input className="inp flex-1" aria-label="Keywords" placeholder="Optional keywords, comma separated" value={kw} onChange={(e) => setKw(e.target.value)} />
        <button className="btn btn-primary" disabled={!name.trim()}>Create mode</button>
      </form>
      {msg && <div role="alert" className="text-bad mb-2">{msg}</div>}
      {data && !modes.length && <Empty title="No modes yet" hint="Create one above, or import/discuss work — modes such as UI or Backend are created automatically when detected." />}
      {data?.duplicates?.length > 0 && (
        <Section title="Possible duplicates (never merged automatically)">
          {data.duplicates.map((d: any) => (
            <div key={d.a + d.b} className="card p-2 mb-1 flex gap-2 items-center flex-wrap">
              “{nameOf(d.a)}” ≈ “{nameOf(d.b)}” <span className="text-muted">({d.reason}, {d.score})</span>
              <button className="btn ml-auto" onClick={() => confirm(`Merge “${nameOf(d.b)}” into “${nameOf(d.a)}”? Links move to the target; “${nameOf(d.b)}” is archived, not deleted.`) && run(() => api(`/api/modes/${d.b}/merge`, { body: { targetId: d.a } }))}>Merge → {nameOf(d.a)}</button>
            </div>
          ))}
        </Section>
      )}
      <div className="space-y-2">
        {modes.map((m) => (
          <div key={m.id} className="card p-2" style={{ borderLeft: `5px solid ${m.color}` }} data-testid="mode-row">
            <div className="flex items-center gap-2 flex-wrap">
              <b>◐ {m.name}</b>
              {m.isActive && <span className="chip text-accent">● active</span>}
              <span className="chip">{m.status}</span><span className="chip">{m.origin}</span>
              <span className="text-muted">{m.counts.tasks} tasks · {m.counts.unfinished} unfinished · {m.counts.intents} intents</span>
              <div className="ml-auto flex gap-1 flex-wrap">
                <button className="btn" disabled={m.isActive || m.status === 'archived'} onClick={() => run(() => api(`/api/modes/${m.id}/activate`, { body: {} }))}>Activate</button>
                <button className="btn" disabled={m.status === 'archived'} onClick={() => run(() => api(`/api/modes/${m.id}`, { method: 'PATCH', body: { status: m.status === 'paused' ? 'active' : 'paused' } }))}>{m.status === 'paused' ? 'Resume' : 'Pause'}</button>
                <button className="btn" onClick={() => { const n = prompt('Rename mode', m.name); if (n?.trim()) run(() => api(`/api/modes/${m.id}`, { method: 'PATCH', body: { name: n } })); }}>Rename</button>
                <button className="btn" onClick={() => run(() => api(`/api/modes/${m.id}`, { method: 'PATCH', body: { status: m.status === 'archived' ? 'active' : 'archived' } }))}>{m.status === 'archived' ? 'Restore' : 'Archive'}</button>
                <button className="btn" onClick={() => p.select('mode', m.id)}>Details</button>
              </div>
            </div>
            <div className="text-[12px] text-muted mt-1">{m.description || 'No description.'} {m.keywords.length > 0 && <>Keywords: {m.keywords.join(', ')}</>}</div>
            {m.mergedInto && <div className="text-[11px] text-muted">Merged into {nameOf(m.mergedInto)}</div>}
          </div>
        ))}
      </div>
    </div>
  );
}

// ───────────────────────────── Checkpoints ─────────────────────────────
export function CheckpointsPage(p: PageProps) {
  const { data, error, reload } = useAsync(() => api<any[]>(`/api/projects/${p.projectId}/checkpoints`), [p.projectId, p.version]);
  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [msg, setMsg] = useState('');
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  return (
    <div className="p-4 max-w-4xl">
      <H>Checkpoints</H>
      <form className="card p-2 grid gap-2 mb-3" onSubmit={async (e) => { e.preventDefault(); try { setMsg(''); await api(`/api/projects/${p.projectId}/checkpoints`, { body: { title: title || undefined, summary: summary || undefined } }); setTitle(''); setSummary(''); p.refresh(); } catch (er: any) { setMsg(er.message); } }}>
        <input className="inp" aria-label="Checkpoint title" placeholder="Checkpoint title (optional)" value={title} onChange={(e) => setTitle(e.target.value)} />
        <textarea className="inp" aria-label="Checkpoint note" rows={2} placeholder="Your note (optional). Decisions, completed and unfinished work are captured automatically." value={summary} onChange={(e) => setSummary(e.target.value)} />
        <div><button className="btn btn-primary">⚑ Create checkpoint now</button></div>
        {msg && <div role="alert" className="text-bad">{msg}</div>}
      </form>
      {data && !data.length && <Empty title="No checkpoints yet" hint="Checkpoints are created automatically at mode switches, divergences, blockers and completion claims — or manually above." />}
      <div className="space-y-1">
        {data?.map((c) => (
          <div key={c.id} className="card p-2 flex items-center gap-2 flex-wrap" data-testid="checkpoint-row">
            <button className="font-medium hover:underline text-left" onClick={() => p.select('checkpoint', c.id)}>⚑ {c.title}</button>
            <span className="chip">{c.trigger}</span><span className="text-muted">{fmt(c.createdAt)} · {c.provenance}</span>
            <button className="btn ml-auto" onClick={() => p.openContext({ checkpointId: c.id, taskId: c.taskId ?? undefined })}>Context from here</button>
            <button className="btn" onClick={() => p.goto('branches')}>Branch…</button>
          </div>
        ))}
      </div>
    </div>
  );
}

// ───────────────────────────── Branches ─────────────────────────────
export function BranchesPage(p: PageProps) {
  const branches = useAsync(() => api<any[]>(`/api/projects/${p.projectId}/branches`), [p.projectId, p.version]);
  const cps = useAsync(() => api<any[]>(`/api/projects/${p.projectId}/checkpoints`), [p.projectId, p.version]);
  const [cp, setCp] = useState('');
  const [names, setNames] = useState('Approach A\nApproach B\nApproach C');
  const [kind, setKind] = useState<'exploratory' | 'historical'>('exploratory');
  const [pick, setPick] = useState<string[]>([]);
  const [cmp, setCmp] = useState<any[] | null>(null);
  const [msg, setMsg] = useState('');
  const run = async (fn: () => Promise<unknown>) => {
    try {
      setMsg('');
      await fn();
      p.refresh();
    } catch (e: any) {
      setMsg(e.message);
    }
  };
  useEffect(() => {
    if (!cp && cps.data?.length) setCp(cps.data[0].id);
  }, [cps.data, cp]);
  return (
    <div className="p-4 max-w-5xl">
      <H>Branches</H>
      <p className="text-muted mb-3">Branches are <b>conversation-level</b> alternatives. Creating, selecting or archiving them never changes your source files or Git history. Rejected alternatives are archived, never deleted.</p>
      <div className="card p-2 grid gap-2 mb-3">
        <div className="flex gap-2 flex-wrap items-center">
          <label>From checkpoint <select className="inp max-w-72" value={cp} onChange={(e) => setCp(e.target.value)}>{cps.data?.map((c) => <option key={c.id} value={c.id}>{c.title.slice(0, 60)}</option>)}</select></label>
          <label>Kind <select className="inp" value={kind} onChange={(e) => setKind(e.target.value as any)}><option value="exploratory">exploratory (alternatives)</option><option value="historical">historical (revisit)</option></select></label>
        </div>
        <textarea className="inp" rows={3} aria-label="Alternative names, one per line" value={names} onChange={(e) => setNames(e.target.value)} />
        <div className="flex gap-2 items-center">
          <button className="btn btn-primary" disabled={!cp} title={!cp ? 'Create a checkpoint first' : ''} onClick={() => run(() => kind === 'exploratory' ? api(`/api/projects/${p.projectId}/branches/exploratory`, { body: { fromCheckpointId: cp, names: names.split('\n') } }) : api(`/api/projects/${p.projectId}/branches`, { body: { kind: 'historical', name: names.split('\n')[0] || 'Historical branch', fromCheckpointId: cp, continuation: 'context-based' } }))}>Create {kind === 'exploratory' ? `${names.split('\n').filter((s) => s.trim()).length} alternatives` : 'historical branch'}</button>
          {!cps.data?.length && <span className="text-muted">No checkpoints yet. Create one on the Checkpoints page.</span>}
        </div>
      </div>
      {msg && <div role="alert" className="text-bad mb-2">{msg}</div>}
      {branches.data && !branches.data.length && <Empty title="No branches yet" hint="Natural branches appear automatically when work diverges from an unfinished objective." />}
      <div className="space-y-1 mb-3">
        {branches.data?.map((b) => (
          <div key={b.id} className="card p-2 flex items-center gap-2 flex-wrap" data-testid="branch-row">
            <label className="flex items-center gap-1"><input type="checkbox" aria-label={`Select ${b.name} for comparison`} checked={pick.includes(b.id)} onChange={(e) => setPick(e.target.checked ? [...pick, b.id] : pick.filter((x) => x !== b.id))} /></label>
            <button className="font-medium hover:underline" onClick={() => p.select('branch', b.id)}>⑂ {b.name}</button>
            <span className="chip">{b.kind}</span><span className={`chip ${b.status === 'selected' ? 'text-good' : ''}`}>{b.status === 'selected' ? '✔ selected' : b.status}</span>
            <span className="chip">{b.continuation === 'native-fork' ? 'native fork' : b.continuation === 'context-based' ? 'context-based' : 'no continuation'}</span>
            <button className="btn ml-auto" disabled={b.status === 'selected'} onClick={() => run(() => api(`/api/branches/${b.id}/select`, { body: {} }))}>Select preferred</button>
            <button className="btn" onClick={() => { const n = prompt('Notes for this alternative', b.notes); if (n !== null) run(() => api(`/api/branches/${b.id}`, { method: 'PATCH', body: { notes: n } })); }}>Notes</button>
          </div>
        ))}
      </div>
      <button className="btn" disabled={pick.length < 2} title={pick.length < 2 ? 'Tick two or more branches' : ''} onClick={() => run(async () => setCmp(await api('/api/branches/compare', { body: { ids: pick } })))}>Compare {pick.length || ''} selected</button>
      {cmp && (
        <div className="grid gap-2 mt-3" style={{ gridTemplateColumns: `repeat(${Math.min(cmp.length, 4)}, minmax(0, 1fr))` }} data-testid="branch-compare">
          {cmp.map((c) => (
            <div key={c.branch.id} className="card p-2">
              <b>⑂ {c.branch.name}</b> <span className="chip">{c.branch.status}</span>
              <div className="text-muted my-1">{c.summary.tasks} tasks ({c.summary.completedTasks} done) · {c.summary.decisions} decisions · {c.summary.checkpoints} checkpoints</div>
              {c.notes && <div className="my-1">Notes: {c.notes}</div>}
              {c.tasks.map((t: any) => <div key={t.id}>☐ {t.title} <Status s={t.status} /></div>)}
              {c.decisions.map((d: any) => <div key={d.id}>✦ {d.title}</div>)}
              {c.latestAssistantExcerpt && <Quote text={c.latestAssistantExcerpt} label="Latest response" />}
              {!c.summary.tasks && !c.summary.events && <div className="text-muted text-[12px]">No work recorded on this branch yet. Open a context-based continuation to explore it, then record tasks and decisions.</div>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ───────────────────────────── History / search ─────────────────────────────
export function HistoryPage(p: PageProps & { modes: any[] }) {
  const [f, setF] = useState({ q: '', from: '', to: '', modeId: '', status: '', nodeType: '' });
  const [applied, setApplied] = useState(f);
  const { data, error, loading, reload } = useAsync(
    () => api<any[]>(`/api/projects/${p.projectId}/search${qs({ ...applied, from: applied.from ? new Date(applied.from).toISOString() : '', to: applied.to ? new Date(applied.to + 'T23:59:59').toISOString() : '', limit: 100 })}`),
    [p.projectId, applied, p.version],
  );
  const set = (k: string, v: string) => setF({ ...f, [k]: v });
  return (
    <div className="p-4 max-w-5xl">
      <H right={<button className="btn btn-primary" onClick={() => p.openContext({ from: f.from ? new Date(f.from).toISOString() : undefined, to: f.to ? new Date(f.to + 'T23:59:59').toISOString() : undefined, modeId: f.modeId || undefined })}>Generate context for this filter</button>}>History</H>
      <form className="card p-2 flex gap-2 flex-wrap mb-3" onSubmit={(e) => { e.preventDefault(); setApplied(f); }}>
        <input className="inp flex-1 min-w-48" aria-label="Keyword search" placeholder="Search prompts, responses, tasks, decisions…" value={f.q} onChange={(e) => set('q', e.target.value)} />
        <label>From <input className="inp" type="date" value={f.from} onChange={(e) => set('from', e.target.value)} /></label>
        <label>To <input className="inp" type="date" value={f.to} onChange={(e) => set('to', e.target.value)} /></label>
        <select className="inp" aria-label="Mode" value={f.modeId} onChange={(e) => set('modeId', e.target.value)}><option value="">any mode</option>{p.modes.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select>
        <select className="inp" aria-label="Status" value={f.status} onChange={(e) => set('status', e.target.value)}><option value="">any status</option>{TASK_STATUSES.map((s) => <option key={s}>{s}</option>)}</select>
        <select className="inp" aria-label="Type" value={f.nodeType} onChange={(e) => set('nodeType', e.target.value)}><option value="">any type</option>{['event', 'task', 'decision', 'checkpoint', 'mode'].map((s) => <option key={s} value={s}>{s === 'event' ? 'prompt/response' : s}</option>)}</select>
        <button className="btn btn-primary">Search</button>
        <button type="button" className="btn" onClick={() => { const e = { q: '', from: '', to: '', modeId: '', status: '', nodeType: '' }; setF(e); setApplied(e); }}>Clear</button>
      </form>
      {error && <ErrorBox error={error} onRetry={reload} />}
      {loading && !data && <div className="text-muted">Searching…</div>}
      {data && !data.length && <Empty title="No results" hint="Try fewer filters, a different keyword, or a wider date range." />}
      <div className="space-y-1" data-testid="history-results">
        {data?.map((r) => (
          <button key={r.entityType + r.entityId} className="card p-2 w-full text-left hover:bg-panel2" onClick={() => r.entityType === 'event' ? p.select('prompt', r.entityId) : p.select(r.entityType, r.entityId)}>
            <div className="flex gap-2 items-center"><span className="chip">{r.entityType === 'event' ? `${r.role ?? 'event'}` : r.entityType}</span><b className="truncate">{r.title}</b>{r.status && <Status s={r.status} />}<span className="ml-auto text-muted">{fmt(r.ts)}</span></div>
            <div className="text-[12px] text-muted break-words">{r.snippet}</div>
          </button>
        ))}
      </div>
    </div>
  );
}

// ───────────────────────────── Context preview ─────────────────────────────
export function ContextPage(p: PageProps & { request: { taskId?: string; modeId?: string; checkpointId?: string; sessionId?: string; branchId?: string; requestId?: string; from?: string; to?: string } | null; managedSessions: () => void }) {
  const [pkg, setPkg] = useState<any>(null);
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  const [loading, setLoading] = useState(false);
  const make = async (save: boolean) => {
    setLoading(true);
    setErr('');
    try {
      const r = await api(`/api/projects/${p.projectId}/context`, { body: { ...(p.request ?? {}), save } });
      setPkg(r);
      if (save) setNote('Saved to this project.');
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    void make(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.projectId, JSON.stringify(p.request)]);
  const saved = useAsync(() => api<any[]>(`/api/projects/${p.projectId}/context-packages`), [p.projectId, note]);
  return (
    <div className="p-4 max-w-4xl">
      <H right={
        <>
          <button className="btn" disabled={!pkg} onClick={async () => setNote((await copy(pkg.markdown)) ? 'Copied to clipboard.' : 'Copy failed — select the text manually.')}>Copy</button>
          <button className="btn" disabled={!pkg} onClick={() => download('context-package.md', pkg.markdown)}>Download .md</button>
          <button className="btn" disabled={!pkg} onClick={() => download('context-package.json', JSON.stringify(pkg.data, null, 2), 'application/json')}>Download .json</button>
          <button className="btn" disabled={!pkg} onClick={() => make(true)}>Save</button>
        </>
      }>Context package</H>
      <p className="text-muted mb-2">Review before using. Nothing is sent anywhere unless you copy it, export it, or attach it to a managed session yourself. Quoted text is original source material.</p>
      {note && <div className="text-good mb-2" role="status">{note}</div>}
      {err && <ErrorBox error={err} onRetry={() => make(false)} />}
      {loading && !pkg && <div className="text-muted">Building…</div>}
      {pkg && <div className="card p-3" data-testid="context-preview"><Markdown md={pkg.markdown} /></div>}
      {saved.data && saved.data.length > 0 && (
        <Section title="Saved packages">
          {saved.data.map((s) => <button key={s.id} className="block text-left text-accent hover:underline" onClick={() => setPkg({ markdown: s.markdown, data: s.data })}>{s.title} <span className="text-muted">{fmt(s.createdAt)}</span></button>)}
        </Section>
      )}
    </div>
  );
}

// ───────────────────────────── Integrations ─────────────────────────────
export function IntegrationsPage(p: { projectId: string | null; version: number; refresh: () => void }) {
  const { data, error, reload } = useAsync(() => api<any>('/api/integrations/codex'), [p.version]);
  const mcp = useAsync(() => api<any>('/api/integrations/mcp'), [p.version]);
  const [busy, setBusy] = useState('');
  const [out, setOut] = useState<any>(null);
  const [msg, setMsg] = useState('');
  const run = async (label: string, fn: () => Promise<any>) => {
    setBusy(label);
    setMsg('');
    try {
      const r = await fn();
      setOut(r);
      reload();
      mcp.reload();
      p.refresh();
    } catch (e: any) {
      setMsg(e.message);
    } finally {
      setBusy('');
    }
  };
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  if (!data) return <div className="p-4 text-muted">Loading…</div>;
  const c = data.config;
  const tone = (s: string) => (s === 'supported' ? 'text-good' : s === 'unsupported' ? 'text-bad' : s === 'unavailable' ? 'text-bad' : 'text-warn');
  const icon = (s: string) => (s === 'supported' ? '✔' : s === 'unsupported' ? '✕' : s === 'unavailable' ? '⛔' : s === 'opt-in' ? '◌' : '?');
  return (
    <div className="p-4 max-w-4xl">
      <H right={<button className="btn" onClick={() => run('detect', () => api('/api/integrations/codex/detect', { body: {} }))}>Re-detect</button>}>Integration: OpenAI Codex</H>
      <div className="card p-3 mb-3">
        <div className="flex gap-2 items-center flex-wrap">
          <span className={`chip ${data.status === 'connected' ? 'text-good' : 'text-bad'}`}>{data.status === 'connected' ? '● connected' : data.status === 'disconnected' ? '○ disconnected' : '⛔ unavailable'}</span>
          <span>{data.detail}</span>
          <span className="text-muted">Last sync: {fmt(data.lastSyncAt) || 'never'}</span>
          <div className="ml-auto flex gap-1">
            {c.disconnected ? <button className="btn btn-primary" onClick={() => run('re', () => api('/api/integrations/codex/reconnect', { body: {} }))}>Reconnect</button> : <button className="btn" onClick={() => run('dis', () => api('/api/integrations/codex/disconnect', { body: {} }))}>Disconnect</button>}
          </div>
        </div>
        <div className="text-[12px] text-muted mt-1">Codex home: <code>{c.home}</code> · Binary: <code>{c.binary ?? 'not found'}</code> · Auth: {c.authenticated === null ? 'unknown' : c.authenticated ? 'logged in' : 'not logged in'} ({c.authDetail})</div>
      </div>
      {msg && <div role="alert" className="text-bad mb-2">{msg}</div>}
      <Section title="Capabilities (what works on this machine)">
        <div className="space-y-1" data-testid="capabilities">
          {data.capabilities.map((k: any) => (
            <div key={k.key} className="card p-2 flex gap-2 items-start">
              <span className={`${tone(k.state)} w-24 shrink-0`}>{icon(k.state)} {k.state}</span>
              <div><b>{k.label}</b><div className="text-[12px] text-muted break-words">{k.detail}</div></div>
            </div>
          ))}
        </div>
      </Section>
      <Section title="Companion mode: import history from Codex (read-only, opt-in)">
        <div className="card p-3 grid gap-2">
          <label className="flex gap-2 items-center"><input type="checkbox" checked={c.historyOptIn} onChange={(e) => run('opt', () => api('/api/integrations/codex/settings', { method: 'PATCH', body: { historyOptIn: e.target.checked } }))} /> Allow ContextGraph to read Codex session files in <code>{c.home}/sessions</code> (never modified)</label>
          <label className="flex gap-2 items-center"><input type="checkbox" disabled={!c.historyOptIn} checked={c.watch} onChange={(e) => run('watch', () => api('/api/integrations/codex/settings', { method: 'PATCH', body: { watch: e.target.checked } }))} /> Keep watching for new activity (polls every {Math.round(c.pollMs / 1000)}s — near-live, not push)</label>
          <label className="flex gap-2 items-center"><input type="checkbox" disabled={!c.historyOptIn} checked={!!c.autoCreateProjects} onChange={(e) => run('auto', () => api('/api/integrations/codex/settings', { method: 'PATCH', body: { autoCreateProjects: e.target.checked } }))} /> Create projects for new working directories found in session metadata</label>
          {c.lastImportError && <div role="alert" className="text-bad">Watching error: {c.lastImportError}</div>}
          <label className="flex gap-2 items-center">Assign all imported sessions to project:
            <select className="inp" value={c.projectId ?? ''} onChange={(e) => run('proj', () => api('/api/integrations/codex/settings', { method: 'PATCH', body: { projectId: e.target.value || null } }))}>
              <option value="">automatic (by repository path / remote only)</option>{p.projectId && <option value={p.projectId}>current project</option>}
            </select>
          </label>
          <div className="flex gap-2 items-center">
            <button className="btn btn-primary" disabled={!c.historyOptIn || c.disconnected || busy === 'imp'} title={!c.historyOptIn ? 'Enable the opt-in checkbox first' : ''} onClick={() => run('imp', () => api('/api/integrations/codex/import', { body: {} }))}>{busy === 'imp' ? 'Importing…' : 'Import now'}</button>
            {c.lastReport && <span className="text-[12px] text-muted">Last: {c.lastReport.scannedFiles} files, {c.lastReport.sessionsCreated} new sessions, {c.lastReport.eventsAdded} events added, {c.lastReport.eventsSkippedDuplicate} duplicates skipped, {c.lastReport.unassignedSessions} unassigned{c.lastReport.errors.length ? `, ${c.lastReport.errors.length} errors` : ''}{c.lastReport.parseErrors ? `, ${c.lastReport.parseErrors} malformed or oversized records skipped` : ''}</span>}
          </div>
          {c.lastReport?.errors?.length > 0 && <details><summary className="text-warn cursor-pointer">Import warnings</summary>{c.lastReport.errors.slice(0, 10).map((e: any, i: number) => <div key={i} className="text-[12px]"><code>{e.file}</code>: {e.error}</div>)}</details>}
        </div>
      </Section>
      <Section title="Local MCP server (lets Codex read and update ContextGraph)">
        <div className="card p-3 grid gap-2">
          <div>Status: {mcp.data?.registered ? <span className="text-good">✔ registered in Codex</span> : <span className="text-warn">not registered ({mcp.data?.detail})</span>}</div>
          <pre className="bg-panel2 p-2 rounded overflow-auto text-[12px] whitespace-pre-wrap break-all">{mcp.data?.command}</pre>
          <div className="flex gap-2">
            <button className="btn" onClick={async () => setMsg((await copy(mcp.data.command)) ? '' : 'Copy failed')}>Copy command</button>
            <button className="btn" disabled={!c.binary} title={!c.binary ? 'Codex CLI not found' : 'Runs the command above (modifies your Codex configuration)'} onClick={() => confirm('This runs `codex mcp add contextgraph …`, which changes your global Codex configuration. Continue?') && run('mcpreg', () => api('/api/integrations/mcp/register', { body: {} }))}>Register with Codex now</button>
          </div>
          <div className="text-[12px] text-muted">MCP gives Codex tools (get context, record decisions…) but cannot force Codex to call them, and cannot inject prompts into a running session.</div>
        </div>
      </Section>
      <Section title="Unified workspace: managed sessions (official Codex App Server)">
        <div className="card p-3 grid gap-2">
          <div className="flex gap-2 items-center"><button className="btn" disabled={!c.binary || c.disconnected || busy === 'val'} onClick={() => run('val', () => api('/api/integrations/codex/validate-app-server', { body: {} }))}>{busy === 'val' ? 'Validating…' : 'Validate App Server connection'}</button><span className="text-muted text-[12px]">Starts <code>codex app-server</code>, runs initialize and thread/start (no prompt is sent).</span></div>
          {out?.result && <div className={out.result.ok ? 'text-good' : 'text-bad'} role="status">{out.result.ok ? '✔' : '✕'} {out.result.detail}</div>}
        </div>
      </Section>
      <Section title="Claude Code and other MCP clients">
        <div className="card p-3 grid gap-2">
          <p>Other MCP clients can retrieve context and record tasks, decisions and checkpoints through the same 17 tools. Automatic transcript import and session watching currently support Codex.</p>
          <p className="text-muted">For Claude Code, use this server entry in your MCP configuration, following Claude Code's MCP setup instructions.</p>
          <pre className="bg-panel2 p-2 rounded overflow-auto text-[12px] whitespace-pre-wrap break-all">{JSON.stringify(mcp.data?.claudeConfig ?? {}, null, 2)}</pre>
          <button className="btn justify-self-start" onClick={() => copy(JSON.stringify(mcp.data?.claudeConfig ?? {}, null, 2))}>Copy Claude MCP configuration</button>
        </div>
      </Section>
    </div>
  );
}

// ───────────────────────────── Settings ─────────────────────────────
export function SettingsPage(p: { projectId: string | null; theme: string; setTheme: (t: string) => void; refresh: () => void }) {
  const { data, error, reload } = useAsync(() => api<any>('/api/settings'), []);
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  return (
    <div className="p-4 max-w-3xl">
      <H>Settings</H>
      <Section title="Appearance">
        <select className="inp" aria-label="Theme" value={p.theme} onChange={(e) => p.setTheme(e.target.value)}><option value="system">System</option><option value="light">Light</option><option value="dark">Dark</option></select>
      </Section>
      <Section title="Storage & privacy">
        <div className="card p-3 grid gap-1">
          <div>Data directory: <code>{data?.dataDir}</code></div>
          <div>Database: <code>{data?.dbPath}</code></div>
          <div>Network binding: <code>{data?.host}:{data?.port}</code> (loopback only by default)</div>
          <div className="text-muted">No account, telemetry or cloud upload. Conversation history stays in this database.</div>
        </div>
      </Section>
      <Section title="Intelligence providers (in priority order)">
        <div className="space-y-1">
          {data?.providers.map((x: any) => (
            <div key={x.name} className="card p-2"><b>{x.name}</b> <span className="chip">{x.method}</span> {x.external && <span className="chip text-warn">⚠ sends prompts to an external host</span>}
              <div className="text-[12px] text-muted">{x.detail}</div></div>
          ))}
          <div className="text-[12px] text-muted">The deterministic provider is a keyword/rule classifier — it is not semantic understanding. To add a semantic model, set <code>CONTEXTGRAPH_LLM_BASE_URL</code> and <code>CONTEXTGRAPH_LLM_MODEL</code> (see .env.example) and restart. Results are labelled with their analysis method everywhere.</div>
        </div>
      </Section>
      {p.projectId && (
        <Section title="Project data">
          <div className="flex gap-2 flex-wrap">
            <a className="btn" href={`/api/projects/${p.projectId}/export`} download>Export project (JSON)</a>
          </div>
        </Section>
      )}
    </div>
  );
}

// ───────────────────────────── Projects ─────────────────────────────
export function ProjectsPage(p: { projects: any[]; current: string | null; pick: (id: string) => void; refresh: () => void }) {
  const [name, setName] = useState('');
  const [repo, setRepo] = useState('');
  const [msg, setMsg] = useState('');
  const run = async (fn: () => Promise<unknown>) => {
    try {
      setMsg('');
      await fn();
      p.refresh();
    } catch (e: any) {
      setMsg(e.message);
    }
  };
  return (
    <div className="p-4 max-w-4xl">
      <H>Projects</H>
      <form className="card p-2 flex gap-2 flex-wrap mb-3" onSubmit={(e) => { e.preventDefault(); run(async () => { const pr = await api('/api/projects', { body: { name, repoPath: repo || null } }); setName(''); setRepo(''); p.pick(pr.id); }); }}>
        <input className="inp" aria-label="Project name" placeholder="Project name" value={name} onChange={(e) => setName(e.target.value)} />
        <input className="inp flex-1 min-w-48" aria-label="Repository path" placeholder="Local repository path (optional, e.g. /home/me/code/app)" value={repo} onChange={(e) => setRepo(e.target.value)} />
        <button className="btn btn-primary" disabled={!name.trim()}>Create project</button>
      </form>
      {msg && <div role="alert" className="text-bad mb-2">{msg}</div>}
      <div className="space-y-1">
        {p.projects.map((x) => (
          <div key={x.id} className={`card p-2 flex gap-2 items-center flex-wrap ${x.id === p.current ? 'ring-1 ring-accent' : ''}`}>
            <button className="font-medium hover:underline" onClick={() => p.pick(x.id)}>◈ {x.name}</button>
            {x.isDemo && <span className="chip text-warn">DEMO DATA</span>}
            {x.status === 'archived' && <span className="chip">archived</span>}
            <span className="text-muted">{x.repoPath ?? 'no repository'} · {x.stats.sessions} sessions · {x.stats.tasks} tasks · {x.stats.unfinished} unfinished</span>
            <div className="ml-auto flex gap-1">
              <button className="btn" onClick={() => { const r = prompt('Repository path', x.repoPath ?? ''); if (r !== null) run(() => api(`/api/projects/${x.id}`, { method: 'PATCH', body: { repoPath: r || null } })); }}>Set repo</button>
              <button className="btn" onClick={() => run(() => api(`/api/projects/${x.id}`, { method: 'PATCH', body: { status: x.status === 'archived' ? 'active' : 'archived' } }))}>{x.status === 'archived' ? 'Unarchive' : 'Archive'}</button>
              <button className="btn btn-danger" onClick={() => { const c = prompt(`Permanently delete “${x.name}” and all its history?\nType the project name to confirm:`); if (c) run(() => api(`/api/projects/${x.id}?confirm=${encodeURIComponent(c)}`, { method: 'DELETE' })); }}>Delete…</button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ───────────────────────────── Help ─────────────────────────────
export function HelpPage({ replayGuide }: { replayGuide: () => void }) {
  const [doc, setDoc] = useState('USER_MANUAL');
  const { data, error, reload } = useAsync(() => api<any>(`/api/docs/${doc}`), [doc]);
  return (
    <div className="p-4 max-w-4xl">
      <H right={<><button className="btn" onClick={replayGuide}>Replay guided tour</button><select className="inp" aria-label="Document" value={doc} onChange={(e) => setDoc(e.target.value)}>{['USER_MANUAL', 'KNOWN_LIMITATIONS', 'INTEGRATION', 'ARCHITECTURE', 'DATA_MODEL', 'INSTALLATION'].map((d) => <option key={d} value={d}>{d.replace('_', ' ').toLowerCase()}</option>)}</select></>}>Help</H>
      {error && <ErrorBox error={error} onRetry={reload} />}
      {data && <div className="card p-4" data-testid="help-doc"><Markdown md={data.markdown} /></div>}
    </div>
  );
}
