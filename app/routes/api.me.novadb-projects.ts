/**
 * POST /api/me/novadb-projects
 *
 * Creates a dedicated Turso (libSQL) database for a NovaArc project.
 * This is the NovaArc-hosted alternative to Supabase — no account needed from the user.
 *
 * Flow:
 *  1. Validate auth + body { projectId, projectName? }
 *  2. If novadb.json already exists in R2 → return existing creds (idempotent)
 *  3. Create Turso DB via Management API
 *  4. Mint a DB-scoped JWT token
 *  5. Generate a NovaArc anon key (nva_xxx)
 *  6. Save everything to R2 projects/{projectId}/novadb.json
 *  7. Return { anonKey, tursoUrl }
 */
import { type ActionFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { requireAuth } from '~/lib/middleware/auth';
import { queryOne } from '~/lib/db/client';
import { provisionNovaDb } from '~/lib/services/novadb-provision';

export async function action({ request, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = nanoid(12);

  if (request.method !== 'POST') return new Response('method not allowed', { status: 405 });

  let user: { id: string };
  try {
    user = await requireAuth(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  const body = await request.json<{ projectId: string; projectName?: string }>().catch(() => null);
  if (!body?.projectId) return new Response('projectId required', { status: 400 });

  const { projectId } = body;

  // Verify project ownership
  const project = await queryOne<{ id: string }>(
    env.DB,
    "SELECT id FROM projects WHERE id = ? AND owner_user_id = ? AND status != 'deleted'",
    projectId,
    user.id,
  );
  if (!project) return new Response('project not found', { status: 404 });

  // Provision (or idempotently re-sync) the NovaArc database. This now ALWAYS wires
  // the connection env vars to D1 + container so the project is never left in a
  // half-connected state, even if the follow-up /novadb connect call fails.
  const result = await provisionNovaDb({ env, projectId, providerReconciliation: 'inherit-preserving' });

  if (!result.ok) {
    return new Response(result.error, { status: result.status });
  }

  return Response.json({ anonKey: result.data.anonKey, tursoUrl: result.data.tursoUrl });
}
