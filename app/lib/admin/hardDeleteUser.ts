import type { D1Database } from '@cloudflare/workers-types';
import { execute, queryMany, queryOne } from '~/lib/db/client';

interface HardDeleteResult {
  deletedProjects: number;
  removedMemberships: number;
  removedSessions: number;
}

function makeInClause(ids: string[]): string {
  return ids.map(() => '?').join(', ');
}

async function deleteOwnedProjectRows(db: D1Database, projectIds: string[]) {
  if (projectIds.length === 0) return;

  const inClause = makeInClause(projectIds);

  await execute(db, `DELETE FROM build_validation_logs WHERE project_id IN (${inClause})`, ...projectIds);
  await execute(db, `DELETE FROM build_metrics WHERE project_id IN (${inClause})`, ...projectIds);
  await execute(db, `DELETE FROM project_deploys WHERE project_id IN (${inClause})`, ...projectIds);
  await execute(db, `DELETE FROM project_checkpoints WHERE project_id IN (${inClause})`, ...projectIds);
  await execute(db, `DELETE FROM asset_generation_jobs WHERE project_id IN (${inClause})`, ...projectIds);
  await execute(db, `DELETE FROM asset_usage WHERE project_id IN (${inClause})`, ...projectIds);
  await execute(db, `DELETE FROM project_assets WHERE project_id IN (${inClause})`, ...projectIds);
  await execute(db, `DELETE FROM project_interactions WHERE project_id IN (${inClause})`, ...projectIds);
  await execute(db, `DELETE FROM project_memberships WHERE project_id IN (${inClause})`, ...projectIds);
  await execute(db, `DELETE FROM project_invites WHERE project_id IN (${inClause})`, ...projectIds);
  await execute(db, `DELETE FROM marketplace_listings WHERE project_id IN (${inClause})`, ...projectIds);
  await execute(db, `DELETE FROM domains WHERE project_id IN (${inClause})`, ...projectIds);
}

async function deleteOwnedWorkspaceRows(db: D1Database, userId: string) {
  const ownedWorkspaces = await queryMany<{ id: string }>(
    db,
    `SELECT id FROM workspaces WHERE owner_user_id = ?`,
    userId,
  );

  if (ownedWorkspaces.length === 0) return;

  const workspaceIds = ownedWorkspaces.map((w) => w.id);
  const inClause = makeInClause(workspaceIds);

  await execute(db, `DELETE FROM user_active_workspace WHERE workspace_id IN (${inClause})`, ...workspaceIds);
  await execute(db, `DELETE FROM workspace_members WHERE workspace_id IN (${inClause})`, ...workspaceIds);
  await execute(db, `DELETE FROM workspaces WHERE id IN (${inClause})`, ...workspaceIds);
}

async function deleteOwnedSharedSiteRows(db: D1Database, userId: string) {
  const ownedSites = await queryMany<{ site_id: string }>(
    db,
    `SELECT site_id FROM shared_sites WHERE owner_user_id = ?`,
    userId,
  );

  if (ownedSites.length > 0) {
    const siteIds = ownedSites.map((s) => s.site_id);
    const inClause = makeInClause(siteIds);
    await execute(db, `DELETE FROM shared_site_members WHERE site_id IN (${inClause})`, ...siteIds);
  }

  await execute(db, `DELETE FROM shared_site_members WHERE user_id = ?`, userId);
  await execute(db, `DELETE FROM shared_sites WHERE owner_user_id = ?`, userId);
}

export async function hardDeleteUserAndRelatedData(db: D1Database, userId: string): Promise<HardDeleteResult> {
  const ownedProjectRows = await queryMany<{ id: string }>(
    db,
    `SELECT id FROM projects WHERE owner_user_id = ?`,
    userId,
  );
  const ownedProjectIds = ownedProjectRows.map((p) => p.id);

  const membershipCount = await queryOne<{ count: number }>(
    db,
    `SELECT COUNT(*) AS count FROM project_memberships WHERE user_id = ?`,
    userId,
  );

  const sessionCount = await queryOne<{ count: number }>(
    db,
    `SELECT COUNT(*) AS count FROM sessions WHERE user_id = ?`,
    userId,
  );

  await deleteOwnedProjectRows(db, ownedProjectIds);

  await execute(db, `DELETE FROM projects WHERE owner_user_id = ?`, userId);

  await deleteOwnedWorkspaceRows(db, userId);
  await deleteOwnedSharedSiteRows(db, userId);

  await execute(db, `DELETE FROM transfers WHERE from_user_id = ? OR target_id = ?`, userId, userId);
  await execute(db, `DELETE FROM project_invites WHERE invited_user_id = ? OR created_by = ?`, userId, userId);
  await execute(db, `DELETE FROM project_memberships WHERE user_id = ?`, userId);
  await execute(db, `DELETE FROM project_interactions WHERE user_id = ?`, userId);
  await execute(db, `DELETE FROM notifications WHERE user_id = ?`, userId);
  await execute(db, `DELETE FROM sessions WHERE user_id = ?`, userId);
  await execute(db, `DELETE FROM app_integrations WHERE user_id = ?`, userId);
  await execute(db, `DELETE FROM connectors WHERE user_id = ?`, userId);
  await execute(db, `DELETE FROM subscriptions WHERE user_id = ?`, userId);
  await execute(db, `DELETE FROM payment_events WHERE user_id = ?`, userId);
  await execute(db, `DELETE FROM prompt_library WHERE user_id = ?`, userId);
  await execute(db, `DELETE FROM token_events WHERE user_id = ?`, userId);
  await execute(db, `DELETE FROM daily_token_usage WHERE user_id = ?`, userId);
  await execute(db, `DELETE FROM user_usage_monthly WHERE user_id = ?`, userId);
  await execute(db, `DELETE FROM user_settings WHERE user_id = ?`, userId);
  await execute(db, `DELETE FROM user_active_workspace WHERE user_id = ?`, userId);
  await execute(db, `DELETE FROM workspace_members WHERE user_id = ?`, userId);
  await execute(db, `DELETE FROM knowledge_versions WHERE user_id = ?`, userId);
  await execute(db, `DELETE FROM help_feedback WHERE user_id = ?`, userId);
  await execute(db, `DELETE FROM project_assets WHERE user_id = ?`, userId);
  await execute(db, `DELETE FROM asset_usage WHERE user_id = ?`, userId);
  await execute(db, `DELETE FROM asset_generation_jobs WHERE user_id = ?`, userId);
  await execute(db, `DELETE FROM domains WHERE user_id = ?`, userId);
  await execute(db, `DELETE FROM marketplace_listings WHERE user_id = ?`, userId);
  await execute(db, `DELETE FROM audit_events WHERE actor_user_id = ?`, userId);

  await execute(db, `DELETE FROM users WHERE id = ?`, userId);

  return {
    deletedProjects: ownedProjectIds.length,
    removedMemberships: membershipCount?.count ?? 0,
    removedSessions: sessionCount?.count ?? 0,
  };
}
