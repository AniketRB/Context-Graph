// Persistent, ordered workflow event log.
// Every mutation (from the HTTP server, the MCP server process, or importers) appends a row to
// `workflow_events`. The HTTP server tails this table and pushes new rows to browsers over SSE,
// which is how changes made by a *separate* MCP process show up live without a page refresh.
import { EventEmitter } from 'node:events';
import type { Db } from '@contextgraph/database';
import { now, parseJson } from '@contextgraph/database';
import type { SourceKind, WorkflowEvent, WorkflowEventType } from '@contextgraph/shared';

export function appendEvent(
  db: Db,
  e: { type: WorkflowEventType; projectId?: string | null; entityType?: string | null; entityId?: string | null; source: SourceKind; payload?: Record<string, unknown> },
): number {
  const r = db.run(
    'INSERT INTO workflow_events (type, project_id, entity_type, entity_id, source, payload, created_at) VALUES (?,?,?,?,?,?,?)',
    e.type,
    e.projectId ?? null,
    e.entityType ?? null,
    e.entityId ?? null,
    e.source,
    e.payload ?? {},
    now(),
  );
  return r.lastInsertRowid;
}

export function rowToEvent(r: Record<string, any>): WorkflowEvent {
  return {
    id: r.id,
    type: r.type,
    projectId: r.project_id,
    entityType: r.entity_type,
    entityId: r.entity_id,
    source: r.source,
    payload: parseJson(r.payload, {}),
    createdAt: r.created_at,
  };
}

export function eventsSince(db: Db, afterId: number, limit = 500): WorkflowEvent[] {
  return db.all('SELECT * FROM workflow_events WHERE id > ? ORDER BY id ASC LIMIT ?', afterId, limit).map(rowToEvent);
}

export function latestEventId(db: Db): number {
  return (db.get('SELECT COALESCE(MAX(id),0) AS m FROM workflow_events')?.m as number) ?? 0;
}

/**
 * Polls the event table and emits every new event exactly once (by id), regardless of which
 * process wrote it. Ephemeral events (streaming deltas) bypass the table via `emitEphemeral`.
 */
export class EventTailer extends EventEmitter {
  private cursor: number;
  private timer: NodeJS.Timeout | null = null;
  constructor(private db: Db, private intervalMs = 400) {
    super();
    this.cursor = latestEventId(db);
  }
  start() {
    if (this.timer) return;
    this.timer = setInterval(() => this.poll(), this.intervalMs);
    this.timer.unref?.();
  }
  poll() {
    try {
      for (;;) {
        const batch = eventsSince(this.db, this.cursor, 500);
        for (const e of batch) {
          this.cursor = e.id;
          this.emit('event', e);
        }
        if (batch.length < 500) break;
      }
    } catch (err) {
      this.emit('error', err);
    }
  }
  emitEphemeral(e: Omit<WorkflowEvent, 'id' | 'createdAt'>) {
    this.emit('event', { ...e, id: 0, createdAt: now() });
  }
  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
