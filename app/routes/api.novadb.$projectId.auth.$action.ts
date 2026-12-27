/**
 * POST /api/novadb/:projectId/auth/:action
 *
 * NovaArc Database authentication endpoints.
 * Actions: signup | signin | signout | me
 *
 * Auth flow:
 *  - signup: create user → PBKDF2 hash password → INSERT → return JWT
 *  - signin: verify PBKDF2 hash → return JWT
 *  - signout: 200 OK (client clears localStorage)
 *  - me: verify JWT → return user record
 *
 * The novadb_users table is auto-created on first signup.
 */
import { type ActionFunctionArgs } from '@remix-run/cloudflare';
import {
  NOVADB_USERS_DDL,
  hashPassword,
  parseRows,
  signJwt,
  tursoExecute,
  verifyJwt,
  verifyPassword,
  type TursoResult,
} from '~/lib/turso';
import { getClientIp, rateLimit } from '~/lib/middleware/rateLimit';

interface NovaDbConfig {
  anonKey: string;
  tursoUrl: string;
  tursoToken: string;
  tables?: string[];
  connectedAt: string;
}

// ── Route handler ─────────────────────────────────────────────────────────────

export async function action({ request, params, context }: ActionFunctionArgs) {
  if (request.method !== 'POST') return new Response('method not allowed', { status: 405 });

  const env = context.cloudflare.env;
  const projectId = params.projectId;
  const action = params.action as 'signup' | 'signin' | 'signout' | 'me';

  if (!projectId) return new Response('missing projectId', { status: 400 });
  if (!['signup', 'signin', 'signout', 'me'].includes(action)) {
    return new Response('unknown action', { status: 404 });
  }

  // Load config from R2
  const obj = await env.R2.get(`projects/${projectId}/novadb.json`);
  if (!obj) return new Response('NovaArc Database not connected to this project', { status: 404 });
  const config = await obj.json<NovaDbConfig>();

  const jwtSecret = env.NOVADB_JWT_SECRET;
  if (!jwtSecret) return new Response('Server misconfiguration', { status: 503 });

  // Per-project JWT secret scope
  const signingSecret = `${jwtSecret}:${projectId}`;

  const authHeader = request.headers.get('Authorization');
  const bearerToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : null;

  // ── signout — no auth needed ──────────────────────────────────────────────
  if (action === 'signout') {
    return Response.json({ ok: true });
  }

  // ── me — requires valid user JWT ──────────────────────────────────────────
  if (action === 'me') {
    if (!bearerToken) return new Response('Unauthorized', { status: 401 });
    const payload = await verifyJwt(bearerToken, signingSecret);
    if (!payload?.sub) return new Response('Invalid or expired token', { status: 401 });

    let meResult: TursoResult | null = null;
    try {
      meResult = await tursoExecute(
        config.tursoUrl,
        config.tursoToken,
        'SELECT id, email, name, avatar_url, created_at FROM novadb_users WHERE id = ?',
        [payload.sub],
      );
    } catch {
      meResult = null;
    }

    const user = meResult ? parseRows(meResult)[0] : null;
    if (!user) return new Response('User not found', { status: 404 });

    return Response.json({ user });
  }

  // ── signup / signin — apply rate limiting ─────────────────────────────────
  // Keyed per-project + per-IP so one bad actor can't exhaust global limits
  if (env.SESSIONS) {
    const ip = getClientIp(request);
    try {
      await rateLimit(
        env.SESSIONS,
        'novadb:auth',
        `${projectId}:${ip}`,
        { max: 10, windowSecs: 60 },
        'novadb-auth',
      );
    } catch (limitResponse) {
      // rateLimit throws a Response when limit is exceeded; ignore other errors (e.g. KV unavailable)
      if (limitResponse instanceof Response) return limitResponse;
    }
  }

  // ── read body ────────────────────────────────────────────────────────────
  const body = await request.json<{ email?: string; password?: string; name?: string }>().catch(() => null);
  if (!body?.email || !body?.password) {
    return new Response('email and password are required', { status: 400 });
  }

  const email = body.email.trim().toLowerCase();
  const password = body.password;

  if (action === 'signup') {
    try {
      // Ensure novadb_users table exists with the canonical schema (#3 — errors now surface)
      await tursoExecute(config.tursoUrl, config.tursoToken, NOVADB_USERS_DDL);

      // Register the table in the R2 config so it shows up in the NovaArc DB UI (#9)
      try {
        const freshObj = await env.R2.get(`projects/${projectId}/novadb.json`);
        if (freshObj) {
          const fullConfig = await freshObj.json<Record<string, unknown>>();
          const tables = (fullConfig.tables as string[] | undefined) ?? [];
          if (!tables.includes('novadb_users')) {
            fullConfig.tables = [...tables, 'novadb_users'];
            await env.R2.put(
              `projects/${projectId}/novadb.json`,
              JSON.stringify(fullConfig),
              { httpMetadata: { contentType: 'application/json' } },
            );
          }
        }
      } catch {
        // Non-fatal — only affects UI display
      }

      // Check if email already taken
      const existing = await tursoExecute(
        config.tursoUrl,
        config.tursoToken,
        'SELECT id FROM novadb_users WHERE email = ?',
        [email],
      );
      if (parseRows(existing).length > 0) {
        return new Response('Email already in use', { status: 409 });
      }

      // Hash password and create user
      const salt = crypto.randomUUID().replace(/-/g, '');
      const hash = await hashPassword(password, salt);
      const userId = crypto.randomUUID();

      await tursoExecute(
        config.tursoUrl,
        config.tursoToken,
        'INSERT INTO novadb_users (id, email, password_hash, password_salt, name) VALUES (?, ?, ?, ?, ?)',
        [userId, email, hash, salt, body.name ?? null],
      );

      const now = Math.floor(Date.now() / 1000);
      const token = await signJwt(
        { sub: userId, email, iat: now, exp: now + 60 * 60 * 24 * 7 },
        signingSecret,
      );

      return Response.json({
        user: { id: userId, email, name: body.name ?? null },
        token,
      });
    } catch (e) {
      return new Response(`Signup failed: ${e instanceof Error ? e.message : String(e)}`, { status: 500 });
    }
  }

  // ── signin ────────────────────────────────────────────────────────────────
  let signinResult: TursoResult | null = null;
  try {
    signinResult = await tursoExecute(
      config.tursoUrl,
      config.tursoToken,
      'SELECT id, email, name, avatar_url, password_hash, password_salt FROM novadb_users WHERE email = ?',
      [email],
    );
  } catch {
    signinResult = null;
  }

  const user = signinResult ? parseRows(signinResult)[0] : null;
  if (!user) return new Response('Invalid email or password', { status: 401 });

  const valid = await verifyPassword(
    password,
    user.password_salt as string,
    user.password_hash as string,
  );
  if (!valid) return new Response('Invalid email or password', { status: 401 });

  const now = Math.floor(Date.now() / 1000);
  const token = await signJwt(
    { sub: user.id, email: user.email, iat: now, exp: now + 60 * 60 * 24 * 7 },
    signingSecret,
  );

  return Response.json({
    user: { id: user.id, email: user.email, name: user.name ?? null, avatar_url: user.avatar_url ?? null },
    token,
  });
}
