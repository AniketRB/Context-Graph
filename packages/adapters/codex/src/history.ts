// Read-only importer for Codex local session history ("rollout" files).
// Format verified against openai/codex source (codex-rs/history RolloutLine/RolloutItem and
// app-server/tests/common/rollout.rs): JSON Lines under $CODEX_HOME/sessions/YYYY/MM/DD/rollout-<ts>-<uuid>.jsonl,
// each line {timestamp, type: session_meta|response_item|event_msg|turn_context|compacted|..., payload}.
// Newer Codex versions may compress cold files to .jsonl.zst. This module NEVER writes to those files.
import { createReadStream, existsSync, readdirSync, readFileSync, statSync, openSync, readSync, closeSync } from 'node:fs';
import { join } from 'node:path';
import zlib from 'node:zlib';
import type { Engine } from '@contextgraph/core';
import { now } from '@contextgraph/database';

export interface ParsedRollout {
  meta: {
    id: string;
    timestamp: string | null;
    cwd: string | null;
    cliVersion: string | null;
    originator: string | null;
    source: unknown;
    forkedFromId: string | null;
    git: { commit: string | null; branch: string | null; remote: string | null } | null;
  } | null;
  messages: { role: 'user' | 'assistant'; content: string; ts: string; via: 'event_msg' | 'response_item' }[];
  lines: number;
  unknownTypes: string[];
  parseErrors: number;
}

const INJECTED_PREFIXES = ['<environment_context>', '<user_instructions>', '<permissions instructions>', '# AGENTS.md instructions', '<turn_aborted>', '<user_shell_command>', '<collaboration_mode>', '<system-reminder>'];

function isInjected(text: string) {
  const t = text.trimStart();
  return INJECTED_PREFIXES.some((p) => t.startsWith(p));
}

function textOf(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content))
    return content
      .map((c: any) => (typeof c === 'string' ? c : c?.text ?? ''))
      .filter(Boolean)
      .join('\n');
  return '';
}

export function parseRolloutText(text: string): ParsedRollout {
  const out: ParsedRollout = { meta: null, messages: [], lines: 0, unknownTypes: [], parseErrors: 0 };
  const fromEvents: ParsedRollout['messages'] = [];
  const fromItems: ParsedRollout['messages'] = [];
  const unknown = new Set<string>();
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    out.lines++;
    let o: any;
    try {
      o = JSON.parse(line);
    } catch {
      out.parseErrors++;
      continue;
    }
    const ts = o.timestamp ?? now();
    const p = o.payload ?? {};
    switch (o.type) {
      case 'session_meta': {
        if (out.meta) break; // first meta wins (later ones can appear for resumed/forked histories)
        const g = p.git ?? null;
        out.meta = {
          id: String(p.id ?? p.session_id ?? ''),
          timestamp: p.timestamp ?? ts,
          cwd: p.cwd ?? null,
          cliVersion: p.cli_version ?? null,
          originator: p.originator ?? null,
          source: p.source ?? null,
          forkedFromId: p.forked_from_id ?? null,
          git: g ? { commit: g.commit_hash ?? null, branch: g.branch ?? null, remote: g.repository_url ?? null } : null,
        };
        break;
      }
      case 'event_msg': {
        if (p.type === 'user_message' && typeof p.message === 'string' && !isInjected(p.message)) fromEvents.push({ role: 'user', content: p.message, ts, via: 'event_msg' });
        else if (p.type === 'agent_message' && typeof p.message === 'string') fromEvents.push({ role: 'assistant', content: p.message, ts, via: 'event_msg' });
        break;
      }
      case 'response_item': {
        if (p.type === 'message' && p.channel !== 'analysis' && (p.role === 'user' || p.role === 'assistant')) {
          const t = textOf(p.content);
          if (t && !isInjected(t)) fromItems.push({ role: p.role, content: t, ts, via: 'response_item' });
        }
        break;
      }
      case 'turn_context':
      case 'compacted':
      case 'token_usage_record':
        break;
      default:
        if (o.type) unknown.add(String(o.type));
    }
  }
  // Prefer the event stream (what the user saw); fall back to response items for older/other formats.
  out.messages = fromEvents.length ? fromEvents : fromItems;
  out.unknownTypes = [...unknown];
  return out;
}

