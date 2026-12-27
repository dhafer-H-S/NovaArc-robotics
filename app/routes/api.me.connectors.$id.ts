/**
 * PATCH  /api/me/connectors/:id — update connector config
 * DELETE /api/me/connectors/:id — delete a connector
 */
import type { ActionFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { queryOne, execute, errorResponse } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';

const VALID_TRANSPORTS = ['http', 'sse', 'stdio'];
const VALID_AUTH_TYPES  = ['none', 'bearer', 'basic', 'apikey'];

export async function action({ request, params, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);
  const method = request.method.toUpperCase();

  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  const { id } = params;
  if (!id) return errorResponse('not_found', 'Not found', 404, requestId);
  const existing = await queryOne<{ id: string }>(
    env.DB,
    `SELECT id FROM connectors WHERE id = ? AND user_id = ?`,
    id, user.id,
  );
  if (!existing) {
    return errorResponse('not_found', 'Connector not found', 404, requestId);
  }

  if (method === 'DELETE') {
    await execute(env.DB, `DELETE FROM connectors WHERE id = ?`, id);
    return new Response(JSON.stringify({ deleted: true }), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    });
  }

  if (method === 'PATCH') {
    const body = await request
      .json<{
        name?: string;
        url?: string;
        transport?: string;
        authType?: string;
        status?: string;
        autoEnableForNewProjects?: boolean;
      }>()
      .catch(() => null);

    if (!body) {
      return errorResponse('invalid_payload', 'Invalid JSON body', 400, requestId);
    }
    if (body.transport && !VALID_TRANSPORTS.includes(body.transport)) {
      return errorResponse('validation_error', `transport must be one of: ${VALID_TRANSPORTS.join(', ')}`, 400, requestId);
    }
    if (body.authType && !VALID_AUTH_TYPES.includes(body.authType)) {
      return errorResponse('validation_error', `authType must be one of: ${VALID_AUTH_TYPES.join(', ')}`, 400, requestId);
    }

    await execute(
      env.DB,
      `UPDATE connectors SET
         name      = CASE WHEN ? IS NOT NULL THEN ? ELSE name END,
         url       = CASE WHEN ? IS NOT NULL THEN ? ELSE url END,
         transport = CASE WHEN ? IS NOT NULL THEN ? ELSE transport END,
         auth_type = CASE WHEN ? IS NOT NULL THEN ? ELSE auth_type END,
         status    = CASE WHEN ? IS NOT NULL THEN ? ELSE status END,
         auto_enable_for_new_projects = CASE WHEN ? IS NOT NULL THEN ? ELSE auto_enable_for_new_projects END,
         updated_at = datetime('now')
       WHERE id = ?`,
      body.name ?? null, body.name ?? null,
      body.url ?? null,  body.url ?? null,
      body.transport ?? null, body.transport ?? null,
      body.authType ?? null,  body.authType ?? null,
      body.status ?? null,    body.status ?? null,
      body.autoEnableForNewProjects ?? null, body.autoEnableForNewProjects ? 1 : 0,
      id,
    );

    return new Response(JSON.stringify({ updated: true }), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    });
  }

  return errorResponse('method_not_allowed', 'Use PATCH or DELETE', 405, requestId);
}
