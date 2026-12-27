/**
 * GET  /api/me/connectors — list user's MCP connectors
 * POST /api/me/connectors — create a new custom MCP connector
 */
import type { ActionFunctionArgs, LoaderFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { queryMany, execute, errorResponse, newId, parseJson, stringifyJson } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';
import { rateLimit } from '~/lib/middleware/rateLimit';

const VALID_TRANSPORTS = ['http', 'sse', 'stdio'];
const VALID_AUTH_TYPES  = ['none', 'bearer', 'basic', 'apikey'];

// Display names for built-in catalog connectors
const CATALOG_NAMES: Record<string, string> = {
  notion:   'Notion',
  linear:   'Linear',
  github:   'GitHub',
  context7: 'Context7',
  miro:     'Miro',
  sentry:   'Sentry',
  granola:  'Granola',
  shaders:  'Shaders',
  jira:     'Jira',
};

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
    catalog_key: string | null;
    name: string;
    url: string | null;
    transport: string;
    auth_type: string;
    status: string;
    tools_json: string | null;
    auto_enable_for_new_projects: number;
    created_at: string;
    updated_at: string;
  }>(
    env.DB,
    `SELECT id, catalog_key, name, url, transport, auth_type, status, tools_json,
            auto_enable_for_new_projects, created_at, updated_at
     FROM connectors WHERE user_id = ? ORDER BY created_at ASC`,
    user.id,
  );

  return new Response(
    JSON.stringify({
      items: rows.map((r) => ({
        connectorId: r.id,
        catalogKey: r.catalog_key,
        name: r.name,
        provider: r.catalog_key ?? 'custom',
        isBuiltIn: r.catalog_key !== null,
        url: r.url,
        transport: r.transport,
        authType: r.auth_type,
        status: r.status,
        tools: parseJson<object[]>(r.tools_json, []),
        autoEnableForNewProjects: Boolean(r.auto_enable_for_new_projects),
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      })),
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}

export async function action({ request, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  if (request.method.toUpperCase() !== 'POST') {
    return errorResponse('method_not_allowed', 'Use POST to create a connector', 405, requestId);
  }

  let user;
  try {
    user = await requireAuth(request, env, requestId);
    await rateLimit(env.SESSIONS, 'create_connector', user.id, { max: 20, windowSecs: 3600 }, requestId);
  } catch (r) {
    return r as Response;
  }

  const body = await request
    .json<{
      name?: string;
      catalogKey?: string;
      isBuiltIn?: boolean;
      url?: string;
      transport?: string;
      authType?: string;
      autoEnableForNewProjects?: boolean;
    }>()
    .catch(() => null);

  // For built-in connectors, derive the name from catalogKey
  const resolvedName = body?.name ?? (body?.catalogKey ? CATALOG_NAMES[body.catalogKey] ?? body.catalogKey : undefined);

  if (!resolvedName) {
    return errorResponse('invalid_payload', 'name is required', 400, requestId);
  }
  if (resolvedName.length > 80) {
    return errorResponse('validation_error', 'name must be ≤ 80 characters', 400, requestId);
  }
  if (body?.transport && !VALID_TRANSPORTS.includes(body.transport)) {
    return errorResponse('validation_error', `transport must be one of: ${VALID_TRANSPORTS.join(', ')}`, 400, requestId);
  }
  if (body?.authType && !VALID_AUTH_TYPES.includes(body.authType)) {
    return errorResponse('validation_error', `authType must be one of: ${VALID_AUTH_TYPES.join(', ')}`, 400, requestId);
  }

  const id = newId('mc');
  const provider = body?.catalogKey ?? 'custom';
  await execute(
    env.DB,
    `INSERT INTO connectors
       (id, user_id, catalog_key, provider, name, url, transport, auth_type, status, auto_enable_for_new_projects, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, datetime('now'), datetime('now'))`,
    id, user.id, body?.catalogKey ?? null, provider, resolvedName, body?.url ?? null,
    body?.transport ?? 'http', body?.authType ?? 'none',
    body?.autoEnableForNewProjects ? 1 : 0,
  );

  return new Response(JSON.stringify({ id, created: true }), {
    status: 201, headers: { 'Content-Type': 'application/json' },
  });
}
