/**
 * POST /api/projects/:id/restore — restore an archived project to active status
 */
import type { ActionFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { queryOne, execute, errorResponse, writeAuditEvent } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';
import { getClientIp } from '~/lib/middleware/rateLimit';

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
  const project = await queryOne<{ id: string; status: string; owner_id: string }>(
    env.DB,
    `SELECT id, status, owner_id FROM projects WHERE id = ?`,
    id,
  );

  if (!project) {
    return errorResponse('not_found', 'Project not found', 404, requestId);
  }

  if (project.owner_id !== user.id && user.role !== 'superadmin') {
    return errorResponse('forbidden', 'Only the project owner can restore', 403, requestId);
  }

  if (project.status !== 'archived') {
    return errorResponse('conflict', 'Project is not archived', 409, requestId);
  }

  await execute(
    env.DB,
    `UPDATE projects SET status = 'active', updated_at = datetime('now') WHERE id = ?`,
    id,
  );

  await writeAuditEvent({
    db: env.DB,
    actorUserId: user.id,
    entityType: 'project',
    entityId: id!,
    action: 'project.restored',
    metadata: {},
    ip,
  });

  return new Response(JSON.stringify({ restored: true, id }), {
    status: 200, headers: { 'Content-Type': 'application/json' },
  });
}
