/**
 * POST /api/me/app-integrations/:provider/connect — initiate OAuth connect
 * Returns a redirect to the OAuth authorization URL.
 * GET fallback redirects to the settings/applications page.
 */
import type { ActionFunctionArgs, LoaderFunctionArgs } from '@remix-run/cloudflare';
import { redirect } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { errorResponse } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';
import { rateLimit } from '~/lib/middleware/rateLimit';

const VALID_PROVIDERS = ['github', 'notion', 'figma', 'supabase', 'netlify', 'linear', 'slack', 'jira'];

// Real OAuth authorization endpoints per provider
const PROVIDER_AUTH_URLS: Record<string, string> = {
  github:    'https://github.com/login/oauth/authorize',
  notion:    'https://api.notion.com/v1/oauth/authorize',
  figma:     'https://www.figma.com/oauth',
  netlify:   'https://app.netlify.com/authorize',
  linear:    'https://linear.app/oauth/authorize',
  slack:     'https://slack.com/oauth/v2/authorize',
  supabase:  'https://api.supabase.com/v1/oauth/authorize',
};

const PROVIDER_SCOPES: Record<string, string> = {
  github:   'repo,user:email',
  notion:   'read_content,update_content',
  figma:    'file_read',
  supabase: 'offline_access',
  netlify:  'read write',
  linear:   'read write issues:create',
  slack:    'channels:read,chat:write',
  jira:     'read:jira-work write:jira-work',
};

// Env var names for client IDs per provider
const PROVIDER_CLIENT_ID_VARS: Record<string, string> = {
  github:   'GITHUB_CLIENT_ID',
  notion:   'NOTION_CLIENT_ID',
  figma:    'FIGMA_CLIENT_ID',
  netlify:  'NETLIFY_CLIENT_ID',
  linear:   'LINEAR_CLIENT_ID',
  slack:    'SLACK_CLIENT_ID',
  supabase: 'SUPABASE_OAUTH_CLIENT_ID',
};

/** GET — user navigated here directly; send them to settings */
export async function loader({ params }: LoaderFunctionArgs) {
  const { provider } = params;
  return redirect(`/settings/applications?provider=${provider ?? ''}&status=error`);
}

export async function action({ request, params, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env as Record<string, string | undefined> & typeof context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  if (request.method.toUpperCase() !== 'POST') {
    return errorResponse('method_not_allowed', 'Use POST', 405, requestId);
  }

  let user;
  try {
    user = await requireAuth(request, env, requestId);
    await rateLimit(env.SESSIONS, 'oauth_connect', user.id, { max: 10, windowSecs: 300 }, requestId);
  } catch (r) {
    return r as Response;
  }

  const { provider } = params;
  if (!provider || !VALID_PROVIDERS.includes(provider)) {
    return errorResponse('not_found', 'Unknown integration provider', 404, requestId);
  }

  const authBaseUrl = PROVIDER_AUTH_URLS[provider];
  const clientIdVar = PROVIDER_CLIENT_ID_VARS[provider];
  const clientId = clientIdVar ? env[clientIdVar] : undefined;

  // If no OAuth credentials configured, redirect back with a clear message
  if (!authBaseUrl || !clientId) {
    throw redirect(`/settings/applications?provider=${provider}&status=not_configured`);
  }

  const origin = new URL(request.url).origin;
  const redirectUri = `${origin}/api/me/app-integrations/${provider}/callback`;
  const state = `${user.id}:${nanoid(24)}`;
  const scope = PROVIDER_SCOPES[provider] ?? '';

  const authUrl = new URL(authBaseUrl);
  authUrl.searchParams.set('client_id', clientId);
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('scope', scope);
  authUrl.searchParams.set('state', state);
  authUrl.searchParams.set('response_type', 'code');

  throw redirect(authUrl.toString());
}
