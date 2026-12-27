/**
 * Robotics service layer.
 *
 * A robotics project is a specialized project (projects.kind = 'robotics') so it
 * inherits the per-project file snapshot (files.json), asset vault
 * (project_assets), R2 namespace, ZIP download and memberships. Satellite tables
 * (robotics_projects, robotics_components, robotics_wiring, robotics_phases) are
 * keyed by robotics_id.
 */
import { queryOne, queryMany, execute, newId, stringifyJson } from '~/lib/db/client';
import { getPlanLimits } from '~/lib/planLimits';
import { incrementMonthlyUsage } from '~/lib/usage';
import {
  type RoboticsProjectRow,
  type RoboticsComponentRow,
  type RoboticsWiringRow,
  type RoboticsPhaseRow,
  type RoboticsComponentSpec,
  type RoboticsOrigin,
  type RoboticsPhase,
  type RoboticsPhaseStatus,
  type RoboticsPlatform,
  ROBOTICS_PHASE_ORDER,
  normalizeOrigin,
  normalizePlatform,
} from './types';

export interface CreateRoboticsProjectResult {
  roboticsId: string;
  projectId: string;
}

/** Create a robotics project + its backing projects row + seeded phase timeline. */
export async function createRoboticsProject(params: {
  env: Env;
  userId: string;
  planTier: string;
  title: string;
  origin: RoboticsOrigin;
  platform: RoboticsPlatform;
  idea: string;
  referenceAssetId?: string | null;
}): Promise<CreateRoboticsProjectResult> {
  const { env, userId, planTier } = params;
  const origin = normalizeOrigin(params.origin);
  const platform = normalizePlatform(params.platform);
  const title = params.title.trim() || 'Untitled robotics build';

  const planLimits = getPlanLimits(planTier);
  if (planLimits.projects !== null) {
    const countRow = await queryOne<{ n: number }>(
      env.DB,
      `SELECT COUNT(*) as n FROM projects WHERE owner_user_id = ? AND status != 'deleted'`,
      userId,
    );
    if ((countRow?.n ?? 0) >= planLimits.projects) {
      throw new Response(`Your ${planTier} plan limit of ${planLimits.projects} projects has been reached.`, {
        status: 402,
      });
    }
  }

  const ws = await queryOne<{ workspace_id: string }>(
    env.DB,
    `SELECT workspace_id FROM user_active_workspace WHERE user_id = ?`,
    userId,
  );
  const workspaceId = ws?.workspace_id;
  if (!workspaceId) {
    throw new Response('No active workspace found', { status: 400 });
  }

  const projectId = newId('prj');
  await execute(
    env.DB,
    `INSERT INTO projects (id, workspace_id, owner_user_id, title, description, visibility, db_provider, kind, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'private', 'inherit', 'robotics', 'active', datetime('now'), datetime('now'))`,
    projectId,
    workspaceId,
    userId,
    title,
    'Robotics build',
  );

  await execute(
    env.DB,
    `INSERT INTO project_memberships (project_id, user_id, role, invite_status, created_at, updated_at)
     VALUES (?, ?, 'owner', 'accepted', datetime('now'), datetime('now'))`,
    projectId,
    userId,
  );
  await execute(env.DB, `INSERT OR REPLACE INTO projects_fts (project_id, title) VALUES (?, ?)`, projectId, title);

  const roboticsId = newId('rob');
  const specJson = stringifyJson({ idea: params.idea.trim(), platform });
  await execute(
    env.DB,
    `INSERT INTO robotics_projects
       (id, project_id, user_id, title, origin, target_platform, current_phase, status, spec_json, reference_asset_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 'intake', 'active', ?, ?, datetime('now'), datetime('now'))`,
    roboticsId,
    projectId,
    userId,
    title,
    origin,
    platform,
    specJson,
    params.referenceAssetId ?? null,
  );

  await seedPhases(env.DB, roboticsId);

  await incrementMonthlyUsage(env.DB, userId, { projectsCreated: 1 }).catch(() => undefined);

  return { roboticsId, projectId };
}

