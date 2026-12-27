/**
 * Agent service layer.
 *
 * Agents are owner-scoped reusable actors (their own `agents` table, NOT a
 * specialized project). This module is the single place that reads/writes agent
 * rows, enforces access, and manages project assignments — mirroring the shape
 * of `app/lib/marketing/service.ts`.
 */
import { queryOne, queryMany, execute, newId, writeAuditEvent, stringifyJson } from '~/lib/db/client';
import {
  type Agent,
  type AgentRow,
  type AgentRunRow,
  type AgentModel,
  type AgentPermissions,
  type AgentSkillSelection,
  DEFAULT_AGENT_PERMISSIONS,
  derivePermissions,
  normalizeAgentModel,
  normalizeAgentName,
  parseSkillSelections,
  toAgent,
} from './types';
import { isValidSkillId, skillsRequireBrowser, type AgentSkillId } from './skills-catalog';

// ── Access control ────────────────────────────────────────────────────────────

/** Return the agent row if the user owns it (and it's not deleted), else null. */
export async function getAgentRow(env: Env, agentId: string, userId: string): Promise<AgentRow | null> {
  return queryOne<AgentRow>(
    env.DB,
    `SELECT * FROM agents WHERE id = ? AND owner_user_id = ? AND status != 'deleted'`,
    agentId,
    userId,
  );
}

export async function getAgent(env: Env, agentId: string, userId: string): Promise<Agent | null> {
  const row = await getAgentRow(env, agentId, userId);
  return row ? toAgent(row) : null;
}

export async function assertAgentAccess(env: Env, agentId: string, userId: string): Promise<AgentRow> {
  const row = await getAgentRow(env, agentId, userId);

  if (!row) {
    throw new Response('Agent not found', { status: 404 });
  }

  return row;
}

// ── Listing ─────────────────────────────────────────────────────────────────

export async function listAgents(env: Env, userId: string): Promise<Agent[]> {
  const rows = await queryMany<AgentRow>(
    env.DB,
    `SELECT * FROM agents WHERE owner_user_id = ? AND status != 'deleted' ORDER BY updated_at DESC LIMIT 200`,
    userId,
  );

  return rows.map(toAgent);
}

// ── Create ──────────────────────────────────────────────────────────────────

export interface CreateAgentInput {
  env: Env;
  userId: string;
  name: string;
  avatar?: string;
  description?: string;
  purpose?: string;
  instructions?: string;
  skills?: Array<AgentSkillSelection | string>;
  model?: string;
  permissions?: Partial<AgentPermissions>;
  ip?: string | null;
}

/** Coerce arbitrary skill input (ids or {id,config}) into validated selections. */
function coerceSkillSelections(input: Array<AgentSkillSelection | string> | undefined): AgentSkillSelection[] {
  if (!Array.isArray(input)) {
    return [];
  }

  const seen = new Set<string>();
  const out: AgentSkillSelection[] = [];

  for (const entry of input) {
    const id = typeof entry === 'string' ? entry : entry?.id;

    if (typeof id !== 'string' || !isValidSkillId(id) || seen.has(id)) {
      continue;
    }

    seen.add(id);

    const config = typeof entry === 'object' && entry !== null && 'config' in entry ? entry.config : undefined;
    out.push(config ? { id: id as AgentSkillId, config } : { id: id as AgentSkillId });
  }

  return out;
}

