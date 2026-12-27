/**
 * GET /api/v1/me/activity
 *
 * Returns a paginated list of audit events for the currently authenticated user.
 * Query params: cursor, limit (default 20, max 100)
 */
import type { LoaderFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { requireAuth } from '~/lib/middleware/auth';
import { queryMany, errorResponse } from '~/lib/db/client';

interface AuditRow {
  id: string;
  entity_type: string;
  entity_id: string | null;
  action: string;
  metadata_json: string | null;
  ip: string | null;
  created_at: string;
}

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
  const limit = Math.min(parseInt(url.searchParams.get('limit') ?? '20', 10), 100);
  const cursor = url.searchParams.get('cursor') ?? null;
  const decodedCursor = cursor ? atob(cursor) : null;

  // Fetch limit+1 to determine if there is a next page
  const rows = await queryMany<AuditRow>(
    env.DB,
    `SELECT id, entity_type, entity_id, action, metadata_json, ip, created_at
     FROM audit_events
     WHERE actor_user_id = ? AND (? IS NULL OR id < ?)
     ORDER BY created_at DESC
     LIMIT ?`,
    user.id,
    decodedCursor,
    decodedCursor,
    limit + 1,
  );

  const hasMore = rows.length > limit;
  if (hasMore) rows.pop();

  const nextCursor = hasMore && rows.length > 0 ? btoa(rows[rows.length - 1].id) : null;

  return new Response(
    JSON.stringify({
      items: rows.map((r) => ({
        id: r.id,
        entityType: r.entity_type,
        entityId: r.entity_id,
        action: r.action,
        metadata: r.metadata_json ? JSON.parse(r.metadata_json) : null,
        ip: r.ip,
        createdAt: r.created_at,
      })),
      pageInfo: { nextCursor },
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}
