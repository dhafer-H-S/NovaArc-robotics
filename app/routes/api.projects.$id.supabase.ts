/**
 * GET    /api/projects/:id/supabase  — connection status + table list
 * POST   /api/projects/:id/supabase  — connect { url, anonKey }
 * DELETE /api/projects/:id/supabase  — disconnect
 *
 * Connection details are stored in R2 (projects/{id}/supabase.json).
 * The anon key is also added as SUPABASE_URL and SUPABASE_ANON_KEY env vars
 * so the container .env file is updated automatically.
 */
import { type ActionFunctionArgs, type LoaderFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { requireAuth } from '~/lib/middleware/auth';
import { execute, newId, queryMany, queryOne } from '~/lib/db/client';
import {
  getUserDbPreference,
  setUserDefaultDbPreference,
  setProjectDbProvider,
} from '~/lib/db-provider';

interface SupabaseConfig {
  url: string;
  anonKey: string;
  tables: string[];
  connectedAt: string;
}

function buildIntegrationMessage(config: SupabaseConfig): string {
  const tableList = config.tables?.length
    ? `Existing tables found: ${config.tables.join(', ')}.`
    : 'No tables created yet — start fresh.';

  return `Supabase has just been connected to this project. ${tableList}

Please immediately integrate Supabase in this codebase:
1. Use @supabase/supabase-js with framework-appropriate env vars (VITE_* or NEXT_PUBLIC_*).
2. Replace placeholders with real database-backed flows.
3. Keep credentials in env vars only; never hardcode keys.
4. Do not ask the user to choose a database again for this project.`;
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

/** Fetch table names from Supabase PostgREST schema endpoint */
async function fetchSupabaseTables(url: string, anonKey: string): Promise<string[]> {
  try {
    const res = await fetch(`${url.replace(/\/$/, '')}/rest/v1/`, {
      headers: {
        apikey: anonKey,
        Authorization: `Bearer ${anonKey}`,
        Accept: 'application/openapi+json',
      },
    });
    if (!res.ok) return [];

    const schema = await res.json<{ definitions?: Record<string, unknown> }>();
    return Object.keys(schema.definitions ?? {}).filter((t) => !t.startsWith('_'));
  } catch {
    return [];
  }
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

  const obj = await env.R2.get(`projects/${projectId}/supabase.json`);
  if (!obj) {
    return Response.json({ connected: false });
  }

  const config = await obj.json<SupabaseConfig>();
  return Response.json({
    connected: true,
    url: config.url,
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
    await env.R2.delete(`projects/${projectId}/supabase.json`);
    await setProjectDbProvider({ env, projectId, provider: 'inherit' }).catch(() => undefined);
    return Response.json({ ok: true });
  }

  if (request.method !== 'POST') return new Response('method not allowed', { status: 405 });

  // ── POST — connect or runMigration ────────────────────────────────────────
  const body = await request.json<{ url?: string; anonKey?: string; supabaseProjectRef?: string; intent?: string; sql?: string }>().catch(() => null);
  if (!body) return new Response('invalid json', { status: 400 });

  // ── POST — runMigration ───────────────────────────────────────────────────
  if (body.intent === 'runMigration' && body.sql) {
    // Get stored config to find the project ref
    const obj = await env.R2.get(`projects/${projectId}/supabase.json`);
    if (!obj) return new Response('Supabase not connected', { status: 400 });
    const config = await obj.json<SupabaseConfig>();
    // Extract ref from URL: https://{ref}.supabase.co
    const ref = config.url.replace('https://', '').replace('.supabase.co', '');
    // Get Management API token
    const kvKey = `oauth_token:${user.id}:supabase`;
    const tokenJson = await (env.SESSIONS as KVNamespace).get(kvKey);
    if (!tokenJson) return new Response('Supabase OAuth not connected', { status: 401 });
    let accessToken: string;
    try {
      const parsed = JSON.parse(tokenJson) as { accessToken?: string };
      if (!parsed.accessToken) throw new Error('missing');
      accessToken = parsed.accessToken;
    } catch {
      return new Response('Invalid Supabase token', { status: 401 });
    }
    // Execute SQL via Management API
    const sqlRes = await fetch(`https://api.supabase.com/v1/projects/${ref}/database/query`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ query: body.sql }),
    });
    const sqlBody = await sqlRes.text();
    return new Response(sqlBody, {
      status: sqlRes.ok ? 200 : sqlRes.status,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  let resolvedUrl: string;
  let resolvedAnonKey: string;

  if (body.intent === 'connectDefault') {
    const pref = await getUserDbPreference(env, user.id);

    if (!pref.supabaseUrl || !pref.supabaseAnonKey) {
      return new Response('No saved default Supabase credentials found for this account.', { status: 409 });
    }

    resolvedUrl = pref.supabaseUrl;
    resolvedAnonKey = pref.supabaseAnonKey;
  } else if (body.supabaseProjectRef) {
    // One-click connect via Management API OAuth token
    const ref = body.supabaseProjectRef.trim();
    const kvKey = `oauth_token:${user.id}:supabase`;
    const tokenJson = await (env.SESSIONS as KVNamespace).get(kvKey);
    if (!tokenJson) {
      return new Response('Supabase account not connected. Connect via Settings → Applications.', { status: 401 });
    }
    let accessToken: string;
    try {
      const parsed = JSON.parse(tokenJson) as { accessToken?: string };
      if (!parsed.accessToken) throw new Error('missing');
      accessToken = parsed.accessToken;
    } catch {
      return new Response('Invalid Supabase token — please reconnect via Settings.', { status: 401 });
    }

    // Fetch anon key from Management API
    const keysRes = await fetch(`https://api.supabase.com/v1/projects/${ref}/api-keys`, {
      headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
    });
    if (!keysRes.ok) {
      return new Response(`Failed to fetch Supabase API keys: ${keysRes.status}`, { status: 502 });
    }
    const keys = await keysRes.json<Array<{ name: string; api_key: string }>>();
    const anonKey = keys.find((k) => k.name === 'anon')?.api_key ?? keys.find((k) => k.name === 'anon public')?.api_key;
    if (!anonKey) {
      return new Response('Anon key not found for this project.', { status: 404 });
    }
    resolvedUrl = `https://${ref}.supabase.co`;
    resolvedAnonKey = anonKey;
  } else {
    // Manual entry via URL + anonKey
    if (!body.url?.trim() || !body.anonKey?.trim()) {
      return new Response('url and anonKey are required', { status: 400 });
    }
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(body.url.trim());
    } catch {
      return new Response('invalid Supabase URL', { status: 400 });
    }
    resolvedUrl = parsedUrl.origin;
    resolvedAnonKey = body.anonKey.trim();
  }

  const tables = await fetchSupabaseTables(resolvedUrl, resolvedAnonKey);

  const config: SupabaseConfig = {
    url: resolvedUrl,
    anonKey: resolvedAnonKey,
    tables,
    connectedAt: new Date().toISOString(),
  };

  // Store in R2
  await env.R2.put(
    `projects/${projectId}/supabase.json`,
    JSON.stringify(config),
    { httpMetadata: { contentType: 'application/json' } },
  );

  // Also sync env vars to container so the project can use the connection
  try {
    const envVarsToSync = [
      { key: 'SUPABASE_URL', value: config.url },
      { key: 'VITE_SUPABASE_URL', value: config.url },
      { key: 'SUPABASE_ANON_KEY', value: config.anonKey },
      { key: 'VITE_SUPABASE_ANON_KEY', value: config.anonKey },
      { key: 'NEXT_PUBLIC_SUPABASE_URL', value: config.url },
      { key: 'NEXT_PUBLIC_SUPABASE_ANON_KEY', value: config.anonKey },
    ];

    // Update via env-vars API internally (iterate over DB inserts)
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

      // Kill and restart Vite so it picks up the new env vars from .env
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
    // Non-fatal — env var sync failure shouldn't break the connection
  }

  const keepProjectInheritance = body.intent === 'connectDefault';

  await Promise.all([
    setUserDefaultDbPreference({
      env,
      userId: user.id,
      provider: 'supabase',
      supabaseUrl: config.url,
      supabaseAnonKey: config.anonKey,
      confirmed: true,
    }),
    setProjectDbProvider({
      env,
      projectId,
      provider: keepProjectInheritance ? 'inherit' : 'supabase',
      ...(keepProjectInheritance
        ? {}
        : {
            supabaseUrlOverride: config.url,
            supabaseAnonKeyOverride: config.anonKey,
          }),
    }),
  ]).catch(() => undefined);

  return Response.json({
    connected: true,
    url: config.url,
    tables: config.tables,
    connectedAt: config.connectedAt,
    integrationMessage: buildIntegrationMessage(config),
  });
}