export async function createAgent(input: CreateAgentInput): Promise<Agent> {
  const { env, userId, ip } = input;

  const name = normalizeAgentName(input.name);
  const avatar = (input.avatar || '').trim().slice(0, 60) || 'i-ph:robot-bold';
  const description = (input.description || '').trim().slice(0, 280);
  const purpose = (input.purpose || '').trim().slice(0, 2000);
  const instructions = (input.instructions || '').trim().slice(0, 20000);
  const model: AgentModel = normalizeAgentModel(input.model);

  const skills = coerceSkillSelections(input.skills);
  const skillIds = skills.map((s) => s.id);

  const permissions = derivePermissions(
    { ...DEFAULT_AGENT_PERMISSIONS, ...(input.permissions ?? {}) },
    skillIds,
  );
  const requiresBrowser = skillsRequireBrowser(skillIds);

  // resolve active workspace (nullable — agents aren't strictly workspace-bound)
  const ws = await queryOne<{ workspace_id: string }>(
    env.DB,
    `SELECT workspace_id FROM user_active_workspace WHERE user_id = ?`,
    userId,
  );

  const agentId = newId('agt');

  await execute(
    env.DB,
    `INSERT INTO agents
       (id, owner_user_id, workspace_id, name, avatar, description, purpose, instructions,
        skills_json, model, permissions_json, requires_browser, status, visibility, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', 'private', datetime('now'), datetime('now'))`,
    agentId,
    userId,
    ws?.workspace_id ?? null,
    name,
    avatar,
    description,
    purpose,
    instructions,
    stringifyJson(skills),
    model,
    stringifyJson(permissions),
    requiresBrowser ? 1 : 0,
  );

  await writeAuditEvent({
    db: env.DB,
    actorUserId: userId,
    entityType: 'agent',
    entityId: agentId,
    action: 'agent_created',
    metadata: { name, skills: skillIds },
    ip,
  });

  const created = await getAgent(env, agentId, userId);

  if (!created) {
    throw new Response('Failed to create agent', { status: 500 });
  }

  return created;
}

// ── Update ──────────────────────────────────────────────────────────────────

export interface UpdateAgentPatch {
  name?: string;
  avatar?: string;
  description?: string;
  purpose?: string;
  instructions?: string;
  skills?: Array<AgentSkillSelection | string>;
  model?: string;
  permissions?: Partial<AgentPermissions>;
  status?: 'active' | 'archived';
}

export async function updateAgent(
  env: Env,
  agentId: string,
  userId: string,
  patch: UpdateAgentPatch,
): Promise<Agent> {
  const existing = await assertAgentAccess(env, agentId, userId);

  const sets: string[] = [];
  const params: (string | number | null)[] = [];

  if (patch.name !== undefined) {
    sets.push('name = ?');
    params.push(normalizeAgentName(patch.name));
  }

  if (patch.avatar !== undefined) {
    sets.push('avatar = ?');
    params.push((patch.avatar || '').trim().slice(0, 60) || 'i-ph:robot-bold');
  }

  if (patch.description !== undefined) {
    sets.push('description = ?');
    params.push((patch.description || '').trim().slice(0, 280));
  }

  if (patch.purpose !== undefined) {
    sets.push('purpose = ?');
    params.push((patch.purpose || '').trim().slice(0, 2000));
  }

  if (patch.instructions !== undefined) {
    sets.push('instructions = ?');
    params.push((patch.instructions || '').trim().slice(0, 20000));
  }

  if (patch.model !== undefined) {
    sets.push('model = ?');
    params.push(normalizeAgentModel(patch.model));
  }

  if (patch.status !== undefined) {
    sets.push('status = ?');
    params.push(patch.status === 'archived' ? 'archived' : 'active');
  }

  // Skills and permissions are reconciled together so requires_browser stays honest.
  if (patch.skills !== undefined || patch.permissions !== undefined) {
    const skills =
      patch.skills !== undefined ? coerceSkillSelections(patch.skills) : parseSkillSelections(existing.skills_json);
    const skillIds = skills.map((s) => s.id);

    const basePerms: AgentPermissions = {
      ...DEFAULT_AGENT_PERMISSIONS,
      ...JSON.parse(existing.permissions_json || '{}'),
      ...(patch.permissions ?? {}),
    };
    const permissions = derivePermissions(basePerms, skillIds);

    sets.push('skills_json = ?', 'permissions_json = ?', 'requires_browser = ?');
    params.push(stringifyJson(skills), stringifyJson(permissions), skillsRequireBrowser(skillIds) ? 1 : 0);
  }

  if (sets.length === 0) {
    return toAgent(existing);
  }

  sets.push("updated_at = datetime('now')");
  params.push(agentId, userId);

  await execute(
    env.DB,
    `UPDATE agents SET ${sets.join(', ')} WHERE id = ? AND owner_user_id = ?`,
    ...params,
  );

  await writeAuditEvent({
    db: env.DB,
    actorUserId: userId,
    entityType: 'agent',
    entityId: agentId,
    action: 'agent_updated',
  });

  const updated = await getAgent(env, agentId, userId);

  if (!updated) {
    throw new Response('Agent not found', { status: 404 });
  }

  return updated;
}

