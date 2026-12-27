/**
 * GET    /api/projects/:id/novadb  — connection status
 * POST   /api/projects/:id/novadb  — save config + sync env vars to container
 * DELETE /api/projects/:id/novadb  — disconnect
 *
 * Parallel to api.projects.$id.supabase.ts but for the NovaArc-hosted database.
 * Config is stored in R2: projects/{id}/novadb.json
 * Env vars synced: VITE_NOVADB_URL, VITE_NOVADB_KEY, NOVADB_URL, NOVADB_KEY
 */
import { type ActionFunctionArgs, type LoaderFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { requireAuth } from '~/lib/middleware/auth';
import { execute, newId, queryMany, queryOne } from '~/lib/db/client';
import { setProjectDbProvider } from '~/lib/db-provider';

interface NovaDbConfig {
  anonKey: string;
  tursoUrl: string;
  tursoToken: string;
  tables: string[];
  connectedAt: string;
}

async function verifyOwner(env: Env, userId: string, projectId: string): Promise<boolean> {
  const row = await queryOne<{ id: string }>(
    env.DB,
    "SELECT id FROM projects WHERE id = ? AND owner_user_id = ? AND status != 'deleted'",
    projectId,
    userId,
  );
  return row !== null;
}

// ── GET ───────────────────────────────────────────────────────────────────────

export async function loader({ request, params, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = nanoid(12);

  let user: { id: string };
  try {
    user = await requireAuth(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  const projectId = params.id;
  if (!projectId) return new Response('missing id', { status: 400 });
  if (!(await verifyOwner(env, user.id, projectId))) return new Response('not found', { status: 404 });

  const obj = await env.R2.get(`projects/${projectId}/novadb.json`);
  if (!obj) {
    return Response.json({ connected: false });
  }

  const config = await obj.json<NovaDbConfig>();
  return Response.json({
    connected: true,
    tursoUrl: config.tursoUrl,
    tables: config.tables,
    connectedAt: config.connectedAt,
  });
}

// ── POST / DELETE ─────────────────────────────────────────────────────────────

export async function action({ request, params, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = nanoid(12);

  let user: { id: string };
  try {
    user = await requireAuth(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  const projectId = params.id;
  if (!projectId) return new Response('missing id', { status: 400 });
  if (!(await verifyOwner(env, user.id, projectId))) return new Response('not found', { status: 404 });

  // ── DELETE — disconnect ───────────────────────────────────────────────────
  if (request.method === 'DELETE') {
    await env.R2.delete(`projects/${projectId}/novadb.json`);
    await setProjectDbProvider({ env, projectId, provider: 'inherit' }).catch(() => undefined);
    return Response.json({ ok: true });
  }

  if (request.method !== 'POST') return new Response('method not allowed', { status: 405 });

  // ── POST — update tables list (called after AI runs migrations) ──────────
  const body = await request.json<{ tables?: string[] }>().catch((): { tables?: string[] } => ({}));

  // Load existing config from R2 (created by /api/me/novadb-projects)
  const obj = await env.R2.get(`projects/${projectId}/novadb.json`);
  if (!obj) return new Response('NovaArc database not initialized', { status: 400 });

  const config = await obj.json<NovaDbConfig>();

  // Optionally update tables list
  if (body.tables) {
    config.tables = body.tables;
    await env.R2.put(
      `projects/${projectId}/novadb.json`,
      JSON.stringify(config),
      { httpMetadata: { contentType: 'application/json' } },
    );
  }

  // The VITE_NOVADB_URL points to our proxy API (not Turso directly)
  // This keeps Turso credentials server-side only
  const novaDbUrl = `${env.PUBLIC_APP_URL}/api/novadb/${projectId}`;
  const novaDbKey = config.anonKey;

  // Sync env vars to D1 + container
  try {
    const envVarsToSync = [
      { key: 'VITE_NOVADB_URL', value: novaDbUrl },
      { key: 'VITE_NOVADB_KEY', value: novaDbKey },
      { key: 'NOVADB_URL', value: novaDbUrl },
      { key: 'NOVADB_KEY', value: novaDbKey },
    ];

    for (const { key, value } of envVarsToSync) {
      await execute(
        env.DB,
        `INSERT INTO project_env_vars (id, project_id, key, value, created_at, updated_at)
         VALUES (?, ?, ?, ?, datetime('now'), datetime('now'))
         ON CONFLICT(project_id, key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`,
        newId('ev'),
        projectId,
        key,
        value,
      );
    }

    // Write .env to container
    const allVars = await queryMany<{ key: string; value: string }>(
      env.DB,
      'SELECT key, value FROM project_env_vars WHERE project_id = ?',
      projectId,
    );

    if (allVars.length > 0) {
      const dotEnv = allVars.map(({ key, value }) => `${key}=${value}`).join('\n');
      await env.CONTAINERS.fetch(
        new Request(`https://container/container/${projectId}/file?path=/workspace/project/.env`, {
          method: 'PUT',
          headers: { 'Content-Type': 'text/plain' },
          body: dotEnv,
        }),
      ).catch(() => { /* container may not be running */ });

      // Restart Vite to pick up new env vars
      await env.CONTAINERS.fetch(
        new Request(`https://container/container/${projectId}/exec`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            command: 'pkill -f vite 2>/dev/null; sleep 1; cd /workspace/project && npm run dev &',
            cwd: '/workspace/project',
          }),
        }),
      ).catch(() => { /* container may not be running — ignore */ });
    }
  } catch {
    // Non-fatal — env var sync failure shouldn't block the connection
  }

  const projectPref = await queryOne<{ db_provider: 'inherit' | 'novarc' | 'supabase' | null }>(
    env.DB,
    'SELECT db_provider FROM projects WHERE id = ?',
    projectId,
  ).catch(() => null);

  await setProjectDbProvider({
    env,
    projectId,
    provider: projectPref?.db_provider === 'inherit' ? 'inherit' : 'novarc',
  }).catch(() => undefined);

  return Response.json({
    connected: true,
    tursoUrl: config.tursoUrl,
    tables: config.tables,
    connectedAt: config.connectedAt,
  });
}
