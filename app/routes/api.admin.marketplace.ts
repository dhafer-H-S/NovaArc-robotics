/**
 * api.admin.marketplace.ts
 * GET — list all pending marketplace listings (admin only)
 */
import type { LoaderFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { jsonResponse, errorResponse, queryMany } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';
import { requireAdmin } from '~/lib/middleware/requireAdmin';
import { getClientIp } from '~/lib/middleware/rateLimit';

interface Listing {
  id: string;
  project_id: string;
  user_id: string;
  name: string;
  description: string;
  category: string;
  tags: string;
  icon_url: string | null;
  demo_url: string | null;
  status: string;
  reject_reason: string | null;
  approved_at: string | null;
  created_at: string;
  updated_at: string;
  // joined
  submitter_email: string;
  project_name: string;
}

export async function loader({ request, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);
  const ip = getClientIp(request);

  let user;
  try { user = await requireAuth(request, env, requestId); }
  catch (r) { return r as Response; }
  try { await requireAdmin(user, env.DB, requestId, ip); }
  catch (r) { return r as Response; }

  const url = new URL(request.url);
  const statusFilter = url.searchParams.get('status') ?? 'pending';

  const listings = await queryMany<Listing>(env.DB,
    `SELECT ml.id, ml.project_id, ml.user_id, ml.name, ml.description, ml.category,
            ml.tags, ml.icon_url, ml.demo_url, ml.status, ml.reject_reason, ml.approved_at,
            ml.created_at, ml.updated_at,
            u.email as submitter_email,
            p.name as project_name
     FROM marketplace_listings ml
     LEFT JOIN users u ON u.id = ml.user_id
     LEFT JOIN projects p ON p.id = ml.project_id
     WHERE ml.status = ?
     ORDER BY ml.created_at ASC`,
    statusFilter,
  );

  return jsonResponse({ listings });
}
