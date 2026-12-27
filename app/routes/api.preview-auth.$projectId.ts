/**
 * /api/preview-auth/:projectId
 *
 * POST — validate submitted access code, set auth cookie, redirect to preview.
 */
import type { ActionFunctionArgs } from '@remix-run/cloudflare';

export async function action({ request, params, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const { projectId } = params;

  if (!projectId) {
    return new Response('Bad request', { status: 400 });
  }

  if (request.method !== 'POST') {
    return new Response('Method not allowed', { status: 405 });
  }

  const body = await request.formData().catch(() => null);
  const submitted = body?.get('code') as string | null;
  const redirectTo = (body?.get('redirectTo') as string) || `/preview/${projectId}/`;

  if (!submitted) {
    return new Response('Code required', { status: 400 });
  }

  const stored = await env.SESSIONS.get(`preview_access:${projectId}`);
  if (!stored) {
    // No code set — allow through
    return new Response(null, {
      status: 302,
      headers: { Location: redirectTo },
    });
  }

  let expected: string;
  try {
    expected = (JSON.parse(stored) as { code: string }).code;
  } catch {
    return new Response('Server error', { status: 500 });
  }

  if (submitted.trim().toUpperCase() !== expected) {
    // Wrong code — redirect back to auth page with error
    const authUrl = new URL(request.url);
    authUrl.pathname = `/preview/${projectId}/`;
    authUrl.searchParams.set('auth_error', '1');
    return new Response(null, {
      status: 302,
      headers: { Location: authUrl.toString() },
    });
  }

  // Correct — set a session cookie and redirect to preview
  const cookieName = `pv_auth_${projectId}`;
  // Cookie value is the code itself (no server-side session needed; code rotates on regeneration)
  const cookieValue = expected;

  return new Response(null, {
    status: 302,
    headers: {
      Location: redirectTo,
      'Set-Cookie': `${cookieName}=${cookieValue}; Path=/preview/${projectId}; HttpOnly; Secure; SameSite=Lax; Max-Age=${7 * 24 * 60 * 60}`,
    },
  });
}
