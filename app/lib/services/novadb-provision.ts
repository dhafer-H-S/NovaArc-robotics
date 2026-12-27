/**
 * Shared NovaArc (Turso/libSQL) database provisioning service.
 *
 * This is the single source of truth used by:
 *   - POST /api/projects/:id/auto-db        (zero-friction first-build auto-connect)
 *   - POST /api/me/novadb-projects          (manual "Create NovaArc Database" panel)
 *   - POST /api/projects/:id/db-verify      (runtime connectivity self-heal)
 *
 * It guarantees that whenever a NovaArc database is provisioned, ALL of the
 * following are kept in lock-step so the generated app is always fully connected:
 *   1. A Turso database exists and an R2 `projects/{id}/novadb.json` config is saved.
 *   2. The connection env vars (VITE_NOVADB_URL/KEY + NOVADB_URL/KEY) are written to
 *      `project_env_vars` (D1) — this is what the preview proxy injects at runtime.
 *   3. The container `.env` is refreshed so an already-running dev server picks them up.
 *   4. The project's `db_provider` is reconciled.
 *
 * Idempotent: calling it again returns the existing config and re-syncs env vars
 * (which is exactly what the self-heal path relies on).
 */
import { execute, newId, queryMany, queryOne } from '~/lib/db/client';
import { setProjectDbProvider } from '~/lib/db-provider';

export interface NovaDbConfig {
  anonKey: string;
  tursoUrl: string;
  tursoToken: string;
  tables: string[];
  connectedAt: string;
}

export interface NovaDbProvisionData {
  anonKey: string;
  tursoUrl: string;
  /** The proxy URL the generated client talks to (never the raw Turso URL). */
  novaDbUrl: string;
  /** Long-form instruction prepended to the first user message. */
  integrationMessage: string;
  /** True when the database already existed (idempotent re-entry / self-heal). */
  alreadyProvisioned: boolean;
}

export type NovaDbProvisionOutcome =
  | { ok: true; data: NovaDbProvisionData }
  | { ok: false; status: number; error: string };

interface ProvisionParams {
  env: Env;
  projectId: string;
  /**
   * Controls how the project's `db_provider` column is reconciled:
   *  - 'inherit-preserving' (default): keep an inheriting project inheriting so it
   *    continues to follow the user default; only a project that already had a
   *    concrete provider is normalised to 'novarc'. Used by the auto-connect path.
   *  - 'explicit-override': the user explicitly chose NovaArc — set a hard 'novarc'
   *    override regardless of their account default. Used by the manual connect panel.
   */
  providerReconciliation?: 'inherit-preserving' | 'explicit-override';
}

/**
 * Provisions (or re-syncs) a NovaArc database for a project and wires every layer
 * needed for a fully-functional connection. Ownership MUST be verified by the caller.
 */
