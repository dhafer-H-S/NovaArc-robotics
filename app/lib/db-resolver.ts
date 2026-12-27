import { resolveDbProvider, type DbProvider, type ProjectDbProvider } from '~/lib/db-provider';

export type RuntimeDbProvider = 'novarc' | 'supabase';
export type DbResolutionSource = 'project_override' | 'user_default' | 'fallback';

export interface ResolvedProjectDatabase {
  provider: RuntimeDbProvider;
  isConfigured: boolean;
  projectProvider: ProjectDbProvider;
  userDefaultProvider: DbProvider | null;
  resolutionSource: DbResolutionSource;
  dbPreferenceConfirmed: boolean;
  hasSupabaseCredentials: boolean;
  supabaseUrl: string | null;
  supabaseAnonKey: string | null;
  projectConnected: boolean;
  autoConnectEligible: boolean;
}

async function isProviderConnectedForProject(
  env: Env,
  projectId: string,
  provider: RuntimeDbProvider,
): Promise<boolean> {
  const key = provider === 'supabase' ? `projects/${projectId}/supabase.json` : `projects/${projectId}/novadb.json`;
  const head = await env.R2.head(key).catch(() => null);
  return !!head;
}

function resolveIsConfigured(params: {
  provider: RuntimeDbProvider;
  projectProvider: ProjectDbProvider;
  userDefaultProvider: DbProvider | null;
  hasSupabaseCredentials: boolean;
}): boolean {
  const { provider, projectProvider, userDefaultProvider, hasSupabaseCredentials } = params;

  if (projectProvider !== 'inherit') {
    return provider === 'supabase' ? hasSupabaseCredentials : true;
  }

  if (userDefaultProvider === 'novarc') {
    return true;
  }

  if (userDefaultProvider === 'supabase') {
    return hasSupabaseCredentials;
  }

  return false;
}

export async function resolveProjectDatabase(
  env: Env,
  projectId: string,
  userId: string,
): Promise<ResolvedProjectDatabase> {
  const resolved = await resolveDbProvider(env, projectId, userId);

  const provider: RuntimeDbProvider = resolved.resolvedProvider ?? 'novarc';
  const hasSupabaseCredentials = Boolean(resolved.supabaseUrl && resolved.supabaseAnonKey);

  const resolutionSource: DbResolutionSource =
    resolved.projectProvider !== 'inherit'
      ? 'project_override'
      : resolved.userDefaultProvider
        ? 'user_default'
        : 'fallback';

  const isConfigured = resolveIsConfigured({
    provider,
    projectProvider: resolved.projectProvider,
    userDefaultProvider: resolved.userDefaultProvider,
    hasSupabaseCredentials,
  });

  const projectConnected = await isProviderConnectedForProject(env, projectId, provider);

  const autoConnectEligible =
    isConfigured &&
    !projectConnected &&
    (provider === 'novarc' || (provider === 'supabase' && hasSupabaseCredentials));

  return {
    provider,
    isConfigured,
    projectProvider: resolved.projectProvider,
    userDefaultProvider: resolved.userDefaultProvider,
    resolutionSource,
    dbPreferenceConfirmed: resolved.dbPreferenceConfirmed,
    hasSupabaseCredentials,
    supabaseUrl: resolved.supabaseUrl,
    supabaseAnonKey: resolved.supabaseAnonKey,
    projectConnected,
    autoConnectEligible,
  };
}
