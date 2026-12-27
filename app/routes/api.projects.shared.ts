/**
 * GET /api/projects/shared — list projects shared with the user by others
 */
import type { LoaderFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { queryMany } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';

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
  const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit') ?? 50)));
  const page  = Math.max(1, Number(url.searchParams.get('page') ?? 1));
  const offset = (page - 1) * limit;

  const rows = await queryMany<{
    id: string;
    name: string;
    description: string | null;
    visibility: string;
    status: string;
    framework: string | null;
    preview_image_url: string | null;
    role: string;
    owner_display_name: string | null;
    shared_at: string;
    updated_at: string;
  }>(
    env.DB,
    `SELECT p.id, p.title as name, p.description, p.visibility, p.status, p.framework,
            p.preview_image_url, pm.role, u.display_name as owner_display_name,
            pm.created_at as shared_at, p.updated_at
     FROM project_memberships pm
     JOIN projects p ON p.id = pm.project_id
     JOIN users u ON u.id = p.owner_user_id
     WHERE pm.user_id = ? AND pm.invite_status = 'accepted'
       AND p.owner_user_id != pm.user_id
       AND p.status != 'deleted'
     ORDER BY pm.created_at DESC
     LIMIT ? OFFSET ?`,
    user.id, limit, offset,
  );

  return new Response(
    JSON.stringify({
      items: rows.map((r) => ({
        id: r.id,
        name: r.name,
        description: r.description,
        visibility: r.visibility,
        status: r.status,
        framework: r.framework,
        previewImageUrl: r.preview_image_url,
        yourRole: r.role,
        ownerName: r.owner_display_name,
        sharedAt: r.shared_at,
        updatedAt: r.updated_at,
      })),
      page,
      limit,
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}