export async function deleteAgent(env: Env, agentId: string, userId: string): Promise<void> {
  await assertAgentAccess(env, agentId, userId);
  await execute(
    env.DB,
    `UPDATE agents SET status = 'deleted', updated_at = datetime('now') WHERE id = ? AND owner_user_id = ?`,
    agentId,
    userId,
  );
  await writeAuditEvent({
    db: env.DB,
    actorUserId: userId,
    entityType: 'agent',
    entityId: agentId,
    action: 'agent_deleted',
  });
}

// ── Project assignment ────────────────────────────────────────────────────────

/** Confirm the user can assign agents to this project (owner or member). */
async function assertProjectAccess(env: Env, projectId: string, userId: string): Promise<void> {
  const row = await queryOne<{ id: string }>(
    env.DB,
    `SELECT p.id FROM projects p
     WHERE p.id = ? AND p.status != 'deleted'
       AND (p.owner_user_id = ?
            OR EXISTS (SELECT 1 FROM project_memberships pm WHERE pm.project_id = p.id AND pm.user_id = ?))`,
    projectId,
    userId,
    userId,
  );

  if (!row) {
    throw new Response('Project not found', { status: 404 });
  }
}

export async function assignAgentToProject(
  env: Env,
  agentId: string,
  projectId: string,
  userId: string,
): Promise<void> {
  await assertAgentAccess(env, agentId, userId);
  await assertProjectAccess(env, projectId, userId);

  await execute(
    env.DB,
    `INSERT OR IGNORE INTO agent_project_assignments (agent_id, project_id, user_id, created_at)
     VALUES (?, ?, ?, datetime('now'))`,
    agentId,
    projectId,
    userId,
  );

  await writeAuditEvent({
    db: env.DB,
    actorUserId: userId,
    entityType: 'agent',
    entityId: agentId,
    action: 'agent_assigned',
    metadata: { projectId },
  });
}

export async function unassignAgentFromProject(
  env: Env,
  agentId: string,
  projectId: string,
  userId: string,
): Promise<void> {
  await assertAgentAccess(env, agentId, userId);
  await execute(
    env.DB,
    `DELETE FROM agent_project_assignments WHERE agent_id = ? AND project_id = ?`,
    agentId,
    projectId,
  );
}

/** Project ids this agent is assigned to (for the agent detail page). */
export async function listAgentProjectIds(env: Env, agentId: string, userId: string): Promise<string[]> {
  await assertAgentAccess(env, agentId, userId);
  const rows = await queryMany<{ project_id: string }>(
    env.DB,
    `SELECT project_id FROM agent_project_assignments WHERE agent_id = ?`,
    agentId,
  );

  return rows.map((r) => r.project_id);
}

/**
 * Agents assigned to a project AND owned by the user — the set the builder chat
 * composer offers as selectable options alongside Agent/Plan/Ask.
 */
export async function listAgentsForProject(env: Env, projectId: string, userId: string): Promise<Agent[]> {
  const rows = await queryMany<AgentRow>(
    env.DB,
    `SELECT a.* FROM agents a
     JOIN agent_project_assignments apa ON apa.agent_id = a.id
     WHERE apa.project_id = ? AND a.owner_user_id = ? AND a.status = 'active'
     ORDER BY a.updated_at DESC`,
    projectId,
    userId,
  );

  return rows.map(toAgent);
}
// ── Conversations (standalone agent chat) ─────────────────────────────────────

export interface AgentChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

function conversationR2Key(agentId: string, conversationId: string): string {
  return `agents/${agentId}/conversations/${conversationId}.json`;
}

/**
 * Return the user's most recent conversation for an agent, creating one if none
 * exists. Keeps the standalone chat to a single rolling thread per agent for now.
 */
export async function getOrCreateConversation(
  env: Env,
  agentId: string,
  userId: string,
): Promise<string> {
  await assertAgentAccess(env, agentId, userId);

  const existing = await queryOne<{ id: string }>(
    env.DB,
    `SELECT id FROM agent_conversations WHERE agent_id = ? AND user_id = ? ORDER BY updated_at DESC LIMIT 1`,
    agentId,
    userId,
  );

  if (existing) {
    return existing.id;
  }

  const conversationId = newId('aconv');
  await execute(
    env.DB,
    `INSERT INTO agent_conversations (id, agent_id, user_id, title, created_at, updated_at)
     VALUES (?, ?, ?, 'New conversation', datetime('now'), datetime('now'))`,
    conversationId,
    agentId,
    userId,
  );

  return conversationId;
}