export async function provisionNovaDb(params: ProvisionParams): Promise<NovaDbProvisionOutcome> {
  const { env, projectId, providerReconciliation = 'inherit-preserving' } = params;

  const novaDbUrl = `${env.PUBLIC_APP_URL}/api/novadb/${projectId}`;

  // ── Idempotency — return existing config and re-sync env vars (self-heal) ──
  const existing = await env.R2.get(`projects/${projectId}/novadb.json`).catch(() => null);
  if (existing) {
    const data = await existing.json<NovaDbConfig>().catch(() => null);
    if (data?.anonKey && data?.tursoUrl) {
      await syncEnvVars(env, projectId, novaDbUrl, data.anonKey);
      await reconcileProvider(env, projectId, providerReconciliation);

      return {
        ok: true,
        data: {
          anonKey: data.anonKey,
          tursoUrl: data.tursoUrl,
          novaDbUrl,
          integrationMessage: buildIntegrationMessage(projectId, data.anonKey, novaDbUrl),
          alreadyProvisioned: true,
        },
      };
    }
    // Corrupt config object — fall through and re-provision.
  }

  const tursoApiToken = env.TURSO_API_TOKEN;
  const tursoOrg = env.TURSO_ORG;

  if (!tursoApiToken || !tursoOrg) {
    return { ok: false, status: 503, error: 'NovaArc Database is not configured on this server.' };
  }

  // Derive a DB name: max 32 chars, alphanumeric + hyphens, starts with letter.
  const sanitized = projectId.replace(/[^a-z0-9]/gi, '').toLowerCase();
  const dbName = `nva${sanitized.slice(0, 26)}`; // "nva" + up to 26 chars = 29 chars max

  let actualDbName = dbName;
  let tursoToken: string;

  try {
    // Step 0: Ensure a group exists. Try listing existing groups first, create one if none.
    let groupName = 'default';
    const listGroupsRes = await fetch(`https://api.turso.tech/v1/organizations/${tursoOrg}/groups`, {
      headers: { Authorization: `Bearer ${tursoApiToken}` },
    });
    if (listGroupsRes.ok) {
      const groupsData = await listGroupsRes.json<{ groups?: Array<{ name: string }> }>();
      if (groupsData.groups && groupsData.groups.length > 0) {
        groupName = groupsData.groups[0].name;
      } else {
        // No groups — create a default one using AWS location codes.
        for (const location of ['aws-us-east-1', 'aws-eu-west-1', 'aws-us-west-2']) {
          const createGroupRes = await fetch(`https://api.turso.tech/v1/organizations/${tursoOrg}/groups`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${tursoApiToken}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: 'default', location }),
          });
          if (createGroupRes.ok || createGroupRes.status === 409) break;
          const groupErr = await createGroupRes.text();
          if (groupErr.toLowerCase().includes('already exists')) break;
          if (location === 'aws-us-west-2') {
            return { ok: false, status: 422, error: `Failed to create database group: ${groupErr}` };
          }
        }
      }
    }

    // Step 1: Create database.
    const createRes = await fetch(`https://api.turso.tech/v1/organizations/${tursoOrg}/databases`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tursoApiToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: dbName, group: groupName }),
    });

    if (!createRes.ok) {
      const errText = await createRes.text();
      // Name conflict → append short timestamp suffix and retry once.
      if (createRes.status === 422 || createRes.status === 409 || errText.toLowerCase().includes('already exists')) {
        actualDbName = `${dbName.slice(0, 23)}-${Date.now().toString(36)}`;
        const retry = await fetch(`https://api.turso.tech/v1/organizations/${tursoOrg}/databases`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${tursoApiToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: actualDbName, group: groupName }),
        });
        if (!retry.ok) {
          return { ok: false, status: 422, error: `Failed to create NovaArc database: ${await retry.text()}` };
        }
      } else {
        return { ok: false, status: 422, error: `Failed to create NovaArc database: ${errText}` };
      }
    }

    // Step 2: Mint a never-expiring JWT token for this database.
    const tokenRes = await fetch(
      `https://api.turso.tech/v1/organizations/${tursoOrg}/databases/${actualDbName}/auth/tokens`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${tursoApiToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ expiration: 'never' }),
      },
    );
    if (!tokenRes.ok) {
      return { ok: false, status: 422, error: `Failed to get database token: ${await tokenRes.text()}` };
    }
    const tokenData = await tokenRes.json<{ jwt: string }>();
    tursoToken = tokenData.jwt;
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, status: 422, error: `Turso API error: ${msg}` };
  }

  const tursoUrl = `https://${actualDbName}-${tursoOrg}.turso.io`;
  const anonKey = `nva_${crypto.randomUUID().replace(/-/g, '')}`;

  // Persist config to R2.
  const config: NovaDbConfig = {
    anonKey,
    tursoUrl,
    tursoToken,
    tables: [],
    connectedAt: new Date().toISOString(),
  };
  await env.R2.put(
    `projects/${projectId}/novadb.json`,
    JSON.stringify(config),
    { httpMetadata: { contentType: 'application/json' } },
  );

  // Wire env vars + container .env + project provider.
  await syncEnvVars(env, projectId, novaDbUrl, anonKey);
  await reconcileProvider(env, projectId, providerReconciliation);

  return {
    ok: true,
    data: {
      anonKey,
      tursoUrl,
      novaDbUrl,
      integrationMessage: buildIntegrationMessage(projectId, anonKey, novaDbUrl),
      alreadyProvisioned: false,
    },
  };
}

/**
 * Writes the four connection env vars to D1 and re-pushes the full `.env` to the
 * container so a running dev server reconnects without a manual restart. Non-fatal.
 */
