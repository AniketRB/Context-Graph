// Shared constants and types used by server, engine, MCP server and web UI.
// Keep this package dependency-light: it is bundled into the browser.

export const TASK_STATUSES = [
  'identified',
  'planned',
  'in_progress',
  'paused',
  'blocked',
  'implemented',
  'verified',
  'completed',
  'abandoned',
] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

/** Statuses that count as "unfinished work". */
export const UNFINISHED_STATUSES: TaskStatus[] = ['identified', 'planned', 'in_progress', 'paused', 'blocked', 'implemented'];

export const TASK_PHASES = ['discussion', 'planning', 'attempt', 'implementation', 'verification'] as const;
export type TaskPhase = (typeof TASK_PHASES)[number];

export const RELATIONSHIP_KINDS = [
  'related-to',
  'depends-on',
  'originated-from',
  'blocks',
  'continues',
  'implements',
  'supersedes',
  'explores',
  'derived-from',
] as const;
export type RelationshipKind = (typeof RELATIONSHIP_KINDS)[number];

export const ENTITY_TYPES = [
  'project',
  'session',
  'event',
  'mode',
  'task',
  'intent',
  'checkpoint',
  'decision',
  'branch',
] as const;
export type EntityType = (typeof ENTITY_TYPES)[number];

export const MODE_STATUSES = ['active', 'paused', 'archived'] as const;
export type ModeStatus = (typeof MODE_STATUSES)[number];

export const BRANCH_KINDS = ['natural', 'exploratory', 'historical'] as const;
export type BranchKind = (typeof BRANCH_KINDS)[number];
export const BRANCH_STATUSES = ['open', 'selected', 'archived'] as const;
export type BranchStatus = (typeof BRANCH_STATUSES)[number];

export const RELATIONSHIP_STATUSES = ['accepted', 'suggested', 'rejected'] as const;
export type RelationshipStatus = (typeof RELATIONSHIP_STATUSES)[number];

/** How an event / entity arrived. "live" is only used for real-time sources. */
export const SOURCE_KINDS = ['live', 'imported', 'mcp', 'managed', 'user', 'demo', 'synthetic'] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];

export const ANALYSIS_METHODS = ['deterministic', 'llm', 'agent-mcp', 'user', 'explicit-declaration', 'metadata'] as const;
export type AnalysisMethod = (typeof ANALYSIS_METHODS)[number];

export const WORKFLOW_EVENT_TYPES = [
  'project.created',
  'project.updated',
  'session.discovered',
  'session.imported',
  'session.updated',
  'conversation.event.received',
  'intent.detected',
  'mode.created',
  'mode.updated',
  'mode.activated',
  'task.created',
  'task.updated',
  'task.blocked',
  'task.completed',
  'checkpoint.created',
  'decision.recorded',
  'branch.created',
  'branch.updated',
  'relationship.created',
  'relationship.updated',
  'context.retrieved',
  'integration.connected',
  'integration.disconnected',
  'integration.updated',
  'managed.delta',
  'managed.approval',
  'data.deleted',
  'request.created',
  'requirement.updated',
  'workstream.created',
] as const;
export type WorkflowEventType = (typeof WORKFLOW_EVENT_TYPES)[number];

export const REQUIREMENT_STATUSES = ['requested', 'in_progress', 'implemented', 'verified', 'blocked', 'deferred', 'cancelled'] as const;
export type RequirementStatus = (typeof REQUIREMENT_STATUSES)[number];
export interface RequestRequirement {
  id: string; text: string; originalText: string; status: RequirementStatus;
  taskId: string | null; modeIds: string[]; evidence: string[]; method: string; corrected: boolean;
}
export interface PromptRequest {
  id: string; projectId: string; sessionId: string; eventId: string; title: string;
  originalText: string; sourceText: string; createdAt: string; requirements: RequestRequirement[];
  summary: { total: number; originalTotal: number; verified: number; implemented: number; blocked: number; cancelled: number; remaining: number; percent: number | null };
}

export interface WorkflowEvent {
  id: number;
  type: WorkflowEventType;
  projectId: string | null;
  entityType: string | null;
  entityId: string | null;
  source: SourceKind;
  payload: Record<string, unknown>;
  createdAt: string;
}

