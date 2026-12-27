/**
 * POST /api/projects/:id/auto-db
 *
 * Auto-provisions a NovaArc (Turso) database for the given project and
 * syncs env vars to D1 + container. This is the zero-friction path:
 * the chat client calls this BEFORE sending the first dev message so the
 * AI always starts with <novadb_context> already in the system prompt.
 *
 * Idempotent — returns existing config if the DB is already provisioned.
 *
 * Returns: { connected: true, anonKey, tursoUrl, integrationMessage }
 */
import { type ActionFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { requireAuth } from '~/lib/middleware/auth';
import { queryOne } from '~/lib/db/client';
import { provisionNovaDb } from '~/lib/services/novadb-provision';

export async function action({ request, params, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = nanoid(12);

  if (request.method !== 'POST') return new Response('method not allowed', { status: 405 });

  let user: { id: string };
  try {
    user = await requireAuth(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  const projectId = params.id;
  if (!projectId) return new Response('missing id', { status: 400 });

  // Verify project ownership
  const project = await queryOne<{ id: string }>(
    env.DB,
    "SELECT id FROM projects WHERE id = ? AND owner_user_id = ? AND status != 'deleted'",
    projectId,
    user.id,
  );
  if (!project) return new Response('project not found', { status: 404 });

  // Provision (or idempotently re-sync) the NovaArc database for this project.
  // The auto-connect path preserves project inheritance so the project keeps
  // following the user's account default.
  const result = await provisionNovaDb({ env, projectId, providerReconciliation: 'inherit-preserving' });

  if (!result.ok) {
    return new Response(result.error, { status: result.status });
  }

  return Response.json({
    connected: true,
    anonKey: result.data.anonKey,
    tursoUrl: result.data.tursoUrl,
    integrationMessage: result.data.integrationMessage,
  });
}
