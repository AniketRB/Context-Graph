import { parseJson, type Row } from '@contextgraph/database';
import type { Branch, Checkpoint, ConversationEvent, Decision, Mode, Project, Relationship, Session, Task, ContextPackage } from '@contextgraph/shared';

export const mapProject = (r: Row): Project => ({
  id: r.id,
  name: r.name,
  description: r.description,
  repoPath: r.repo_path,
  repoRemote: r.repo_remote,
  status: r.status,
  isDemo: !!r.is_demo,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export const mapSession = (r: Row): Session => ({
  id: r.id,
  projectId: r.project_id,
  agent: r.agent,
  externalId: r.external_id,
  title: r.title,
  cwd: r.cwd,
  repoRemote: r.repo_remote,
  gitBranch: r.git_branch,
  gitCommit: r.git_commit,
  forkedFromExternalId: r.forked_from_external_id,
  sourceKind: r.source_kind,
  sourcePath: r.source_path,
  startedAt: r.started_at,
  lastEventAt: r.last_event_at,
  eventCount: r.event_count ?? 0,
  metadata: { ...parseJson(r.metadata, {}), associationMethod: r.association_method, branchId: r.branch_id },
});

export const mapEvent = (r: Row): ConversationEvent => ({
  id: r.id,
  sessionId: r.session_id,
  seq: r.seq,
  role: r.role,
  kind: r.kind,
  content: r.content,
  ts: r.ts,
  source: r.source,
});

export const mapMode = (r: Row): Mode => ({
  id: r.id,
  projectId: r.project_id,
  name: r.name,
  slug: r.slug,
  description: r.description,
  keywords: parseJson(r.keywords, []),
  color: r.color,
  status: r.status,
  isActive: !!r.is_active,
  origin: r.origin,
  mergedInto: r.merged_into,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export const mapTask = (r: Row, modeIds: string[] = [], sessionIds: string[] = []): Task => ({
  id: r.id,
  projectId: r.project_id,
  title: r.title,
  description: r.description,
  status: r.status,
  phase: r.phase,
  nextAction: r.next_action,
  originEventId: r.origin_event_id,
  originIntentId: r.origin_intent_id,
  evidence: parseJson(r.evidence, []),
  files: parseJson(r.files, []),
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  completedAt: r.completed_at,
  modeIds,
  sessionIds,
  method: r.method,
  confidence: r.confidence,
});

export const mapCheckpoint = (r: Row, modeIds: string[] = []): Checkpoint => ({
  id: r.id,
  projectId: r.project_id,
  sessionId: r.session_id,
  taskId: r.task_id,
  title: r.title,
  summary: r.summary,
  trigger: r.trigger,
  decisions: parseJson(r.decisions, []),
  completed: parseJson(r.completed, []),
  unfinished: parseJson(r.unfinished, []),
  nextSteps: parseJson(r.next_steps, []),
  files: parseJson(r.files, []),
  gitState: parseJson(r.git_state, null),
  sourceEventIds: parseJson(r.source_event_ids, []),
  provenance: r.provenance,
  createdAt: r.created_at,
  modeIds,
  snapshot: parseJson(r.snapshot, null),
});

export const mapDecision = (r: Row, modeIds: string[] = []): Decision => ({
  id: r.id,
  projectId: r.project_id,
  sessionId: r.session_id,
  taskId: r.task_id,
  title: r.title,
  rationale: r.rationale,
  sourceEventId: r.source_event_id,
  method: r.method,
  createdAt: r.created_at,
  modeIds,
});

export const mapBranch = (r: Row): Branch => ({
  id: r.id,
  projectId: r.project_id,
  kind: r.kind,
  name: r.name,
  description: r.description,
  fromCheckpointId: r.from_checkpoint_id,
  fromTaskId: r.from_task_id,
  status: r.status,
  continuation: r.continuation,
  externalThreadId: r.external_thread_id,
  notes: r.notes,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export const mapRelationship = (r: Row): Relationship => ({
  id: r.id,
  projectId: r.project_id,
  sourceType: r.source_type,
  sourceId: r.source_id,
  targetType: r.target_type,
  targetId: r.target_id,
  kind: r.kind,
  confidence: r.confidence,
  method: r.method,
  evidence: parseJson(r.evidence, []),
  status: r.status,
  createdAt: r.created_at,
});

export const mapPackage = (r: Row): ContextPackage => ({
  id: r.id,
  projectId: r.project_id,
  taskId: r.task_id,
  title: r.title,
  markdown: r.markdown,
  data: parseJson(r.data, {}),
  createdAt: r.created_at,
});
