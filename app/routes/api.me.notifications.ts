/**
 * In-app notification API
 *
 * GET  /api/me/notifications         — list last 20 notifications for the current user
 * PATCH /api/me/notifications        — mark notification IDs as read  { ids: string[] }
 */
import type { ActionFunctionArgs, LoaderFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { queryMany, execute, errorResponse } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';

interface NotificationRow {
  id: string;
  type: string;
  title: string;
  body: string;
  data_json: string | null;
  read: number;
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

  const rows = await queryMany<NotificationRow>(
    env.DB,
    `SELECT id, type, title, body, data_json, read, created_at
     FROM notifications
     WHERE user_id = ?
     ORDER BY created_at DESC
     LIMIT 20`,
    user.id,
  );

  return new Response(
    JSON.stringify(
      rows.map((n) => ({
        id: n.id,
        type: n.type,
        title: n.title,
        body: n.body,
        data: n.data_json ? JSON.parse(n.data_json) : null,
        read: Boolean(n.read),
        createdAt: n.created_at,
      })),
    ),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}

export async function action({ request, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  if (request.method === 'PATCH') {
    let body: { ids?: string[] };
    try {
      body = await request.json();
    } catch {
      return errorResponse('invalid_payload', 'Request body must be JSON', 400, requestId);
    }

    if (!Array.isArray(body.ids) || body.ids.length === 0) {
      return errorResponse('validation_error', 'ids must be a non-empty array', 400, requestId);
    }

    // Always scope to user_id — never allow marking another user's notifications
    const placeholders = body.ids.map(() => '?').join(', ');
    await execute(
      env.DB,
      `UPDATE notifications SET read = 1 WHERE user_id = ? AND id IN (${placeholders})`,
      user.id,
      ...body.ids,
    );

    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  return errorResponse('method_not_allowed', 'Use GET or PATCH', 405, requestId);
}
