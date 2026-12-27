/**
 * POST /api/me/connectors/:id/refresh — probe connector health, update status
 */
import type { ActionFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { queryOne, execute, errorResponse } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';
import { rateLimit } from '~/lib/middleware/rateLimit';

export async function action({ request, params, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  if (request.method.toUpperCase() !== 'POST') {
    return errorResponse('method_not_allowed', 'Use POST', 405, requestId);
  }

  let user;
  try {
    user = await requireAuth(request, env, requestId);
    await rateLimit(env.SESSIONS, 'connector_refresh', user.id, { max: 10, windowSecs: 60 }, requestId);
  } catch (r) {
    return r as Response;
  }

  const { id } = params;
  if (!id) return errorResponse('not_found', 'Not found', 404, requestId);
  const connector = await queryOne<{ id: string; url: string | null; auth_type: string }>(
    env.DB,
    `SELECT id, url, auth_type FROM connectors WHERE id = ? AND user_id = ?`,
    id, user.id,
  );
  if (!connector) {
    return errorResponse('not_found', 'Connector not found', 404, requestId);
  }

  let healthy = false;
  let latencyMs: number | null = null;

  if (connector.url) {
    try {
      const t0 = Date.now();
      const res = await fetch(`${connector.url}/health`, {
        method: 'GET',
        signal: AbortSignal.timeout(5000),
      });
      latencyMs = Date.now() - t0;
      healthy = res.ok;
    } catch {
      healthy = false;
    }
  } else {
    // No URL — assume healthy (local/stdio connector)
    healthy = true;
  }

  const newStatus = healthy ? 'active' : 'error';
  await execute(
    env.DB,
    `UPDATE connectors SET status = ?, updated_at = datetime('now') WHERE id = ?`,
    newStatus, id,
  );

  return new Response(JSON.stringify({ status: newStatus, healthy, latencyMs }), {
    status: 200, headers: { 'Content-Type': 'application/json' },
  });
}
