/**
 * Admin API — User management
 *
 * GET  /api/v1/admin/users           — list + search all users
 * GET  /api/v1/admin/users/:id       — user detail + activity
 * PATCH /api/v1/admin/users/:id      — suspend / activate / change role
 * DELETE /api/v1/admin/users/:id     — delete user + soft-delete owned projects
 */
import type { ActionFunctionArgs, LoaderFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { queryMany, queryOne, execute, errorResponse, writeAuditEvent } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';
import { requireAdmin } from '~/lib/middleware/requireAdmin';
import { getClientIp } from '~/lib/middleware/rateLimit';
import { invalidateUserSessionCache } from '~/lib/services/session';
import { getCurrentUsageMonth, getMonthlyUsage, grantMonthlyBonusTokens, resetMonthlyUsage } from '~/lib/usage';
import { hardDeleteUserAndRelatedData } from '~/lib/admin/hardDeleteUser';

interface UserRow {
  id: string;
  email: string;
  username: string | null;
  display_name: string;
  role: string;
  status: string;
  account_type: string;
  created_at: string;
  updated_at: string;
}

interface UserDetailRow extends UserRow {
  avatar_url: string | null;
  bio: string | null;
}

interface SubRow {
  tier: string;
  status: string;
  monthly_token_quota: number;
  tokens_used: number;
}

export async function loader({ request, context, params }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);
  const ip = getClientIp(request);

  let user;
  try {
    user = await requireAuth(request, env, requestId);
    await requireAdmin(user, env.DB, requestId, ip);
  } catch (r) {
    return r as Response;
  }

  const url = new URL(request.url);
  const userId = params.id; // set if /admin/users/:id

  if (userId) {
    const detail = await queryOne<UserDetailRow>(
      env.DB,
      `SELECT id, email, username, display_name, role, status, account_type, avatar_url, bio, created_at, updated_at
       FROM users WHERE id = ?`,
      userId,
    );
    if (!detail) return errorResponse('not_found', 'User not found', 404, requestId);

    const sub = await queryOne<SubRow>(
      env.DB,
      `SELECT tier, status, monthly_token_quota, tokens_used FROM subscriptions WHERE user_id = ?`,
      userId,
    );

    const recentAudit = await queryMany<{ action: string; created_at: string }>(
      env.DB,
      `SELECT action, created_at FROM audit_events WHERE actor_user_id = ? ORDER BY created_at DESC LIMIT 20`,
      userId,
    );

    return new Response(
      JSON.stringify({
        user: {
          id: detail.id, email: detail.email, username: detail.username,
          displayName: detail.display_name, role: detail.role, status: detail.status,
          accountType: detail.account_type, avatarUrl: detail.avatar_url, bio: detail.bio,
          createdAt: detail.created_at, updatedAt: detail.updated_at,
        },
        subscription: sub
          ? { tier: sub.tier, status: sub.status, monthlyTokenQuota: sub.monthly_token_quota, tokensUsed: sub.tokens_used }
          : null,
        recentActivity: recentAudit.map((a) => ({ action: a.action, at: a.created_at })),
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }

  // List all users
  const search = url.searchParams.get('search') ?? '';
  const role = url.searchParams.get('role') ?? '';
  const status = url.searchParams.get('status') ?? '';
  const limit = Math.min(parseInt(url.searchParams.get('limit') ?? '50', 10), 200);
  const cursor = url.searchParams.get('cursor');
  const decodedCursor = cursor ? atob(cursor) : null;

  const conditions: string[] = [`(? IS NULL OR id < ?)`];
  const values: (string | null)[] = [decodedCursor, decodedCursor];

  if (search) {
    conditions.push(`(email LIKE ? OR display_name LIKE ?)`);
    values.push(`%${search}%`, `%${search}%`);
  }
  if (role === 'superadmin' || role === 'user') {
    conditions.push(`role = ?`);
    values.push(role);
  }
  if (status === 'active' || status === 'suspended' || status === 'deleted') {
    conditions.push(`status = ?`);
    values.push(status);
  }

  const whereClause = conditions.join(' AND ');
  const rows = await queryMany<UserRow>(
    env.DB,
    `SELECT id, email, username, display_name, role, status, account_type, created_at, updated_at
     FROM users WHERE ${whereClause} ORDER BY created_at DESC LIMIT ?`,
    ...values, limit + 1,
  );

  const hasMore = rows.length > limit;
  if (hasMore) rows.pop();
  const nextCursor = hasMore && rows.length > 0 ? btoa(rows[rows.length - 1].id) : null;

  return new Response(
    JSON.stringify({
      items: rows.map((u) => ({
        id: u.id, email: u.email, username: u.username, displayName: u.display_name,
        role: u.role, status: u.status, accountType: u.account_type,
        createdAt: u.created_at,
      })),
      pageInfo: { nextCursor },
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}

export async function action({ request, context, params }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);
  const ip = getClientIp(request);

  let admin;
  try {
    admin = await requireAuth(request, env, requestId);
    await requireAdmin(admin, env.DB, requestId, ip);
  } catch (r) {
    return r as Response;
  }

  const url = new URL(request.url);
  const resolveTargetUserId = (fromBody?: unknown) => {
    if (typeof params.id === 'string' && params.id.length > 0) return params.id;
    if (typeof fromBody === 'string' && fromBody.length > 0) return fromBody;
    const qp = url.searchParams.get('userId');
    return qp && qp.length > 0 ? qp : '';
  };

  if (request.method === 'DELETE') {
    let body: { userId?: string } | null = null;
    try {
      body = await request.json();
    } catch {
      body = null;
    }

    const targetUserId = resolveTargetUserId(body?.userId);
    if (!targetUserId) return errorResponse('not_found', 'User ID required', 400, requestId);

    if (targetUserId === admin.id) {
      return errorResponse('forbidden', 'Cannot delete your own account', 403, requestId);
    }

    const target = await queryOne<{ role: string }>(env.DB, `SELECT role FROM users WHERE id = ?`, targetUserId);
    if (!target) return errorResponse('not_found', 'User not found', 404, requestId);
    const owned = await queryOne<{ count: number }>(env.DB, `SELECT COUNT(*) AS count FROM projects WHERE owner_user_id = ?`, targetUserId);
    let deletedProjects = owned?.count ?? 0;
    let removedMemberships = 0;
    let removedSessions = 0;

    try {
      const purge = await hardDeleteUserAndRelatedData(env.DB, targetUserId);
      deletedProjects = purge.deletedProjects;
      removedMemberships = purge.removedMemberships;
      removedSessions = purge.removedSessions;
    } catch (error) {
      return errorResponse(
        'delete_failed',
        `Delete failed: ${error instanceof Error ? error.message : String(error)}`,
        500,
        requestId,
      );
    }

    await invalidateUserSessionCache(env.DB, env.SESSIONS, targetUserId);

    await writeAuditEvent({
      db: env.DB,
      actorUserId: admin.id,
      entityType: 'user',
      entityId: targetUserId,
      action: 'admin_user_deleted',
      metadata: {
        by: admin.id,
        deletedProjects,
        removedMemberships,
        removedSessions,
      },
      ip,
    });

    return new Response(
      JSON.stringify({
        ok: true,
        deleted: {
          userId: targetUserId,
          deletedProjects,
          removedMemberships,
          removedSessions,
        },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }

  if (request.method !== 'PATCH') {
    return errorResponse('method_not_allowed', 'Use PATCH to update a user or DELETE to remove one', 405, requestId);
  }

  const targetUserId = resolveTargetUserId();
  if (!targetUserId) return errorResponse('not_found', 'User ID required', 400, requestId);

  // Prevent modifying superadmin via this route
  const target = await queryOne<{ role: string }>(env.DB, `SELECT role FROM users WHERE id = ?`, targetUserId);
  if (!target) return errorResponse('not_found', 'User not found', 404, requestId);
  if (target.role === 'superadmin' && targetUserId !== admin.id) {
    return errorResponse('forbidden', 'Cannot modify another superadmin', 403, requestId);
  }

  let body: {
    status?: string;
    role?: string;
    planTier?: string;
    accountType?: string;
    resetUsage?: boolean;
    bonusTokens?: number;
  };
  try {
    body = await request.json();
  } catch {
    return errorResponse('invalid_payload', 'Request body must be JSON', 400, requestId);
  }

  const updates: string[] = [];
  const values: (string | null)[] = [];

  if (body.role === 'user' || body.role === 'superadmin') {
    // Prevent self-demotion from superadmin via API.
    if (targetUserId === admin.id && body.role !== 'superadmin') {
      return errorResponse('forbidden', 'Cannot demote your own superadmin account', 403, requestId);
    }
    updates.push('role = ?');
    values.push(body.role);
  }

  if (body.status === 'active' || body.status === 'suspended') {
    updates.push('status = ?');
    values.push(body.status);
  }

  if (body.accountType === 'standard' || body.accountType === 'demo') {
    updates.push('account_type = ?');
    values.push(body.accountType);
  }

  const planTier = body.planTier;
  const shouldUpdatePlan = !!planTier;
  if (shouldUpdatePlan && !['free', 'pro', 'teams', 'enterprise', 'demo'].includes(planTier!)) {
    return errorResponse('invalid_payload', 'planTier must be one of free|pro|teams|enterprise|demo', 400, requestId);
  }

  const shouldResetUsage = body.resetUsage === true;
  const bonusTokens = typeof body.bonusTokens === 'number' ? Math.max(0, Math.trunc(body.bonusTokens)) : 0;

  if (updates.length === 0 && !shouldUpdatePlan && !shouldResetUsage && bonusTokens <= 0) {
    return errorResponse('no_changes', 'No valid fields to update', 400, requestId);
  }

  if (updates.length > 0) {
    updates.push(`updated_at = datetime('now')`);
    values.push(targetUserId);
    await execute(env.DB, `UPDATE users SET ${updates.join(', ')} WHERE id = ?`, ...values);
  }

  if (shouldUpdatePlan) {
    await execute(
      env.DB,
      `INSERT INTO subscriptions (user_id, tier, billing_cycle, status, monthly_token_quota, tokens_used, daily_limit, next_refill_at, created_at, updated_at)
       VALUES (?, ?, 'monthly', 'active', 1000000, 0, 300000, datetime('now', '+1 month'), datetime('now'), datetime('now'))
       ON CONFLICT(user_id) DO UPDATE SET tier = excluded.tier, updated_at = datetime('now')`,
      targetUserId,
      planTier!,
    );

    // Keep account_type aligned to demo plan unless explicitly overridden.
    if (!body.accountType) {
      const inferred = planTier === 'demo' ? 'demo' : 'standard';
      await execute(
        env.DB,
        `UPDATE users SET account_type = ?, updated_at = datetime('now') WHERE id = ?`,
        inferred,
        targetUserId,
      );
    }
  }

  let usageAfter: {
    usageMonth: string;
    aiTokensUsed: number;
    projectsCreated: number;
    deploymentsCreated: number;
    bonusAiTokens: number;
  } | null = null;

  if (shouldResetUsage || bonusTokens > 0) {
    const usageMonth = getCurrentUsageMonth();
    if (shouldResetUsage) {
      await resetMonthlyUsage(env.DB, targetUserId, usageMonth);
    }
    if (bonusTokens > 0) {
      await grantMonthlyBonusTokens(env.DB, targetUserId, bonusTokens, usageMonth);
    }

    const usage = await getMonthlyUsage(env.DB, targetUserId, usageMonth);
    usageAfter = {
      usageMonth,
      aiTokensUsed: usage.ai_tokens_used,
      projectsCreated: usage.projects_created,
      deploymentsCreated: usage.deployments_created,
      bonusAiTokens: usage.bonus_ai_tokens,
    };
  }

  const invalidatedSessions = await invalidateUserSessionCache(env.DB, env.SESSIONS, targetUserId);

  const readBack = await queryOne<{
    role: string;
    status: string;
    account_type: string;
    tier: string;
  }>(
    env.DB,
    `SELECT u.role, u.status, u.account_type, COALESCE(s.tier, 'free') AS tier
     FROM users u
     LEFT JOIN subscriptions s ON s.user_id = u.id
     WHERE u.id = ?`,
    targetUserId,
  );

  if (!readBack) {
    return errorResponse('not_found', 'User not found after update', 404, requestId);
  }

  await writeAuditEvent({
    db: env.DB, actorUserId: admin.id, entityType: 'user', entityId: targetUserId,
    action: 'admin_user_updated',
    metadata: {
      by: admin.id,
      requested: {
        status: body.status ?? null,
        role: body.role ?? null,
        planTier: planTier ?? null,
        accountType: body.accountType ?? null,
        resetUsage: shouldResetUsage,
        bonusTokens: bonusTokens > 0 ? bonusTokens : null,
      },
      applied: {
        status: readBack.status,
        role: readBack.role,
        planTier: readBack.tier,
        accountType: readBack.account_type,
      },
      invalidatedSessions,
      usageAfter,
    },
    ip,
  });

  return new Response(JSON.stringify({
    ok: true,
    user: {
      id: targetUserId,
      role: readBack.role,
      status: readBack.status,
      accountType: readBack.account_type,
      planTier: readBack.tier,
    },
    invalidatedSessions,
    usage: usageAfter,
  }), {
    status: 200, headers: { 'Content-Type': 'application/json' },
  });
}
