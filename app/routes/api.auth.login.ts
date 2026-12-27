/**
 * POST /api/v1/auth/login
 *
 * Accepts email + password (for the super admin local account) or a provider
 * OAuth token exchange. Returns a session cookie on success.
 */
import type { ActionFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { execute, errorResponse, newId, queryOne, writeAuditEvent } from '~/lib/db/client';
import { rateLimit, getClientIp } from '~/lib/middleware/rateLimit';
import { createSession, ensurePersonalWorkspace, ensureSubscription, ensureUserSettings } from '~/lib/services/session';

interface LoginBody {
  email?: string;
  password?: string;
  provider?: string;
  providerToken?: string;
}

export async function action({ request, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);
  const ip = getClientIp(request);

  // Rate limit: 5 login attempts per minute per IP
  try {
    await rateLimit(env.SESSIONS, 'auth:login', ip, { max: 5, windowSecs: 60 }, requestId);
  } catch (r) {
    return r as Response;
  }

  let body: LoginBody;
  try {
    body = await request.json<LoginBody>();
  } catch {
    return errorResponse('invalid_payload', 'Request body must be JSON', 400, requestId);
  }

  const { email, password } = body;

  if (!email || !password) {
    return errorResponse('invalid_credentials', 'Email and password are required', 400, requestId);
  }

  // Look up user by email
  const user = await queryOne<{
    id: string; email: string; display_name: string; password_hash: string | null;
    role: string; status: string; account_type: string;
  }>(
    env.DB,
    `SELECT id, email, display_name, password_hash, role, status, account_type FROM users WHERE email = ?`,
    email,
  );

  if (!user || !user.password_hash) {
    await writeAuditEvent({ db: env.DB, actorUserId: null, entityType: 'auth', entityId: null, action: 'login_failed', metadata: { email }, ip });
    return errorResponse('invalid_credentials', 'Invalid email or password', 401, requestId);
  }

  if (user.status === 'suspended') {
    return errorResponse('account_disabled', 'This account has been suspended', 403, requestId);
  }

  // Verify password using bcryptjs (available in nodejs_compat)
  let valid = false;
  try {
    const bcrypt = await import('bcryptjs');
    valid = await bcrypt.compare(password, user.password_hash);
  } catch {
    return errorResponse('internal_error', 'Authentication service error', 500, requestId);
  }

  if (!valid) {
    await writeAuditEvent({ db: env.DB, actorUserId: user.id, entityType: 'auth', entityId: user.id, action: 'login_failed', ip });
    return errorResponse('invalid_credentials', 'Invalid email or password', 401, requestId);
  }

  // Ensure all supporting rows exist (idempotent)
  await ensurePersonalWorkspace(env.DB, user.id, user.display_name || user.email);
  await ensureSubscription(env.DB, user.id);
  await ensureUserSettings(env.DB, user.id);

  const { cookie, expiresAt } = await createSession(env.DB, env.SESSIONS, user.id, ip);

  return new Response(
    JSON.stringify({
      user: { id: user.id, email: user.email, displayName: user.display_name },
      session: { expiresAt: expiresAt.toISOString() },
    }),
    {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        'Set-Cookie': cookie,
      },
    },
  );
}
