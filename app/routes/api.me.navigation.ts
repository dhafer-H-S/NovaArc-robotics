/**
 * GET /api/me/navigation — shell navigation data (user info + active workspace + nav items)
 */
import type { LoaderFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { queryOne } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';

const NAV_ITEMS = [
  { id: 'home',         label: 'Home',         href: '/',                    icon: 'home' },
  { id: 'projects',     label: 'Projects',     href: '/projects',            icon: 'folder' },
  { id: 'shared',       label: 'Shared',       href: '/projects/shared',     icon: 'share' },
  { id: 'recent',       label: 'Recent',       href: '/projects/recent',     icon: 'clock' },
  { id: 'connectors',   label: 'Connectors',   href: '/settings/connectors', icon: 'plugin' },
  { id: 'settings',     label: 'Settings',     href: '/settings',            icon: 'settings' },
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

  const [workspace, sub] = await Promise.all([
    queryOne<{ id: string; name: string }>(
      env.DB,
      `SELECT w.id, w.name FROM user_active_workspace uaw JOIN workspaces w ON w.id = uaw.workspace_id WHERE uaw.user_id = ?`,
      user.id,
    ),
    queryOne<{ tier: string }>(
      env.DB,
      `SELECT tier FROM subscriptions WHERE user_id = ?`,
      user.id,
    ),
  ]);

  const navItems = user.role === 'superadmin'
    ? [...NAV_ITEMS, { id: 'admin', label: 'Admin', href: '/admin', icon: 'shield' }]
    : NAV_ITEMS;

  return new Response(
    JSON.stringify({
      activeUser: {
        id: user.id,
        displayName: user.displayName,
        email: user.email,
        avatarUrl: user.avatarUrl ?? null,
        role: user.role,
      },
      activeWorkspace: workspace
        ? { id: workspace.id, name: workspace.name, planTier: sub?.tier ?? 'free' }
        : null,
      navItems,
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}
