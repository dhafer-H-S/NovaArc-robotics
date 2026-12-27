/**
 * Admin — Global activity audit log
 *
 * GET /api/v1/admin/activity
 * Query params: userId, entityType, action, from, to, cursor, limit
 */
import type { LoaderFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { queryMany, errorResponse } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';
import { requireAdmin } from '~/lib/middleware/requireAdmin';
import { getClientIp } from '~/lib/middleware/rateLimit';

interface AuditRow {
  id: string;
  actor_user_id: string | null;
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
  const ip = getClientIp(request);

  let user;
  try {
    user = await requireAuth(request, env, requestId);
    await requireAdmin(user, env.DB, requestId, ip);
  } catch (r) {
    return r as Response;
  }

  const url = new URL(request.url);
  const filterUserId = url.searchParams.get('userId');
  const filterEntityType = url.searchParams.get('entityType');
  const filterAction = url.searchParams.get('action');
  const from = url.searchParams.get('from');
  const to = url.searchParams.get('to');
  const limit = Math.min(parseInt(url.searchParams.get('limit') ?? '50', 10), 200);
  const cursor = url.searchParams.get('cursor');
  const decodedCursor = cursor ? atob(cursor) : null;

  const conditions: string[] = [`(? IS NULL OR id < ?)`];
  const values: (string | null)[] = [decodedCursor, decodedCursor];

  if (filterUserId) { conditions.push(`actor_user_id = ?`); values.push(filterUserId); }
  if (filterEntityType) { conditions.push(`entity_type = ?`); values.push(filterEntityType); }
  if (filterAction) { conditions.push(`action = ?`); values.push(filterAction); }
  if (from) { conditions.push(`created_at >= ?`); values.push(from); }
  if (to) { conditions.push(`created_at <= ?`); values.push(to); }

  const rows = await queryMany<AuditRow>(
    env.DB,
    `SELECT id, actor_user_id, entity_type, entity_id, action, metadata_json, ip, created_at
     FROM audit_events WHERE ${conditions.join(' AND ')}
     ORDER BY created_at DESC LIMIT ?`,
    ...values, limit + 1,
  );

  const hasMore = rows.length > limit;
  if (hasMore) rows.pop();
  const nextCursor = hasMore && rows.length > 0 ? btoa(rows[rows.length - 1].id) : null;

  return new Response(
    JSON.stringify({
      items: rows.map((r) => ({
        id: r.id, actorUserId: r.actor_user_id, entityType: r.entity_type,
        entityId: r.entity_id, action: r.action,
        metadata: r.metadata_json ? JSON.parse(r.metadata_json) : null,
        ip: r.ip, createdAt: r.created_at,
      })),
      pageInfo: { nextCursor },
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}
