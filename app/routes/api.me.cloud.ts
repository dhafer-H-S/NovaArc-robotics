/**
 * GET /api/me/cloud — cloud overview: counts of domains, integrations, connectors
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

  const [domainsRow, integrationsRow, connectorsRow] = await Promise.all([
    queryOne<{ count: number }>(
      env.DB, `SELECT COUNT(*) as count FROM domains WHERE user_id = ?`, user.id,
    ),
    queryOne<{ count: number }>(
      env.DB, `SELECT COUNT(*) as count FROM app_integrations WHERE user_id = ? AND status = 'connected'`, user.id,
    ),
    queryOne<{ count: number }>(
      env.DB, `SELECT COUNT(*) as count FROM connectors WHERE user_id = ? AND status = 'active'`, user.id,
    ),
  ]);

  return new Response(
    JSON.stringify({
      domains: domainsRow?.count ?? 0,
      connectedIntegrations: integrationsRow?.count ?? 0,
      activeConnectors: connectorsRow?.count ?? 0,
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}
