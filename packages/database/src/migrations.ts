// Append-only migrations. Never edit a migration that has shipped; add a new one.
export const MIGRATIONS: { version: number; sql: string }[] = [
  {
    version: 1,
    sql: `
CREATE TABLE projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  repo_path TEXT,
  repo_remote TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE repositories (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  path TEXT,
  remote TEXT,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX idx_repositories_path ON repositories(project_id, path);

CREATE TABLE agents (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  version TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  agent TEXT NOT NULL,
  external_id TEXT,
  title TEXT NOT NULL DEFAULT '',
  cwd TEXT,
  repo_remote TEXT,
  git_branch TEXT,
  git_commit TEXT,
  forked_from_external_id TEXT,
  source_kind TEXT NOT NULL,
  source_path TEXT,
  started_at TEXT NOT NULL,
  last_event_at TEXT NOT NULL,
  metadata TEXT NOT NULL DEFAULT '{}',
  association_method TEXT,
  branch_id TEXT,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX idx_sessions_external ON sessions(agent, external_id);
CREATE INDEX idx_sessions_project ON sessions(project_id, last_event_at);

CREATE TABLE conversation_events (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  role TEXT NOT NULL,
  kind TEXT NOT NULL,
  content TEXT NOT NULL,
  ts TEXT NOT NULL,
  hash TEXT NOT NULL,
  source TEXT NOT NULL,
  raw TEXT,
  analyzed INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX idx_events_hash ON conversation_events(session_id, hash);
CREATE INDEX idx_events_session ON conversation_events(session_id, seq);
CREATE INDEX idx_events_ts ON conversation_events(ts);

CREATE TABLE modes (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  slug TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  keywords TEXT NOT NULL DEFAULT '[]',
  color TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  is_active INTEGER NOT NULL DEFAULT 0,
  origin TEXT NOT NULL,
  merged_into TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX idx_modes_slug ON modes(project_id, slug);

-- Many-to-many: any entity can belong to many modes.
CREATE TABLE mode_links (
  mode_id TEXT NOT NULL REFERENCES modes(id) ON DELETE CASCADE,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  confidence REAL NOT NULL DEFAULT 1,
  method TEXT NOT NULL,
  evidence TEXT NOT NULL DEFAULT '[]',
  corrected INTEGER NOT NULL DEFAULT 0,
  removed INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  PRIMARY KEY (mode_id, entity_type, entity_id)
);
CREATE INDEX idx_mode_links_entity ON mode_links(entity_type, entity_id);

CREATE TABLE intents (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  session_id TEXT REFERENCES sessions(id) ON DELETE CASCADE,
  event_id TEXT REFERENCES conversation_events(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  confidence REAL NOT NULL,
  method TEXT NOT NULL,
  evidence TEXT NOT NULL DEFAULT '[]',
  correction_status TEXT NOT NULL DEFAULT 'auto',
  created_at TEXT NOT NULL
);
CREATE INDEX idx_intents_event ON intents(event_id);
CREATE INDEX idx_intents_project ON intents(project_id, created_at);

CREATE TABLE tasks (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL,
  phase TEXT NOT NULL DEFAULT 'discussion',
  next_action TEXT NOT NULL DEFAULT '',
  origin_event_id TEXT,
  origin_intent_id TEXT,
  evidence TEXT NOT NULL DEFAULT '[]',
  files TEXT NOT NULL DEFAULT '[]',
  method TEXT NOT NULL DEFAULT 'user',
  confidence REAL NOT NULL DEFAULT 1,
  idempotency_key TEXT,
  branch_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT
);
CREATE INDEX idx_tasks_project ON tasks(project_id, status);
CREATE UNIQUE INDEX idx_tasks_idem ON tasks(project_id, idempotency_key);

CREATE TABLE task_sessions (
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  PRIMARY KEY (task_id, session_id)
);

CREATE TABLE task_status_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  from_status TEXT,
  to_status TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  evidence TEXT NOT NULL DEFAULT '[]',
  source TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE checkpoints (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL,
  task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  trigger TEXT NOT NULL,
  decisions TEXT NOT NULL DEFAULT '[]',
  completed TEXT NOT NULL DEFAULT '[]',
  unfinished TEXT NOT NULL DEFAULT '[]',
  next_steps TEXT NOT NULL DEFAULT '[]',
  files TEXT NOT NULL DEFAULT '[]',
  git_state TEXT,
  source_event_ids TEXT NOT NULL DEFAULT '[]',
  provenance TEXT NOT NULL,
  idempotency_key TEXT,
  branch_id TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_checkpoints_project ON checkpoints(project_id, created_at);
CREATE UNIQUE INDEX idx_checkpoints_idem ON checkpoints(project_id, idempotency_key);

CREATE TABLE decisions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL,
  task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  rationale TEXT NOT NULL DEFAULT '',
  source_event_id TEXT,
  method TEXT NOT NULL,
  branch_id TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_decisions_project ON decisions(project_id, created_at);

CREATE TABLE branches (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  from_checkpoint_id TEXT REFERENCES checkpoints(id) ON DELETE SET NULL,
  from_task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'open',
  continuation TEXT NOT NULL DEFAULT 'none',
  external_thread_id TEXT,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_branches_project ON branches(project_id);

CREATE TABLE relationships (
  id TEXT PRIMARY KEY,
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  source_type TEXT NOT NULL,
  source_id TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  confidence REAL NOT NULL DEFAULT 1,
  method TEXT NOT NULL,
  evidence TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'accepted',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX idx_rel_unique ON relationships(source_type, source_id, target_type, target_id, kind);
CREATE INDEX idx_rel_target ON relationships(target_type, target_id);

CREATE TABLE workflow_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL,
  project_id TEXT,
  entity_type TEXT,
  entity_id TEXT,
  source TEXT NOT NULL,
  payload TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);
CREATE INDEX idx_wfe_project ON workflow_events(project_id, id);

CREATE TABLE context_packages (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  task_id TEXT,
  title TEXT NOT NULL,
  markdown TEXT NOT NULL,
  data TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE TABLE integrations (
  kind TEXT PRIMARY KEY,
  status TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  version TEXT,
  config TEXT NOT NULL DEFAULT '{}',
  last_sync_at TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE import_cursors (
  path TEXT PRIMARY KEY,
  size INTEGER NOT NULL,
  mtime_ms INTEGER NOT NULL,
  lines INTEGER NOT NULL,
  session_id TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE analysis_cache (
  hash TEXT PRIMARY KEY,
  method TEXT NOT NULL,
  result TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE user_preferences (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE VIRTUAL TABLE search_index USING fts5(
  entity_type UNINDEXED, entity_id UNINDEXED, project_id UNINDEXED, ts UNINDEXED, title, body,
  tokenize = 'unicode61'
);
`,
  },
  {
    version: 2,
    sql: `ALTER TABLE import_cursors ADD COLUMN byte_offset INTEGER NOT NULL DEFAULT 0;
ALTER TABLE import_cursors ADD COLUMN stream_kind TEXT NOT NULL DEFAULT '';`,
  },
  {
    version: 3,
    sql: `
CREATE TABLE prompt_requests (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  event_id TEXT NOT NULL UNIQUE REFERENCES conversation_events(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_requests_project ON prompt_requests(project_id, created_at);
CREATE TABLE request_requirements (
  id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL REFERENCES prompt_requests(id) ON DELETE CASCADE,
  ordinal INTEGER NOT NULL,
  text TEXT NOT NULL,
  original_text TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'requested',
  task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
  mode_ids TEXT NOT NULL DEFAULT '[]',
  evidence TEXT NOT NULL DEFAULT '[]',
  method TEXT NOT NULL,
  corrected INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  UNIQUE(request_id, ordinal)
);
CREATE INDEX idx_requirement_task ON request_requirements(task_id);
CREATE TABLE requirement_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  requirement_id TEXT NOT NULL REFERENCES request_requirements(id) ON DELETE CASCADE,
  from_status TEXT,
  to_status TEXT NOT NULL,
  note TEXT NOT NULL,
  evidence TEXT NOT NULL DEFAULT '[]',
  source TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE session_workstreams (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  mode_id TEXT NOT NULL REFERENCES modes(id) ON DELETE CASCADE,
  branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
  is_active INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  UNIQUE(session_id, mode_id)
);
ALTER TABLE branches ADD COLUMN alternative_group TEXT;
ALTER TABLE checkpoints ADD COLUMN snapshot TEXT;
-- Preserve existing source events and task records. Seed a conservative ledger for already imported work.
INSERT INTO prompt_requests (id, project_id, session_id, event_id, title, created_at)
SELECT 'req_' || e.id, s.project_id, s.id, e.id, substr(e.content,1,120), e.ts
FROM conversation_events e JOIN sessions s ON s.id=e.session_id
WHERE e.role='user' AND s.project_id IS NOT NULL
AND EXISTS (SELECT 1 FROM tasks t WHERE t.origin_event_id=e.id)
AND COALESCE(json_extract(s.metadata,'$.source.subagent.other'),'') != 'guardian';
INSERT INTO request_requirements (id,request_id,ordinal,text,original_text,status,task_id,mode_ids,evidence,method,updated_at)
SELECT 'rqi_' || t.id, 'req_' || t.origin_event_id,
 row_number() OVER (PARTITION BY t.origin_event_id ORDER BY t.created_at,t.id),
 t.title, CASE WHEN t.description='' THEN t.title ELSE t.description END,
 CASE WHEN t.status IN ('verified','completed') AND json_array_length(t.evidence)>0 THEN 'verified'
      WHEN t.status IN ('verified','completed','implemented') THEN 'implemented'
      WHEN t.status='blocked' THEN 'blocked' WHEN t.status='abandoned' THEN 'cancelled'
      WHEN t.status='in_progress' THEN 'in_progress' ELSE 'requested' END,
 t.id, COALESCE((SELECT json_group_array(l.mode_id) FROM mode_links l WHERE l.entity_type='task' AND l.entity_id=t.id AND l.removed=0),'[]'),
 t.evidence, t.method, t.updated_at
FROM tasks t JOIN prompt_requests r ON r.event_id=t.origin_event_id;
`,
  },
];