/** Load a conversation's message history from R2 (empty when none saved yet). */
export async function loadConversationMessages(
  env: Env,
  agentId: string,
  conversationId: string,
): Promise<AgentChatMessage[]> {
  const obj = await env.R2.get(conversationR2Key(agentId, conversationId)).catch(() => null);

  if (!obj) {
    return [];
  }

  const parsed = await obj.json<AgentChatMessage[]>().catch(() => null);
  return Array.isArray(parsed) ? parsed : [];
}

/** Persist a conversation's messages to R2 and bump the row's timestamps. */
export async function saveConversationMessages(
  env: Env,
  agentId: string,
  userId: string,
  conversationId: string,
  messages: AgentChatMessage[],
): Promise<void> {
  const key = conversationR2Key(agentId, conversationId);
  await env.R2.put(key, JSON.stringify(messages), {
    httpMetadata: { contentType: 'application/json' },
  });

  // Derive a title from the first user message on first save.
  const firstUser = messages.find((m) => m.role === 'user');
  const title = firstUser ? firstUser.content.trim().replace(/\s+/g, ' ').slice(0, 60) : 'New conversation';

  await execute(
    env.DB,
    `UPDATE agent_conversations
     SET messages_r2_key = ?, title = ?, last_message_at = datetime('now'), updated_at = datetime('now')
     WHERE id = ? AND agent_id = ? AND user_id = ?`,
    key,
    title,
    conversationId,
    agentId,
    userId,
  );
}

// ── Assignable projects (for the "assign to project" picker) ──────────────────

export interface AssignableProject {
  id: string;
  title: string;
}

/**
 * The user's standard app projects that an agent can be assigned to. Restricted
 * to kind='app' (the builder chat surface where an agent brain is selectable).
 */
export async function listAssignableProjects(env: Env, userId: string): Promise<AssignableProject[]> {
  const rows = await queryMany<{ id: string; title: string }>(
    env.DB,
    `SELECT p.id, p.title
     FROM projects p
     WHERE p.owner_user_id = ? AND p.status = 'active' AND p.kind = 'app'
     ORDER BY p.updated_at DESC
     LIMIT 100`,
    userId,
  );

  return rows.map((r) => ({ id: r.id, title: r.title || 'Untitled project' }));
}

// ── Browser runs (live computer-use sessions) ─────────────────────────────────

/** Create a queued run row for a browser agent and return its id. */
export async function createAgentRun(env: Env, agentId: string, userId: string, goal: string): Promise<string> {
  await assertAgentAccess(env, agentId, userId);

  const runId = newId('arun');
  await execute(
    env.DB,
    `INSERT INTO agent_runs (id, agent_id, user_id, goal, status, started_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'running', datetime('now'), datetime('now'), datetime('now'))`,
    runId,
    agentId,
    userId,
    goal.slice(0, 2000),
  );

  return runId;
}

/** Update a run's status (best-effort; called as the session progresses). */
export async function setAgentRunStatus(
  env: Env,
  runId: string,
  userId: string,
  status: 'running' | 'awaiting_user' | 'paused' | 'done' | 'failed',
  errorMessage?: string | null,
): Promise<void> {
  const terminal = status === 'done' || status === 'failed';
  await execute(
    env.DB,
    `UPDATE agent_runs
     SET status = ?, error_message = ?, ${terminal ? "finished_at = datetime('now')," : ''} updated_at = datetime('now')
     WHERE id = ? AND user_id = ?`,
    status,
    errorMessage ?? null,
    runId,
    userId,
  );
}

/**
 * Update a run's status by id only — used by the HMAC-verified worker callback,
 * which already knows the run but not the acting user session.
 */
