import { useEffect, useMemo, useRef, useState } from 'react';
import { api, fmt, qs, useAsync } from './api';
import { ErrorBox, ModeChip, Quote, copy } from './ui';
import type { PageProps } from './pages';

type RequirementStatus = 'requested' | 'in_progress' | 'implemented' | 'verified' | 'blocked' | 'deferred' | 'cancelled';
interface Requirement {
  id: string; text: string; status: RequirementStatus; modeIds: string[]; taskId?: string | null;
  evidence: string[]; method?: string; corrected?: boolean;
}
interface RequestRecord {
  id: string; title: string; originalText?: string; eventId: string; sessionId: string; createdAt: string;
  requirements: Requirement[];
  summary: { total: number; verified: number; implemented: number; blocked: number; cancelled: number; remaining: number; percent: number | null };
}
const LABELS: Record<RequirementStatus, string> = { requested: 'Not started', in_progress: 'In progress', implemented: 'Reported implemented', verified: 'Verified complete', blocked: 'Blocked', deferred: 'Deferred', cancelled: 'Removed from scope' };
const SYMBOLS: Record<RequirementStatus, string> = { requested: '○', in_progress: '◑', implemented: '◕', verified: '✓', blocked: '!', deferred: 'Ⅱ', cancelled: '−' };

