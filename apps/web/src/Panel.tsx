import { useState } from 'react';
import { TASK_STATUSES } from '@contextgraph/shared';
import { api, fmt, useAsync } from './api';
import { Empty, ErrorBox, ModeChip, Quote, Section, Status } from './ui';

export interface PanelCtx {
  projectId: string;
  modes: { id: string; name: string; color: string; status: string }[];
  refresh: () => void;
  openContext: (o: { taskId?: string; modeId?: string; checkpointId?: string }) => void;
  select: (type: string, id: string) => void;
  goto: (page: string) => void;
}

export function DetailPanel({ type, id, ctx }: { type: string; id: string; ctx: PanelCtx }) {
  const { data, error, loading, reload } = useAsync(() => api(`/api/detail/${type}/${id}`), [type, id]);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const act = async (label: string, fn: () => Promise<unknown>) => {
    setBusy(label);
    setMsg(null);
    try {
      await fn();
      reload();
      ctx.refresh();
    } catch (e: any) {
      setMsg(e.message);
    } finally {
      setBusy(null);
    }
  };
  if (loading && !data) return <div className="p-3 text-muted">Loading…</div>;
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  if (!data) return <Empty title="No details" />;
  const d: any = data;
  const modeName = (mid: string) => ctx.modes.find((m) => m.id === mid);

  const ModeEditor = ({ entityType, entityId, links }: { entityType: string; entityId: string; links: any[] }) => {
    const active = new Set(links.filter((l) => !l.removed).map((l) => l.modeId));
    return (
      <Section title="Modes (correct if wrong)">
        <div className="flex flex-wrap gap-1">
          {ctx.modes
            .filter((m) => m.status !== 'archived')
            .map((m) => {
              const on = active.has(m.id);
              const l = links.find((x) => x.modeId === m.id && !x.removed);
              return (
                <button
                  key={m.id}
                  className={`chip cursor-pointer ${on ? 'ring-1 ring-accent' : 'opacity-70'}`}
                  aria-pressed={on}
                  disabled={!!busy}
                  title={l ? `${Math.round(l.confidence * 100)}% · ${l.method}${l.evidence?.length ? ' · ' + l.evidence.join('; ') : ''}` : 'Click to add this mode'}
                  onClick={() => act('modes', () => api('/api/correct-modes', { body: { entityType, entityId, modeIds: on ? [...active].filter((x) => x !== m.id) : [...active, m.id] } }))}
                >
                  <span style={{ color: m.color }}>◐</span> {m.name} {on ? '✓' : '+'} {l?.corrected && '✎'}
                </button>
              );
            })}
        </div>
        {links.some((l) => l.corrected) && (
          <button className="text-accent text-[11px] mt-1" onClick={() => act('clear', () => api('/api/clear-correction', { body: { entityType, entityId } }))}>
            Allow automatic reclassification
          </button>
        )}
        <div className="text-[11px] text-muted mt-1">Evidence: {links.filter((l) => !l.removed).flatMap((l) => l.evidence ?? []).slice(0, 4).join(' · ') || 'none'}</div>
      </Section>
    );
  };

  const Rels = ({ rels, selfId }: { rels: any[]; selfId: string }) =>
    rels?.length ? (
      <Section title="Relationships">
        <ul className="space-y-1">
          {rels.map((r) => (
            <li key={r.id} className="flex items-start gap-1 flex-wrap">
              <span className="chip">{r.sourceId === selfId ? `${r.kind} →` : `← ${r.kind}`}</span>
              <span className="min-w-0 break-words">{r.otherLabel}</span>
              {r.status === 'suggested' && (
                <>
                  <span className="chip text-warn" title={(r.evidence ?? []).join('; ')}>suggested {Math.round(r.confidence * 100)}%</span>
                  <button className="btn" onClick={() => act('acc', () => api(`/api/relationships/${r.id}`, { method: 'PATCH', body: { status: 'accepted' } }))}>Accept</button>
                  <button className="btn" onClick={() => act('rej', () => api(`/api/relationships/${r.id}`, { method: 'PATCH', body: { status: 'rejected' } }))}>Reject</button>
                </>
              )}
              {r.status === 'rejected' && <span className="chip text-muted">rejected</span>}
              <div className="w-full text-[11px] text-muted">{(r.evidence ?? []).join(' · ')} {r.method && `(${r.method})`}</div>
            </li>
          ))}
        </ul>
      </Section>
    ) : null;

  return (
    <div className="p-3 text-[12.5px]" data-testid="detail-panel">
      {msg && <div role="alert" className="mb-2 text-bad">{msg}</div>}
      {d.type === 'task' && (
        <>
          <div className="text-[11px] uppercase text-muted">Task</div>
          <h2 className="text-base font-semibold break-words">{d.task.title}</h2>
          <div className="flex flex-wrap gap-1 my-1 items-center">
            <Status s={d.task.status} />
            <span className="chip">phase: {d.task.phase}</span>
            <span className="chip" title="How this task was identified">{d.task.method} · {Math.round(d.task.confidence * 100)}%</span>
          </div>
          <Section title="Actions">
            <div className="flex flex-wrap gap-1 items-center">
              <select className="inp" aria-label="Change status" value={d.task.status} disabled={!!busy} onChange={(e) => act('status', () => api(`/api/tasks/${d.task.id}`, { method: 'PATCH', body: { status: e.target.value, reason: 'Changed by user in UI', evidence: ['user confirmed in UI'] } }))}>
                {TASK_STATUSES.map((s) => <option key={s}>{s}</option>)}
              </select>
              <button className="btn" onClick={() => act('cp', () => api(`/api/projects/${ctx.projectId}/checkpoints`, { body: { title: `Checkpoint: ${d.task.title}`.slice(0, 120), taskId: d.task.id } }))}>⚑ Checkpoint</button>
              <button className="btn btn-primary" onClick={() => ctx.openContext({ taskId: d.task.id })}>Get context to resume</button>
            </div>
            <div className="text-[11px] text-muted mt-1">Agents cannot complete tasks without evidence; you decide when work is verified/completed.</div>
          </Section>
          {d.task.nextAction && <Section title="Next action"><div>{d.task.nextAction}</div></Section>}
          <ModeEditor entityType="task" entityId={d.task.id} links={d.modes} />
          {d.origin && (
            <Section title="Original prompt">
              <Quote text={d.origin.content} label={`${fmt(d.origin.ts)} · ${d.origin.id}`} />
              {d.intents.length > 1 && <div className="text-[11px] text-muted">This prompt contained {d.intents.length} intentions: {d.intents.map((i: any) => `“${i.text.slice(0, 50)}”`).join(', ')}</div>}
            </Section>
          )}
          {d.response && <Section title="Agent response"><Quote text={d.response.content} label={fmt(d.response.ts)} /></Section>}
          <Section title="Status history (with evidence)">
            <ul className="space-y-1">
              {d.history.map((h: any, i: number) => (
                <li key={i}>
                  <span className="text-muted">{fmt(h.at)}</span> {h.from ?? '∅'} → <b>{h.to}</b> <span className="text-muted">({h.source})</span>
                  <div className="text-[11px] text-muted break-words">{h.reason}{h.evidence?.length ? ' — ' + h.evidence.join('; ') : ''}</div>
                </li>
              ))}
            </ul>
          </Section>
          <Rels rels={d.relationships} selfId={d.task.id} />
          {d.task.files.length > 0 && <Section title="Files">{d.task.files.map((f: string) => <div key={f}><code>{f}</code></div>)}</Section>}
          <Section title="Sessions">{d.sessions.map((s: any) => <div key={s.id}>{s.title || s.id} <span className="text-muted">· {s.sourceKind}</span></div>)}</Section>
          {d.decisions.length > 0 && <Section title="Decisions">{d.decisions.map((x: any) => <div key={x.id}>✦ {x.title}</div>)}</Section>}
          {d.checkpoints.length > 0 && (
            <Section title="Checkpoint history">
              {d.checkpoints.map((c: any) => <button key={c.id} className="block text-left text-accent hover:underline" onClick={() => ctx.select('checkpoint', c.id)}>⚑ {c.title} <span className="text-muted">{fmt(c.createdAt)}</span></button>)}
            </Section>
          )}
        </>
      )}
      {d.type === 'prompt' && (
        <>
          <div className="text-[11px] uppercase text-muted">Prompt</div>
          <Quote text={d.event.content} label={`${fmt(d.event.ts)} · ${d.event.source} · session “${(d.session.title || d.session.id).slice(0, 40)}”`} />
          {d.response && <Section title="Agent response"><Quote text={d.response.content} label={fmt(d.response.ts)} /></Section>}
          <Section title="Intentions detected">
            {d.intents.length ? d.intents.map((i: any) => (
              <div key={i.id} className="mb-1">
                <div>“{i.text}”</div>
                <div className="flex gap-1 flex-wrap items-center">
                  {i.modes.map((m: any) => <ModeChip key={m.modeId} name={m.modeName} color={m.color} confidence={m.confidence} corrected={m.corrected} />)}
                  <span className="text-[11px] text-muted">{i.method} · {Math.round(i.confidence * 100)}%</span>
                </div>
              </div>
            )) : <span className="text-muted">None recorded.</span>}
          </Section>
          <ModeEditor entityType="event" entityId={d.event.id} links={d.modes} />
          {d.tasks.length > 0 && <Section title="Tasks from this prompt">{d.tasks.map((t: any) => <button key={t.id} className="block text-accent hover:underline text-left" onClick={() => ctx.select('task', t.id)}>☐ {t.title} <Status s={t.status} /></button>)}</Section>}
        </>
      )}
      {d.type === 'mode' && (
        <>
          <div className="text-[11px] uppercase text-muted">Mode</div>
          <h2 className="text-base font-semibold">{d.mode.name} {d.mode.isActive && <span className="chip text-accent">● active</span>}</h2>
          <div className="text-muted">{d.mode.description}</div>
          <div className="flex gap-1 my-2 flex-wrap">
            <button className="btn" disabled={d.mode.isActive} title={d.mode.isActive ? 'Already active' : ''} onClick={() => act('act', () => api(`/api/modes/${d.mode.id}/activate`, { body: {} }))}>Activate</button>
            <button className="btn" onClick={() => ctx.openContext({ modeId: d.mode.id })}>Context for this mode</button>
            <button className="btn" onClick={() => ctx.goto('modes')}>Manage modes</button>
          </div>
          <Section title={`Tasks (${d.tasks.length})`}>{d.tasks.map((t: any) => <button key={t.id} className="block text-left hover:underline" onClick={() => ctx.select('task', t.id)}>☐ {t.title} <Status s={t.status} /></button>)}</Section>
          <Section title={`Checkpoints (${d.checkpoints.length})`}>{d.checkpoints.slice(0, 8).map((c: any) => <div key={c.id}>⚑ {c.title}</div>)}</Section>
          <Section title={`Decisions (${d.decisions.length})`}>{d.decisions.slice(0, 8).map((x: any) => <div key={x.id}>✦ {x.title}</div>)}</Section>
        </>
      )}
      {d.type === 'checkpoint' && (
        <>
          <div className="text-[11px] uppercase text-muted">Checkpoint · {d.checkpoint.trigger}</div>
          <h2 className="text-base font-semibold break-words">{d.checkpoint.title}</h2>
          <div className="text-muted">{fmt(d.checkpoint.createdAt)} · {d.checkpoint.provenance}</div>
          <div className="flex gap-1 my-2 flex-wrap">
            <button className="btn btn-primary" onClick={() => ctx.openContext({ checkpointId: d.checkpoint.id, taskId: d.checkpoint.taskId ?? undefined })}>Context from here</button>
            <button className="btn" onClick={() => ctx.goto('branches')}>Branch from here…</button>
          </div>
          {d.checkpoint.summary && <Section title="Derived summary (see sources below)"><div>{d.checkpoint.summary}</div></Section>}
          {d.checkpoint.decisions.length > 0 && <Section title="Decisions"><ul className="list-disc pl-4">{d.checkpoint.decisions.map((x: string, i: number) => <li key={i}>{x}</li>)}</ul></Section>}
          <Section title="Completed"><ul className="list-disc pl-4">{d.checkpoint.completed.map((x: string, i: number) => <li key={i}>{x}</li>)}</ul></Section>
          <Section title="Unfinished"><ul className="list-disc pl-4">{d.checkpoint.unfinished.map((x: string, i: number) => <li key={i}>{x}</li>)}</ul></Section>
          {d.checkpoint.nextSteps.length > 0 && <Section title="Next steps"><ul className="list-disc pl-4">{d.checkpoint.nextSteps.map((x: string, i: number) => <li key={i}>{x}</li>)}</ul></Section>}
          {d.checkpoint.gitState && <Section title="Git state (read-only snapshot)"><div>branch <code>{d.checkpoint.gitState.branch}</code>, {d.checkpoint.gitState.dirtyFiles} uncommitted file(s)</div></Section>}
          <Section title="Source evidence">{d.sourceEvents.length ? d.sourceEvents.map((e: any) => <Quote key={e.id} text={e.content} label={`${e.role} · ${fmt(e.ts)}`} />) : <span className="text-muted">No source events (manual checkpoint).</span>}</Section>
          {d.branches.length > 0 && <Section title="Branches from here">{d.branches.map((b: any) => <button key={b.id} className="block text-accent hover:underline" onClick={() => ctx.select('branch', b.id)}>⑂ {b.name} <span className="text-muted">({b.kind}, {b.status})</span></button>)}</Section>}
          <div className="text-[11px] text-muted">Restoring context never changes your files or Git history.</div>
        </>
      )}
      {d.type === 'decision' && (
        <>
          <div className="text-[11px] uppercase text-muted">Decision</div>
          <h2 className="text-base font-semibold break-words">{d.decision.title}</h2>
          <div className="text-muted">{fmt(d.decision.createdAt)} · {d.decision.method}</div>
          {d.decision.rationale && <p className="my-1">{d.decision.rationale}</p>}
          {d.source && <Section title="Source"><Quote text={d.source.content} label={`${d.source.role} · ${fmt(d.source.ts)}`} /></Section>}
          {d.task && <Section title="Task"><button className="text-accent hover:underline" onClick={() => ctx.select('task', d.task.id)}>☐ {d.task.title}</button></Section>}
          <ModeEditor entityType="decision" entityId={d.decision.id} links={d.modes} />
        </>
      )}
      {d.type === 'branch' && (
        <>
          <div className="text-[11px] uppercase text-muted">Branch · {d.branch.kind}</div>
          <h2 className="text-base font-semibold break-words">{d.branch.name}</h2>
          <div className="flex gap-1 flex-wrap my-1">
            <span className="chip">{d.branch.status}</span>
            <span className="chip" title="native-fork = Codex thread/fork; context-based = new conversation seeded from a context package">{d.branch.continuation === 'native-fork' ? 'native fork' : d.branch.continuation === 'context-based' ? 'context-based continuation' : 'no continuation'}</span>
          </div>
          <p className="text-muted">{d.branch.description}</p>
          <div className="text-[11px] text-muted">Conversation branch only — no Git branch is created and no files are changed.</div>
          <div className="flex gap-1 my-2 flex-wrap">
            <button className="btn" disabled={d.branch.status === 'selected'} onClick={() => act('sel', () => api(`/api/branches/${d.branch.id}/select`, { body: {} }))}>Select as preferred</button>
            <button className="btn" disabled={d.branch.status === 'archived'} onClick={() => act('arch', () => api(`/api/branches/${d.branch.id}`, { method: 'PATCH', body: { status: 'archived' } }))}>Archive</button>
            <button className="btn" onClick={() => ctx.goto('branches')}>Compare…</button>
          </div>
          <Section title={`Tasks (${d.tasks.length})`}>{d.tasks.map((t: any) => <div key={t.id}>☐ {t.title} <Status s={t.status} /></div>)}</Section>
          <Section title={`Decisions (${d.decisions.length})`}>{d.decisions.map((x: any) => <div key={x.id}>✦ {x.title}</div>)}</Section>
        </>
      )}
      {d.type === 'session' && (
        <>
          <div className="text-[11px] uppercase text-muted">Session · {d.session.agent}</div>
          <h2 className="text-base font-semibold break-words">{d.session.title || d.session.id}</h2>
          <div className="text-muted">{d.session.sourceKind} · {d.session.eventCount} events · {fmt(d.session.startedAt)}</div>
          <Rels rels={d.relationships} selfId={d.session.id} />
          <Section title="Conversation">{d.events.slice(0, 60).map((e: any) => <Quote key={e.id} text={e.content} label={`${e.role} · ${fmt(e.ts)}`} />)}</Section>
        </>
      )}
      {d.type === 'project' && (
        <>
          <h2 className="text-base font-semibold">{d.project.name}</h2>
          <div className="text-muted">{d.project.repoPath ?? 'No repository linked'}</div>
          <div className="grid grid-cols-2 gap-1 my-2">{Object.entries(d.stats).map(([k, v]) => <div key={k} className="card px-2 py-1"><div className="text-[10px] uppercase text-muted">{k}</div><b>{String(v)}</b></div>)}</div>
        </>
      )}
    </div>
  );
}