/** Seed the canonical phase timeline (all pending, intake active). */
async function seedPhases(db: D1Database, roboticsId: string): Promise<void> {
  for (let i = 0; i < ROBOTICS_PHASE_ORDER.length; i++) {
    const phase = ROBOTICS_PHASE_ORDER[i];
    await execute(
      db,
      `INSERT INTO robotics_phases (id, robotics_id, phase, status, sort_order, started_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))`,
      newId('rph'),
      roboticsId,
      phase,
      phase === 'intake' ? 'active' : 'pending',
      i,
      phase === 'intake' ? new Date().toISOString() : null,
    );
  }
}

export async function getRoboticsProject(db: D1Database, roboticsId: string): Promise<RoboticsProjectRow | null> {
  return queryOne<RoboticsProjectRow>(db, `SELECT * FROM robotics_projects WHERE id = ? LIMIT 1`, roboticsId);
}

export async function getRoboticsByProjectId(db: D1Database, projectId: string): Promise<RoboticsProjectRow | null> {
  return queryOne<RoboticsProjectRow>(
    db,
    `SELECT * FROM robotics_projects WHERE project_id = ? LIMIT 1`,
    projectId,
  );
}

export async function listRoboticsProjects(db: D1Database, userId: string): Promise<RoboticsProjectRow[]> {
  return queryMany<RoboticsProjectRow>(
    db,
    `SELECT * FROM robotics_projects WHERE user_id = ? AND status != 'deleted' ORDER BY created_at DESC`,
    userId,
  );
}

export async function listPhases(db: D1Database, roboticsId: string): Promise<RoboticsPhaseRow[]> {
  return queryMany<RoboticsPhaseRow>(
    db,
    `SELECT * FROM robotics_phases WHERE robotics_id = ? ORDER BY sort_order ASC`,
    roboticsId,
  );
}

/** Transition a phase and, when set to active, mark it as the project's current phase. */
export async function setPhaseStatus(
  db: D1Database,
  roboticsId: string,
  phase: RoboticsPhase,
  status: RoboticsPhaseStatus,
  summary?: string | null,
): Promise<void> {
  await execute(
    db,
    `UPDATE robotics_phases
       SET status = ?,
           summary = COALESCE(?, summary),
           started_at = CASE WHEN ? = 'active' THEN COALESCE(started_at, datetime('now')) ELSE started_at END,
           completed_at = CASE WHEN ? = 'done' THEN datetime('now') ELSE completed_at END,
           updated_at = datetime('now')
     WHERE robotics_id = ? AND phase = ?`,
    status,
    summary ?? null,
    status,
    status,
    roboticsId,
    phase,
  );
  if (status === 'active') {
    await execute(
      db,
      `UPDATE robotics_projects SET current_phase = ?, updated_at = datetime('now') WHERE id = ?`,
      phase,
      roboticsId,
    );
  }
}

/**
 * Self-heal the timeline: force every phase ordered before the furthest completed
 * phase to 'done'. Fixes a phase left stuck 'active' after a later one finished
 * (e.g. Components spinning after Wiring/Firmware). Idempotent.
 */
export async function reconcilePhases(db: D1Database, roboticsId: string): Promise<void> {
  const rows = await listPhases(db, roboticsId);
  let lastDoneIdx = -1;
  for (const r of rows) {
    if (r.status === 'done') {
      const idx = ROBOTICS_PHASE_ORDER.indexOf(r.phase);
      if (idx > lastDoneIdx) lastDoneIdx = idx;
    }
  }
  if (lastDoneIdx < 0) return;
  const stale = ROBOTICS_PHASE_ORDER.slice(0, lastDoneIdx);
  for (const phase of stale) {
    const row = rows.find((r) => r.phase === phase);
    if (row && row.status !== 'done') {
      await execute(
        db,
        `UPDATE robotics_phases SET status = 'done', completed_at = COALESCE(completed_at, datetime('now')),
           updated_at = datetime('now') WHERE robotics_id = ? AND phase = ?`,
        roboticsId,
        phase,
      );
    }
  }
}

export async function listComponents(db: D1Database, roboticsId: string): Promise<RoboticsComponentRow[]> {
  return queryMany<RoboticsComponentRow>(
    db,
    `SELECT * FROM robotics_components WHERE robotics_id = ? ORDER BY sort_order ASC`,
    roboticsId,
  );
}