export function readRolloutFile(path: string): string {
  const buf = readFileSync(path);
  if (path.endsWith('.zst')) {
    const z: any = zlib as any;
    if (typeof z.zstdDecompressSync !== 'function') throw new Error('This Node.js version cannot read .zst rollout files (requires zlib zstd support, Node >= 22.15)');
    return z.zstdDecompressSync(buf).toString('utf8');
  }
  return buf.toString('utf8');
}

export function listRolloutFiles(codexHome: string): string[] {
  const root = join(codexHome, 'sessions');
  const files: string[] = [];
  if (!existsSync(root)) return files;
  const walk = (dir: string, depth: number) => {
    if (depth > 5) return;
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, ent.name);
      if (ent.isDirectory()) walk(full, depth + 1);
      else if (/^rollout-.*\.jsonl(\.zst)?$/.test(ent.name)) files.push(full);
    }
  };
  walk(root, 0);
  // archived sessions too, if present
  const arch = join(codexHome, 'archived_sessions');
  if (existsSync(arch)) walk(arch, 0);
  return files.sort();
}

export interface ImportReport {
  internalSessionsSkipped: number;
  bytesRead: number;
  parseErrors: number;
  scannedFiles: number;
  changedFiles: number;
  sessionsCreated: number;
  eventsAdded: number;
  eventsSkippedDuplicate: number;
  unassignedSessions: number;
  errors: { file: string; error: string }[];
  unknownRecordTypes: string[];
  liveEvents: number;
}

async function readMeta(path: string): Promise<ParsedRollout['meta']> {
  const source = createReadStream(path);
  const input = path.endsWith('.zst') ? source.pipe((zlib as any).createZstdDecompress()) : source;
  if (input !== source) source.on('error', (error) => input.destroy(error));
  const parts: Buffer[] = [];
  let bytes = 0;
  try {
    for await (const chunk of input) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      const end = buffer.indexOf(10);
      const part = end < 0 ? buffer : buffer.subarray(0, end);
      parts.push(part); bytes += part.length;
      if (bytes > 4 * 1024 * 1024) throw new Error('Session metadata exceeds 4 MiB');
      if (end >= 0) return parseRolloutText(Buffer.concat(parts).toString('utf8')).meta;
    }
    return parseRolloutText(Buffer.concat(parts).toString('utf8')).meta;
  } finally { input.destroy(); source.destroy(); }
}

