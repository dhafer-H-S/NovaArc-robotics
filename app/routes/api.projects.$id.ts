/**
 * /api/v1/projects/:id — Project detail, update, delete
 *
 * GET    /api/v1/projects/:id  — get project + membership info
 * PATCH  /api/v1/projects/:id  — update title/description/visibility/status
 * DELETE /api/v1/projects/:id  — soft-delete (status = 'deleted')
 */
import type { ActionFunctionArgs, LoaderFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { queryOne, execute, errorResponse, writeAuditEvent } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';
import { getClientIp } from '~/lib/middleware/rateLimit';

interface ProjectRow {
  id: string;
  workspace_id: string;
  owner_user_id: string;
  title: string;
  description: string | null;
  db_provider: 'inherit' | 'novarc' | 'supabase' | null;
  visibility: string;
  status: string;
  last_opened_at: string | null;
  created_at: string;
  updated_at: string;
}

async function getProjectWithAccess(
  db: D1Database,
  projectId: string,
  userId: string,
  requestId: string,
): Promise<ProjectRow> {
  const project = await queryOne<ProjectRow>(
    db,
    `SELECT id, workspace_id, owner_user_id, title, description, db_provider, visibility, status, last_opened_at, created_at, updated_at
     FROM projects WHERE id = ? AND status != 'deleted'`,
    projectId,
  );
  if (!project) throw errorResponse('not_found', 'Project not found', 404, requestId);

  // Check access: owner, workspace member, or public
  if (project.visibility !== 'public' && project.owner_user_id !== userId) {
    const member = await queryOne<{ role: string }>(
      db,
      `SELECT role FROM project_memberships WHERE project_id = ? AND user_id = ?`,
      projectId, userId,
    );
    const wsMember = await queryOne<{ role: string }>(
      db,
      `SELECT role FROM workspace_members WHERE workspace_id = ? AND user_id = ?`,
      project.workspace_id, userId,
    );
    if (!member && !wsMember) throw errorResponse('forbidden', 'Access denied', 403, requestId);
  }

  return project;
}

export async function loader({ request, context, params }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);
  const projectId = params.id;

  if (!projectId) return errorResponse('not_found', 'Project ID required', 400, requestId);

  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  let project: ProjectRow;
  try {
    project = await getProjectWithAccess(env.DB, projectId, user.id, requestId);
  } catch (r) {
    return r as Response;
  }

  // Update last_opened_at asynchronously (fire and forget)
  void execute(
    env.DB,
    `UPDATE projects SET last_opened_at = datetime('now') WHERE id = ?`,
    projectId,
  );

  return new Response(
    JSON.stringify({
      id: project.id,
      workspaceId: project.workspace_id,
      ownerUserId: project.owner_user_id,
      title: project.title,
      description: project.description,
      dbProvider: project.db_provider ?? 'inherit',
      visibility: project.visibility,
      status: project.status,
      lastOpenedAt: project.last_opened_at,
      createdAt: project.created_at,
      updatedAt: project.updated_at,
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}

export async function action({ request, context, params }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);
  const ip = getClientIp(request);
  const projectId = params.id;

  if (!projectId) return errorResponse('not_found', 'Project ID required', 400, requestId);

  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  let project: ProjectRow;
  try {
    project = await getProjectWithAccess(env.DB, projectId, user.id, requestId);
  } catch (r) {
    return r as Response;
  }

  // Write access: owner or workspace admin/owner
  const canWrite =
    project.owner_user_id === user.id ||
    !!(await queryOne<{ role: string }>(
      env.DB,
      `SELECT role FROM workspace_members WHERE workspace_id = ? AND user_id = ? AND role IN ('owner','admin')`,
      project.workspace_id, user.id,
    ));

  if (!canWrite) return errorResponse('forbidden', 'Write access denied', 403, requestId);

  if (request.method === 'DELETE') {
    await execute(
      env.DB,
      `UPDATE projects SET status = 'deleted', updated_at = datetime('now') WHERE id = ?`,
      projectId,
    );
    await writeAuditEvent({
      db: env.DB, actorUserId: user.id, entityType: 'project', entityId: projectId,
      action: 'project_deleted', ip,
    });
    return new Response(JSON.stringify({ ok: true }), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    });
  }

  if (request.method !== 'PATCH') {
    return errorResponse('method_not_allowed', 'Use PATCH or DELETE', 405, requestId);
  }

  let body: { title?: string; description?: string; visibility?: string; status?: string };
  try {
    body = await request.json();
  } catch {
    return errorResponse('invalid_payload', 'Request body must be JSON', 400, requestId);
  }

  const updates: string[] = [];
  const values: (string | null)[] = [];

  if (typeof body.title === 'string' && body.title.trim()) {
    updates.push('title = ?');
    values.push(body.title.trim().slice(0, 200));
  }
  if (typeof body.description === 'string') {
    updates.push('description = ?');
    values.push(body.description.slice(0, 1000));
  }
  if (body.visibility === 'public' || body.visibility === 'private') {
    updates.push('visibility = ?');
    values.push(body.visibility);
  }
  if (body.status === 'active' || body.status === 'archived') {
    updates.push('status = ?');
    values.push(body.status);
  }

  if (updates.length === 0) {
    return errorResponse('no_changes', 'No valid fields to update', 400, requestId);
  }

  updates.push(`updated_at = datetime('now')`);
  values.push(projectId);
  await execute(env.DB, `UPDATE projects SET ${updates.join(', ')} WHERE id = ?`, ...values);

  // Refresh FTS if title changed
  if (typeof body.title === 'string') {
    await execute(
      env.DB,
      `INSERT OR REPLACE INTO projects_fts (project_id, title) VALUES (?, ?)`,
      projectId, body.title.trim(),
    );
  }

  await writeAuditEvent({
    db: env.DB, actorUserId: user.id, entityType: 'project', entityId: projectId,
    action: 'project_updated', metadata: { fields: Object.keys(body) }, ip,
  });

  return new Response(JSON.stringify({ ok: true }), {
    status: 200, headers: { 'Content-Type': 'application/json' },
  });
}
