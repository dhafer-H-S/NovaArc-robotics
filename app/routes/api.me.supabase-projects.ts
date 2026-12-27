/**
 * GET /api/me/supabase-projects
 *   → returns the list of the authenticated user's Supabase projects
 *     [{ id, ref, name, region, organizationId }]
 *
 * GET /api/me/supabase-projects?ref=<project-ref>
 *   → returns the anon key for a specific project
 *     { anonKey: string, url: string }
 *
 * GET /api/me/supabase-projects?status=<project-ref>
 *   → polls readiness: { ready: boolean, anonKey?: string, url?: string }
 *
 * POST /api/me/supabase-projects
 *   → creates a new Supabase project
 *     body: { name: string, organizationId?: string, region?: string }
 *     returns: { ref: string, name: string, status: string }
 *
 * GET /api/me/supabase-projects?orgs=1
 *   → returns user's Supabase organizations [{ id, name }]
 *
 * Requires: user must have a Supabase OAuth token stored in KV
 *           (i.e., must have connected via Settings → Applications → Supabase).
 */
import type { ActionFunctionArgs, LoaderFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { errorResponse } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';

type SupabaseEnv = typeof globalThis & {
  SESSIONS: KVNamespace;
};

interface SupabaseProject {
  id: string;
  ref: string;
  name: string;
  region: string;
  organization_id: string;
}

interface ApiKey {
  name: string;
  api_key: string;
}

/**
 * Call the Supabase Management API without letting a network failure/timeout
 * bubble up as an unhandled rejection — that crashes the Worker into a
 * Cloudflare 502 (raw HTML) instead of a clean JSON error. Returns null on
 * transport failure so callers can surface a graceful, retryable error.
 */
async function safeSupabaseFetch(url: string, init: RequestInit): Promise<Response | null> {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(15_000) });
  } catch {
    return null;
  }
}

export async function loader({ request, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env as unknown as SupabaseEnv;
  const requestId = context.requestId ?? nanoid(12);

  let user: { id: string | number };
  try {
    user = await requireAuth(request, env as unknown as Parameters<typeof requireAuth>[1], requestId);
  } catch (r) {
    return r as Response;
  }

  // Read the OAuth token from KV
  const kvKey = `oauth_token:${user.id}:supabase`;
  const tokenJson = await env.SESSIONS.get(kvKey);
  if (!tokenJson) {
    return errorResponse('not_connected', 'Supabase account not connected. Connect via Settings → Applications.', 401, requestId);
  }

  let accessToken: string;
  try {
    const parsed = JSON.parse(tokenJson) as { accessToken?: string };
    if (!parsed.accessToken) throw new Error('missing token');
    accessToken = parsed.accessToken;
  } catch {
    return errorResponse('invalid_token', 'Invalid Supabase token — please reconnect.', 401, requestId);
  }

  const url = new URL(request.url);
  const ref = url.searchParams.get('ref');
  const statusRef = url.searchParams.get('status');
  const orgs = url.searchParams.get('orgs');

  // ?orgs=1 → return list of organizations
  if (orgs) {
    const orgsRes = await safeSupabaseFetch('https://api.supabase.com/v1/organizations', {
      headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
    });
    if (!orgsRes) {
      return errorResponse('upstream_unreachable', 'Could not reach Supabase right now. Please try again in a moment.', 502, requestId);
    }
    if (!orgsRes.ok) {
      const body = await orgsRes.text().catch(() => '');
      return errorResponse('upstream_error', `Supabase API error: ${body}`, 502, requestId);
    }
    const orgsData = await orgsRes.json<Array<{ id: string; name: string; billing_email: string }>>().catch(() => []);
    return Response.json(orgsData.map((o) => ({ id: o.id, name: o.name })));
  }

  // ?status=<ref> → poll project readiness
  if (statusRef) {
    const projectRes = await safeSupabaseFetch(`https://api.supabase.com/v1/projects/${statusRef}`, {
      headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
    });
    if (!projectRes || !projectRes.ok) {
      return Response.json({ ready: false });
    }
    const project = await projectRes.json<{ status?: string; ref: string }>().catch((): { status?: string; ref: string } => ({ ref: statusRef }));
    const isReady = project.status === 'ACTIVE_HEALTHY';
    if (!isReady) {
      return Response.json({ ready: false, status: project.status });
    }
    // Fetch anon key now that it's ready
    const keysRes = await safeSupabaseFetch(`https://api.supabase.com/v1/projects/${statusRef}/api-keys`, {
      headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
    });
    if (!keysRes || !keysRes.ok) {
      return Response.json({ ready: false });
    }
    const keys = await keysRes.json<ApiKey[]>().catch(() => [] as ApiKey[]);
    const anonKey = keys.find((k) => k.name === 'anon')?.api_key ?? keys.find((k) => k.name === 'anon public')?.api_key;
    return Response.json({
      ready: !!anonKey,
      anonKey,
      url: `https://${statusRef}.supabase.co`,
    });
  }

  if (ref) {
    // Fetch API keys for a specific project and return just the anon key
    const keysRes = await safeSupabaseFetch(`https://api.supabase.com/v1/projects/${ref}/api-keys`, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
      },
    });

    if (!keysRes) {
      return errorResponse('upstream_unreachable', 'Could not reach Supabase right now. Please try again in a moment.', 502, requestId);
    }
    if (!keysRes.ok) {
      const body = await keysRes.text().catch(() => '');
      return errorResponse('upstream_error', `Supabase API error: ${body}`, 502, requestId);
    }

    const keys = await keysRes.json<ApiKey[]>();
    const anonKey = keys.find((k) => k.name === 'anon')?.api_key ?? keys.find((k) => k.name === 'anon public')?.api_key;

    if (!anonKey) {
      return errorResponse('not_found', 'Anon key not found for this project.', 404, requestId);
    }

    return Response.json({
      anonKey,
      url: `https://${ref}.supabase.co`,
    });
  }

  // Fetch all projects
  const projectsRes = await safeSupabaseFetch('https://api.supabase.com/v1/projects', {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json',
    },
  });

  if (!projectsRes) {
    return errorResponse('upstream_unreachable', 'Could not reach Supabase right now. Please try again in a moment.', 502, requestId);
  }
  if (!projectsRes.ok) {
    const body = await projectsRes.text().catch(() => '');
    // Token may be expired — tell the UI to reconnect
    if (projectsRes.status === 401) {
      return errorResponse('token_expired', 'Supabase token expired — please reconnect.', 401, requestId);
    }
    return errorResponse('upstream_error', `Supabase API error: ${body}`, 502, requestId);
  }

  const projects = await projectsRes.json<SupabaseProject[]>();

  return Response.json(
    projects.map((p) => ({
      id: p.id,
      ref: p.ref,
      name: p.name,
      region: p.region,
      organizationId: p.organization_id,
    })),
  );
}

