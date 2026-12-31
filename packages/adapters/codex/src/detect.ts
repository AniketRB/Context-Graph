import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import type { Capability } from '@contextgraph/shared';
import { listRolloutFiles } from './history.ts';

export function codexHome(): string {
  return process.env.CODEX_HOME || join(homedir(), '.codex');
}

export function findCodexBinary(): string | null {
  if (process.env.CODEX_BIN && existsSync(process.env.CODEX_BIN)) return process.env.CODEX_BIN;
  const names = process.platform === 'win32' ? ['codex.exe', 'codex.cmd', 'codex'] : ['codex'];
  for (const dir of (process.env.PATH || '').split(delimiter)) for (const n of names) if (dir && existsSync(join(dir, n))) return join(dir, n);
  return null;
}

export function codexInvocation(binary: string, args: string[]) {
  return /\.(?:mjs|cjs|js)$/i.test(binary) ? { command: process.env.CONTEXTGRAPH_NODE_BINARY || process.execPath, args: [binary, ...args] } : { command: binary, args };
}

function runCodex(binary: string, args: string[]) {
  const invocation = codexInvocation(binary, args);
  return execFileSync(invocation.command, invocation.args, { encoding: 'utf8', timeout: 8000, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
}

export interface CodexDetection {
  binary: string | null;
  version: string | null;
  home: string;
  homeExists: boolean;
  sessionFiles: number;
  compressedFiles: number;
  authenticated: boolean | null;
  authDetail: string;
  mcpRegistered: boolean | null;
  mcpDetail: string;
  appServerValidated: { ok: boolean; at: string; detail: string } | null;
}

export function detectCodex(prev?: Partial<CodexDetection>): CodexDetection {
  const binary = findCodexBinary();
  let version: string | null = null;
  let authenticated: boolean | null = null;
  let authDetail = 'Codex CLI not found';
  let mcpRegistered: boolean | null = null;
  let mcpDetail = 'Codex CLI not found';
  if (binary) {
    try {
      version = runCodex(binary, ['--version']).trim();
    } catch (e: any) {
      version = null;
    }
    try {
      // Uses the official status command; ContextGraph never reads credential files.
      const out = runCodex(binary, ['login', 'status']);
      authenticated = true;
      authDetail = out.trim().split('\n')[0] || 'Logged in';
    } catch (e: any) {
      authenticated = false;
      authDetail = String(e?.stdout || e?.stderr || e?.message || 'Not logged in').trim().split('\n')[0];
    }
    try {
      const out = runCodex(binary, ['mcp', 'list']);
      mcpRegistered = /contextgraph/i.test(out);
      mcpDetail = mcpRegistered ? 'contextgraph is listed by `codex mcp list`' : 'contextgraph is not registered with Codex yet';
    } catch (e: any) {
      mcpRegistered = null;
      mcpDetail = 'Could not run `codex mcp list`: ' + String(e?.message ?? e).split('\n')[0];
    }
  }
  const home = codexHome();
  const files = existsSync(home) ? listRolloutFiles(home) : [];
  return {
    binary,
    version,
    home,
    homeExists: existsSync(home),
    sessionFiles: files.length,
    compressedFiles: files.filter((f) => f.endsWith('.zst')).length,
    authenticated,
    authDetail,
    mcpRegistered,
    mcpDetail,
    appServerValidated: prev?.appServerValidated ?? null,
  };
}

/** Capability registry: every Codex-related action in the UI is enabled/disabled from this list. */
export function codexCapabilities(d: CodexDetection, opts: { historyOptIn: boolean; watching: boolean; appServerRunning: boolean }): Capability[] {
  const noBin = 'Codex CLI not found on PATH (set CODEX_BIN or install @openai/codex).';
  const auth = d.authenticated === false ? ` Not authenticated: ${d.authDetail}. Run \`codex login\` in a terminal.` : '';
  const as = d.appServerValidated;
  const appServer = !d.binary ? 'unavailable' : as?.ok ? 'supported' : 'untested';
  return [
    { key: 'discovery', label: 'Codex detection', state: d.binary ? 'supported' : 'unavailable', detail: d.binary ? `${d.version ?? 'unknown version'} at ${d.binary}` : noBin },
    {
      key: 'history',
      label: 'Session history import',
      state: !d.homeExists ? 'unavailable' : opts.historyOptIn ? 'supported' : 'opt-in',
      detail: !d.homeExists
        ? `No Codex home at ${d.home}.`
        : `${d.sessionFiles} rollout file(s) in ${d.home}/sessions${d.compressedFiles ? ` (${d.compressedFiles} compressed)` : ''}. Read-only.${opts.historyOptIn ? '' : ' Enable in Integration settings.'}`,
    },
    {
      key: 'live_capture',
      label: 'Incremental capture of Codex CLI/IDE sessions',
      state: !d.homeExists ? 'unavailable' : opts.watching ? 'supported' : 'opt-in',
      detail: 'Polls rollout files for appended events (delayed by the poll interval; not a push stream). Recent events are labelled "live", older ones "imported".',
    },
    { key: 'thread_create', label: 'Create managed thread', state: appServer, detail: !d.binary ? noBin : `Via official \`codex app-server\` (thread/start).${as ? ' Last validation: ' + as.detail : ' Not yet validated on this machine.'}` },
    { key: 'thread_resume', label: 'Resume thread', state: appServer, detail: 'thread/resume via App Server.' },
    { key: 'thread_fork', label: 'Native fork (for exploratory branches)', state: appServer, detail: 'thread/fork via App Server. Without it, branches use context-based continuation (clearly labelled).' },
    { key: 'prompt_submit', label: 'Submit prompts & stream responses', state: !d.binary ? 'unavailable' : d.authenticated === false ? 'unavailable' : appServer, detail: `turn/start + item/agentMessage/delta.${auth}` },
    { key: 'approvals', label: 'Approvals in managed sessions', state: appServer, detail: 'Command/file-change approval requests are shown in ContextGraph and answered accept/decline. Codex sandboxing is unchanged.' },
    {
      key: 'active_session_control',
      label: 'Control independently running Codex CLI/IDE/desktop sessions',
      state: 'unsupported',
      detail: 'Codex exposes no supported way for a third party to inject prompts into a session it did not start. Use MCP context retrieval, copyable context packages, or continue in a managed thread.',
    },
    { key: 'mcp', label: 'ContextGraph MCP tools inside Codex', state: !d.binary ? 'unavailable' : d.mcpRegistered ? 'supported' : 'opt-in', detail: d.mcpDetail },
  ];
}
