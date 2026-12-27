/**
 * GET  /api/projects/:id/test-credentials — return saved test credentials
 * POST /api/projects/:id/test-credentials — save test credentials + create user in NovaArc DB
 *
 * Called by useMessageParser when the AI emits <nova_test_credentials ... />.
 * Credentials are persisted to R2 so they survive page reloads.
 * If the project uses NovaArc Database, the test user is also created in Turso.
 */
import { type ActionFunctionArgs, type LoaderFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { requireAuth } from '~/lib/middleware/auth';
import { queryOne } from '~/lib/db/client';
import { NOVADB_USERS_DDL, hashPassword, tursoExecute } from '~/lib/turso';

interface TestCredentials {
  email: string;
  password: string;
  name: string;
  createdAt: string;
}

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

  const obj = await env.R2.get(`projects/${projectId}/test-credentials.json`);
  if (!obj) return Response.json({ exists: false });

  const creds = await obj.json<TestCredentials>();
  return Response.json({ exists: true, email: creds.email, password: creds.password, name: creds.name });
}

// ── POST ──────────────────────────────────────────────────────────────────────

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
  if (!(await verifyOwner(env, user.id, projectId))) return new Response('not found', { status: 404 });

  const body = await request.json<{ email: string; password: string; name?: string }>().catch(() => null);
  if (!body?.email || !body?.password) return new Response('email and password required', { status: 400 });

  const creds: TestCredentials = {
    email: body.email,
    password: body.password,
    name: body.name ?? 'Test User',
    createdAt: new Date().toISOString(),
  };

  // Save to R2
  await env.R2.put(
    `projects/${projectId}/test-credentials.json`,
    JSON.stringify(creds),
    { httpMetadata: { contentType: 'application/json' } },
  );

  // Best-effort: create the actual test user in the NovaArc DB (if connected)
  const novadbObj = await env.R2.get(`projects/${projectId}/novadb.json`).catch(() => null);
  if (novadbObj) {
    try {
      const novaConfig = await novadbObj.json<NovaDbConfig>();
      const jwtSecret = env.NOVADB_JWT_SECRET;
      if (!jwtSecret) {
        // Server misconfiguration — do not create user with unknown secret
        return;
      }

      // Ensure the users table exists using the canonical shared DDL (#2 fix)
      await tursoExecute(novaConfig.tursoUrl, novaConfig.tursoToken, NOVADB_USERS_DDL);

      // Hash the password using shared util (600k PBKDF2 iterations)
      const salt = crypto.randomUUID().replace(/-/g, '');
      const passwordHash = await hashPassword(body.password, salt);
      const userId = crypto.randomUUID();

      // Insert the test user — use password_salt column (not salt) to match canonical schema
      await tursoExecute(
        novaConfig.tursoUrl,
        novaConfig.tursoToken,
        `INSERT OR IGNORE INTO novadb_users (id, email, name, password_hash, password_salt) VALUES (?, ?, ?, ?, ?)`,
        [userId, body.email, body.name ?? 'Test User', passwordHash, salt],
      );
    } catch {
      // Non-fatal — saved to R2 regardless
    }
  }

  return Response.json({ ok: true, email: creds.email, password: creds.password, name: creds.name });
}
