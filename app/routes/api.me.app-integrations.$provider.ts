/**
 * GET    /api/me/app-integrations/:provider — get single integration status
 * DELETE /api/me/app-integrations/:provider — disconnect an integration
 */
import type { ActionFunctionArgs, LoaderFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { queryOne, execute, errorResponse, parseJson } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';

const VALID_PROVIDERS = ['github', 'notion', 'figma', 'supabase', 'netlify', 'linear', 'slack', 'jira'];

export async function loader({ request, params, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  const { provider } = params;
  if (!provider || !VALID_PROVIDERS.includes(provider)) {
    return errorResponse('not_found', 'Unknown integration provider', 404, requestId);
  }

  const row = await queryOne<{
    provider: string;
    status: string;
    account_label: string | null;
    scopes_json: string | null;
    revoke_url: string | null;
    management_url: string | null;
    can_connect: number;
    status_detail: string | null;
    connected_at: string | null;
    updated_at: string;
  }>(
    env.DB,
    `SELECT provider, status, account_label, scopes_json, revoke_url, management_url,
            can_connect, status_detail, connected_at, updated_at
     FROM app_integrations WHERE user_id = ? AND provider = ?`,
    user.id, provider,
  );

  if (!row) {
    return new Response(
      JSON.stringify({ provider, status: 'not_connected', accountLabel: null }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }

  return new Response(
    JSON.stringify({
      provider: row.provider,
      status: row.status,
      accountLabel: row.account_label,
      scopes: parseJson<string[]>(row.scopes_json, []),
      revokeUrl: row.revoke_url,
      managementUrl: row.management_url,
      canConnect: Boolean(row.can_connect),
      statusDetail: row.status_detail,
      connectedAt: row.connected_at,
      updatedAt: row.updated_at,
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}

export async function action({ request, params, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  if (request.method.toUpperCase() !== 'DELETE') {
    return errorResponse('method_not_allowed', 'Use DELETE to disconnect an integration', 405, requestId);
  }

  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  const { provider } = params;
  if (!provider || !VALID_PROVIDERS.includes(provider)) {
    return errorResponse('not_found', 'Unknown integration provider', 404, requestId);
  }

  const existing = await queryOne<{ id: string; revoke_url: string | null }>(
    env.DB,
    `SELECT id, revoke_url FROM app_integrations WHERE user_id = ? AND provider = ?`,
    user.id, provider,
  );
  if (!existing) {
    return errorResponse('not_found', 'Integration not connected', 404, requestId);
  }

  await execute(
    env.DB,
    `UPDATE app_integrations SET status = 'disconnected', updated_at = datetime('now')
     WHERE user_id = ? AND provider = ?`,
    user.id, provider,
  );

  return new Response(
    JSON.stringify({ disconnected: true, provider, revokeUrl: existing.revoke_url }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}