/** Read a fixed snapshot in bounded chunks. Keep an incomplete final record for the next poll. */
async function readRolloutSlice(path: string, start: number, size: number, preferredStream = '') {
  const out: ParsedRollout = { meta: null, messages: [], lines: 0, unknownTypes: [], parseErrors: 0 };
  if (!size) return { parsed: out, byteOffset: 0, streamKind: preferredStream };
  const source = createReadStream(path, { start, end: size - 1 });
  const compressed = path.endsWith('.zst');
  const input = compressed ? source.pipe((zlib as any).createZstdDecompress()) : source;
  if (compressed) source.on('error', (error) => input.destroy(error));
  const eventMessages: ParsedRollout['messages'] = [];
  const itemMessages: ParsedRollout['messages'] = [];
  const unknown = new Set<string>();
  let parts: Buffer[] = [], lineSize = 0, oversized = false, offset = start, byteOffset = start;
  const consume = (complete: boolean) => {
    const text = oversized ? '' : Buffer.concat(parts).toString('utf8').replace(/\r$/, '');
    if (!complete && text.trim()) {
      try { JSON.parse(text); } catch { return; }
    }
    const parsed = oversized ? null : parseRolloutText(text);
    if (parsed) {
      if (!out.meta) out.meta = parsed.meta;
      for (const message of parsed.messages) (message.via === 'event_msg' ? eventMessages : itemMessages).push(message);
      parsed.unknownTypes.forEach((type) => unknown.add(type));
      out.parseErrors += parsed.parseErrors;
    } else out.parseErrors++;
    out.lines++;
    byteOffset = offset;
  };
  try {
    for await (const chunk of input) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      let begin = 0;
      while (begin < buffer.length) {
        const newline = buffer.indexOf(10, begin);
        const end = newline < 0 ? buffer.length : newline;
        const fragment = buffer.subarray(begin, end);
        lineSize += fragment.length;
        if (lineSize > 64 * 1024 * 1024) { oversized = true; parts = []; }
        else if (!oversized) parts.push(fragment);
        offset += fragment.length + (newline < 0 ? 0 : 1);
        if (newline < 0) break;
        consume(true);
        parts = []; lineSize = 0; oversized = false;
        begin = newline + 1;
      }
    }
    if (lineSize) consume(false);
  } finally { input.destroy(); source.destroy(); }
  const streamKind = preferredStream === 'event_msg' || eventMessages.length ? 'event_msg' : 'response_item';
  out.messages = streamKind === 'event_msg' ? eventMessages : itemMessages;
  out.unknownTypes = [...unknown];
  return { parsed: out, byteOffset: compressed ? size : byteOffset, streamKind };
}

/**
 * Incremental, idempotent import. Unchanged files (same size + mtime) are skipped. Events are deduped by
 * content hash so re-imports and reconnects never duplicate. When `observeLive` is true, newly appended
 * events whose timestamps are recent (< 10 min) are labelled "live"; everything else is "imported".
 */
