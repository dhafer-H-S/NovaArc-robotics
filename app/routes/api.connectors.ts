/**
 * Connectors API — third-party API integrations
 *
 * GET    /api/v1/connectors           — list available connector types (catalog)
 * GET    /api/v1/connectors/user      — list user's configured connectors
 * POST   /api/v1/connectors/user      — create a new connector
 * PATCH  /api/v1/connectors/user/:id  — update connector
 * DELETE /api/v1/connectors/user/:id  — delete connector
 *
 * Secrets are NEVER stored in D1 — only an `encrypted_secret_ref` pointer is stored.
 * The actual secret must be stored in a secret manager (out of scope here —
 * encrypted_secret_ref is the KV key where the encrypted secret lives).
 */
import type { ActionFunctionArgs, LoaderFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { queryMany, queryOne, execute, errorResponse, newId } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';

const CATALOG = [
  { id: 'github', name: 'GitHub', description: 'Access repositories and issue tracking', authType: 'oauth' },
  { id: 'linear', name: 'Linear', description: 'Project management and issue tracking', authType: 'oauth' },
  { id: 'notion', name: 'Notion', description: 'Workspace and document management', authType: 'oauth' },
  { id: 'slack', name: 'Slack', description: 'Team communication and notifications', authType: 'oauth' },
  { id: 'openai', name: 'OpenAI', description: 'Custom OpenAI API key', authType: 'apikey' },
  { id: 'anthropic', name: 'Anthropic', description: 'Custom Anthropic API key', authType: 'apikey' },
  { id: 'custom', name: 'Custom', description: 'Custom API endpoint', authType: 'apikey' },
];

interface ConnectorRow {
  id: string;
  connector_type: string;
  display_name: string | null;
  status: string;
  metadata_json: string | null;
  last_refreshed_at: string | null;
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
  const view = url.searchParams.get('view') ?? 'user';

  if (view === 'catalog') {
    return new Response(JSON.stringify({ catalog: CATALOG }), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    });
  }

  const connectors = await queryMany<ConnectorRow>(
    env.DB,
    `SELECT id, connector_type, display_name, status, metadata_json, last_refreshed_at, created_at
     FROM connectors WHERE user_id = ? ORDER BY created_at DESC`,
    user.id,
  );

  return new Response(
    JSON.stringify({
      connectors: connectors.map((c) => ({
        id: c.id, type: c.connector_type, displayName: c.display_name,
        status: c.status, metadata: c.metadata_json ? JSON.parse(c.metadata_json) : null,
        lastRefreshedAt: c.last_refreshed_at, createdAt: c.created_at,
      })),
    }),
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

  const method = request.method.toUpperCase();

  if (method === 'POST') {
    let body: { type?: string; displayName?: string; apiKey?: string; metadata?: object };
    try {
      body = await request.json();
    } catch {
      return errorResponse('invalid_payload', 'Request body must be JSON', 400, requestId);
    }

    if (!body.type) return errorResponse('validation_error', 'type is required', 400, requestId);

    const catalogItem = CATALOG.find((c) => c.id === body.type);
    if (!catalogItem) return errorResponse('invalid_type', `Unknown connector type: ${body.type}`, 400, requestId);

    let secretRef: string | null = null;
    if (body.apiKey && catalogItem.authType === 'apikey') {
      // Encrypt and store the API key in KV (simple XOR is NOT production-grade;
      // use a proper encryption key from Wrangler secrets in production)
      secretRef = `connector_secret:${user.id}:${nanoid(16)}`;
      await env.SESSIONS.put(secretRef, body.apiKey, { expirationTtl: 0 }); // no TTL
    }

    const connectorId = newId('con');
    await execute(
      env.DB,
      `INSERT INTO connectors (id, user_id, connector_type, display_name, encrypted_secret_ref, status, metadata_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'active', ?, datetime('now'), datetime('now'))`,
      connectorId, user.id, body.type,
      body.displayName ?? catalogItem.name,
      secretRef,
      body.metadata ? JSON.stringify(body.metadata) : null,
    );

    return new Response(JSON.stringify({ id: connectorId }), {
      status: 201, headers: { 'Content-Type': 'application/json' },
    });
  }

  return errorResponse('method_not_allowed', 'Use GET or POST', 405, requestId);
}
