/**
 * GET /api/home/dashboard — authenticated home dashboard data
 * Returns user info, workspace, subscription summary, and recent projects.
 */
import type { LoaderFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { queryOne, queryMany } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';

const QUICK_START_ITEMS = [
  { id: 'qs-blank',    label: 'Blank project',   icon: 'plus',        source: 'blank' },
  { id: 'qs-nextjs',   label: 'Next.js app',     icon: 'nextjs',      source: 'nextjs' },
  { id: 'qs-react',    label: 'React + Vite',    icon: 'react',       source: 'react-vite' },
  { id: 'qs-landing',  label: 'Landing page',    icon: 'globe',       source: 'landing-page' },
  { id: 'qs-api',      label: 'REST API',        icon: 'api',         source: 'rest-api' },
  { id: 'qs-import',   label: 'Import from URL', icon: 'link',        source: 'url-import' },
];

export async function loader({ request, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  const [workspace, sub, recentProjects, settings] = await Promise.all([
    queryOne<{ id: string; name: string }>(
      env.DB,
      `SELECT w.id, w.name FROM user_active_workspace uaw JOIN workspaces w ON w.id = uaw.workspace_id WHERE uaw.user_id = ?`,
      user.id,
    ),
    queryOne<{ tier: string; tokens_used: number; monthly_token_quota: number }>(
      env.DB,
      `SELECT tier, tokens_used, monthly_token_quota FROM subscriptions WHERE user_id = ?`,
      user.id,
    ),
    queryMany<{
      id: string;
      name: string;
      description: string | null;
      framework: string | null;
      preview_image_url: string | null;
      last_viewed_at: string;
    }>(
      env.DB,
      `SELECT p.id, p.title as name, p.description, p.framework, p.preview_image_url, pi.last_viewed_at
       FROM project_interactions pi JOIN projects p ON p.id = pi.project_id
       WHERE pi.user_id = ? AND pi.last_viewed_at IS NOT NULL AND p.status = 'active'
       ORDER BY pi.last_viewed_at DESC LIMIT 6`,
      user.id,
    ),
    queryOne<{ general_json: string | null }>(
      env.DB,
      `SELECT general_json FROM user_settings WHERE user_id = ?`,
      user.id,
    ),
  ]);

  let generalSettings: Record<string, unknown> = {};
  if (settings?.general_json) {
    try { generalSettings = JSON.parse(settings.general_json); } catch {}
  }

  return new Response(
    JSON.stringify({
      user: {
        id: user.id,
        displayName: user.displayName,
        email: user.email,
        avatarUrl: user.avatarUrl ?? null,
        role: user.role,
      },
      workspace: workspace
        ? { id: workspace.id, name: workspace.name, planTier: sub?.tier ?? 'free' }
        : null,
      subscription: sub
        ? {
            tier: sub.tier,
            tokensUsed: sub.tokens_used,
            monthlyQuota: sub.monthly_token_quota,
            remaining: Math.max(0, sub.monthly_token_quota - sub.tokens_used),
          }
        : null,
      composerDefaults: {
        defaultModel: (generalSettings.defaultModel as string | undefined) ?? 'claude-opus-4.8',
      },
      quickStartItems: QUICK_START_ITEMS,
      recentlyViewedProjects: recentProjects.map((p) => ({
        id: p.id,
        name: p.name,
        description: p.description,
        framework: p.framework,
        previewImageUrl: p.preview_image_url,
        lastViewedAt: p.last_viewed_at,
      })),
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}
