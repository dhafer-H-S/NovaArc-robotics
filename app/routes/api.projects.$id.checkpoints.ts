/**
 * /api/projects/:id/checkpoints
 *
 * GET  — list checkpoints for a project (newest first, max 20)
 * POST — create a new checkpoint (auto-saves files snapshot to R2)
 *        Enforces a 20-checkpoint cap per project (oldest are pruned).
 */
import type { ActionFunctionArgs, LoaderFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { queryOne, queryMany, execute, errorResponse } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';

/** R2 key for a checkpoint's file snapshot */
const ckR2Key = (projectId: string, ckId: string) =>
  `projects/${projectId}/checkpoints/${ckId}/files.json`;

/** Maximum checkpoints kept per project */
const MAX_CHECKPOINTS = 20;

/** Verify the user owns the project (or is a member with write access) */
async function verifyAccess(
  db: D1Database,
  projectId: string,
  userId: string,
  requestId: string,
): Promise<{ id: string; title: string }> {
  const project = await queryOne<{ id: string; title: string; owner_user_id: string }>(
    db,
    `SELECT id, title, owner_user_id FROM projects WHERE id = ? AND status != 'deleted'`,
    projectId,
  );

  if (!project) {
    throw errorResponse('not_found', 'Project not found', 404, requestId);
  }

  if (project.owner_user_id !== userId) {
    const member = await queryOne<{ role: string }>(
      db,
      `SELECT role FROM project_memberships WHERE project_id = ? AND user_id = ? AND invite_status = 'accepted'`,
      projectId,
      userId,
    );
    if (!member || member.role === 'viewer') {
      throw errorResponse('forbidden', 'Access denied', 403, requestId);
    }
  }

  return { id: project.id, title: project.title };
}

// ── GET /api/projects/:id/checkpoints ──────────────────────────────────────

export async function loader({ request, params, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = nanoid(12);

  let user: { id: string };
  try {
    user = await requireAuth(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  const projectId = params.id;
  if (!projectId) return errorResponse('not_found', 'Not found', 404, requestId);

  try {
    await verifyAccess(env.DB, projectId, user.id, requestId);
  } catch (r) {
    return r as Response;
  }

  const checkpoints = await queryMany<{
    id: string;
    label: string;
    message_count: number;
    created_at: string;
  }>(
    env.DB,
    `SELECT id, label, message_count, created_at
     FROM project_checkpoints
     WHERE project_id = ?
     ORDER BY created_at DESC
     LIMIT ?`,
    projectId,
    MAX_CHECKPOINTS,
  );

  return new Response(JSON.stringify({ checkpoints }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

// ── POST /api/projects/:id/checkpoints ─────────────────────────────────────

export async function action({ request, params, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = nanoid(12);

  if (request.method.toUpperCase() !== 'POST') {
    return errorResponse('method_not_allowed', 'Use POST', 405, requestId);
  }

  let user: { id: string };
  try {
    user = await requireAuth(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  const projectId = params.id;
  if (!projectId) return errorResponse('not_found', 'Not found', 404, requestId);

  try {
    await verifyAccess(env.DB, projectId, user.id, requestId);
  } catch (r) {
    return r as Response;
  }

  let body: { label?: string; files?: Record<string, string>; messageCount?: number };
  try {
    body = await request.json();
  } catch {
    return errorResponse('invalid_body', 'Invalid JSON body', 400, requestId);
  }

  const { label = 'Checkpoint', files, messageCount = 0 } = body;

  if (!files || typeof files !== 'object' || Object.keys(files).length === 0) {
    return errorResponse('invalid_body', 'files is required', 400, requestId);
  }

  const ckId = `ck_${nanoid(16)}`;
  const r2Key = ckR2Key(projectId, ckId);

  // Save file snapshot to R2
  await env.R2.put(r2Key, JSON.stringify(files), {
    httpMetadata: { contentType: 'application/json' },
    customMetadata: { projectId, checkpointId: ckId, savedAt: new Date().toISOString() },
  });

  // Insert checkpoint row in D1
  await execute(
    env.DB,
    `INSERT INTO project_checkpoints (id, project_id, label, r2_key, message_count, created_at)
     VALUES (?, ?, ?, ?, ?, datetime('now'))`,
    ckId,
    projectId,
    label.slice(0, 120), // cap label length
    r2Key,
    messageCount,
  );

  // Enforce MAX_CHECKPOINTS cap — delete oldest rows beyond the limit
  const overflow = await queryMany<{ id: string; r2_key: string }>(
    env.DB,
    `SELECT id, r2_key FROM project_checkpoints
     WHERE project_id = ?
     ORDER BY created_at DESC
     LIMIT -1 OFFSET ?`,
    projectId,
    MAX_CHECKPOINTS,
  );

  if (overflow.length > 0) {
    await Promise.all(
      overflow.map(async (row) => {
        await env.R2.delete(row.r2_key).catch(() => undefined);
        await execute(
          env.DB,
          `DELETE FROM project_checkpoints WHERE id = ?`,
          row.id,
        ).catch(() => undefined);
      }),
    );
  }

  return new Response(JSON.stringify({ id: ckId, created_at: new Date().toISOString() }), {
    status: 201,
    headers: { 'Content-Type': 'application/json' },
  });
}