export function RequestsPage(p: PageProps & { modes: any[]; replayGuide: () => void }) {
  const [sessionId, setSessionId] = useState('');
  const [onlyRemaining, setOnlyRemaining] = useState(false);
  const [query, setQuery] = useState('');
  const [message, setMessage] = useState('');
  const [rebuilding, setRebuilding] = useState(false);
  const [modeId, setModeId] = useState('');
  const [newModeName, setNewModeName] = useState('');
  const [deliverMode, setDeliverMode] = useState(false);
  const [modeBusy, setModeBusy] = useState(false);
  const [modeResult, setModeResult] = useState('');
  useEffect(() => { setSessionId(''); setMessage(''); }, [p.projectId]);
  useEffect(() => { setModeResult(''); setDeliverMode(false); setModeId(''); }, [sessionId]);
  const requests = useAsync(() => api<RequestRecord[]>(`/api/projects/${p.projectId}/requests${qs({ sessionId })}`), [p.projectId, sessionId, p.version]);
  const sessions = useAsync(() => api<any[]>(`/api/sessions${qs({ projectId: p.projectId })}`), [p.projectId, p.version]);
  const workstreams = useAsync(() => sessionId ? api<any[]>(`/api/sessions/${sessionId}/workstreams`) : Promise.resolve([]), [sessionId, p.version]);
  const records = requests.data ?? [];
  const totals = useMemo(() => records.reduce((a, r) => ({ total: a.total + r.summary.total, verified: a.verified + r.summary.verified, implemented: a.implemented + r.summary.implemented, remaining: a.remaining + r.summary.remaining, blocked: a.blocked + r.summary.blocked, cancelled: a.cancelled + (r.summary.cancelled ?? 0) }), { total: 0, verified: 0, implemented: 0, remaining: 0, blocked: 0, cancelled: 0 }), [records]);
  const percent = totals.total ? Math.round(totals.verified / totals.total * 100) : null;
  const filtered = records.filter((r) => (!onlyRemaining || r.summary.remaining > 0) && (!query.trim() || `${r.title} ${r.originalText ?? ''} ${r.requirements.map((x) => x.text).join(' ')}`.toLowerCase().includes(query.trim().toLowerCase())));
  const title = (id: string) => sessions.data?.find((s) => s.id === id)?.title || 'Conversation';
  const rebuild = async () => {
    setRebuilding(true); setMessage('');
    try { await api(`/api/projects/${p.projectId}/requests/rebuild`, { body: {} }); p.refresh(); requests.reload(); setMessage('Request history reviewed. Original messages were preserved.'); }
    catch (e: any) { setMessage(`Could not review history: ${e.message}`); }
    finally { setRebuilding(false); }
  };
  const applyMode = async () => {
    if (!sessionId) return;
    setModeBusy(true); setModeResult('');
    try {
      let selectedId = modeId;
      if (newModeName.trim()) {
        const mode = await api(`/api/projects/${p.projectId}/modes`, { body: { name: newModeName.trim() } });
        selectedId = mode.id;
      }
      if (!selectedId) return;
      const result = await api(`/api/sessions/${sessionId}/mode`, { body: { modeId: selectedId, deliver: deliverMode } });
      setModeResult(`${result.delivery.status === 'submitted' ? 'Submitted to Codex' : 'Organized locally'} · ${result.delivery.detail}`);
      setNewModeName(''); setModeId(selectedId); p.refresh(); workstreams.reload();
    } catch (e: any) { setModeResult(`Mode action failed: ${e.message}`); }
    finally { setModeBusy(false); }
  };
  return (
    <div className="workflow-page" data-testid="requests-page">
      <div className="workflow-heading">
        <div><div className="eyebrow">Your work, kept in view</div><h1>Requests & outcomes</h1><p>See what you asked for, what has evidence, and what still needs attention.</p></div>
        <button className="btn" onClick={p.replayGuide}>Take the guided tour <span aria-hidden>↗</span></button>
      </div>
      <div className="workflow-filters">
        <label className="workflow-field"><span>Conversation</span><select className="inp" aria-label="Requests conversation" value={sessionId} onChange={(e) => setSessionId(e.target.value)}><option value="">All conversations</option>{sessions.data?.map((s) => <option key={s.id} value={s.id}>{s.title || s.externalId || s.id}</option>)}</select></label>
        <label className="workflow-field grow"><span>Find a request</span><input className="inp" type="search" aria-label="Search requests" placeholder="Search requests and requirements…" value={query} onChange={(e) => setQuery(e.target.value)} /></label>
        <label className="flex items-center gap-2 py-2"><input type="checkbox" checked={onlyRemaining} onChange={(e) => setOnlyRemaining(e.target.checked)} /> Remaining work only</label>
      </div>
      {requests.loading && !requests.data && <div className="workflow-loading" role="status"><div className="skeleton w-40 h-5" /><div className="skeleton h-20 mt-3" /><span>Loading tracked requests…</span></div>}
      {requests.error && <ErrorBox error={requests.error} onRetry={requests.reload} />}
      {requests.data && <>
        <div className="outcome-summary" aria-label="Request completion summary" data-testid="request-summary">
          <div className="outcome-primary"><span className="eyebrow">Verified completion</span><strong>{percent === null ? '—' : `${percent}%`}</strong><span>{totals.verified} of {totals.total} required outcomes verified</span><progress max={100} value={percent ?? 0} aria-label="Verified completion" /></div>
          <div className="outcome-stat"><strong>{totals.remaining}</strong><span>still need attention</span></div>
          <div className="outcome-stat"><strong>{totals.implemented}</strong><span>reported implemented</span><small>Verification pending</small></div>
          <div className="outcome-stat"><strong>{totals.blocked}</strong><span>blocked</span>{totals.cancelled > 0 && <small>{totals.cancelled} removed from scope</small>}</div>
        </div>
        <p className="workflow-footnote">Completion measures tracked requirements. An agent’s “done” message is not independent verification. Removed items are shown separately.</p>
        {sessionId && <section className="workstream-strip" aria-label="Conversation workstreams"><span className="eyebrow">Conversation workstreams</span>{workstreams.error && <ErrorBox error={workstreams.error} onRetry={workstreams.reload} />}<div className="flex flex-wrap gap-2">{workstreams.data?.map((w) => <button className={`workstream-chip ${w.isActive ? 'is-active' : ''}`} key={w.id} onClick={() => p.select('branch', w.branchId)}><span style={{ color: w.mode?.color }} aria-hidden>◐</span> {w.mode?.name ?? 'Workstream'}{w.isActive && <span className="text-muted text-[11px]"> · current focus</span>}</button>)}</div><small>Modes are detected automatically. Their branches organize this conversation; agent instructions are sent only when you choose to send them.</small><details className="mode-action"><summary>Set this conversation’s mode</summary><form onSubmit={(e) => { e.preventDefault(); void applyMode(); }} className="grid gap-3 pt-3"><div className="flex flex-wrap gap-3"><label className="workflow-field grow"><span>Choose an existing mode</span><select className="inp" aria-label="Conversation mode" value={modeId} onChange={(e) => { setModeId(e.target.value); setNewModeName(''); }}><option value="">Choose a mode…</option>{p.modes.filter((m) => m.status !== 'archived').map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label><label className="workflow-field grow"><span>Or create a named mode</span><input className="inp" aria-label="Create conversation mode" value={newModeName} onChange={(e) => { setNewModeName(e.target.value); setModeId(''); }} placeholder="Backend revamp" /></label></div><label className="flex gap-2 items-start text-xs"><input className="mt-0.5" type="checkbox" checked={deliverMode} onChange={(e) => setDeliverMode(e.target.checked)} /><span>Also send mode instructions to this Codex conversation.<br /><span className="text-muted">Uses the managed connection. Submission does not guarantee the agent followed the instructions.</span></span></label><button className="btn w-fit" disabled={modeBusy || (!modeId && !newModeName.trim())}>{modeBusy ? 'Applying…' : deliverMode ? 'Apply mode and send instructions' : 'Apply mode locally'}</button>{modeResult && <p role="status" className="text-xs">{modeResult}</p>}</form></details></section>}
        {!records.length && <div className="workflow-empty"><div className="empty-mark" aria-hidden>☷</div><h2>Your next request starts the story.</h2><p>Connect an agent and import a conversation. ContextGraph organizes requested work into modes and keeps unfinished requirements visible.</p><div className="flex gap-2 justify-center flex-wrap"><button className="btn btn-primary" onClick={() => p.goto('integrations')}>Connect an agent</button><button className="btn" onClick={p.replayGuide}>Explore the example</button><button className="btn" disabled={rebuilding} onClick={rebuild}>{rebuilding ? 'Reviewing history…' : 'Review existing history'}</button></div></div>}
        {!!records.length && !filtered.length && <div className="workflow-empty"><h2>No requests match these filters.</h2><button className="btn mt-3" onClick={() => { setOnlyRemaining(false); setQuery(''); }}>Clear filters</button></div>}
        <div className="request-list">{filtered.map((r) => <RequestCard key={r.id} request={r} modes={p.modes} sessionTitle={title(r.sessionId)} select={p.select} saved={() => { p.refresh(); requests.reload(); }} continueWork={() => p.openContext({ sessionId: r.sessionId, requestId: r.id })} />)}</div>
      </>}
      {message && <div role="status" className="workflow-notice">{message}</div>}
    </div>
  );
}

function RequestCard({ request: r, modes, sessionTitle, select, saved, continueWork }: { request: RequestRecord; modes: any[]; sessionTitle: string; select: PageProps['select']; saved: () => void; continueWork: () => void }) {
  const [open, setOpen] = useState(true);
  const [newRequirement, setNewRequirement] = useState('');
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState('');
  const add = async () => {
    setAdding(true); setAddError('');
    try { await api(`/api/requests/${r.id}/requirements`, { body: { text: newRequirement.trim() } }); setNewRequirement(''); saved(); }
    catch (e: any) { setAddError(e.message); }
    finally { setAdding(false); }
  };
  return <article className="request-card" data-testid="request-card">
    <div className="request-header"><div className="min-w-0"><div className="request-meta"><span>{sessionTitle}</span><span aria-hidden>·</span><time dateTime={r.createdAt}>{fmt(r.createdAt)}</time></div><h2><button onClick={() => setOpen(!open)} aria-expanded={open} className="text-left">{r.title}<span className="text-muted ml-2 text-sm" aria-hidden>{open ? '⌃' : '⌄'}</span></button></h2></div><div className="request-score"><strong>{r.summary.percent === null ? '—' : `${r.summary.percent}%`}</strong><span>verified</span></div></div>
    <div className="request-progress"><progress max={100} value={r.summary.percent ?? 0} aria-label={`${r.title}: verified completion`} /><span>{r.summary.verified}/{r.summary.total} verified · {r.summary.remaining} remaining{r.summary.cancelled ? ` · ${r.summary.cancelled} removed` : ''}</span></div>
    {open && <>
      <details className="request-source"><summary>Original request <span className="text-muted">↗ source evidence</span></summary><Quote text={r.originalText || r.title} label={`Original user message · ${r.eventId}`} /><button className="btn mt-2" onClick={() => select('prompt', r.eventId)}>Open source details</button></details>
      <ul className="requirement-list" aria-label={`Requirements for ${r.title}`}>{r.requirements.map((req, i) => <RequirementRow key={req.id} requirement={req} number={i + 1} modes={modes} saved={saved} select={select} />)}</ul>
      <details className="request-add"><summary>Add a missing requirement or accept a suggestion</summary><form className="grid gap-2 pt-3" onSubmit={(e) => { e.preventDefault(); if (newRequirement.trim()) void add(); }}><label className="workflow-field"><span>New required outcome</span><textarea className="inp" aria-label="New required outcome" value={newRequirement} onChange={(e) => setNewRequirement(e.target.value)} placeholder="Describe one outcome you want tracked…" rows={2} required /></label><p className="text-muted text-xs">This explicitly adds to the tracked scope. The original prompt stays unchanged; optional agent suggestions are not added automatically.</p>{addError && <div role="alert" className="text-bad">{addError}</div>}<button className="btn w-fit" disabled={adding || !newRequirement.trim()}>{adding ? 'Adding…' : 'Add to tracked scope'}</button></form></details>
      <footer className="request-footer"><span className="text-muted">{r.summary.implemented > 0 ? `${r.summary.implemented} reported implemented; evidence still needed.` : 'Status corrections preserve the original request.'}</span><button className="btn" onClick={continueWork}>Review context to continue <span aria-hidden>→</span></button></footer>
    </>}
  </article>;
}

function RequirementRow({ requirement: r, number, modes, saved, select }: { requirement: Requirement; number: number; modes: any[]; saved: () => void; select: PageProps['select'] }) {
  const [editing, setEditing] = useState(false);
  const [status, setStatus] = useState(r.status);
  const [evidence, setEvidence] = useState(r.evidence.join('\n'));
  const [text, setText] = useState(r.text);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [undo, setUndo] = useState<{ status: RequirementStatus; text: string } | null>(null);
  const [history, setHistory] = useState<any[] | null>(null);
  useEffect(() => { if (!editing) { setStatus(r.status); setEvidence(r.evidence.join('\n')); setText(r.text); } }, [r.status, r.evidence.join('\n'), r.text, editing]);
  const save = async () => {
    setBusy(true); setError('');
    try { await api(`/api/requirements/${r.id}`, { method: 'PATCH', body: { status, text: text.trim(), evidence: evidence.split('\n').map((x) => x.trim()).filter(Boolean), note: 'User reviewed requirement in Requests & outcomes' } }); setUndo({ status: r.status, text: r.text }); setEditing(false); setSuccess('Saved'); setHistory(null); saved(); }
    catch (e: any) { setError(e.message); }
    finally { setBusy(false); }
  };
  const undoReview = async () => {
    if (!undo) return;
    setBusy(true); setError('');
    try { await api(`/api/requirements/${r.id}`, { method: 'PATCH', body: { ...undo, note: 'User undid the previous review; evidence and audit history preserved' } }); setUndo(null); setSuccess('Previous status and wording restored. Evidence history preserved.'); setHistory(null); saved(); }
    catch (e: any) { setError(e.message); }
    finally { setBusy(false); }
  };
  return <li className={`requirement-row status-${r.status}`} data-testid="requirement-row">
    <div className="requirement-main"><span className="requirement-symbol" aria-label={LABELS[r.status]}>{SYMBOLS[r.status]}</span><div className="min-w-0 grow"><div className="requirement-title"><span className="text-muted text-xs mr-2">{String(number).padStart(2, '0')}</span>{r.text}</div><div className="flex flex-wrap items-center gap-1 mt-1.5"><span className={`requirement-status status-${r.status}`}>{LABELS[r.status]}</span>{r.modeIds.map((id) => { const m = modes.find((x) => x.id === id); return m ? <ModeChip key={id} name={m.name} color={m.color} /> : null; })}{r.corrected && <span className="text-muted text-[11px]">Reviewed by you</span>}</div></div><button className="btn" onClick={() => { setEditing(!editing); setError(''); setSuccess(''); }} aria-expanded={editing} aria-label={`Review requirement ${number}`}>{editing ? 'Close' : 'Review'}</button></div>
    {!!r.evidence.length && !editing && <details className="requirement-evidence"><summary>{r.evidence.length} evidence {r.evidence.length === 1 ? 'reference' : 'references'}</summary><ul>{r.evidence.map((e, i) => <li key={i}>{e}</li>)}</ul></details>}
    {editing && <form className="requirement-editor" onSubmit={(e) => { e.preventDefault(); void save(); }}><label className="workflow-field"><span>Requirement</span><textarea className="inp" aria-label={`Requirement ${number} text`} value={text} onChange={(e) => setText(e.target.value)} rows={2} required /></label><label className="workflow-field"><span>Reviewed status</span><select className="inp" aria-label={`Requirement ${number} status`} value={status} onChange={(e) => setStatus(e.target.value as RequirementStatus)}>{Object.entries(LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label><label className="workflow-field"><span>Evidence or verification notes <span className="text-muted">{status === 'verified' ? '(required for verified completion)' : '(one reference per line)'}</span></span><textarea className="inp" aria-label={`Requirement ${number} evidence`} placeholder="Relevant test result, observed behavior, or your explicit confirmation…" value={evidence} onChange={(e) => setEvidence(e.target.value)} rows={3} required={status === 'verified'} /></label><p className="text-muted text-xs">Record what was checked. An agent’s claim alone should stay “Reported implemented.” Removing an item changes scope; it does not complete it.</p>{error && <div role="alert" className="text-bad">{error}</div>}<div className="flex flex-wrap gap-2"><button className="btn btn-primary" disabled={busy || !text.trim() || (status === 'verified' && !evidence.trim())}>{busy ? 'Saving…' : 'Save review'}</button><button className="btn" type="button" onClick={() => setEditing(false)}>Cancel</button>{r.taskId && <button className="btn" type="button" onClick={() => select('task', r.taskId!)}>Inspect linked task</button>}</div></form>}
    <details className="requirement-evidence" onToggle={(e) => { if (e.currentTarget.open && !history) void api<any[]>(`/api/requirements/${r.id}/history`).then(setHistory).catch((err) => setError(err.message)); }}><summary>Tracking details</summary><p className="my-2">{r.corrected ? 'User-reviewed' : `Derived from conversation · ${r.method ?? 'automatic analysis'}`}. Source messages are preserved.</p>{history?.length ? <ol className="grid gap-1">{history.map((h, i) => <li key={i}>{fmt(h.at)} · {LABELS[h.to as RequirementStatus] ?? h.to}{h.note ? ` · ${h.note}` : ''}</li>)}</ol> : <p>No review history recorded.</p>}</details>
    {error && !editing && <div role="alert" className="text-bad text-xs mt-2">{error}</div>}
    {success && <div className="flex gap-2 items-center mt-2"><span role="status" className="text-good text-xs">{success}</span>{undo && <button className="btn text-xs" disabled={busy} onClick={undoReview}>Undo review</button>}</div>}
  </li>;
}

const GUIDE_STEPS = [
  { title: 'Your conversation can have more than one direction.', text: 'Modes organize areas of work inside a conversation. Keep talking naturally: ContextGraph can detect them, and you can also name one yourself.' },
  { title: 'A new area becomes a connected workstream.', text: 'A screen change may need an API change. UI and Backend get separate work branches, connected by the feature they support.' },
  { title: 'A detour preserves the work you left behind.', text: 'Ask for business analysis in the middle of coding. It gets its own mode; the original UI and Backend requests remain visible.' },
  { title: '“Done” and verified are different.', text: 'A request with ten outcomes is 70% verified when seven have evidence. Reported implementation and blocked work remain visible. Try verifying the next example item.' },
  { title: 'Return with the context you actually need.', text: 'Choose a workstream or unfinished request, inspect its evidence, then prepare context to continue. Checkpoints preserve meaningful return points; alternatives explore other approaches.' },
];

export function GuidedTour({ close }: { close: () => void }) {
  const [step, setStep] = useState(0);
  const [branch, setBranch] = useState('UI');
  const [verifiedExtra, setVerifiedExtra] = useState(false);
  const [copied, setCopied] = useState(false);
  const dialog = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const closeRef = useRef(close); closeRef.current = close;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    title.current?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); closeRef.current(); }
      if (e.key !== 'Tab') return;
      const elements = Array.from(dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled), [href], input, select, textarea, [tabindex="0"]') ?? []).filter((el) => el.getClientRects().length > 0);
      const first = elements[0], last = elements[elements.length - 1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === title.current)) { e.preventDefault(); last?.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
    };
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('keydown', key); previous?.focus(); };
  }, []);
  useEffect(() => { title.current?.focus(); }, [step]);
  useEffect(() => { setBranch(step === 1 ? 'Backend' : step === 2 ? 'Business' : 'UI'); }, [step]);
  const modes = step === 0 ? ['UI'] : step === 1 ? ['UI', 'Backend'] : ['UI', 'Backend', 'Business'];
  return <div className="guide-backdrop"><div ref={dialog} className="guide-dialog" role="dialog" aria-modal="true" aria-labelledby="guide-title" aria-describedby="guide-description" data-testid="guided-tour">
    <div className="guide-top"><span className="eyebrow">A quick introduction</span><span className="chip">INTERACTIVE DEMO · SAMPLE DATA</span><button className="btn ml-auto" onClick={close}>Skip tour</button></div>
    <div className="guide-layout"><div className="guide-copy"><div className="guide-count">{String(step + 1).padStart(2, '0')} <span>/ {String(GUIDE_STEPS.length).padStart(2, '0')}</span></div><h2 id="guide-title" ref={title} tabIndex={-1}>{GUIDE_STEPS[step].title}</h2><p id="guide-description">{GUIDE_STEPS[step].text}</p><div className="guide-steps" aria-label="Guide steps">{GUIDE_STEPS.map((s, i) => <button key={s.title} onClick={() => setStep(i)} aria-label={`Step ${i + 1}: ${s.title}`} aria-current={step === i ? 'step' : undefined} className={step === i ? 'is-active' : ''}>{i + 1}</button>)}</div></div>
      <div className="guide-example" key={step}>
        <div className="eyebrow">Example conversation · Settings redesign</div>
        {step < 3 ? <><div className="example-prompt">{step === 0 ? '“Improve the settings screen.”' : step === 1 ? '“Add API validation for these settings.”' : '“Before we continue, analyze the business impact.”'}</div><div className="example-root">Settings redesign <span>One conversation</span></div><div className="example-branches">{modes.map((m) => <button key={m} className={`example-branch branch-${m.toLowerCase()} ${branch === m ? 'is-selected' : ''}`} onClick={() => setBranch(m)} aria-pressed={branch === m}><span aria-hidden>◐</span><b>{m}</b><small>{m === 'UI' ? 'Screen & interaction' : m === 'Backend' ? 'API & validation' : 'Impact & decisions'}</small></button>)}</div><div className="example-explanation" aria-live="polite">{branch === 'UI' ? 'UI work keeps its original request and remaining tasks.' : branch === 'Backend' ? 'Backend work supports UI through an explicit dependency.' : 'Business analysis is connected, while coding commitments stay preserved.'}</div><small className="text-muted">Select a branch to inspect its purpose. This example does not create real modes or agent threads.</small></> : step === 3 ? <><div className="example-completion"><strong>{verifiedExtra ? '80%' : '70%'}</strong><span>{verifiedExtra ? 8 : 7} of 10 outcomes verified</span></div><progress max={10} value={verifiedExtra ? 8 : 7} aria-label="Example verified completion" /><div className="example-checklist"><div>✓ Seven requirements have verification evidence</div><label><input type="checkbox" checked={verifiedExtra} onChange={(e) => setVerifiedExtra(e.target.checked)} /> I checked the example validation behavior</label><div>! Service integration is blocked</div><div>○ Export option has not started</div></div><small className="text-muted">Sample interaction only. In your workspace, verifying a requirement requires evidence or your confirmation.</small></> : <><div className="example-context"><span className="eyebrow">Continuation preview</span><h3>Continue Backend</h3><p><b>Objective</b> — Validate settings updates.</p><p><b>Preserve</b> — Agreed API fields and UI dependency.</p><p><b>Remaining</b> — Validation, service integration, export.</p><p><b>Evidence</b> — Original prompt and latest checkpoint.</p></div><button className="btn" onClick={async () => setCopied(await copy('EXAMPLE CONTEXT — sample data only\nContinue Backend: validate settings updates. Preserve agreed API fields and UI dependency. Remaining: validation, service integration, export.'))}>{copied ? 'Example copied' : 'Try copying the example context'}</button><small className="text-muted block mt-3">Real context is reviewed before sending. Observing a chat does not automatically control its agent.</small></>}
      </div>
    </div>
    <footer className="guide-footer"><span className="text-muted">Replay anytime from Help or Requests.</span><div className="flex gap-2"><button className="btn" onClick={() => setStep(step - 1)} disabled={step === 0}>Back</button><button className="btn btn-primary" onClick={() => step === GUIDE_STEPS.length - 1 ? close() : setStep(step + 1)}>{step === GUIDE_STEPS.length - 1 ? 'Start exploring' : 'Next'}</button></div></footer>
  </div></div>;
}
