/**
 * PATCH /api/projects/:id/title — update the project title in D1.
 * Called from useChatHistory when the AI generates an artifact title.
 */
import type { ActionFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { queryOne, execute, errorResponse } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';

export async function action({ request, context, params }: ActionFunctionArgs) {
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

  if (request.method !== 'PATCH') {
    return errorResponse('method_not_allowed', 'Use PATCH', 405, requestId);
  }

  // Verify the user has access to this project
  const project = await queryOne<{ owner_user_id: string; workspace_id: string }>(
    env.DB,
    `SELECT owner_user_id, workspace_id FROM projects WHERE id = ? AND status != 'deleted'`,
    projectId,
  );
  if (!project) return errorResponse('not_found', 'Project not found', 404, requestId);

  const canWrite =
    project.owner_user_id === user.id ||
    !!(await queryOne<{ role: string }>(
      env.DB,
      `SELECT role FROM workspace_members WHERE workspace_id = ? AND user_id = ?`,
      project.workspace_id, user.id,
    ));
  if (!canWrite) return errorResponse('forbidden', 'Write access denied', 403, requestId);

  let body: { title?: string };
  try {
    body = await request.json();
  } catch {
    return errorResponse('invalid_payload', 'Request body must be JSON', 400, requestId);
  }

  if (!body.title?.trim()) {
    return errorResponse('validation_error', 'title is required', 400, requestId);
  }

  const title = body.title.trim().slice(0, 200);

  await execute(
    env.DB,
    `UPDATE projects SET title = ?, updated_at = datetime('now') WHERE id = ?`,
    title, projectId,
  );

  // Keep FTS in sync
  await execute(
    env.DB,
    `INSERT OR REPLACE INTO projects_fts (project_id, title) VALUES (?, ?)`,
    projectId, title,
  );

  return new Response(JSON.stringify({ ok: true }), {
    status: 200, headers: { 'Content-Type': 'application/json' },
  });
}
