/**
 * app/lib/middleware/auth.ts
 *
 * Session cookie validation middleware.
 * Reads the `na_session` httpOnly cookie, validates it against KV (fast path)
 * then D1 (durable fallback), and attaches user to context.
 *
 * Usage:
 *   const user = await requireAuth(request, env);
 *   // throws a Response(401) if invalid — let Remix catch it as a thrown response
 */

import { queryOne } from '~/lib/db/client';
import type { SessionUser } from 'load-context';

const SESSION_COOKIE = 'na_session';
const IMPERSONATION_COOKIE = 'na_impersonate';
const SESSION_TTL_SECONDS = 60 * 60 * 12; // 12 hours idle

interface SessionRow {
  id: string;
  user_id: string;
  expires_at: string;
}

interface UserRow {
  id: string;
  email: string;
  display_name: string;
  avatar_url: string | null;
  role: string;
  account_type: string;
  status: string;
}

interface SubscriptionRow {
  tier: string;
}

function unauthorized(requestId: string): Response {
  return new Response(
    JSON.stringify({
      error: { code: 'unauthorized', message: 'Authentication required', requestId },
    }),
    { status: 401, headers: { 'Content-Type': 'application/json' } },
  );
}

/**
 * Extract the session ID from the Cookie header.
 */
function extractCookie(request: Request, name: string): string | null {
  const cookie = request.headers.get('Cookie') ?? '';
  const match = cookie.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
  return match?.[1] ?? null;
}

function extractSessionId(request: Request): string | null {
  return extractCookie(request, SESSION_COOKIE);
}

/** Read the impersonation target user id from the na_impersonate cookie, if present. */
function extractImpersonationId(request: Request): string | null {
  return extractCookie(request, IMPERSONATION_COOKIE);
}

/**
 * Load an active user + plan tier as a SessionUser (no impersonation context).
 * Returns null if the user does not exist or is not active.
 */
async function loadSessionUser(env: Env, userId: string): Promise<SessionUser | null> {
  const user = await queryOne<UserRow>(
    env.DB,
    `SELECT id, email, display_name, avatar_url, role, account_type, status FROM users WHERE id = ? AND status = 'active'`,
    userId,
  );
  if (!user) return null;

  const sub = await queryOne<SubscriptionRow>(
    env.DB,
    `SELECT tier FROM subscriptions WHERE user_id = ?`,
    user.id,
  );

  return {
    id: user.id,
    email: user.email,
    displayName: user.display_name,
    avatarUrl: user.avatar_url,
    role: user.role as SessionUser['role'],
    accountType: user.account_type as SessionUser['accountType'],
    // Super admins always get enterprise regardless of subscription row
    planTier: (user.role === 'superadmin' ? 'enterprise' : (sub?.tier ?? 'free')) as SessionUser['planTier'],
  };
}

/**
 * Validate the session cookie and resolve BOTH the real signed-in user and the
 * "effective" user. When a super admin has an active impersonation cookie
 * (na_impersonate) pointing at another active user, the effective user is that
 * target — so every ownership check downstream behaves exactly as if the target
 * were signed in. Impersonation is ONLY honored for a real super-admin session,
 * so a forged cookie from a normal user is inert.
 */
async function resolveSession(
  request: Request,
  env: Env,
  requestId: string,
): Promise<{ real: SessionUser; effective: SessionUser }> {
  const sessionId = extractSessionId(request);
  if (!sessionId) throw unauthorized(requestId);

  // Authoritative path: always check D1 for session + user state.
  // KV remains a best-effort cache only; role/plan updates must propagate on
  // the very next request after admin changes, which requires DB reads here.
  const session = await queryOne<SessionRow>(
    env.DB,
    `SELECT id, user_id, expires_at FROM sessions WHERE id = ? AND expires_at > datetime('now')`,
    sessionId,
  );
  if (!session) {
    await env.SESSIONS.delete(`session:${sessionId}`).catch(() => undefined);
    throw unauthorized(requestId);
  }

  const real = await loadSessionUser(env, session.user_id);
  if (!real) throw unauthorized(requestId);

  // Refresh KV cache with the REAL user only — never the impersonated target,
  // so an active impersonation can never poison the admin's cached session.
  await env.SESSIONS.put(
    `session:${sessionId}`,
    JSON.stringify({ ...real, expiresAt: session.expires_at }),
    { expirationTtl: SESSION_TTL_SECONDS },
  );

  let effective = real;
  const impersonateId = extractImpersonationId(request);
  if (impersonateId && real.role === 'superadmin' && impersonateId !== real.id) {
    const target = await loadSessionUser(env, impersonateId);
    if (target) {
      effective = { ...target, impersonatedBy: { id: real.id, email: real.email } };
    }
  }

  return { real, effective };
}

