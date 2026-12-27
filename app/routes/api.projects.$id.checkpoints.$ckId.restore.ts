/**
 * POST /api/projects/:id/checkpoints/:ckId/restore
 *
 * Fetches the file snapshot for a checkpoint from R2 and returns it to the client.
 * The client is responsible for writing the files back to the container.
 */
import type { ActionFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { queryOne, errorResponse } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';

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

  const { id: projectId, ckId } = params;
  if (!projectId || !ckId) {
    return errorResponse('not_found', 'Not found', 404, requestId);
  }

  // Verify ownership / membership
  const project = await queryOne<{ owner_user_id: string }>(
    env.DB,
    `SELECT owner_user_id FROM projects WHERE id = ? AND status != 'deleted'`,
    projectId,
  );

  if (!project) return errorResponse('not_found', 'Project not found', 404, requestId);

  if (project.owner_user_id !== user.id) {
    const member = await queryOne<{ role: string }>(
      env.DB,
      `SELECT role FROM project_memberships WHERE project_id = ? AND user_id = ? AND invite_status = 'accepted'`,
      projectId,
      user.id,
    );
    if (!member || member.role === 'viewer') {
      return errorResponse('forbidden', 'Access denied', 403, requestId);
    }
  }

  // Fetch checkpoint row
  const checkpoint = await queryOne<{ id: string; label: string; r2_key: string }>(
    env.DB,
    `SELECT id, label, r2_key FROM project_checkpoints WHERE id = ? AND project_id = ?`,
    ckId,
    projectId,
  );

  if (!checkpoint) return errorResponse('not_found', 'Checkpoint not found', 404, requestId);

  // Fetch file snapshot from R2
  const obj = await env.R2.get(checkpoint.r2_key);
  if (!obj) return errorResponse('not_found', 'Snapshot not found in storage', 404, requestId);

  const files = await obj.json<Record<string, string>>();

  return new Response(JSON.stringify({ files, label: checkpoint.label }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}
