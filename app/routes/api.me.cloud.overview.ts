/**
 * GET /api/me/cloud/overview — cloud usage overview for settings page
 */
import type { LoaderFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { queryOne } from '~/lib/db/client';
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

  const sitesRow = await queryOne<{ count: number }>(
    env.DB,
    `SELECT COUNT(*) as count FROM shared_sites WHERE owner_user_id = ?`,
    user.id,
  );

  return new Response(
    JSON.stringify({
      usage: {
        hostingRequestsThisMonth: 0,
        bandwidthGbThisMonth: 0,
        publishedSites: sitesRow?.count ?? 0,
      },
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}