async function syncEnvVars(env: Env, projectId: string, novaDbUrl: string, anonKey: string): Promise<void> {
  const envVarsToSync = [
    { key: 'VITE_NOVADB_URL', value: novaDbUrl },
    { key: 'VITE_NOVADB_KEY', value: anonKey },
    { key: 'NOVADB_URL', value: novaDbUrl },
    { key: 'NOVADB_KEY', value: anonKey },
  ];

  try {
    for (const { key, value } of envVarsToSync) {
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

    // Push the merged .env to the container so an already-booted dev server reconnects.
    const allVarsRows = await queryMany<{ key: string; value: string }>(
      env.DB,
      `SELECT key, value FROM project_env_vars WHERE project_id = ?`,
      projectId,
    );
    const envContent = allVarsRows.map(({ key, value }) => `${key}=${value}`).join('\n') + '\n';
    const containerUrl = env.CONTAINER_API_URL;
    if (containerUrl) {
      await fetch(`${containerUrl}/file?path=/home/project/.env`, {
        method: 'PUT',
        headers: { 'Content-Type': 'text/plain', 'X-Project-ID': projectId },
        body: envContent,
      }).catch(() => undefined);
    }
  } catch {
    // Non-fatal — env var sync failing doesn't block provisioning.
  }
}

/**
 * Reconciles `projects.db_provider` after provisioning. See `providerReconciliation`.
 */
async function reconcileProvider(
  env: Env,
  projectId: string,
  mode: 'inherit-preserving' | 'explicit-override',
): Promise<void> {
  if (mode === 'explicit-override') {
    await setProjectDbProvider({ env, projectId, provider: 'novarc' }).catch(() => undefined);
    return;
  }

  const project = await queryOne<{ db_provider: 'inherit' | 'novarc' | 'supabase' | null }>(
    env.DB,
    'SELECT db_provider FROM projects WHERE id = ?',
    projectId,
  ).catch(() => null);

  await setProjectDbProvider({
    env,
    projectId,
    provider: project?.db_provider === 'inherit' ? 'inherit' : 'novarc',
  }).catch(() => undefined);
}

/**
 * The long-form integration directive prepended to the first user message. It tells
 * the model exactly how to wire the NovaArc client so the build is fully functional.
 */
export function buildIntegrationMessage(projectId: string, anonKey: string, novaDbUrl: string): string {
  return `NovaArc Database has just been connected to this project.
VITE_NOVADB_URL = ${novaDbUrl}
VITE_NOVADB_KEY = ${anonKey}

Please immediately do ALL of the following — do not wait for confirmation:
1. Inspect every source file in this project and understand what it is trying to build.
2. Create src/lib/novadb.js with this EXACT implementation:

const _env = typeof window !== 'undefined' && window.__NOVA_ENV__;
const BASE = (_env && _env.VITE_NOVADB_URL) || import.meta.env.VITE_NOVADB_URL || '';
const KEY = (_env && _env.VITE_NOVADB_KEY) || import.meta.env.VITE_NOVADB_KEY || '';

async function request(path, body, token) {
  const res = await fetch(BASE + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (token || KEY) },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export const auth = {
  async signUp(email, password, name) {
    const data = await request('/auth/signup', { email, password, name });
    if (data.token) localStorage.setItem('novadb_token', data.token);
    return data;
  },
  async signIn(email, password) {
    const data = await request('/auth/signin', { email, password });
    if (data.token) localStorage.setItem('novadb_token', data.token);
    return data;
  },
  signOut() { localStorage.removeItem('novadb_token'); },
  getToken() { return localStorage.getItem('novadb_token'); },
  async getUser() {
    const token = localStorage.getItem('novadb_token');
    if (!token) return null;
    try { return await request('/auth/me', {}, token); } catch { return null; }
  },
};

export async function query(sql, params = []) {
  const token = localStorage.getItem('novadb_token') || KEY;
  return request('/query', { sql, params }, token);
}

export async function migrate(sql) {
  return request('/migrate', { sql }, KEY);
}

3. Run schema migrations via the migrate() function to create all required tables.
4. Wire up ALL authentication (sign up, sign in, sign out, protected routes) if the project uses auth.
5. Replace ALL placeholder UI with real database-powered functionality.
6. Fix EVERY error — the app must be fully functional.
7. NEVER hardcode credentials — always read them via the _env / import.meta.env pattern already in novadb.js (never access VITE_NOVADB_URL directly outside novadb.js).
8. If env vars are missing, render a friendly placeholder — never crash the app.
9. After setting up authentication, emit <nova_test_credentials email="demo@example.com" password="Demo123456!" name="Demo User" /> on its own line after the closing artifact tag, so test credentials are saved for the user.`;
}
