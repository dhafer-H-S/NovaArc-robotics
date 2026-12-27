/**
 * POST /api/projects/:id/duplicate — create a copy of a project
 */
import type { ActionFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { queryOne, queryMany, execute, errorResponse, newId, writeAuditEvent } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';
import { getClientIp } from '~/lib/middleware/rateLimit';
import { getPlanLimits } from '~/lib/planLimits';
import { incrementMonthlyUsage } from '~/lib/usage';

export async function action({ request, params, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);
  const ip = getClientIp(request);

  if (request.method.toUpperCase() !== 'POST') {
    return errorResponse('method_not_allowed', 'Use POST', 405, requestId);
  }

  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  const { id } = params;
  if (!id) return errorResponse('not_found', 'Not found', 404, requestId);

  // ── Plan: project count cap ────────────────────────────────────────────────
  const planLimits = getPlanLimits(user.planTier);
  if (planLimits.projects !== null) {
    const countRow = await queryOne<{ n: number }>(
      env.DB,
      `SELECT COUNT(*) as n FROM projects WHERE owner_user_id = ? AND status != 'deleted'`,
      user.id,
    );
    if ((countRow?.n ?? 0) >= planLimits.projects) {
      return errorResponse(
        'plan_limit_exceeded',
        `Your ${user.planTier} plan allows up to ${planLimits.projects} projects. Upgrade to Pro for unlimited projects.`,
        402,
        requestId,
      );
    }
  }

  const project = await queryOne<{
    id: string;
    workspace_id: string;
    owner_id: string;
    name: string;
    description: string | null;
    visibility: string;
    seed_prompt: string | null;
    preview_image_url: string | null;
    framework: string | null;
    db_provider: 'inherit' | 'novarc' | 'supabase';
    supabase_url_override_encrypted: string | null;
    supabase_anon_key_override_encrypted: string | null;
  }>(
    env.DB,
    `SELECT id, workspace_id, owner_user_id AS owner_id, title AS name, description, visibility, seed_prompt,
            preview_image_url, framework, db_provider, supabase_url_override_encrypted, supabase_anon_key_override_encrypted
     FROM projects WHERE id = ?`,
    id,
  );

  if (!project) {
    return errorResponse('not_found', 'Project not found', 404, requestId);
  }

  // Must be owner or member to duplicate
  const membership = await queryOne<{ id: string }>(
    env.DB,
    `SELECT id FROM project_memberships WHERE project_id = ? AND user_id = ?`,
    id, user.id,
  );
  if (project.owner_id !== user.id && !membership) {
    return errorResponse('forbidden', 'Access denied', 403, requestId);
  }

  const newProjectId = newId('p');
  const body = await request.json<{ name?: string }>().catch(() => null);
  const newName = body?.name ?? `${project.name} (copy)`;

  await execute(
    env.DB,
    `INSERT INTO projects
       (id, workspace_id, owner_user_id, title, description, visibility, seed_prompt, preview_image_url,
        framework, db_provider, supabase_url_override_encrypted, supabase_anon_key_override_encrypted,
        status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', datetime('now'), datetime('now'))`,
    newProjectId, project.workspace_id, user.id, newName,
    project.description, project.visibility,
     project.seed_prompt, project.preview_image_url, project.framework,
     project.db_provider ?? 'inherit',
     project.supabase_url_override_encrypted,
     project.supabase_anon_key_override_encrypted,
  );

  // Copy memberships — new project owner is current user; skip original owner membership
  const members = await queryMany<{ user_id: string; role: string }>(
    env.DB,
    `SELECT user_id, role FROM project_memberships WHERE project_id = ? AND user_id != ?`,
    id, project.owner_id,
  );

  for (const m of members) {
    await execute(
      env.DB,
      `INSERT INTO project_memberships (id, project_id, user_id, role, invite_status, created_at)
       VALUES (?, ?, ?, ?, 'accepted', datetime('now'))`,
      newId('pm'), newProjectId, m.user_id, m.role,
    );
  }

  await writeAuditEvent({
    db: env.DB,
    actorUserId: user.id,
    entityType: 'project',
    entityId: newProjectId,
    action: 'project.duplicated',
    metadata: { sourceProjectId: id },
    ip,
  });

  // Inject built-in backend env vars so AI can use VITE_DATA_API_BASE without Supabase
  await execute(env.DB, `INSERT INTO project_env_vars (id, project_id, key, value, created_at, updated_at) VALUES (?, ?, ?, ?, datetime('now'), datetime('now')) ON CONFLICT(project_id, key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`, newId('ev'), newProjectId, 'VITE_PROJECT_ID', newProjectId);
  await execute(env.DB, `INSERT INTO project_env_vars (id, project_id, key, value, created_at, updated_at) VALUES (?, ?, ?, ?, datetime('now'), datetime('now')) ON CONFLICT(project_id, key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`, newId('ev'), newProjectId, 'VITE_DATA_API_BASE', `https://novaarc.dev/api/projects/${newProjectId}/data`);

  await incrementMonthlyUsage(env.DB, user.id, { projectsCreated: 1 });

  return new Response(JSON.stringify({ projectId: newProjectId, name: newName }), {
    status: 201, headers: { 'Content-Type': 'application/json' },
  });
}
