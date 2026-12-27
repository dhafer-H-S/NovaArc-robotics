/**
 * Agent domain types + pure helpers.
 *
 * Framework- and server-free so it can be imported by BOTH the client (wizard,
 * lists, selector) and the server (service, chat route). Row types mirror the
 * columns in migration 0039_agents.sql.
 */
import type { AgentSkillId } from './skills-catalog';
import { isValidSkillId, skillsRequireBrowser } from './skills-catalog';

// ── Enums ────────────────────────────────────────────────────────────────────

export type AgentStatus = 'active' | 'archived' | 'deleted';
export type AgentVisibility = 'private' | 'workspace';

/**
 * Model routing hint. 'default' uses the platform brain; 'claude' forces a
 * vision + tool-capable model (needed for computer-use / live browser).
 */
export type AgentModel = 'default' | 'claude';

export const AGENT_MODELS: AgentModel[] = ['default', 'claude'];

export type AgentRunStatus = 'queued' | 'running' | 'awaiting_user' | 'paused' | 'done' | 'failed';

// ── Structured JSON column shapes ────────────────────────────────────────────

/** One selected skill + optional per-skill configuration. */
export interface AgentSkillSelection {
  id: AgentSkillId;
  config?: Record<string, unknown>;
}

/** Coarse capabilities granted to the agent. */
export interface AgentPermissions {
  /** May drive the live browser (computer-use). */
  browser: boolean;
  /** May read/act on an assigned project's files/context. */
  projectFiles: boolean;
  /** May fetch/search the public web (non-browser tools). */
  web: boolean;
}

export const DEFAULT_AGENT_PERMISSIONS: AgentPermissions = {
  browser: false,
  projectFiles: false,
  web: false,
};

// ── DB row types (mirror 0039_agents.sql) ────────────────────────────────────

export interface AgentRow {
  id: string;
  owner_user_id: string;
  workspace_id: string | null;
  name: string;
  avatar: string;
  description: string;
  purpose: string;
  instructions: string;
  skills_json: string;
  model: string;
  permissions_json: string;
  requires_browser: number;
  status: AgentStatus;
  visibility: AgentVisibility;
  created_at: string;
  updated_at: string;
}

export interface AgentConversationRow {
  id: string;
  agent_id: string;
  user_id: string;
  project_id: string | null;
  title: string;
  messages_r2_key: string | null;
  last_message_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface AgentRunRow {
  id: string;
  agent_id: string;
  conversation_id: string | null;
  user_id: string;
  goal: string;
  status: AgentRunStatus;
  browser_session_id: string | null;
  log_r2_key: string | null;
  error_message: string | null;
  started_at: string | null;
  finished_at: string | null;
  created_at: string;
  updated_at: string;
}

/** Decoded, client-friendly agent shape (JSON columns parsed). */
export interface Agent {
  id: string;
  name: string;
  avatar: string;
  description: string;
  purpose: string;
  instructions: string;
  skills: AgentSkillSelection[];
  model: AgentModel;
  permissions: AgentPermissions;
  requiresBrowser: boolean;
  status: AgentStatus;
  visibility: AgentVisibility;
  createdAt: string;
  updatedAt: string;
}

// ── Pure normalizers / guards ────────────────────────────────────────────────

const AGENT_STATUSES = new Set<AgentStatus>(['active', 'archived', 'deleted']);

export function normalizeAgentStatus(value: string | null | undefined): AgentStatus {
  const v = (value ?? '').trim().toLowerCase();
  return AGENT_STATUSES.has(v as AgentStatus) ? (v as AgentStatus) : 'active';
}

export function normalizeAgentModel(value: string | null | undefined): AgentModel {
  const v = (value ?? '').trim().toLowerCase();
  return (AGENT_MODELS as string[]).includes(v) ? (v as AgentModel) : 'default';
}

export function normalizeAgentName(value: string | null | undefined): string {
  const v = (value ?? '').trim().replace(/\s+/g, ' ');
  return v.slice(0, 80) || 'Untitled agent';
}

/** Parse + de-duplicate + validate the skills_json column into typed selections. */
export function parseSkillSelections(raw: string | null | undefined): AgentSkillSelection[] {
  let parsed: unknown = [];

  try {
    parsed = raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }

  if (!Array.isArray(parsed)) {
    return [];
  }

  const seen = new Set<string>();
  const out: AgentSkillSelection[] = [];

  for (const entry of parsed) {
    // Accept both bare id strings and { id, config } objects.
    const id = typeof entry === 'string' ? entry : (entry as { id?: unknown })?.id;

    if (typeof id !== 'string' || !isValidSkillId(id) || seen.has(id)) {
      continue;
    }

    seen.add(id);

    const config =
      typeof entry === 'object' && entry !== null && 'config' in entry && typeof (entry as { config?: unknown }).config === 'object'
        ? ((entry as { config?: Record<string, unknown> }).config ?? undefined)
        : undefined;

    out.push(config ? { id: id as AgentSkillId, config } : { id: id as AgentSkillId });
  }

  return out;
}

export function parsePermissions(raw: string | null | undefined): AgentPermissions {
  let parsed: Record<string, unknown> = {};

  try {
    parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
  } catch {
    parsed = {};
  }

  return {
    browser: parsed.browser === true,
    projectFiles: parsed.projectFiles === true,
    web: parsed.web === true,
  };
}

/**
 * Reconcile permissions with the selected skills. A skill that needs the browser
 * forces `browser: true`; web-tool skills force `web: true`. This keeps the
 * granted capabilities honest regardless of what the wizard sent.
 */
export function derivePermissions(base: AgentPermissions, skillIds: AgentSkillId[]): AgentPermissions {
  return {
    ...base,
    browser: base.browser || skillsRequireBrowser(skillIds),
  };
}

/** Map a DB row to the decoded, client-friendly Agent shape. */
export function toAgent(row: AgentRow): Agent {
  const skills = parseSkillSelections(row.skills_json);

  return {
    id: row.id,
    name: row.name,
    avatar: row.avatar,
    description: row.description,
    purpose: row.purpose,
    instructions: row.instructions,
    skills,
    model: normalizeAgentModel(row.model),
    permissions: parsePermissions(row.permissions_json),
    requiresBrowser: row.requires_browser === 1,
    status: normalizeAgentStatus(row.status),
    visibility: row.visibility === 'workspace' ? 'workspace' : 'private',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
