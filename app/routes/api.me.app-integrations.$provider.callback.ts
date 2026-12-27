/**
 * GET /api/me/app-integrations/:provider/callback — handle OAuth callback
 *
 * Exchanges the `code` for a real access token via each provider's token endpoint,
 * fetches the user's account label (login/email/workspace name), stores the token
 * in KV, and persists the integration row in D1.
 *
 * Redirect URL is derived from the request origin — no hardcoded domains.
 */
import type { LoaderFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { execute, newId } from '~/lib/db/client';
import { getAuthUser } from '~/lib/middleware/auth';

const VALID_PROVIDERS = ['github', 'notion', 'figma', 'netlify', 'linear', 'slack', 'supabase'];

// ── Per-provider token exchange ───────────────────────────────────────────────

interface TokenResult {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: number; // Unix seconds
  accountLabel: string;
}

type OAuthEnv = typeof globalThis & {
  DB: D1Database;
  SESSIONS: KVNamespace;
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
  FIGMA_CLIENT_ID?: string;
  FIGMA_CLIENT_SECRET?: string;
  NOTION_CLIENT_ID?: string;
  NOTION_CLIENT_SECRET?: string;
  LINEAR_CLIENT_ID?: string;
  LINEAR_CLIENT_SECRET?: string;
  NETLIFY_CLIENT_ID?: string;
  NETLIFY_CLIENT_SECRET?: string;
  SLACK_CLIENT_ID?: string;
  SLACK_CLIENT_SECRET?: string;
  SUPABASE_OAUTH_CLIENT_ID?: string;
  SUPABASE_OAUTH_CLIENT_SECRET?: string;
};

async function exchangeGitHub(env: OAuthEnv, code: string, redirectUri: string): Promise<TokenResult> {
  const res = await fetch('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_id: env.GITHUB_CLIENT_ID,
      client_secret: env.GITHUB_CLIENT_SECRET,
      code,
      redirect_uri: redirectUri,
    }),
  });
  const data = await res.json<{ access_token?: string; error?: string }>();
  if (!data.access_token) throw new Error(data.error ?? 'no_token');

  const userRes = await fetch('https://api.github.com/user', {
    headers: { Authorization: `Bearer ${data.access_token}`, 'User-Agent': 'NovaArc/1.0' },
  });
  const ghUser = await userRes.json<{ login?: string; name?: string }>();
  return { accessToken: data.access_token, accountLabel: ghUser.login ?? ghUser.name ?? 'GitHub account' };
}

async function exchangeFigma(env: OAuthEnv, code: string, redirectUri: string): Promise<TokenResult> {
  const params = new URLSearchParams({
    client_id: env.FIGMA_CLIENT_ID ?? '',
    client_secret: env.FIGMA_CLIENT_SECRET ?? '',
    redirect_uri: redirectUri,
    code,
    grant_type: 'authorization_code',
  });
  const res = await fetch('https://api.figma.com/v1/oauth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params.toString(),
  });
  const data = await res.json<{ access_token?: string; refresh_token?: string; expires_in?: number; error?: string }>();
  if (!data.access_token) throw new Error(data.error ?? 'no_token');

  const userRes = await fetch('https://api.figma.com/v1/me', {
    headers: { Authorization: `Bearer ${data.access_token}` },
  });
  const figmaUser = await userRes.json<{ email?: string; handle?: string }>();
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresAt: data.expires_in ? Math.floor(Date.now() / 1000) + data.expires_in : undefined,
    accountLabel: figmaUser.email ?? figmaUser.handle ?? 'Figma account',
  };
}

async function exchangeNotion(env: OAuthEnv, code: string, redirectUri: string): Promise<TokenResult> {
  const credentials = btoa(`${env.NOTION_CLIENT_ID}:${env.NOTION_CLIENT_SECRET}`);
  const res = await fetch('https://api.notion.com/v1/oauth/token', {
    method: 'POST',
    headers: {
      Authorization: `Basic ${credentials}`,
      'Content-Type': 'application/json',
      'Notion-Version': '2022-06-28',
    },
    body: JSON.stringify({ grant_type: 'authorization_code', code, redirect_uri: redirectUri }),
  });
  const data = await res.json<{ access_token?: string; workspace_name?: string; owner?: { user?: { name?: string } }; error?: string }>();
  if (!data.access_token) throw new Error(data.error ?? 'no_token');
  return {
    accessToken: data.access_token,
    accountLabel: data.workspace_name ?? data.owner?.user?.name ?? 'Notion workspace',
  };
}

