import { json, type LoaderFunctionArgs } from '@remix-run/cloudflare';
import { requireAuth } from '~/lib/middleware/auth';
import { hasProjectAccess } from '~/lib/media';
import { resolveProjectDatabase } from '~/lib/db-resolver';

export async function loader({ request, params, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const projectId = params.id;

  if (!projectId) {
    return json({ error: 'missing project id' }, { status: 400 });
  }

  let user;
  try {
    user = await requireAuth(request, env);
  } catch (r) {
    return r as Response;
  }

  const allowed = await hasProjectAccess(env, projectId, user.id, user.role);

  if (!allowed) {
    return json({ error: 'not found' }, { status: 404 });
  }

  const resolved = await resolveProjectDatabase(env, projectId, user.id);

  return json({
    provider: resolved.provider,
    isConfigured: resolved.isConfigured,
    projectProvider: resolved.projectProvider,
    userDefaultProvider: resolved.userDefaultProvider,
    resolutionSource: resolved.resolutionSource,
    dbPreferenceConfirmed: resolved.dbPreferenceConfirmed,
    hasSupabaseCredentials: resolved.hasSupabaseCredentials,
    supabaseUrl: resolved.provider === 'supabase' ? resolved.supabaseUrl : null,
    projectConnected: resolved.projectConnected,
    autoConnectEligible: resolved.autoConnectEligible,
  });
}