export interface Project {
  id: string;
  name: string;
  description: string;
  repoPath: string | null;
  repoRemote: string | null;
  status: 'active' | 'archived';
  isDemo: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Session {
  id: string;
  projectId: string | null;
  agent: string;
  externalId: string | null;
  title: string;
  cwd: string | null;
  repoRemote: string | null;
  gitBranch: string | null;
  gitCommit: string | null;
  forkedFromExternalId: string | null;
  sourceKind: SourceKind;
  sourcePath: string | null;
  startedAt: string;
  lastEventAt: string;
  eventCount: number;
  metadata: Record<string, unknown>;
}

export interface ConversationEvent {
  id: string;
  sessionId: string;
  seq: number;
  role: 'user' | 'assistant' | 'tool' | 'system';
  kind: string;
  content: string;
  ts: string;
  source: SourceKind;
}

export interface Mode {
  id: string;
  projectId: string;
  name: string;
  slug: string;
  description: string;
  keywords: string[];
  color: string;
  status: ModeStatus;
  isActive: boolean;
  origin: 'auto' | 'manual' | 'declared' | 'builtin';
  mergedInto: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ModeLink {
  modeId: string;
  entityType: EntityType;
  entityId: string;
  confidence: number;
  method: AnalysisMethod;
  evidence: string[];
  corrected: boolean;
}

export interface Intent {
  id: string;
  projectId: string;
  sessionId: string | null;
  eventId: string | null;
  text: string;
  confidence: number;
  method: AnalysisMethod;
  evidence: string[];
  correctionStatus: 'auto' | 'corrected';
  createdAt: string;
  modes: ModeLink[];
}

export interface Task {
  id: string;
  projectId: string;
  title: string;
  description: string;
  status: TaskStatus;
  phase: TaskPhase;
  nextAction: string;
  originEventId: string | null;
  originIntentId: string | null;
  evidence: string[];
  files: string[];
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  modeIds: string[];
  sessionIds: string[];
  method: AnalysisMethod;
  confidence: number;
}

export interface Checkpoint {
  snapshot?: { version: number; sessionId: string | null; branchId: string | null; modeIds: string[]; cutoff: { eventId: string; seq: number; ts: string } | null; tasks: Task[]; decisions: Decision[]; requests: PromptRequest[] } | null;
  id: string;
  projectId: string;
  sessionId: string | null;
  taskId: string | null;
  title: string;
  summary: string;
  trigger: string;
  decisions: string[];
  completed: string[];
  unfinished: string[];
  nextSteps: string[];
  files: string[];
  gitState: Record<string, unknown> | null;
  sourceEventIds: string[];
  provenance: string;
  createdAt: string;
  modeIds: string[];
}

export interface Decision {
  id: string;
  projectId: string;
  sessionId: string | null;
  taskId: string | null;
  title: string;
  rationale: string;
  sourceEventId: string | null;
  method: AnalysisMethod;
  createdAt: string;
  modeIds: string[];
}

export interface Branch {
  id: string;
  projectId: string;
  kind: BranchKind;
  name: string;
  description: string;
  fromCheckpointId: string | null;
  fromTaskId: string | null;
  status: BranchStatus;
  continuation: 'native-fork' | 'context-based' | 'none';
  externalThreadId: string | null;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface Relationship {
  id: string;
  projectId: string | null;
  sourceType: EntityType;
  sourceId: string;
  targetType: EntityType;
  targetId: string;
  kind: RelationshipKind;
  confidence: number;
  method: AnalysisMethod;
  evidence: string[];
  status: RelationshipStatus;
  createdAt: string;
}

export interface ContextPackage {
  id: string;
  projectId: string;
  taskId: string | null;
  title: string;
  markdown: string;
  data: Record<string, unknown>;
  createdAt: string;
}

export type CapabilityState = 'supported' | 'unsupported' | 'unavailable' | 'untested' | 'opt-in';
export interface Capability {
  key: string;
  label: string;
  state: CapabilityState;
  detail: string;
}

export interface IntegrationStatus {
  kind: string;
  status: 'connected' | 'disconnected' | 'unavailable';
  detail: string;
  version: string | null;
  capabilities: Capability[];
  lastSyncAt: string | null;
  config: Record<string, unknown>;
}

export interface GraphNode {
  id: string; // `${type}:${entityId}`
  type: 'project' | 'session' | 'mode' | 'task' | 'checkpoint' | 'decision' | 'branch' | 'prompt';
  entityId: string;
  label: string;
  sublabel?: string;
  status?: string;
  color?: string;
  ts?: string;
  modeIds?: string[];
  parent?: string;
  childCount?: number;
  meta?: Record<string, unknown>;
}
export interface GraphEdge {
  id: string;
  source: string;
  target: string;
  kind: string;
  status?: RelationshipStatus;
  confidence?: number;
  label?: string;
}
export interface GraphPayload {
  nodes: GraphNode[];
  edges: GraphEdge[];
  view: GraphView;
  truncated: boolean;
}
export const GRAPH_VIEWS = ['project', 'mode', 'session', 'timeline', 'unfinished'] as const;
export type GraphView = (typeof GRAPH_VIEWS)[number];

export interface HistoryFilter {
  projectId?: string;
  from?: string;
  to?: string;
  sessionId?: string;
  modeId?: string;
  taskId?: string;
  status?: string;
  nodeType?: string;
  q?: string;
  limit?: number;
  offset?: number;
}

export function slugify(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

export const MODE_PALETTE = ['#2563eb', '#059669', '#d97706', '#dc2626', '#7c3aed', '#0891b2', '#db2777', '#65a30d', '#ea580c', '#4f46e5'];
