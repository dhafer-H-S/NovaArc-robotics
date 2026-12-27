/**
 * GET    /api/me/cloud/domains/:id — domain details + DNS verification info
 * DELETE /api/me/cloud/domains/:id — remove a custom domain
 */
import type { ActionFunctionArgs, LoaderFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { queryOne, execute, errorResponse, parseJson } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';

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
  const row = await queryOne<{
    id: string;
    domain: string;
    status: string;
    ssl_status: string | null;
    dns_records: string | null;
    verified_at: string | null;
    last_checked_at: string | null;
    created_at: string;
  }>(
    env.DB,
    `SELECT id, domain, status, ssl_status, dns_records, verified_at, last_checked_at, created_at
     FROM domains WHERE id = ? AND user_id = ?`,
    id, user.id,
  );

  if (!row) {
    return errorResponse('not_found', 'Domain not found', 404, requestId);
  }

  return new Response(
    JSON.stringify({
      id: row.id,
      domain: row.domain,
      status: row.status,
      sslStatus: row.ssl_status,
      dnsRecords: parseJson(row.dns_records, []),
      verifiedAt: row.verified_at,
      lastCheckedAt: row.last_checked_at,
      createdAt: row.created_at,
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}

export async function action({ request, params, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  if (request.method.toUpperCase() !== 'DELETE') {
    return errorResponse('method_not_allowed', 'Use DELETE to remove a domain', 405, requestId);
  }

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
    `SELECT id FROM domains WHERE id = ? AND user_id = ?`,
    id, user.id,
  );
  if (!existing) {
    return errorResponse('not_found', 'Domain not found', 404, requestId);
  }

  await execute(env.DB, `DELETE FROM domains WHERE id = ?`, id);

  return new Response(JSON.stringify({ deleted: true }), {
    status: 200, headers: { 'Content-Type': 'application/json' },
  });
}