export async function setAgentRunStatusById(
  env: Env,
  runId: string,
  status: 'running' | 'awaiting_user' | 'paused' | 'done' | 'failed',
  errorMessage?: string | null,
): Promise<void> {
  const terminal = status === 'done' || status === 'failed';
  await execute(
    env.DB,
    `UPDATE agent_runs
     SET status = ?, error_message = ?, ${terminal ? "finished_at = datetime('now')," : ''} updated_at = datetime('now')
     WHERE id = ?`,
    status,
    errorMessage ?? null,
    runId,
  );
}


/** Recent runs for an agent (for the detail page's history). */
export async function listAgentRuns(env: Env, agentId: string, userId: string, limit = 20): Promise<AgentRunRow[]> {
  await assertAgentAccess(env, agentId, userId);
  return queryMany<AgentRunRow>(
    env.DB,
    `SELECT * FROM agent_runs WHERE agent_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT ?`,
    agentId,
    userId,
    limit,
  );
}

// ── Nav pinning ───────────────────────────────────────────────────────────────

/** Pin an agent to the sidebar nav (idempotent; appended after existing pins). */
export async function pinAgent(env: Env, agentId: string, userId: string): Promise<void> {
  await assertAgentAccess(env, agentId, userId);

  const max = await queryOne<{ n: number }>(
    env.DB,
    `SELECT COALESCE(MAX(position), -1) AS n FROM user_pinned_agents WHERE user_id = ?`,
    userId,
  );

  await execute(
    env.DB,
    `INSERT OR IGNORE INTO user_pinned_agents (user_id, agent_id, position, created_at)
     VALUES (?, ?, ?, datetime('now'))`,
    userId,
    agentId,
    (max?.n ?? -1) + 1,
  );
}

export async function unpinAgent(env: Env, agentId: string, userId: string): Promise<void> {
  await execute(env.DB, `DELETE FROM user_pinned_agents WHERE user_id = ? AND agent_id = ?`, userId, agentId);
}

export async function isAgentPinned(env: Env, agentId: string, userId: string): Promise<boolean> {
  const row = await queryOne<{ agent_id: string }>(
    env.DB,
    `SELECT agent_id FROM user_pinned_agents WHERE user_id = ? AND agent_id = ? LIMIT 1`,
    userId,
    agentId,
  );

  return row !== null;
}

export interface PinnedAgent {
  id: string;
  name: string;
  avatar: string;
  requiresBrowser: boolean;
}

/** The user's pinned agents, in display order, for the sidebar nav. */
export async function listPinnedAgents(env: Env, userId: string): Promise<PinnedAgent[]> {
  const rows = await queryMany<{ id: string; name: string; avatar: string; requires_browser: number }>(
    env.DB,
    `SELECT a.id, a.name, a.avatar, a.requires_browser
     FROM user_pinned_agents up
     JOIN agents a ON a.id = up.agent_id
     WHERE up.user_id = ? AND a.status = 'active'
     ORDER BY up.position ASC
     LIMIT 12`,
    userId,
  );

  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    avatar: r.avatar,
    requiresBrowser: r.requires_browser === 1,
  }));
}

// ── Saved website sessions (Connected accounts) ─────────────────────────────────

export interface AgentSessionSummary {
  domain: string;
  label: string;
  source: 'captured' | 'imported';
  expiresAt: number | null;
  updatedAt: string;
  lastUsedAt: string | null;
}

/** List the user's saved website sessions (metadata only — never the cookies). */
export async function listUserSessions(env: Env, userId: string): Promise<AgentSessionSummary[]> {
  const rows = await queryMany<{
    domain: string;
    label: string;
    source: string;
    expires_at: number | null;
    updated_at: string;
    last_used_at: string | null;
  }>(
    env.DB,
    `SELECT domain, label, source, expires_at, updated_at, last_used_at
     FROM agent_sessions WHERE user_id = ? ORDER BY updated_at DESC`,
    userId,
  );

  return rows.map((r) => ({
    domain: r.domain,
    label: r.label || r.domain,
    source: r.source === 'imported' ? 'imported' : 'captured',
    expiresAt: r.expires_at ?? null,
    updatedAt: r.updated_at,
    lastUsedAt: r.last_used_at ?? null,
  }));
}

/** Revoke (delete) a saved session for the user + domain. */
export async function deleteUserSession(env: Env, userId: string, domain: string): Promise<void> {
  await execute(env.DB, `DELETE FROM agent_sessions WHERE user_id = ? AND domain = ?`, userId, domain);
}