/**
 * Validate session and return the effective authenticated user (impersonation-aware).
 * Throws a 401 Response if the session is missing, invalid, or expired.
 */
export async function requireAuth(
  request: Request,
  env: Env,
  requestId: string = crypto.randomUUID(),
): Promise<SessionUser> {
  const { effective } = await resolveSession(request, env, requestId);
  return effective;
}

/**
 * Validate session and return the REAL signed-in user, ignoring any active
 * impersonation. Use this for admin-only impersonation controls so a super admin
 * who is currently impersonating can still be authorized as themselves.
 */
export async function requireRealAuth(
  request: Request,
  env: Env,
  requestId: string = crypto.randomUUID(),
): Promise<SessionUser> {
  const { real } = await resolveSession(request, env, requestId);
  return real;
}

/**
 * Try to get the authenticated user — returns null if not authenticated.
 * Use this for routes that work for both authenticated and anonymous users.
 */
export async function getAuthUser(
  request: Request,
  env: Env,
  requestId: string = crypto.randomUUID(),
): Promise<SessionUser | null> {
  try {
    return await requireAuth(request, env, requestId);
  } catch {
    return null;
  }
}

/**
 * Try to get the REAL signed-in user (ignoring impersonation) — returns null if
 * not authenticated. Used by the stop-impersonation control to audit the admin.
 */
export async function getRealAuthUser(
  request: Request,
  env: Env,
  requestId: string = crypto.randomUUID(),
): Promise<SessionUser | null> {
  try {
    return await requireRealAuth(request, env, requestId);
  } catch {
    return null;
  }
}

/**
 * Build a Set-Cookie header string for the session cookie.
 */
export function buildSessionCookie(sessionId: string, expiresAt: Date): string {
  const expires = expiresAt.toUTCString();
  return [
    `${SESSION_COOKIE}=${sessionId}`,
    `Expires=${expires}`,
    'Path=/',
    'HttpOnly',
    'Secure',
    'SameSite=Lax',
  ].join('; ');
}

/**
 * Build a clearing Set-Cookie header to log the user out.
 */
export function clearSessionCookie(): string {
  return [
    `${SESSION_COOKIE}=`,
    'Expires=Thu, 01 Jan 1970 00:00:00 GMT',
    'Path=/',
    'HttpOnly',
    'Secure',
    'SameSite=Lax',
  ].join('; ');
}

/**
 * Build a Set-Cookie header that activates impersonation of `targetUserId`.
 * Session-scoped (no Expires) so it clears when the browser closes; only honored
 * server-side for a real super-admin session.
 */
export function buildImpersonationCookie(targetUserId: string): string {
  return [
    `${IMPERSONATION_COOKIE}=${targetUserId}`,
    'Path=/',
    'HttpOnly',
    'Secure',
    'SameSite=Lax',
  ].join('; ');
}

/** Build a clearing Set-Cookie header to stop impersonation. */
export function clearImpersonationCookie(): string {
  return [
    `${IMPERSONATION_COOKIE}=`,
    'Expires=Thu, 01 Jan 1970 00:00:00 GMT',
    'Path=/',
    'HttpOnly',
    'Secure',
    'SameSite=Lax',
  ].join('; ');
}
