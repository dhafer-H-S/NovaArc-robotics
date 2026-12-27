import type { ActionFunctionArgs, LoaderFunctionArgs } from '@remix-run/cloudflare';
import { redirect } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { requireAuth, clearSessionCookie } from '~/lib/middleware/auth';
import { revokeSession } from '~/lib/services/session';
import { getClientIp } from '~/lib/middleware/rateLimit';

const SESSION_COOKIE = 'na_session';

function getSessionId(request: Request): string | null {
  const cookie = request.headers.get('Cookie') ?? '';
  const match = cookie.match(new RegExp(`(?:^|;\\s*)${SESSION_COOKIE}=([^;]+)`));
  return match?.[1] ?? null;
}

/** GET /api/auth/logout — browser navigation fallback: perform logout and redirect to login */
export async function loader({ request, context }: LoaderFunctionArgs) {
  return performLogout(request, context);
}

/** POST /api/auth/logout — form submission: perform logout and redirect to login */
export async function action({ request, context }: ActionFunctionArgs) {
  return performLogout(request, context);
}

async function performLogout(request: Request, context?: ActionFunctionArgs['context']) {
  const env = context?.cloudflare?.env;

  if (!env) {
    // No context (e.g. loader without context) — just clear the cookie and redirect
    return redirect('/login', {
      headers: { 'Set-Cookie': clearSessionCookie() },
    });
  }

  const requestId = nanoid(12);

  let userId: string | undefined;
  try {
    const user = await requireAuth(request, env, requestId);
    userId = user.id;
  } catch {
    // Not authenticated — clear cookie and redirect anyway
    return redirect('/login', {
      headers: { 'Set-Cookie': clearSessionCookie() },
    });
  }

  const sessionId = getSessionId(request);
  if (!sessionId || !userId) {
    return redirect('/login', {
      headers: { 'Set-Cookie': clearSessionCookie() },
    });
  }

  const ip = getClientIp(request);
  const clearCookie = await revokeSession(env.DB, env.SESSIONS, sessionId, userId, ip);

  return redirect('/login', {
    headers: { 'Set-Cookie': clearCookie },
  });
}
