/**
 * POST /api/projects/:id/db-verify
 *
 * Runtime database connectivity self-heal. Called by the workbench when the preview
 * reports a [db-connectivity] failure. It idempotently re-provisions / re-syncs the
 * project's database connection (R2 config + D1 env vars + container .env) so a
 * simple preview reload reconnects — WITHOUT spending an LLM turn.
 *
 * Returns: { ok: true, reconnected: boolean, provider: 'novarc' | 'supabase' | null }
 */
import { type ActionFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { requireAuth } from '~/lib/middleware/auth';
import { execute, newId, queryMany, queryOne } from '~/lib/db/client';
import { resolveProjectDatabase } from '~/lib/db-resolver';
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

  const project = await queryOne<{ id: string }>(
    env.DB,
    "SELECT id FROM projects WHERE id = ? AND owner_user_id = ? AND status != 'deleted'",
    projectId,
    user.id,
  );
  if (!project) return new Response('project not found', { status: 404 });

  const resolved = await resolveProjectDatabase(env, projectId, user.id).catch(() => null);
  const provider = resolved?.provider ?? null;

  // NovaArc — idempotently re-provision (re-creates any missing config and re-syncs
  // env vars + container .env so the preview reconnects on reload).
  if (provider === 'novarc') {
    const result = await provisionNovaDb({
      env,
      projectId,
      providerReconciliation: 'inherit-preserving',
    }).catch(() => null);

    return Response.json({ ok: true, reconnected: Boolean(result?.ok), provider });
  }

  // Supabase — re-sync env vars from the stored connection config.
  if (provider === 'supabase') {
    const reconnected = await resyncSupabaseEnv(env, projectId);
    return Response.json({ ok: true, reconnected, provider });
  }

  return Response.json({ ok: true, reconnected: false, provider });
}

/**
 * Re-writes the Supabase connection env vars from the project's R2 config to D1 (and
 * pushes the merged .env to the container). The D1 write is what the preview proxy
 * injects on the next reload, which is what actually restores connectivity.
 */
async function resyncSupabaseEnv(env: Env, projectId: string): Promise<boolean> {
  const sbObj = await env.R2.get(`projects/${projectId}/supabase.json`).catch(() => null);
  if (!sbObj) return false;

  const sb = await sbObj.json<{ url: string; anonKey: string }>().catch(() => null);
  if (!sb?.url || !sb?.anonKey) return false;

  const envVars = [
    { key: 'SUPABASE_URL', value: sb.url },
    { key: 'VITE_SUPABASE_URL', value: sb.url },
    { key: 'SUPABASE_ANON_KEY', value: sb.anonKey },
    { key: 'VITE_SUPABASE_ANON_KEY', value: sb.anonKey },
    { key: 'NEXT_PUBLIC_SUPABASE_URL', value: sb.url },
    { key: 'NEXT_PUBLIC_SUPABASE_ANON_KEY', value: sb.anonKey },
  ];

  try {
    for (const { key, value } of envVars) {
      await execute(
        env.DB,
        `INSERT INTO project_env_vars (id, project_id, key, value, created_at, updated_at)
         VALUES (?, ?, ?, ?, datetime('now'), datetime('now'))
         ON CONFLICT (project_id, key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`,
        newId('ev'),
        projectId,
        key,
        value,
      );
    }

    const allVars = await queryMany<{ key: string; value: string }>(
      env.DB,
      'SELECT key, value FROM project_env_vars WHERE project_id = ?',
      projectId,
    );
    const envContent = allVars.map(({ key, value }) => `${key}=${value}`).join('\n') + '\n';
    const containerUrl = env.CONTAINER_API_URL;
    if (containerUrl) {
      await fetch(`${containerUrl}/file?path=/home/project/.env`, {
        method: 'PUT',
        headers: { 'Content-Type': 'text/plain', 'X-Project-ID': projectId },
        body: envContent,
      }).catch(() => undefined);
    }
  } catch {
    // Non-fatal — the D1 upsert is the part that matters for the preview proxy.
  }

  return true;
}
