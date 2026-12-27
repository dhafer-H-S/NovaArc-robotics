/**
 * GET /api/shared-sites — list shared sites the user has access to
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
    project_id: string;
    site_url: string | null;
    site_status: string | null;
    share_type: string | null;
    is_password_protected: number;
    expires_at: string | null;
    created_at: string;
    role: string;
    project_name: string | null;
  }>(
    env.DB,
    `SELECT ss.id, ss.project_id, ss.site_url, ss.site_status, ss.share_type,
            ss.is_password_protected, ss.expires_at, ss.created_at,
            ssm.role, p.title as project_name
     FROM shared_site_members ssm
     JOIN shared_sites ss ON ss.id = ssm.shared_site_id
     LEFT JOIN projects p ON p.id = ss.project_id
     WHERE ssm.user_id = ?
     ORDER BY ss.created_at DESC
     LIMIT ? OFFSET ?`,
    user.id, limit, offset,
  );

  return new Response(
    JSON.stringify({
      items: rows.map((r) => ({
        id: r.id,
        projectId: r.project_id,
        projectName: r.project_name,
        siteUrl: r.site_url,
        siteStatus: r.site_status,
        shareType: r.share_type,
        isPasswordProtected: Boolean(r.is_password_protected),
        expiresAt: r.expires_at,
        yourRole: r.role,
        createdAt: r.created_at,
      })),
      page,
      limit,
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}
