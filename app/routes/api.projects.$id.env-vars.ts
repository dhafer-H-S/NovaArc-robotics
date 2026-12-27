/**
 * GET  /api/projects/:id/env-vars          — list env vars (keys + values)
 * POST /api/projects/:id/env-vars          — upsert one var { key, value }
 * DELETE /api/projects/:id/env-vars        — delete one var { key }
 *
 * Only the project owner can read/write env vars.
 * After any write the route also re-writes the .env file in the container.
 */
import { type ActionFunctionArgs, type LoaderFunctionArgs } from '@remix-run/cloudflare';
import { requireAuth } from '~/lib/middleware/auth';
import { execute, newId, queryMany, queryOne } from '~/lib/db/client';

interface EnvVar {
  id: string;
  key: string;
  value: string;
  created_at: string;
  updated_at: string;
}

// ── Access check ─────────────────────────────────────────────────────────────

async function verifyOwner(
  env: Env,
  userId: string,
  projectId: string,
): Promise<boolean> {
  const row = await queryOne<{ id: string }>(
    env.DB,
    'SELECT id FROM projects WHERE id = ? AND owner_user_id = ? AND status != ?',
    projectId,
    userId,
    'deleted',
  );
  return row !== null;
}

// ── GET ───────────────────────────────────────────────────────────────────────

export async function loader({ request, params, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;

  let user: { id: string };
  try {
    user = await requireAuth(request, env);
  } catch (r) {
    return r as Response;
  }

  const projectId = params.id;
  if (!projectId) return new Response('missing id', { status: 400 });

  if (!(await verifyOwner(env, user.id, projectId))) {
    return new Response('not found', { status: 404 });
  }

  const vars = await queryMany<EnvVar>(
    env.DB,
    'SELECT id, key, value, created_at, updated_at FROM project_env_vars WHERE project_id = ? ORDER BY key ASC',
    projectId,
  );

  return Response.json({ vars });
}

// ── POST / DELETE ─────────────────────────────────────────────────────────────

export async function action({ request, params, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;

  let user: { id: string };
  try {
    user = await requireAuth(request, env);
  } catch (r) {
    return r as Response;
  }

  const projectId = params.id;
  if (!projectId) return new Response('missing id', { status: 400 });

  if (!(await verifyOwner(env, user.id, projectId))) {
    return new Response('not found', { status: 404 });
  }

  // PATCH — re-sync all env vars from D1 to the container .env and restart dev server
  if (request.method === 'PATCH') {
    await syncDotEnv(env, projectId);
    // Restart dev server so Vite picks up the updated .env
    await env.CONTAINERS.fetch(
      new Request(`https://container/container/${projectId}/exec`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          command: 'pkill -f vite 2>/dev/null; sleep 1; npm run dev &',
          cwd: '/workspace/project',
        }),
      }),
    ).catch(() => undefined);
    return Response.json({ ok: true });
  }

  if (request.method === 'DELETE') {
    const { key } = await request.json<{ key: string }>();
    if (!key?.trim()) return new Response('missing key', { status: 400 });

    await execute(env.DB, 'DELETE FROM project_env_vars WHERE project_id = ? AND key = ?', projectId, key);
    await syncDotEnv(env, projectId);
    return Response.json({ ok: true });
  }

  if (request.method === 'POST') {
    const { key, value } = await request.json<{ key: string; value: string }>();

    if (!key?.trim()) return new Response('missing key', { status: 400 });
    if (!/^[A-Z0-9_]+$/i.test(key)) {
      return new Response('key must be alphanumeric/underscore', { status: 400 });
    }
    if (key.length > 200) return new Response('key too long', { status: 400 });
    if ((value ?? '').length > 2000) return new Response('value too long', { status: 400 });

    const now = new Date().toISOString();
    const id = newId('ev');

    await execute(
      env.DB,
      `INSERT INTO project_env_vars (id, project_id, key, value, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (project_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      id,
      projectId,
      key.trim(),
      value ?? '',
      now,
      now,
    );

    await syncDotEnv(env, projectId);
    return Response.json({ ok: true });
  }

  return new Response('method not allowed', { status: 405 });
}

// ── Sync .env file into the container ────────────────────────────────────────

async function syncDotEnv(env: Env, projectId: string): Promise<void> {
  try {
    const vars = await queryMany<{ key: string; value: string }>(
      env.DB,
      'SELECT key, value FROM project_env_vars WHERE project_id = ? ORDER BY key ASC',
      projectId,
    );

    const content = vars.map(({ key, value }) => `${key}=${escapeEnvValue(value)}`).join('\n') + '\n';

    // Write .env to container (fire-and-forget — container may not be running)
    const containerUrl = `https://container/container/${projectId}/file?path=${encodeURIComponent('/workspace/project/.env')}`;
    await env.CONTAINERS.fetch(
      new Request(containerUrl, {
        method: 'PUT',
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        body: content,
      }),
    ).catch(() => undefined);

    // Also store a snapshot in R2 so restores pick up the vars
    await env.R2.put(`projects/${projectId}/env`, content, {
      httpMetadata: { contentType: 'text/plain' },
    });
  } catch {
    // Non-fatal — the container might not be up yet
  }
}

function escapeEnvValue(val: string): string {
  // Wrap in double-quotes if value contains spaces or special chars
  if (/[\s"'\\#=]/.test(val)) {
    return `"${val.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  }
  return val;
}
