/**
 * GET /api/shared-sites/:id/permissions/me — my effective permissions for a shared site
 */
import type { LoaderFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { queryOne, errorResponse } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';

const ROLE_PERMS: Record<string, string[]> = {
  owner:  ['view', 'edit', 'publish', 'manage_members', 'delete'],
  editor: ['view', 'edit', 'publish'],
  viewer: ['view'],
};

export async function loader({ request, params, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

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
    `SELECT ssm.role FROM shared_site_members ssm
     WHERE ssm.shared_site_id = ? AND ssm.user_id = ?`,
    id, user.id,
  );

  if (!membership) {
    return errorResponse('not_found', 'Shared site not found or access denied', 404, requestId);
  }

  const role = membership.role;
  const permissions = ROLE_PERMS[role] ?? ROLE_PERMS.viewer;

  return new Response(
    JSON.stringify({ role, permissions, canEdit: permissions.includes('edit') }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}
