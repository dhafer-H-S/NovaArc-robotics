/**
 * /api/v1/projects — Project CRUD + list
 *
 * GET  /api/v1/projects           — list projects (paginated, filterable)
 * POST /api/v1/projects           — create project
 * GET  /api/v1/projects/:id       — get project detail
 * PATCH /api/v1/projects/:id      — update project
 * DELETE /api/v1/projects/:id     — soft-delete project
 *
 * Remix file-based routing uses "." as path separator.
 * This file handles the collection (/api/v1/projects).
 */
import type { ActionFunctionArgs, LoaderFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { queryMany, queryOne, execute, errorResponse, newId, writeAuditEvent } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';
import { getClientIp } from '~/lib/middleware/rateLimit';
import { getPlanLimits } from '~/lib/planLimits';
import { incrementMonthlyUsage } from '~/lib/usage';

interface ProjectRow {
  id: string;
  workspace_id: string;
  title: string;
  description: string | null;
  visibility: string;
  status: string;
  last_opened_at: string | null;
  created_at: string;
  updated_at: string;
  is_starred: number;
}

export async function loader({ request, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  const url = new URL(request.url);
  const workspaceId = url.searchParams.get('workspaceId');
  const search = url.searchParams.get('search') ?? '';
  const filter = url.searchParams.get('filter') ?? 'all'; // all | starred | recent | shared
  const limit = Math.min(parseInt(url.searchParams.get('limit') ?? '20', 10), 100);
  const cursor = url.searchParams.get('cursor');
  const decodedCursor = cursor ? atob(cursor) : null;

  let rows: ProjectRow[];

  if (filter === 'starred') {
    rows = await queryMany<ProjectRow>(
      env.DB,
      `SELECT p.id, p.workspace_id, p.title, p.description, p.visibility, p.status,
              p.last_edited_at, p.created_at, p.updated_at, 1 as is_starred
       FROM projects p
       JOIN project_interactions pi ON pi.project_id = p.id AND pi.user_id = ? AND pi.is_starred = 1
       WHERE p.status != 'deleted' AND p.kind = 'app' AND (? IS NULL OR p.id < ?)
       ORDER BY p.updated_at DESC LIMIT ?`,
      user.id, decodedCursor, decodedCursor, limit + 1,
    );
  } else if (filter === 'shared') {
    rows = await queryMany<ProjectRow>(
      env.DB,
      `SELECT p.id, p.workspace_id, p.title, p.description, p.visibility, p.status,
              p.last_edited_at, p.created_at, p.updated_at,
              COALESCE(pi.is_starred, 0) as is_starred
       FROM projects p
       JOIN project_memberships pm ON pm.project_id = p.id AND pm.user_id = ?
       LEFT JOIN project_interactions pi ON pi.project_id = p.id AND pi.user_id = ?
       WHERE p.status != 'deleted' AND p.kind = 'app' AND (? IS NULL OR p.id < ?)
       ORDER BY p.updated_at DESC LIMIT ?`,
      user.id, user.id, decodedCursor, decodedCursor, limit + 1,
    );
  } else if (search) {
    rows = await queryMany<ProjectRow>(
      env.DB,
      `SELECT p.id, p.workspace_id, p.title, p.description, p.visibility, p.status,
              p.last_edited_at, p.created_at, p.updated_at,
              COALESCE(pi.is_starred, 0) as is_starred
       FROM projects_fts fts
       JOIN projects p ON p.id = fts.project_id
       LEFT JOIN project_interactions pi ON pi.project_id = p.id AND pi.user_id = ?
       WHERE fts.title MATCH ? AND p.status != 'deleted' AND p.kind = 'app'
         AND (p.workspace_id = ? OR p.visibility = 'public')
       LIMIT ?`,
      user.id, `${search}*`, workspaceId ?? user.id, limit,
    );
  } else {
    // Default: all projects in workspace or owned
    rows = await queryMany<ProjectRow>(
      env.DB,
      `SELECT p.id, p.workspace_id, p.title, p.description, p.visibility, p.status,
              p.last_edited_at, p.created_at, p.updated_at,
              COALESCE(pi.is_starred, 0) as is_starred
       FROM projects p
       LEFT JOIN project_interactions pi ON pi.project_id = p.id AND pi.user_id = ?
       WHERE p.status != 'deleted' AND p.kind = 'app'
         AND (p.workspace_id IN (SELECT workspace_id FROM workspace_members WHERE user_id = ?)
              OR p.visibility = 'public')
         AND (? IS NULL OR p.id < ?)
       ORDER BY p.updated_at DESC LIMIT ?`,
      user.id, user.id, decodedCursor, decodedCursor, limit + 1,
    );
  }

  const hasMore = rows.length > limit;
  if (hasMore) rows.pop();
  const nextCursor = hasMore && rows.length > 0 ? btoa(rows[rows.length - 1].id) : null;

  return new Response(
    JSON.stringify({
      items: rows.map((r) => ({
        id: r.id, workspaceId: r.workspace_id, title: r.title,
        description: r.description, visibility: r.visibility, status: r.status,
        lastOpenedAt: r.last_opened_at, createdAt: r.created_at, updatedAt: r.updated_at,
        isStarred: r.is_starred === 1,
      })),
      pageInfo: { nextCursor },
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}

export async function action({ request, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);
  const ip = getClientIp(request);

  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  if (request.method !== 'POST') {
    return errorResponse('method_not_allowed', 'Use POST to create a project', 405, requestId);
  }

  let body: { title?: string; description?: string; workspaceId?: string; visibility?: string };
  try {
    body = await request.json();
  } catch {
    return errorResponse('invalid_payload', 'Request body must be JSON', 400, requestId);
  }

  if (!body.title?.trim()) {
    return errorResponse('validation_error', 'title is required', 400, requestId);
  }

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

  // Determine workspace
  let workspaceId = body.workspaceId;
  if (!workspaceId) {
    const ws = await queryOne<{ workspace_id: string }>(
      env.DB,
      `SELECT workspace_id FROM user_active_workspace WHERE user_id = ?`,
      user.id,
    );
    workspaceId = ws?.workspace_id;
  }
  if (!workspaceId) {
    return errorResponse('missing_workspace', 'No active workspace found', 400, requestId);
  }

  // Verify membership
  const member = await queryOne<{ role: string }>(
    env.DB,
    `SELECT role FROM workspace_members WHERE workspace_id = ? AND user_id = ?`,
    workspaceId, user.id,
  );
  if (!member) {
    return errorResponse('forbidden', 'Not a member of this workspace', 403, requestId);
  }

  const projectId = newId('prj');
  const visibility = body.visibility === 'public' ? 'public' : 'private';

  await execute(
    env.DB,
    `INSERT INTO projects (id, workspace_id, owner_user_id, title, description, visibility, db_provider, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 'inherit', 'active', datetime('now'), datetime('now'))`,
    projectId, workspaceId, user.id,
    body.title.trim().slice(0, 200),
    body.description?.trim().slice(0, 1000) ?? null,
    visibility,
  );

  // Seed FTS
  await execute(
    env.DB,
    `INSERT OR REPLACE INTO projects_fts (project_id, title) VALUES (?, ?)`,
    projectId, body.title.trim(),
  );

  // Inject built-in backend env vars so AI can use VITE_DATA_API_BASE without Supabase
  await execute(env.DB, `INSERT INTO project_env_vars (id, project_id, key, value, created_at, updated_at) VALUES (?, ?, ?, ?, datetime('now'), datetime('now')) ON CONFLICT(project_id, key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`, newId('ev'), projectId, 'VITE_PROJECT_ID', projectId);
  await execute(env.DB, `INSERT INTO project_env_vars (id, project_id, key, value, created_at, updated_at) VALUES (?, ?, ?, ?, datetime('now'), datetime('now')) ON CONFLICT(project_id, key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`, newId('ev'), projectId, 'VITE_DATA_API_BASE', `https://novaarc.dev/api/projects/${projectId}/data`);

  await writeAuditEvent({
    db: env.DB, actorUserId: user.id, entityType: 'project', entityId: projectId,
    action: 'project_created', metadata: { workspaceId }, ip,
  });

  await incrementMonthlyUsage(env.DB, user.id, { projectsCreated: 1 });

  return new Response(JSON.stringify({ id: projectId }), {
    status: 201,
    headers: { 'Content-Type': 'application/json' },
  });
}
