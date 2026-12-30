// SQLite access layer built on Node's built-in `node:sqlite` (no native build step).
// See docs/ARCHITECTURE.md "Deviations" for why this replaces Drizzle + better-sqlite3.
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { MIGRATIONS } from './migrations.ts';

// Silence only the node:sqlite ExperimentalWarning; keep every other warning.
const origEmit = process.emitWarning;
process.emitWarning = function (warning: any, ...args: any[]) {
  const msg = typeof warning === 'string' ? warning : warning?.message;
  if (typeof msg === 'string' && msg.includes('SQLite is an experimental feature')) return;
  return (origEmit as any).call(process, warning, ...args);
} as any;

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { DatabaseSync } = await import('node:sqlite');

export type Row = Record<string, any>;

export function defaultDataDir(): string {
  return process.env.CONTEXTGRAPH_DATA_DIR || join(homedir(), '.contextgraph');
}
export function defaultDbPath(): string {
  return join(defaultDataDir(), 'contextgraph.db');
}

export class Db {
  readonly path: string;
  private db: InstanceType<typeof DatabaseSync>;
  private stmtCache = new Map<string, any>();

  constructor(path: string = defaultDbPath()) {
    this.path = path;
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec('PRAGMA busy_timeout = 5000;');
    this.migrate();
  }

  private migrate() {
    this.db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)');
    const applied = new Set(this.all('SELECT version FROM schema_migrations').map((r) => r.version as number));
    for (const m of MIGRATIONS) {
      if (applied.has(m.version)) continue;
      this.tx(() => {
        this.db.exec(m.sql);
        this.run('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)', m.version, now());
      });
    }
  }

  private prep(sql: string) {
    let s = this.stmtCache.get(sql);
    if (!s) {
      s = this.db.prepare(sql);
      this.stmtCache.set(sql, s);
    }
    return s;
  }

  all(sql: string, ...params: any[]): Row[] {
    return this.prep(sql).all(...params.map(norm)) as Row[];
  }
  get(sql: string, ...params: any[]): Row | undefined {
    return this.prep(sql).get(...params.map(norm)) as Row | undefined;
  }
  run(sql: string, ...params: any[]): { changes: number; lastInsertRowid: number } {
    const r = this.prep(sql).run(...params.map(norm));
    return { changes: Number(r.changes), lastInsertRowid: Number(r.lastInsertRowid) };
  }
  exec(sql: string) {
    this.db.exec(sql);
  }

  private depth = 0;
  tx<T>(fn: () => T): T {
    if (this.depth > 0) {
      this.depth++;
      try {
        return fn();
      } finally {
        this.depth--;
      }
    }
    this.db.exec('BEGIN IMMEDIATE');
    this.depth++;
    try {
      const out = fn();
      this.db.exec('COMMIT');
      return out;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    } finally {
      this.depth--;
    }
  }

  close() {
    this.db.close();
  }
}

function norm(v: any) {
  if (v === undefined) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v !== null && typeof v === 'object') return JSON.stringify(v);
  return v;
}

export function now(): string {
  return new Date().toISOString();
}
export function newId(prefix: string): string {
  return `${prefix}_${randomUUID().replace(/-/g, '').slice(0, 20)}`;
}
export function parseJson<T>(s: unknown, fallback: T): T {
  if (typeof s !== 'string' || !s) return fallback;
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
}
/** Normalize any timestamp-ish value to ISO-8601 UTC. */
export function toIso(v: string | number | Date | null | undefined): string {
  if (v === null || v === undefined || v === '') return now();
  const d = new Date(v);
  return isNaN(d.getTime()) ? now() : d.toISOString();
}
