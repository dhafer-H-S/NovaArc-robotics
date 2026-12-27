/**
 * GET /api/projects/:id/permissions/me — my effective permissions/capabilities for a project
 */
import type { LoaderFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { queryOne, errorResponse } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';

const ROLE_PERMISSIONS: Record<string, string[]> = {
  owner: ['view', 'edit', 'publish', 'invite', 'remove_members', 'delete', 'archive', 'transfer', 'download'],
  editor: ['view', 'edit', 'publish', 'download'],
  viewer: ['view', 'download'],
  commenter: ['view'],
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
  const project = await queryOne<{ owner_id: string; visibility: string; status: string }>(
    env.DB,
    `SELECT owner_id, visibility, status FROM projects WHERE id = ?`,
    id,
  );
  if (!project) {
    return errorResponse('not_found', 'Project not found', 404, requestId);
  }

  let role: string;
  if (user.role === 'superadmin') {
    role = 'owner'; // superadmin has full access
  } else if (project.owner_id === user.id) {
    role = 'owner';
  } else {
    const membership = await queryOne<{ role: string }>(
      env.DB,
      `SELECT role FROM project_memberships WHERE project_id = ? AND user_id = ? AND invite_status = 'accepted'`,
      id, user.id,
    );
    if (!membership) {
      if (project.visibility === 'public') {
        role = 'viewer';
      } else {
        return errorResponse('forbidden', 'Access denied', 403, requestId);
      }
    } else {
      role = membership.role;
    }
  }

  const permissions = ROLE_PERMISSIONS[role] ?? [];

  return new Response(
    JSON.stringify({
      role,
      permissions,
      isOwner: role === 'owner',
      canEdit: permissions.includes('edit'),
      canInvite: permissions.includes('invite'),
      canDelete: permissions.includes('delete'),
      projectStatus: project.status,
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}
