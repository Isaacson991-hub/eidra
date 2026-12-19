import { getDb } from './db';
import { safeJsonParse } from './http';
import type { ProjectDomain, StepKind, AgentId, ModuleId } from './catalog';
import type { TraceStep } from './engine/local';

export interface ProjectRow {
  id: string;
  user_id: string;
  name: string;
  intention: string;
  domain: ProjectDomain;
  status: 'planned' | 'in_progress' | 'completed';
  plan: string;
  profile: string | null;
  model: string | null;
  created_at: number;
  updated_at: number;
}

export interface PlanMeta {
  summary: string;
  assumptions: string[];
  risks: string[];
  trace: TraceStep[];
}

export interface StepRow {
  id: string;
  project_id: string;
  idx: number;
  title: string;
  description: string;
  agent: AgentId;
  module: ModuleId;
  kind: StepKind;
  requires_approval: number;
  status: 'pending' | 'running' | 'done' | 'failed';
  output: string | null;
  error: string | null;
  started_at: number | null;
  finished_at: number | null;
}

export interface ArtifactMeta {
  id: string;
  name: string;
  kind: string;
  mime: string;
  size: number;
  project_id: string | null;
  conversation_id: string | null;
  created_at: number;
}

export interface ProjectBundle extends Omit<ProjectRow, 'plan'> {
  plan: PlanMeta;
  steps: StepRow[];
  artifacts: ArtifactMeta[];
}

export const EMPTY_PLAN: PlanMeta = { summary: '', assumptions: [], risks: [], trace: [] };

export function getProjectBundle(userId: string, projectId: string): ProjectBundle | null {
  const db = getDb();
  const project = db.prepare('SELECT * FROM projects WHERE id = ? AND user_id = ?').get(projectId, userId) as ProjectRow | undefined;
  if (!project) return null;
  const steps = db.prepare('SELECT * FROM project_steps WHERE project_id = ? ORDER BY idx ASC').all(projectId) as StepRow[];
  const artifacts = db
    .prepare('SELECT id, name, kind, mime, size, project_id, conversation_id, created_at FROM artifacts WHERE project_id = ? AND user_id = ? ORDER BY created_at ASC')
    .all(projectId, userId) as ArtifactMeta[];
  return { ...project, plan: safeJsonParse<PlanMeta>(project.plan, EMPTY_PLAN), steps, artifacts };
}
