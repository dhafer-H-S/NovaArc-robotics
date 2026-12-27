/**
 * GET   /api/me/workspaces       — list workspaces the user belongs to
 * PATCH /api/me/active-workspace — switch active workspace
 */
import type { ActionFunctionArgs, LoaderFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { queryMany, queryOne, execute, errorResponse, newId } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';
import { getPlanLimits } from '~/lib/planLimits';

export async function loader({ request, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  const [workspaces, activeWorkspace] = await Promise.all([
    queryMany<{
      id: string;
      name: string;
      slug: string | null;
      role: string;
      tier: string;
      created_at: string;
    }>(
      env.DB,
      `SELECT w.id, w.name, w.slug, wm.role,
              COALESCE(s.tier, 'free') as tier, w.created_at
       FROM workspace_members wm
       JOIN workspaces w ON w.id = wm.workspace_id
       LEFT JOIN subscriptions s ON s.user_id = w.owner_user_id
       WHERE wm.user_id = ?
       ORDER BY w.created_at ASC`,
      user.id,
    ),
    queryOne<{ workspace_id: string }>(
      env.DB,
      `SELECT workspace_id FROM user_active_workspace WHERE user_id = ?`,
      user.id,
    ),
  ]);

  return new Response(
    JSON.stringify({
      items: workspaces.map((w) => ({
        id: w.id,
        name: w.name,
        slug: w.slug,
        yourRole: w.role,
        planTier: w.tier,
        isActive: w.id === activeWorkspace?.workspace_id,
        createdAt: w.created_at,
      })),
      activeWorkspaceId: activeWorkspace?.workspace_id ?? null,
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}

export async function action({ request, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  const method = request.method.toUpperCase();
  if (method !== 'PATCH' && method !== 'POST') {
    return errorResponse('method_not_allowed', 'Use POST to create a workspace or PATCH to switch active workspace', 405, requestId);
  }

  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  // ── POST — create a new workspace ──────────────────────────────────────────────
  if (method === 'POST') {
    const planLimits = getPlanLimits(user.planTier);
    if (planLimits.workspaces !== null) {
      const countRow = await queryOne<{ n: number }>(
        env.DB,
        `SELECT COUNT(*) as n FROM workspaces WHERE owner_user_id = ?`,
        user.id,
      );
      if ((countRow?.n ?? 0) >= planLimits.workspaces) {
        return errorResponse(
          'plan_limit_exceeded',
          `Your ${user.planTier} plan allows up to ${planLimits.workspaces} workspace${planLimits.workspaces === 1 ? '' : 's'}. Upgrade to Teams for more.`,
          402,
          requestId,
        );
      }
    }

    const body = await request.json<{ name: string }>().catch(() => null);
    if (!body?.name?.trim()) {
      return errorResponse('invalid_payload', 'name is required', 400, requestId);
    }

    const workspaceId = newId('ws');
    await execute(
      env.DB,
      `INSERT INTO workspaces (id, type, name, owner_user_id, created_at, updated_at)
       VALUES (?, 'team', ?, ?, datetime('now'), datetime('now'))`,
      workspaceId, body.name.trim().slice(0, 100), user.id,
    );
    await execute(
      env.DB,
      `INSERT INTO workspace_members (id, workspace_id, user_id, role, created_at, updated_at)
       VALUES (?, ?, ?, 'owner', datetime('now'), datetime('now'))`,
      newId('wm'), workspaceId, user.id,
    );

    return new Response(JSON.stringify({ id: workspaceId, name: body.name.trim() }), {
      status: 201, headers: { 'Content-Type': 'application/json' },
    });
  }

  // ── PATCH — switch active workspace ─────────────────────────────────────────────
  const body = await request.json<{ workspaceId: string }>().catch(() => null);
  if (!body?.workspaceId) {
    return errorResponse('invalid_payload', 'workspaceId required', 400, requestId);
  }

  // Verify user is a member of the target workspace
  const membership = await queryOne<{ id: string }>(
    env.DB,
    `SELECT id FROM workspace_members WHERE workspace_id = ? AND user_id = ?`,
    body.workspaceId, user.id,
  );
  if (!membership) {
    return errorResponse('forbidden', 'You are not a member of that workspace', 403, requestId);
  }

  await execute(
    env.DB,
    `INSERT INTO user_active_workspace (user_id, workspace_id, updated_at)
     VALUES (?, ?, datetime('now'))
     ON CONFLICT(user_id) DO UPDATE SET workspace_id = excluded.workspace_id, updated_at = datetime('now')`,
    user.id, body.workspaceId,
  );

  return new Response(JSON.stringify({ switched: true, workspaceId: body.workspaceId }), {
    status: 200, headers: { 'Content-Type': 'application/json' },
  });
}