// ── POST — create a new Supabase project ─────────────────────────────────────

export async function action({ request, context }: ActionFunctionArgs) {
  if (request.method !== 'POST') return new Response('method not allowed', { status: 405 });

  const env = context.cloudflare.env as unknown as SupabaseEnv;
  const requestId = nanoid(12);

  let user: { id: string | number };
  try {
    user = await requireAuth(request, env as unknown as Parameters<typeof requireAuth>[1], requestId);
  } catch (r) {
    return r as Response;
  }

  const kvKey = `oauth_token:${user.id}:supabase`;
  const tokenJson = await env.SESSIONS.get(kvKey);
  if (!tokenJson) {
    return errorResponse('not_connected', 'Supabase account not connected. Connect via Settings → Applications.', 401, requestId);
  }

  let accessToken: string;
  try {
    const parsed = JSON.parse(tokenJson) as { accessToken?: string };
    if (!parsed.accessToken) throw new Error('missing token');
    accessToken = parsed.accessToken;
  } catch {
    return errorResponse('invalid_token', 'Invalid Supabase token — please reconnect.', 401, requestId);
  }

  const body = await request.json<{ name: string; organizationId?: string; region?: string }>().catch(() => null);
  if (!body?.name) return new Response('missing name', { status: 400 });

  // If no org provided, fetch the first one
  let orgId = body.organizationId;
  if (!orgId) {
    const orgsRes = await safeSupabaseFetch('https://api.supabase.com/v1/organizations', {
      headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
    });
    if (!orgsRes || !orgsRes.ok) return new Response('Could not reach Supabase to list organizations. Please try again.', { status: 502 });
    const orgs = await orgsRes.json<Array<{ id: string; name: string }>>().catch(() => []);
    if (orgs.length === 0) return new Response('No Supabase organizations found. Create one at supabase.com first.', { status: 400 });
    orgId = orgs[0].id;
  }

  // Generate a secure random DB password (24 chars, alphanumeric + special)
  const dbPass = Array.from(crypto.getRandomValues(new Uint8Array(18)))
    .map((b) => 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789!@#$%'[b % 60])
    .join('');

  // Sanitize project name: lowercase, alphanumeric + hyphens, max 40 chars
  const projectName = body.name
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40) || 'nova-arc-project';

  const createRes = await safeSupabaseFetch('https://api.supabase.com/v1/projects', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      db_pass: dbPass,
      name: projectName,
      organization_id: orgId,
      region: body.region ?? 'us-east-1',
    }),
  });

  if (!createRes) {
    return new Response('Could not reach Supabase to create the project. Please try again.', { status: 502 });
  }
  if (!createRes.ok) {
    const errBody = await createRes.text().catch(() => '');
    return new Response(`Failed to create Supabase project: ${errBody}`, { status: createRes.status });
  }

  const created = await createRes.json<{ id: string; ref: string; name: string; status: string }>();
  return Response.json({ ref: created.ref, name: created.name, status: created.status });
}