/** Replace the whole component list for a project (idempotent per generation). */
export async function replaceComponents(
  db: D1Database,
  roboticsId: string,
  components: RoboticsComponentSpec[],
): Promise<void> {
  await execute(db, `DELETE FROM robotics_components WHERE robotics_id = ?`, roboticsId);
  for (let i = 0; i < components.length; i++) {
    const c = components[i];
    await execute(
      db,
      `INSERT INTO robotics_components
         (id, robotics_id, name, category, quantity, spec, purpose, est_price_usd, buy_url, sort_order, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`,
      newId('rcmp'),
      roboticsId,
      c.name,
      c.category ?? null,
      Math.max(1, Math.round(c.quantity ?? 1)),
      c.spec ?? null,
      c.purpose ?? null,
      typeof c.estPriceUsd === 'number' ? c.estPriceUsd : null,
      c.buyUrl ?? null,
      i,
    );
  }
}

export async function getLatestWiring(db: D1Database, roboticsId: string): Promise<RoboticsWiringRow | null> {
  return queryOne<RoboticsWiringRow>(
    db,
    `SELECT * FROM robotics_wiring WHERE robotics_id = ? ORDER BY revision DESC LIMIT 1`,
    roboticsId,
  );
}

/** Persist a new wiring revision (Wokwi diagram.json + notes). */
export async function saveWiring(
  db: D1Database,
  roboticsId: string,
  params: { diagramJson: string; notes?: string | null; imageAssetId?: string | null },
): Promise<void> {
  const prev = await getLatestWiring(db, roboticsId);
  const revision = (prev?.revision ?? 0) + 1;
  await execute(
    db,
    `INSERT INTO robotics_wiring (id, robotics_id, diagram_json, notes, image_asset_id, revision, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))`,
    newId('rwir'),
    roboticsId,
    params.diagramJson,
    params.notes ?? null,
    params.imageAssetId ?? null,
    revision,
  );
}

export async function updateSpec(db: D1Database, roboticsId: string, spec: unknown): Promise<void> {
  await execute(
    db,
    `UPDATE robotics_projects SET spec_json = ?, updated_at = datetime('now') WHERE id = ?`,
    stringifyJson(spec),
    roboticsId,
  );
}

/**
 * Shallow-merge a partial spec into the stored spec_json (read-merge-write). Unlike
 * updateSpec, this preserves other fields (mech, cad, instructions, tags, summary)
 * when the model re-emits a brainstorm <roboticsSpec>, so richer state isn't wiped.
 */
export async function mergeSpec(
  db: D1Database,
  roboticsId: string,
  partial: Record<string, unknown>,
): Promise<void> {
  const row = await getRoboticsProject(db, roboticsId);
  let current: Record<string, unknown> = {};
  try {
    current = row?.spec_json ? (JSON.parse(row.spec_json) as Record<string, unknown>) : {};
  } catch {
    current = {};
  }
  await updateSpec(db, roboticsId, { ...current, ...partial });
}

export async function setPlatform(db: D1Database, roboticsId: string, platform: RoboticsPlatform): Promise<void> {
  await execute(
    db,
    `UPDATE robotics_projects SET target_platform = ?, updated_at = datetime('now') WHERE id = ?`,
    platform,
    roboticsId,
  );
}

// ── Conversation persistence (R2) ─────────────────────────────────────────────
// The robotics chat has no client ActionRunner/history store, so the visible
// conversation is persisted to R2 (keyed by the backing project) and reloaded so it
// survives page reloads.

export interface RoboticsChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

const roboticsChatKey = (backingProjectId: string) => `projects/${backingProjectId}/robotics-chat.json`;

export async function loadRoboticsMessages(env: Env, backingProjectId: string): Promise<RoboticsChatMessage[]> {
  try {
    const obj = await env.R2.get(roboticsChatKey(backingProjectId));
    if (!obj) return [];
    const parsed = await obj.json<RoboticsChatMessage[]>();
    return Array.isArray(parsed) ? parsed.filter((m) => m && (m.role === 'user' || m.role === 'assistant')) : [];
  } catch {
    return [];
  }
}

export async function saveRoboticsMessages(
  env: Env,
  backingProjectId: string,
  messages: RoboticsChatMessage[],
): Promise<void> {
  await env.R2.put(roboticsChatKey(backingProjectId), JSON.stringify(messages), {
    httpMetadata: { contentType: 'application/json' },
  });
}
