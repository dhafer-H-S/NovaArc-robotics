import { json, type LoaderFunctionArgs, type MetaFunction } from '@remix-run/cloudflare';
import { ClientOnly } from 'remix-utils/client-only';
import { BaseChat } from '~/components/chat/BaseChat';
import { Chat } from '~/components/chat/Chat.client';
import { Header } from '~/components/header/Header';
import { getAuthUser } from '~/lib/middleware/auth';
import { queryOne } from '~/lib/db/client';
import { type ProjectDbProvider } from '~/lib/db-provider';
import { resolveProjectDatabase } from '~/lib/db-resolver';

export const meta: MetaFunction = () => [
  { title: 'NovaArc' },
  { name: 'description', content: 'Talk with NovaArc, an AI assistant from NovaArc' },
  { name: 'theme-color', content: '#6B2AF7' },
];

export async function loader(args: LoaderFunctionArgs) {
  const { request, params, context } = args;
  const id = params.id;

  // For D1 project IDs (start with 'p_'), load the seed_prompt so the chat
  // can auto-send it when the project has no message history yet.
  // Also check if the project already has a saved file snapshot — if so,
  // we suppress the seed_prompt to prevent re-running AI generation.
  let seedPrompt: string | null = null;
  let hasServerFiles = false;
  let hasServerMessages = false;
  let buildMode: string | null = null;
  let chatMode: string | null = null;

  if (id?.startsWith('p_') && context.cloudflare?.env?.DB) {
    try {
      const row = await context.cloudflare.env.DB
        .prepare('SELECT seed_prompt, files_r2_key, files_json, messages_r2_key, build_mode, chat_mode FROM projects WHERE id = ? LIMIT 1')
        .bind(id)
        .first<{ seed_prompt: string | null; files_r2_key: string | null; files_json: string | null; messages_r2_key: string | null; build_mode: string | null; chat_mode: string | null }>();

      if (row) {
        // files_r2_key = new R2-backed storage; files_json = legacy D1 blob (backwards compat)
        hasServerFiles = !!(row.files_r2_key || row.files_json);
        hasServerMessages = !!row.messages_r2_key;
        buildMode = row.build_mode ?? null;
        chatMode = row.chat_mode ?? null;
        // Only pass seedPrompt if there are NO server-saved files yet
        // (first open of a brand-new project)
        seedPrompt = hasServerFiles ? null : (row.seed_prompt ?? null);
      }
    } catch {
      // non-fatal — chat still works without the seed prompt
    }
  }

  // Expose planTier so Workbench.client.tsx can gate collaboration features.
  // chat.$id is not nested under _app so useRouteLoaderData('routes/_app') is
  // always undefined here — we need to load it independently.
  let planTier = 'free';
  let defaultDb: 'novarc' | 'supabase' | null = null;
  let supabaseAccountConnected = false;
  let dbPreferenceConfirmed = false;
  let projectDbProvider: ProjectDbProvider = 'inherit';

  try {
    const user = await getAuthUser(request, context.cloudflare.env, 'chat-loader');
    if (user) {
      planTier = user.planTier;

      // Resolve runtime DB provider from project override + user default,
      // and fetch Supabase account connection status in parallel.
      const [resolvedDb, integrationRow] = await Promise.all([
        id?.startsWith('p_')
          ? resolveProjectDatabase(context.cloudflare.env, id, user.id).catch(() => null)
          : Promise.resolve(null),
        queryOne<{ status: string }>(
          context.cloudflare.env.DB,
          `SELECT status FROM app_integrations WHERE user_id = ? AND provider = 'supabase'`,
          user.id,
        ).catch(() => null),
      ]);

      if (resolvedDb) {
        defaultDb = resolvedDb.isConfigured ? resolvedDb.provider : null;
        dbPreferenceConfirmed = resolvedDb.dbPreferenceConfirmed;
        projectDbProvider = resolvedDb.projectProvider;
      }

      supabaseAccountConnected = integrationRow?.status === 'connected';
    }
  } catch {
    // non-authenticated or env missing — leave planTier as 'free'
  }

  return json({
    id,
    seedPrompt,
    hasServerFiles,
    hasServerMessages,
    buildMode,
    chatMode,
    planTier,
    defaultDb,
    dbPreferenceConfirmed,
    projectDbProvider,
    supabaseAccountConnected,
  });
}

export default function ChatPage() {
  return (
    <div className="flex flex-col h-full w-full">
      <Header />
      <ClientOnly fallback={<BaseChat />}>{() => <Chat />}</ClientOnly>
    </div>
  );
}
