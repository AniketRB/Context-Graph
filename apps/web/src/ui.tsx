import { useState, type ReactNode } from 'react';
import { marked } from 'marked';
import DOMPurify from 'dompurify';

export const TYPE_ICON: Record<string, string> = { project: '◈', session: '◷', mode: '◐', task: '☐', checkpoint: '⚑', decision: '✦', branch: '⑂', prompt: '❝' };
export const STATUS_ICON: Record<string, string> = { identified: '○', planned: '◔', in_progress: '◑', paused: '❚❚', blocked: '⛔', implemented: '◕', verified: '✔', completed: '✔✔', abandoned: '✕' };
export const STATUS_TONE: Record<string, string> = { blocked: 'text-bad', abandoned: 'text-muted', completed: 'text-good', verified: 'text-good', paused: 'text-warn', implemented: 'text-warn' };

export function Status({ s }: { s: string }) {
  return (
    <span className={`chip ${STATUS_TONE[s] ?? ''}`} title={`Status: ${s}`}>
      <span aria-hidden>{STATUS_ICON[s] ?? '•'}</span>
      {s.replace('_', ' ')}
    </span>
  );
}

export function ModeChip({ name, color, corrected, confidence }: { name: string; color?: string; corrected?: boolean; confidence?: number }) {
  return (
    <span className="chip" title={confidence !== undefined ? `confidence ${Math.round(confidence * 100)}%${corrected ? ' · user-corrected' : ''}` : undefined}>
      <span aria-hidden style={{ color }}>◐</span>
      {name}
      {corrected && <span aria-label="corrected by user">✎</span>}
    </span>
  );
}

export function Empty({ title, hint, children }: { title: string; hint?: string; children?: ReactNode }) {
  return (
    <div className="p-8 text-center text-muted">
      <div className="text-base font-medium text-fg">{title}</div>
      {hint && <div className="mt-1 max-w-md mx-auto">{hint}</div>}
      {children && <div className="mt-3 flex gap-2 justify-center flex-wrap">{children}</div>}
    </div>
  );
}

export function ErrorBox({ error, onRetry }: { error: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="m-3 p-3 rounded border border-bad text-bad bg-panel">
      <b>Something went wrong.</b> {error}
      {onRetry && (
        <button className="btn ml-2" onClick={onRetry}>
          Retry
        </button>
      )}
    </div>
  );
}

export function Section({ title, children, right }: { title: string; children: ReactNode; right?: ReactNode }) {
  return (
    <section className="mb-4">
      <div className="flex items-center justify-between mb-1">
        <h3 className="text-[11px] uppercase tracking-wide text-muted font-semibold">{title}</h3>
        {right}
      </div>
      {children}
    </section>
  );
}

export function Markdown({ md }: { md: string }) {
  // Context packages contain untrusted conversation text. Block active HTML and remote media.
  const html = marked.parse(md, { async: false, gfm: true }) as string;
  const clean = DOMPurify.sanitize(html, { USE_PROFILES: { html: true }, FORBID_TAGS: ['img', 'video', 'audio', 'source', 'iframe', 'form', 'input', 'style'], FORBID_ATTR: ['style'] });
  return <div className="md" dangerouslySetInnerHTML={{ __html: clean }} />;
}

export function Quote({ text, label }: { text: string; label?: string }) {
  const [open, setOpen] = useState(false);
  const long = text.length > 420;
  return (
    <div className="border-l-2 border-line pl-2 my-1 text-[12.5px] whitespace-pre-wrap break-words">
      {label && <div className="text-[11px] text-muted mb-0.5">{label}</div>}
      {long && !open ? text.slice(0, 420) + '…' : text}
      {long && (
        <button className="ml-1 text-accent" onClick={() => setOpen(!open)}>
          {open ? 'less' : 'more'}
        </button>
      )}
    </div>
  );
}

export async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
}

export function download(name: string, content: string, type = 'text/markdown') {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}