export async function importCodexHistory(engine: Engine, codexHome: string, opts: { observeLive?: boolean; limitFiles?: number; projectId?: string | null; autoCreateProjects?: boolean; onProgress?: (report: ImportReport) => void } = {}): Promise<ImportReport> {
  const report: ImportReport = { internalSessionsSkipped: 0, bytesRead: 0, parseErrors: 0, scannedFiles: 0, changedFiles: 0, sessionsCreated: 0, eventsAdded: 0, eventsSkippedDuplicate: 0, unassignedSessions: 0, errors: [], unknownRecordTypes: [], liveEvents: 0 };
  const unknown = new Set<string>();
  const files = listRolloutFiles(codexHome).map((file) => ({ file, modified: statSync(file).mtimeMs })).sort((a, b) => b.modified - a.modified).slice(0, opts.limitFiles ?? 100000).map((entry) => entry.file);
  const touchedSessions = new Set<string>();
  for (const file of files) {
    report.scannedFiles++;
    try {
      const st = statSync(file);
      const meta = await readMeta(file);
      if ((meta?.source as any)?.subagent?.other === 'guardian') {
        report.internalSessionsSkipped++;
        opts.onProgress?.(report);
        continue;
      }
      const cur = engine.db.get('SELECT * FROM import_cursors WHERE path = ?', file);
      if (cur && cur.size === st.size && cur.mtime_ms === Math.floor(st.mtimeMs)) {
        if (cur.session_id) touchedSessions.add(cur.session_id);
        opts.onProgress?.(report);
        continue;
      }
      report.changedFiles++;
      // Header discovery is streamed for compressed files too; never decompress a whole file to peek.
      const previousSession = cur?.session_id ? engine.db.get('SELECT external_id FROM sessions WHERE id = ?', cur.session_id) : null;
      const append = !file.endsWith('.zst') && cur?.stream_kind && st.size > cur.size && previousSession?.external_id === meta?.id;
      const start = append ? Number(cur.byte_offset) : 0;
      const { parsed, byteOffset, streamKind } = await readRolloutSlice(file, start, st.size, append ? cur.stream_kind : '');
      parsed.meta ??= meta;
      report.bytesRead += st.size - start;
      report.parseErrors += parsed.parseErrors;
      parsed.unknownTypes.forEach((t) => unknown.add(t));
      if (!parsed.meta?.id) {
        report.errors.push({ file, error: 'no session_meta record found (unsupported or partial file)' });
        continue;
      }
      const m = parsed.meta;
      if (opts.autoCreateProjects && !opts.projectId && m.cwd && !engine.resolveProjectForSession(m.cwd, m.git?.remote ?? null) && !engine.findSessionByExternal('codex', m.id)) {
        engine.createProject({ name: m.cwd.replace(/\\/g, '/').replace(/\/+$/, '').split('/').pop() || 'Imported project', repoPath: m.cwd, repoRemote: m.git?.remote ?? null, description: 'Discovered from the working directory recorded in Codex session metadata.' });
      }
      const { session, created } = engine.upsertSession({
        agent: 'codex',
        externalId: m.id,
        projectId: opts.projectId ?? undefined,
        title: parsed.messages.find((x) => x.role === 'user')?.content.slice(0, 80) ?? '',
        cwd: m.cwd,
        repoRemote: m.git?.remote ?? null,
        gitBranch: m.git?.branch ?? null,
        gitCommit: m.git?.commit ?? null,
        forkedFromExternalId: m.forkedFromId,
        sourceKind: 'imported',
        sourcePath: file,
        startedAt: m.timestamp ?? undefined,
        metadata: { cliVersion: m.cliVersion, originator: m.originator, source: m.source, format: file.endsWith('.zst') ? 'jsonl.zst' : 'jsonl' },
      });
      if (created) report.sessionsCreated++;
      if (!session.projectId) report.unassignedSessions++;
      const isLiveWindow = (ts: string) => opts.observeLive && cur && Date.now() - new Date(ts).getTime() < 10 * 60 * 1000;
      for (const msg of parsed.messages) {
        const live = isLiveWindow(msg.ts);
        const ev = engine.addEvent(session.id, { role: msg.role, content: msg.content, ts: msg.ts, source: live ? 'live' : 'imported', kind: msg.via });
        if (ev) {
          report.eventsAdded++;
          if (live) report.liveEvents++;
        } else report.eventsSkippedDuplicate++;
      }
      await engine.analyzePending(session.id);
      engine.db.run(
        'INSERT INTO import_cursors (path, size, mtime_ms, lines, session_id, updated_at, byte_offset, stream_kind) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(path) DO UPDATE SET size=excluded.size, mtime_ms=excluded.mtime_ms, lines=excluded.lines, session_id=excluded.session_id, updated_at=excluded.updated_at, byte_offset=excluded.byte_offset, stream_kind=excluded.stream_kind',
        file, st.size, Math.floor(st.mtimeMs), parsed.lines + (append ? cur.lines : 0), session.id, now(), byteOffset, streamKind,
      );
      touchedSessions.add(session.id);
      opts.onProgress?.(report);
    } catch (e: any) {
      report.errors.push({ file, error: e?.message ?? String(e) });
    }
  }
  for (const s of touchedSessions) await engine.analyzePending(s);
  report.unknownRecordTypes = [...unknown];
  return report;
}

/** Peek at the first line of a rollout file (used for discovery without full parsing). */
export function peekMeta(path: string): ParsedRollout['meta'] {
  if (path.endsWith('.zst')) return parseRolloutText(readRolloutFile(path)).meta;
  const fd = openSync(path, 'r');
  try {
    const buf = Buffer.alloc(64 * 1024);
    const n = readSync(fd, buf, 0, buf.length, 0);
    const first = buf.subarray(0, n).toString('utf8').split('\n')[0];
    return parseRolloutText(first).meta;
  } finally {
    closeSync(fd);
  }
}
