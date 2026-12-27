/**
 * GET  /api/me/cloud/domains — list custom domains
 * POST /api/me/cloud/domains — add a new custom domain
 */
import type { ActionFunctionArgs, LoaderFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { queryMany, queryOne, execute, errorResponse, newId } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';
import { rateLimit } from '~/lib/middleware/rateLimit';
import { getPlanLimits } from '~/lib/planLimits';

export async function loader({ request, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  const rows = await queryMany<{
    id: string;
    domain: string;
    status: string;
    ssl_status: string | null;
    verified_at: string | null;
    last_checked_at: string | null;
    created_at: string;
  }>(
    env.DB,
    `SELECT id, domain, status, ssl_status, verified_at, last_checked_at, created_at
     FROM domains WHERE user_id = ? ORDER BY created_at DESC`,
    user.id,
  );

  return new Response(
    JSON.stringify({
      items: rows.map((r) => ({
        domainId: r.id,
        hostname: r.domain,
        status: r.status,
        sslStatus: r.ssl_status,
        verifiedAt: r.verified_at,
        lastCheckedAt: r.last_checked_at,
        createdAt: r.created_at,
      })),
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}

export async function action({ request, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  if (request.method.toUpperCase() !== 'POST') {
    return errorResponse('method_not_allowed', 'Use POST to add a domain', 405, requestId);
  }

  let user;
  try {
    user = await requireAuth(request, env, requestId);
    await rateLimit(env.SESSIONS, 'add_domain', user.id, { max: 10, windowSecs: 3600 }, requestId);
  } catch (r) {
    return r as Response;
  }

  const body = await request.json<{ domain: string }>().catch(() => null);
  if (!body?.domain) {
    return errorResponse('invalid_payload', 'domain is required', 400, requestId);
  }

  const limits = getPlanLimits(user.planTier);
  if (limits.customDomains !== null) {
    const count = await queryOne<{ n: number }>(
      env.DB,
      `SELECT COUNT(*) as n FROM domains WHERE user_id = ?`,
      user.id,
    );
    if ((count?.n ?? 0) >= limits.customDomains) {
      return errorResponse(
        'plan_limit_exceeded',
        `Your ${user.planTier} plan allows up to ${limits.customDomains} custom domains.`,
        402,
        requestId,
      );
    }
  }

  // Basic domain format validation
  const domainRe = /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/i;
  if (!domainRe.test(body.domain)) {
    return errorResponse('validation_error', 'Invalid domain format', 400, requestId);
  }

  const domainId = newId('dom');
  const verifyToken = nanoid(32);

  await execute(
    env.DB,
    `INSERT INTO domains
       (id, user_id, domain, status, ssl_status, dns_records, created_at, updated_at)
     VALUES (?, ?, ?, 'verification_required', 'pending', ?, datetime('now'), datetime('now'))`,
    domainId, user.id, body.domain.toLowerCase(),
    JSON.stringify([{ type: 'TXT', name: `_novaarc-verify.${body.domain}`, value: verifyToken }]),
  );

  return new Response(
    JSON.stringify({
      id: domainId,
      domain: body.domain.toLowerCase(),
      status: 'verification_required',
      verificationRecord: { type: 'TXT', name: `_novaarc-verify.${body.domain}`, value: verifyToken },
    }),
    { status: 201, headers: { 'Content-Type': 'application/json' } },
  );
}