async function exchangeLinear(env: OAuthEnv, code: string, redirectUri: string): Promise<TokenResult> {
  const params = new URLSearchParams({
    client_id: env.LINEAR_CLIENT_ID ?? '',
    client_secret: env.LINEAR_CLIENT_SECRET ?? '',
    redirect_uri: redirectUri,
    code,
    grant_type: 'authorization_code',
  });
  const res = await fetch('https://api.linear.app/oauth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params.toString(),
  });
  const data = await res.json<{ access_token?: string; error?: string }>();
  if (!data.access_token) throw new Error(data.error ?? 'no_token');

  const gqlRes = await fetch('https://api.linear.app/graphql', {
    method: 'POST',
    headers: { Authorization: `Bearer ${data.access_token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: '{ viewer { name email } }' }),
  });
  const gql = await gqlRes.json<{ data?: { viewer?: { name?: string; email?: string } } }>();
  const viewer = gql.data?.viewer;
  return { accessToken: data.access_token, accountLabel: viewer?.name ?? viewer?.email ?? 'Linear account' };
}

async function exchangeNetlify(env: OAuthEnv, code: string, redirectUri: string): Promise<TokenResult> {
  const params = new URLSearchParams({
    client_id: env.NETLIFY_CLIENT_ID ?? '',
    client_secret: env.NETLIFY_CLIENT_SECRET ?? '',
    redirect_uri: redirectUri,
    code,
    grant_type: 'authorization_code',
  });
  const res = await fetch('https://api.netlify.com/oauth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params.toString(),
  });
  const data = await res.json<{ access_token?: string; error?: string }>();
  if (!data.access_token) throw new Error(data.error ?? 'no_token');

  const userRes = await fetch('https://api.netlify.com/api/v1/user', {
    headers: { Authorization: `Bearer ${data.access_token}` },
  });
  const netlifyUser = await userRes.json<{ email?: string; full_name?: string }>();
  return { accessToken: data.access_token, accountLabel: netlifyUser.email ?? netlifyUser.full_name ?? 'Netlify account' };
}

async function exchangeSlack(env: OAuthEnv, code: string, redirectUri: string): Promise<TokenResult> {
  const params = new URLSearchParams({
    client_id: env.SLACK_CLIENT_ID ?? '',
    client_secret: env.SLACK_CLIENT_SECRET ?? '',
    redirect_uri: redirectUri,
    code,
  });
  const res = await fetch('https://slack.com/api/oauth.v2.access', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params.toString(),
  });
  const data = await res.json<{ ok: boolean; access_token?: string; team?: { name?: string }; authed_user?: { id?: string }; error?: string }>();
  if (!data.ok || !data.access_token) throw new Error(data.error ?? 'no_token');
  return { accessToken: data.access_token, accountLabel: data.team?.name ?? data.authed_user?.id ?? 'Slack workspace' };
}

async function exchangeSupabase(env: OAuthEnv, code: string, redirectUri: string): Promise<TokenResult> {
  const params = new URLSearchParams({
    client_id: env.SUPABASE_OAUTH_CLIENT_ID ?? '',
    client_secret: env.SUPABASE_OAUTH_CLIENT_SECRET ?? '',
    redirect_uri: redirectUri,
    code,
    grant_type: 'authorization_code',
  });
  const res = await fetch('https://api.supabase.com/v1/oauth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params.toString(),
  });
  const data = await res.json<{ access_token?: string; refresh_token?: string; expires_in?: number; error?: string; error_description?: string }>();
  if (!data.access_token) throw new Error(data.error_description ?? data.error ?? 'no_token');

  // Fetch organizations for a human-readable account label
  let accountLabel = 'Supabase account';
  try {
    const orgsRes = await fetch('https://api.supabase.com/v1/organizations', {
      headers: { Authorization: `Bearer ${data.access_token}` },
    });
    const orgs = await orgsRes.json<Array<{ id: string; name: string }> | { message?: string }>();
    if (Array.isArray(orgs) && orgs.length > 0) {
      accountLabel = orgs[0].name;
    }
  } catch { /* label is optional */ }

  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresAt: data.expires_in ? Math.floor(Date.now() / 1000) + data.expires_in : undefined,
    accountLabel,
  };
}

// ── Route handler ─────────────────────────────────────────────────────────────

export async function loader({ request, params, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env as unknown as OAuthEnv;
  const requestId = context.requestId ?? nanoid(12);
  const reqUrl = new URL(request.url);
  const origin = reqUrl.origin;

  const code = reqUrl.searchParams.get('code');
  const state = reqUrl.searchParams.get('state');
  const error = reqUrl.searchParams.get('error');
  const { provider } = params;

  const settingsUrl = `${origin}/settings/applications`;

  if (error || !code || !state) {
    return new Response(null, {
      status: 302,
      headers: { Location: `${settingsUrl}?provider=${provider ?? ''}&status=error` },
    });
  }

  if (!provider || !VALID_PROVIDERS.includes(provider)) {
    return new Response(null, {
      status: 302,
      headers: { Location: `${settingsUrl}?status=error` },
    });
  }

  const user = await getAuthUser(request, env as unknown as Parameters<typeof getAuthUser>[1], requestId);
  if (!user) {
    return new Response(null, {
      status: 302,
      headers: { Location: `/login?redirect=${encodeURIComponent(request.url)}` },
    });
  }

  // Validate state — must start with userId to prevent CSRF
  const [stateUserId] = state.split(':');
  if (stateUserId !== user.id) {
    return new Response(null, {
      status: 302,
      headers: { Location: `${settingsUrl}?provider=${provider}&status=error` },
    });
  }

  const redirectUri = `${origin}/api/me/app-integrations/${provider}/callback`;

  let tokenResult: TokenResult;
  try {
    switch (provider) {
      case 'github':  tokenResult = await exchangeGitHub(env, code, redirectUri); break;
      case 'figma':   tokenResult = await exchangeFigma(env, code, redirectUri); break;
      case 'notion':  tokenResult = await exchangeNotion(env, code, redirectUri); break;
      case 'linear':  tokenResult = await exchangeLinear(env, code, redirectUri); break;
      case 'netlify': tokenResult = await exchangeNetlify(env, code, redirectUri); break;
      case 'slack':   tokenResult = await exchangeSlack(env, code, redirectUri); break;
      case 'supabase': tokenResult = await exchangeSupabase(env, code, redirectUri); break;
      default:
        return new Response(null, {
          status: 302,
          headers: { Location: `${settingsUrl}?provider=${provider}&status=not_configured` },
        });
    }
  } catch {
    return new Response(null, {
      status: 302,
      headers: { Location: `${settingsUrl}?provider=${provider}&status=error` },
    });
  }

  // Store token in KV — Cloudflare encrypts KV values at rest
  const kvKey = `oauth_token:${user.id}:${provider}`;

  try {
    await env.SESSIONS.put(kvKey, JSON.stringify({
      accessToken: tokenResult.accessToken,
      refreshToken: tokenResult.refreshToken ?? null,
      expiresAt: tokenResult.expiresAt ?? null,
    }), { expirationTtl: 60 * 60 * 24 * 90 }); // 90 days

    // Upsert integration row in D1.
    // The token is retrievable via the KV key `oauth_token:{userId}:{provider}` —
    // no need to store the ref in D1 since it's deterministic.
    const integrationId = newId('ai');
    await execute(
      env.DB,
      `INSERT INTO app_integrations
         (id, user_id, provider, status, account_label, can_connect, connected_at, updated_at)
       VALUES (?, ?, ?, 'connected', ?, 1, datetime('now'), datetime('now'))
       ON CONFLICT(user_id, provider) DO UPDATE SET
         status = 'connected',
         account_label = excluded.account_label,
         connected_at = excluded.connected_at,
         updated_at = datetime('now')`,
      integrationId,
      user.id,
      provider,
      tokenResult.accountLabel,
    );
  } catch (err) {
    console.error(`[oauth-callback] Failed to persist ${provider} integration:`, err);
    return new Response(null, {
      status: 302,
      headers: { Location: `${settingsUrl}?provider=${provider}&status=error` },
    });
  }

  return new Response(null, {
    status: 302,
    headers: { Location: `${settingsUrl}?provider=${provider}&status=connected` },
  });
}
