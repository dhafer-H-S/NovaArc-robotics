/**
 * POST /api/home/compose/start   — create a new project and return redirect URL
 * POST /api/home/quick-start     — return a redirect URL based on quick-start source
 */
import type { ActionFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { queryOne, execute, errorResponse, newId } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';
import { rateLimit } from '~/lib/middleware/rateLimit';
import { getPlanLimits } from '~/lib/planLimits';
import { incrementMonthlyUsage } from '~/lib/usage';
import { normalizeBuildMode } from '~/lib/build-modes';
import { normalizeChatMode } from '~/lib/chat-modes';

const VALID_SOURCES = ['blank', 'nextjs', 'react-vite', 'landing-page', 'rest-api', 'url-import'];

const SOURCE_SEED_PROMPTS: Record<string, string> = {
  nextjs: 'Build a Next.js 14 app with App Router, TypeScript, and Tailwind CSS.',
  'react-vite': 'Build a React + Vite app with TypeScript and Tailwind CSS.',
  'landing-page': 'Build a modern responsive landing page with hero, features, pricing, and footer sections.',
  'rest-api': 'Build a RESTful API server with proper error handling, validation, and documentation.',
};

export async function action({ request, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  if (request.method.toUpperCase() !== 'POST') {
    return errorResponse('method_not_allowed', 'Use POST', 405, requestId);
  }

  let user;
  try {
    user = await requireAuth(request, env, requestId);
    await rateLimit(env.SESSIONS, 'compose_start', user.id, { max: 120, windowSecs: 3600 }, requestId);
  } catch (r) {
    return r as Response;
  }

  const url = new URL(request.url);
  const segment = url.pathname.split('/').pop();

  const body = await request
    .json<{ source?: string; name?: string; prompt?: string; importUrl?: string; buildMode?: string; chatMode?: string }>()
    .catch(() => null);

  if (segment === 'quick-start') {
    // Return a redirect URL without creating a project
    const source = body?.source ?? 'blank';
    if (source === 'url-import' && !body?.importUrl) {
      return errorResponse('invalid_payload', 'importUrl required for url-import source', 400, requestId);
    }
    const redirectTo = source === 'url-import'
      ? `/new?import=${encodeURIComponent(body?.importUrl ?? '')}`
      : `/new?source=${source}`;

    return new Response(JSON.stringify({ redirectTo }), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    });
  }

  // /compose/start — actually create the project
  const source = body?.source ?? 'blank';

  // ── Plan: project count cap ────────────────────────────────────────────────
  const planLimits = getPlanLimits(user.planTier);
  if (planLimits.projects !== null) {
    const countRow = await queryOne<{ n: number }>(
      env.DB,
      `SELECT COUNT(*) as n FROM projects WHERE owner_user_id = ? AND status != 'deleted'`,
      user.id,
    );
    if ((countRow?.n ?? 0) >= planLimits.projects) {
      return errorResponse(
        'plan_limit_exceeded',
        `Your ${user.planTier} plan allows up to ${planLimits.projects} projects. Upgrade to Pro for unlimited projects.`,
        402,
        requestId,
      );
    }
  }

  const workspace = await queryOne<{ id: string }>(
    env.DB,
    `SELECT w.id FROM user_active_workspace uaw JOIN workspaces w ON w.id = uaw.workspace_id WHERE uaw.user_id = ?`,
    user.id,
  );
  if (!workspace) {
    return errorResponse('not_found', 'No active workspace found', 404, requestId);
  }

  const projectId = newId('p');
  const projectName = body?.name ?? `Untitled project`;
  const seedPrompt = body?.prompt ?? SOURCE_SEED_PROMPTS[source] ?? null;
  const buildMode = normalizeBuildMode(body?.buildMode);
  const buildModeValue = buildMode === 'auto' ? null : buildMode;
  const chatMode = normalizeChatMode(body?.chatMode);
  const chatModeValue = chatMode === 'agent' ? null : chatMode;

  await execute(
    env.DB,
    `INSERT INTO projects
       (id, workspace_id, owner_user_id, title, seed_prompt, build_mode, chat_mode, visibility, db_provider, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'private', 'inherit', 'active', datetime('now'), datetime('now'))`,
    projectId, workspace.id, user.id, projectName, seedPrompt, buildModeValue, chatModeValue,
  );

  // Add owner as member with 'owner' role
  await execute(
    env.DB,
    `INSERT INTO project_memberships (project_id, user_id, role, invite_status, created_at, updated_at)
     VALUES (?, ?, 'owner', 'accepted', datetime('now'), datetime('now'))`,
    projectId, user.id,
  );

  // Record interaction so it appears in recently-viewed on home dashboard
  await execute(
    env.DB,
    `INSERT INTO project_interactions (project_id, user_id, last_viewed_at, created_at, updated_at)
     VALUES (?, ?, datetime('now'), datetime('now'), datetime('now'))
     ON CONFLICT(project_id, user_id) DO UPDATE SET last_viewed_at = datetime('now')`,
    projectId, user.id,
  );

  // Inject built-in backend env vars so AI can use VITE_DATA_API_BASE without Supabase
  await execute(env.DB, `INSERT INTO project_env_vars (id, project_id, key, value, created_at, updated_at) VALUES (?, ?, ?, ?, datetime('now'), datetime('now')) ON CONFLICT(project_id, key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`, newId('ev'), projectId, 'VITE_PROJECT_ID', projectId);
  await execute(env.DB, `INSERT INTO project_env_vars (id, project_id, key, value, created_at, updated_at) VALUES (?, ?, ?, ?, datetime('now'), datetime('now')) ON CONFLICT(project_id, key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`, newId('ev'), projectId, 'VITE_DATA_API_BASE', `https://novaarc.dev/api/projects/${projectId}/data`);

  await incrementMonthlyUsage(env.DB, user.id, { projectsCreated: 1 });

  const redirectTo = `/chat/${projectId}`;

  return new Response(JSON.stringify({ projectId, redirectTo, name: projectName }), {
    status: 201, headers: { 'Content-Type': 'application/json' },
  });
}
