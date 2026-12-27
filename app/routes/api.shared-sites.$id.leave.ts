/**
 * POST /api/shared-sites/:id/leave — remove the current user from a shared site
 */
import type { ActionFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { queryOne, execute, errorResponse } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';

export async function action({ request, params, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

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

  const membership = await queryOne<{ role: string }>(
    env.DB,
    `SELECT role FROM shared_site_members WHERE shared_site_id = ? AND user_id = ?`,
    id, user.id,
  );

  if (!membership) {
    return errorResponse('not_found', 'You are not a member of this shared site', 404, requestId);
  }

  if (membership.role === 'owner') {
    return errorResponse('invalid_state', 'Owners cannot leave their shared site. Delete or transfer it instead.', 400, requestId);
  }

  await execute(
    env.DB,
    `DELETE FROM shared_site_members WHERE shared_site_id = ? AND user_id = ?`,
    id, user.id,
  );

  return new Response(JSON.stringify({ left: true }), {
    status: 200, headers: { 'Content-Type': 'application/json' },
  });
}
