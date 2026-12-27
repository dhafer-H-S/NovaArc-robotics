/**
 * /admin/users — User management page
 * Features: search, activate/deactivate, create user, generate password-reset link
 */
import type { ActionFunctionArgs, LoaderFunctionArgs } from '@remix-run/cloudflare';
import { Form, useLoaderData, useActionData, useNavigation } from '@remix-run/react';
import { nanoid } from 'nanoid';
import { execute, newId, queryMany, queryOne } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';
import { requireAdmin } from '~/lib/middleware/requireAdmin';
import { getClientIp } from '~/lib/middleware/rateLimit';
import { getPlanLimits } from '~/lib/planLimits';
import { ensurePersonalWorkspace, ensureSubscription, ensureUserSettings, invalidateUserSessionCache } from '~/lib/services/session';
import { getCurrentUsageMonth, getMonthlyUsage, grantMonthlyBonusTokens, resetMonthlyUsage } from '~/lib/usage';
import { useState } from 'react';
import { writeAuditEvent } from '~/lib/db/client';
import { hardDeleteUserAndRelatedData } from '~/lib/admin/hardDeleteUser';

interface UserRow {
  id: string;
  email: string;
  display_name: string;
  role: string;
  status: string;
  account_type: string;
  tier: string;
  token_budget: number | null;
  ai_tokens_used: number;
  projects_created: number;
  deployments_created: number;
  bonus_ai_tokens: number;
  created_at: string;
}

interface ActionResult {
  ok: boolean;
  error?: string;
  resetLink?: string;
  intent?: string;
  readBack?: {
    userId: string;
    role: string;
    planTier: string;
    accountType: string;
    invalidatedSessions: number;
  };
  usage?: {
    usageMonth: string;
    aiTokensUsed: number;
    projectsCreated: number;
    deploymentsCreated: number;
    bonusAiTokens: number;
  };
  deleted?: {
    userId: string;
    deletedProjects: number;
    removedMemberships: number;
    removedSessions: number;
  };
}

// ── Loader ────────────────────────────────────────────────────────────────────

export async function loader({ request, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);
  const ip = getClientIp(request);

  let user;
  try {
    user = await requireAuth(request, env, requestId);
    await requireAdmin(user, env.DB, requestId, ip);
  } catch (r) {
    if (r instanceof Response) {
      return r.status === 401
        ? new Response(null, { status: 302, headers: { Location: '/login' } }) as any
        : (r as any);
    }
    throw r;
  }

  const url = new URL(request.url);
  const q = url.searchParams.get('q') ?? '';
  const usageMonth = getCurrentUsageMonth();

    const rows = await queryMany<UserRow>(
    env.DB,
    `SELECT u.id, u.email, u.display_name, u.role, u.status, u.account_type,
            COALESCE(s.tier, 'free') AS tier,
            s.token_budget,
            COALESCE(um.ai_tokens_used, 0) AS ai_tokens_used,
            COALESCE(um.projects_created, 0) AS projects_created,
            COALESCE(um.deployments_created, 0) AS deployments_created,
            COALESCE(um.bonus_ai_tokens, 0) AS bonus_ai_tokens,
            u.created_at
     FROM users u
     LEFT JOIN subscriptions s ON s.user_id = u.id
     LEFT JOIN user_usage_monthly um ON um.user_id = u.id AND um.usage_month = ?
     WHERE u.status != 'deleted'
       AND (? = '' OR u.email LIKE '%' || ? || '%' OR u.display_name LIKE '%' || ? || '%')
     ORDER BY u.created_at DESC
     LIMIT 200`,
    usageMonth, q, q, q,
  );

  return { users: rows, query: q, usageMonth, admin: { id: user.id, email: user.email } };
}

// ── Action ────────────────────────────────────────────────────────────────────

export async function action({ request, context }: ActionFunctionArgs): Promise<ActionResult | Response> {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);
  const ip = getClientIp(request);

  let admin;
  try {
    admin = await requireAuth(request, env, requestId);
    await requireAdmin(admin, env.DB, requestId, ip);
  } catch (r) {
    if (r instanceof Response) return r;
    throw r;
  }

  const formData = await request.formData();
  const intent = String(formData.get('intent') ?? '');

  // ── Change plan ───────────────────────────────────────────────────────────
  if (intent === 'change-plan') {
    const userId = String(formData.get('userId') ?? '');
    const plan = String(formData.get('plan') ?? '');
    const VALID_PLANS = ['free', 'core', 'pro', 'teams', 'enterprise', 'demo'];
    if (!userId || !VALID_PLANS.includes(plan)) return { ok: false, error: 'Invalid plan or user ID', intent };

    const nextAccountType = plan === 'demo' ? 'demo' : 'standard';

    // UPSERT: create the subscription row if missing (e.g. user was provisioned
    // via an external path that skipped ensureSubscription), then set the tier.
    await execute(
      env.DB,
      `INSERT INTO subscriptions (user_id, tier, billing_cycle, status, monthly_token_quota, tokens_used, daily_limit, next_refill_at, created_at, updated_at)
       VALUES (?, ?, 'monthly', 'active', 1000000, 0, 300000, datetime('now', '+1 month'), datetime('now'), datetime('now'))
       ON CONFLICT(user_id) DO UPDATE SET tier = excluded.tier, updated_at = datetime('now')`,
      userId, plan,
    );

    // Keep account_type aligned with plan semantics (demo plan => demo account).
    await execute(
      env.DB,
      `UPDATE users SET account_type = ?, updated_at = datetime('now') WHERE id = ?`,
      nextAccountType,
      userId,
    );

    const invalidatedSessions = await invalidateUserSessionCache(env.DB, env.SESSIONS, userId);

    const readBack = await queryOne<{
      role: string;
      account_type: string;
      tier: string;
    }>(
      env.DB,
      `SELECT u.role, u.account_type, COALESCE(s.tier, 'free') AS tier
       FROM users u
       LEFT JOIN subscriptions s ON s.user_id = u.id
       WHERE u.id = ?`,
      userId,
    );

    if (!readBack || readBack.tier !== plan || readBack.account_type !== nextAccountType) {
      return { ok: false, error: 'Plan update did not persist. Please retry.', intent };
    }

    return {
      ok: true,
      intent,
      readBack: {
        userId,
        role: readBack.role,
        planTier: readBack.tier,
        accountType: readBack.account_type,
        invalidatedSessions,
      },
    };
  }

  // ── Change role ───────────────────────────────────────────────────────────
  if (intent === 'change-role') {
    const userId = String(formData.get('userId') ?? '');
    const role = String(formData.get('role') ?? '');
    const VALID_ROLES = ['user', 'superadmin'];
    if (!userId || !VALID_ROLES.includes(role)) return { ok: false, error: 'Invalid role or user ID', intent };
    // Prevent removing own superadmin status
    if (userId === String(admin.id) && role !== 'superadmin') {
      return { ok: false, error: 'Cannot demote your own superadmin account', intent };
    }
    await execute(
      env.DB,
      `UPDATE users SET role = ?, updated_at = datetime('now') WHERE id = ?`,
      role, userId,
    );

    const invalidatedSessions = await invalidateUserSessionCache(env.DB, env.SESSIONS, userId);

    const readBack = await queryOne<{
      role: string;
      account_type: string;
      tier: string;
    }>(
      env.DB,
      `SELECT u.role, u.account_type, COALESCE(s.tier, 'free') AS tier
       FROM users u
       LEFT JOIN subscriptions s ON s.user_id = u.id
       WHERE u.id = ?`,
      userId,
    );

    if (!readBack || readBack.role !== role) {
      return { ok: false, error: 'Role update did not persist. Please retry.', intent };
    }

    return {
      ok: true,
      intent,
      readBack: {
        userId,
        role: readBack.role,
        planTier: readBack.tier,
        accountType: readBack.account_type,
        invalidatedSessions,
      },
    };
  }

  // ── Activate ──────────────────────────────────────────────────────────────
  if (intent === 'activate' || intent === 'deactivate') {
    const userId = String(formData.get('userId') ?? '');
    if (!userId) return { ok: false, error: 'Missing user ID', intent };
    const newStatus = intent === 'activate' ? 'active' : 'suspended';
    await execute(env.DB, `UPDATE users SET status = ?, updated_at = datetime('now') WHERE id = ?`, newStatus, userId);
    await invalidateUserSessionCache(env.DB, env.SESSIONS, userId);
    return { ok: true, intent };
  }

  // ── Delete user + owned projects (soft-delete) ──────────────────────────
  if (intent === 'delete-user') {
    const userId = String(formData.get('userId') ?? '');
    if (!userId) return { ok: false, error: 'Missing user ID', intent };

    if (userId === String(admin.id)) {
      return { ok: false, error: 'You cannot delete your own account', intent };
    }

    const target = await queryOne<{ role: string }>(env.DB, `SELECT role FROM users WHERE id = ?`, userId);
    if (!target) {
      return { ok: false, error: 'User not found', intent };
    }

    if (target.role === 'superadmin') {
      return { ok: false, error: 'You cannot delete another superadmin', intent };
    }

    const owned = await queryOne<{ count: number }>(env.DB, `SELECT COUNT(*) AS count FROM projects WHERE owner_user_id = ?`, userId);
    let deletedProjects = owned?.count ?? 0;
    let removedMemberships = 0;
    let removedSessions = 0;
    try {
      await writeAuditEvent({
        db: env.DB,
        actorUserId: admin.id,
        entityType: 'user',
        entityId: userId,
        action: 'admin_delete_user_attempt',
        metadata: { ownedProjects: owned?.count ?? 0 },
        ip,
      });

      const purge = await hardDeleteUserAndRelatedData(env.DB, userId);
      deletedProjects = purge.deletedProjects;
      removedMemberships = purge.removedMemberships;
      removedSessions = purge.removedSessions;
    } catch (error) {
      return {
        ok: false,
        error: `Delete failed: ${error instanceof Error ? error.message : String(error)}`,
        intent,
      };
    }

    await invalidateUserSessionCache(env.DB, env.SESSIONS, userId);

    await writeAuditEvent({
      db: env.DB,
      actorUserId: admin.id,
      entityType: 'user',
      entityId: userId,
      action: 'admin_delete_user_success',
      metadata: { deletedProjects, removedMemberships, removedSessions },
      ip,
    }).catch(() => undefined);

    return {
      ok: true,
      intent,
      deleted: {
        userId,
        deletedProjects,
        removedMemberships,
        removedSessions,
      },
    };
  }

  // ── Reset usage (current month) ─────────────────────────────────────────
  if (intent === 'usage-reset') {
    const userId = String(formData.get('userId') ?? '');
    if (!userId) return { ok: false, error: 'Missing user ID', intent };

    const usageMonth = getCurrentUsageMonth();
    await resetMonthlyUsage(env.DB, userId, usageMonth);
    const usage = await getMonthlyUsage(env.DB, userId, usageMonth);

    return {
      ok: true,
      intent,
      usage: {
        usageMonth,
        aiTokensUsed: usage.ai_tokens_used,
        projectsCreated: usage.projects_created,
        deploymentsCreated: usage.deployments_created,
        bonusAiTokens: usage.bonus_ai_tokens,
      },
    };
  }

  // ── Grant bonus tokens (current month) ──────────────────────────────────
  if (intent === 'grant-bonus') {
    const userId = String(formData.get('userId') ?? '');
    const bonusRaw = Number(formData.get('bonusTokens') ?? 0);
    const bonusTokens = Math.max(0, Math.trunc(bonusRaw));

    if (!userId) return { ok: false, error: 'Missing user ID', intent };
    if (!Number.isFinite(bonusTokens) || bonusTokens <= 0) {
      return { ok: false, error: 'Bonus tokens must be a positive integer', intent };
    }

    const usageMonth = getCurrentUsageMonth();
    await grantMonthlyBonusTokens(env.DB, userId, bonusTokens, usageMonth);
    const usage = await getMonthlyUsage(env.DB, userId, usageMonth);

    return {
      ok: true,
      intent,
      usage: {
        usageMonth,
        aiTokensUsed: usage.ai_tokens_used,
        projectsCreated: usage.projects_created,
        deploymentsCreated: usage.deployments_created,
        bonusAiTokens: usage.bonus_ai_tokens,
      },
    };
  }

  // ── Generate password reset link ─────────────────────────────────────────
  if (intent === 'reset-link') {
    const userId = String(formData.get('userId') ?? '');
    if (!userId) return { ok: false, error: 'Missing user ID', intent };
    const token = nanoid(32);
    await env.SESSIONS.put(`pwd_reset:${token}`, JSON.stringify({ userId }), { expirationTtl: 3600 });
    const url = new URL(request.url);
    const resetLink = `${url.origin}/reset-password?token=${token}`;
    return { ok: true, intent, resetLink };
  }

  // ── Create user ───────────────────────────────────────────────────────────
  if (intent === 'create') {
    const email = String(formData.get('email') ?? '').trim().toLowerCase();
    const displayName = String(formData.get('display_name') ?? '').trim();
    const password = String(formData.get('password') ?? '');
    const role = String(formData.get('role') ?? 'user');
    const plan = String(formData.get('plan') ?? 'free');
    const status = String(formData.get('status') ?? 'active');

    if (!email || !email.includes('@')) return { ok: false, error: 'Valid email required', intent };
    if (!displayName) return { ok: false, error: 'Display name required', intent };
    if (password && password.length < 8) return { ok: false, error: 'Password must be at least 8 characters', intent };

    const existing = await queryOne<{ id: string }>(env.DB, `SELECT id FROM users WHERE email = ?`, email);
    if (existing) return { ok: false, error: 'Email already registered', intent };

    let passwordHash: string | null = null;
    if (password) {
      try {
        const bcrypt = await import('bcryptjs');
        passwordHash = await bcrypt.hash(password, 10);
      } catch {
        return { ok: false, error: 'Password hashing failed', intent };
      }
    }

    const userId = newId('usr');
    const now = new Date().toISOString().replace('T', ' ').slice(0, 19);

    await execute(
      env.DB,
      `INSERT INTO users (id, email, username, display_name, role, status, account_type, password_hash, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'standard', ?, ?, ?)`,
      userId, email, email.split('@')[0].slice(0, 30), displayName, role, status,
      passwordHash, now, now,
    );

    await ensurePersonalWorkspace(env.DB, userId, displayName || email);
    await ensureSubscription(env.DB, userId);
    await ensureUserSettings(env.DB, userId);

    // Set plan tier if not free
    if (plan !== 'free') {
      await execute(env.DB, `UPDATE subscriptions SET tier = ? WHERE user_id = ?`, plan, userId);
    }

    return { ok: true, intent };
  }

  return { ok: false, error: 'Unknown intent', intent };
}

// ── Component ─────────────────────────────────────────────────────────────────

export default function AdminUsersPage() {
  const { users, query, usageMonth, admin } = useLoaderData<typeof loader>();
  const actionData = useActionData<ActionResult>();
  const navigation = useNavigation();
  const [showCreate, setShowCreate] = useState(false);
  const [resetLink, setResetLink] = useState<string | null>(null);
  const isSubmitting = navigation.state === 'submitting';

  // Show reset link from action data
  const displayResetLink = actionData?.resetLink ?? resetLink;

  return (
    <div className="min-h-screen bg-novaArc-elements-background-depth-1 text-novaArc-elements-textPrimary">
      <header className="border-b border-novaArc-elements-borderColor px-6 py-4 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <a href="/admin" className="text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary text-sm">← Admin</a>
          <span className="text-lg font-bold">Users</span>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-sm text-novaArc-elements-textSecondary">{admin.email}</span>
          <button
            onClick={() => setShowCreate((v) => !v)}
            className="bg-accent text-white text-sm px-3 py-1.5 rounded-lg hover:bg-accent/90 transition-colors"
          >
            + Create user
          </button>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-6 py-8">

        {/* Action feedback */}
        {actionData && !actionData.ok && (
          <div className="mb-4 bg-red-500/10 border border-red-500/30 text-red-400 text-sm rounded-lg px-4 py-3">
            {actionData.error}
          </div>
        )}
        {actionData?.ok && actionData.intent === 'create' && (
          <div className="mb-4 bg-green-500/10 border border-green-500/30 text-green-400 text-sm rounded-lg px-4 py-3">
            User created successfully.
          </div>
        )}
        {actionData?.ok && actionData.intent === 'change-plan' && (
          <div className="mb-4 bg-green-500/10 border border-green-500/30 text-green-400 text-sm rounded-lg px-4 py-3">
            Plan updated successfully.
            {actionData.readBack && ` Confirmed: role=${actionData.readBack.role}, plan=${actionData.readBack.planTier}, accountType=${actionData.readBack.accountType}. Sessions refreshed: ${actionData.readBack.invalidatedSessions}.`}
          </div>
        )}
        {actionData?.ok && actionData.intent === 'change-role' && (
          <div className="mb-4 bg-green-500/10 border border-green-500/30 text-green-400 text-sm rounded-lg px-4 py-3">
            Role updated successfully.
            {actionData.readBack && ` Confirmed: role=${actionData.readBack.role}, plan=${actionData.readBack.planTier}, accountType=${actionData.readBack.accountType}. Sessions refreshed: ${actionData.readBack.invalidatedSessions}.`}
          </div>
        )}
        {actionData?.ok && actionData.intent === 'usage-reset' && actionData.usage && (
          <div className="mb-4 bg-green-500/10 border border-green-500/30 text-green-400 text-sm rounded-lg px-4 py-3">
            Usage reset for {actionData.usage.usageMonth}. Tokens={actionData.usage.aiTokensUsed}, Projects={actionData.usage.projectsCreated}, Deployments={actionData.usage.deploymentsCreated}.
          </div>
        )}
        {actionData?.ok && actionData.intent === 'grant-bonus' && actionData.usage && (
          <div className="mb-4 bg-green-500/10 border border-green-500/30 text-green-400 text-sm rounded-lg px-4 py-3">
            Bonus tokens granted. Current monthly bonus pool: {actionData.usage.bonusAiTokens.toLocaleString()}.
          </div>
        )}
        {actionData?.ok && actionData.intent === 'delete-user' && actionData.deleted && (
          <div className="mb-4 bg-green-500/10 border border-green-500/30 text-green-400 text-sm rounded-lg px-4 py-3">
            User deleted successfully. Projects deleted: {actionData.deleted.deletedProjects}. Removed memberships: {actionData.deleted.removedMemberships}. Sessions removed: {actionData.deleted.removedSessions}.
          </div>
        )}

        {/* Reset link display */}
        {displayResetLink && (
          <div className="mb-4 bg-yellow-500/10 border border-yellow-500/30 rounded-lg px-4 py-3">
            <p className="text-yellow-400 text-sm font-medium mb-1">Password reset link (valid 1 hour):</p>
            <p className="text-xs font-mono break-all text-novaArc-elements-textPrimary">{displayResetLink}</p>
            <p className="text-xs text-novaArc-elements-textSecondary mt-1">Copy and send this link to the user.</p>
          </div>
        )}

        {/* Create user form */}
        {showCreate && (
          <div className="mb-6 bg-novaArc-elements-background-depth-2 border border-novaArc-elements-borderColor rounded-lg p-5">
            <h2 className="font-semibold text-sm mb-4">Create new user</h2>
            <Form method="post" className="grid grid-cols-2 gap-4">
              <input type="hidden" name="intent" value="create" />
              <div>
                <label className="block text-xs text-novaArc-elements-textSecondary mb-1">Email *</label>
                <input name="email" type="email" required placeholder="user@example.com"
                  className="w-full bg-novaArc-elements-background-depth-1 border border-novaArc-elements-borderColor rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-accent" />
              </div>
              <div>
                <label className="block text-xs text-novaArc-elements-textSecondary mb-1">Display name *</label>
                <input name="display_name" type="text" required placeholder="John Doe"
                  className="w-full bg-novaArc-elements-background-depth-1 border border-novaArc-elements-borderColor rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-accent" />
              </div>
              <div>
                <label className="block text-xs text-novaArc-elements-textSecondary mb-1">Password (optional)</label>
                <input name="password" type="password" placeholder="Min. 8 chars"
                  className="w-full bg-novaArc-elements-background-depth-1 border border-novaArc-elements-borderColor rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-accent" />
              </div>
              <div>
                <label className="block text-xs text-novaArc-elements-textSecondary mb-1">Role</label>
                <select name="role"
                  className="w-full bg-novaArc-elements-background-depth-1 border border-novaArc-elements-borderColor rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-accent">
                  <option value="user">User</option>
                  <option value="superadmin">Superadmin</option>
                </select>
              </div>
              <div>
                <label className="block text-xs text-novaArc-elements-textSecondary mb-1">Plan</label>
                <select name="plan"
                  className="w-full bg-novaArc-elements-background-depth-1 border border-novaArc-elements-borderColor rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-accent">
                  <option value="free">Starter</option>
                  <option value="core">Core</option>
                  <option value="pro">Pro</option>
                  <option value="enterprise">Enterprise</option>
                  <option value="teams">Teams (legacy)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs text-novaArc-elements-textSecondary mb-1">Status</label>
                <select name="status"
                  className="w-full bg-novaArc-elements-background-depth-1 border border-novaArc-elements-borderColor rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-accent">
                  <option value="active">Active</option>
                  <option value="pending">Pending (needs activation)</option>
                  <option value="suspended">Suspended</option>
                </select>
              </div>
              <div className="col-span-2 flex gap-3 justify-end">
                <button type="button" onClick={() => setShowCreate(false)}
                  className="text-sm text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary">
                  Cancel
                </button>
                <button type="submit" disabled={isSubmitting}
                  className="bg-accent text-white text-sm px-4 py-2 rounded-lg hover:bg-accent/90 transition-colors disabled:opacity-50">
                  {isSubmitting ? 'Creating…' : 'Create user'}
                </button>
              </div>
            </Form>
          </div>
        )}

        {/* Search */}
        <Form method="get" className="mb-6">
          <input
            type="search"
            name="q"
            defaultValue={query}
            placeholder="Search by email or name…"
            className="w-full max-w-sm bg-novaArc-elements-background-depth-2 border border-novaArc-elements-borderColor rounded-lg px-4 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-accent"
          />
        </Form>

        <p className="mb-3 text-xs text-novaArc-elements-textSecondary">Tracking usage month: {usageMonth}</p>

        {/* Table */}
        <div className="bg-novaArc-elements-background-depth-2 rounded-lg overflow-hidden border border-novaArc-elements-borderColor">
          <div className="overflow-x-auto">
          <table className="min-w-[1720px] w-full text-sm">
            <thead>
              <tr className="border-b border-novaArc-elements-borderColor text-novaArc-elements-textSecondary">
                <th className="px-4 py-3 text-left font-medium">Email</th>
                <th className="px-4 py-3 text-left font-medium">Name</th>
                <th className="px-4 py-3 text-left font-medium">Role</th>
                <th className="px-4 py-3 text-left font-medium">Plan</th>
                <th className="px-4 py-3 text-left font-medium min-w-[260px]">Token usage</th>
                <th className="px-4 py-3 text-left font-medium">Projects</th>
                <th className="px-4 py-3 text-left font-medium">Deployments</th>
                <th className="px-4 py-3 text-left font-medium">Bonus tokens</th>
                <th className="px-4 py-3 text-left font-medium">Status</th>
                <th className="px-4 py-3 text-left font-medium">Created</th>
                <th className="px-4 py-3 text-left font-medium min-w-[560px]">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-novaArc-elements-borderColor/50">
              {users.length === 0 && (
                <tr>
                  <td colSpan={11} className="px-4 py-8 text-center text-novaArc-elements-textSecondary">
                    No users found.
                  </td>
                </tr>
              )}
              {users.map((u: UserRow) => {
                const limits = getPlanLimits(u.tier);
                const baseTokenQuota = u.token_budget ?? limits.aiTokensPerMonth;
                const effectiveTokenQuota = baseTokenQuota === null ? null : Math.max(0, baseTokenQuota + u.bonus_ai_tokens);
                const tokenUsagePct =
                  effectiveTokenQuota === null || effectiveTokenQuota === 0
                    ? null
                    : Math.min(100, Math.round((u.ai_tokens_used / effectiveTokenQuota) * 100));
                const tokenBarWidth = tokenUsagePct === null ? 28 : tokenUsagePct;
                const tokenBarColor =
                  tokenUsagePct !== null && tokenUsagePct >= 100
                    ? 'bg-red-500'
                    : tokenUsagePct !== null && tokenUsagePct >= 80
                      ? 'bg-yellow-500'
                      : 'bg-accent';
                const tokensRemaining =
                  effectiveTokenQuota === null ? null : Math.max(0, effectiveTokenQuota - u.ai_tokens_used);

                return (
                <tr key={u.id} className="hover:bg-novaArc-elements-background-depth-3 transition-colors align-top">
                  <td className="px-4 py-3 font-mono text-xs">{u.email}</td>
                  <td className="px-4 py-3">{u.display_name}</td>
                  <td className="px-4 py-3">
                    <Form method="post" className="flex items-center gap-1.5">
                      <input type="hidden" name="intent" value="change-role" />
                      <input type="hidden" name="userId" value={u.id} />
                      <select
                        name="role"
                        defaultValue={u.role}
                        className="bg-novaArc-elements-background-depth-3 border border-novaArc-elements-borderColor rounded px-2 py-0.5 text-xs focus:outline-none focus:ring-1 focus:ring-accent"
                      >
                        <option value="user">user</option>
                        <option value="superadmin">superadmin</option>
                      </select>
                      <button type="submit" disabled={isSubmitting}
                        className="text-xs px-1.5 py-0.5 rounded bg-purple-500/20 text-purple-400 hover:bg-purple-500/30 transition-colors disabled:opacity-50">
                        Set
                      </button>
                    </Form>
                  </td>
                  <td className="px-4 py-3">
                    <Form method="post" className="flex items-center gap-1.5">
                      <input type="hidden" name="intent" value="change-plan" />
                      <input type="hidden" name="userId" value={u.id} />
                      <select
                        name="plan"
                        defaultValue={u.tier}
                        className="bg-novaArc-elements-background-depth-3 border border-novaArc-elements-borderColor rounded px-2 py-0.5 text-xs focus:outline-none focus:ring-1 focus:ring-accent"
                      >
                        <option value="free">free</option>
                        <option value="pro">pro</option>
                        <option value="teams">teams</option>
                        <option value="enterprise">enterprise</option>
                        <option value="demo">demo</option>
                      </select>
                      <button type="submit" disabled={isSubmitting}
                        className="text-xs px-1.5 py-0.5 rounded bg-blue-500/20 text-blue-400 hover:bg-blue-500/30 transition-colors disabled:opacity-50">
                        Set
                      </button>
                    </Form>
                  </td>
                  <td className="px-4 py-3 min-w-[260px]">
                    <div className="flex items-center justify-between text-xs text-novaArc-elements-textSecondary">
                      <span>{u.ai_tokens_used.toLocaleString()} used</span>
                      <span>{effectiveTokenQuota === null ? '∞ limit' : `${effectiveTokenQuota.toLocaleString()} limit`}</span>
                    </div>
                    <div className="mt-1 h-1.5 rounded-full bg-novaArc-elements-background-depth-1 overflow-hidden">
                      <div className={`h-full ${tokenBarColor}`} style={{ width: `${tokenBarWidth}%` }} />
                    </div>
                    <p className="mt-1 text-[11px] text-novaArc-elements-textSecondary">
                      {tokensRemaining === null ? 'Unlimited remaining' : `${tokensRemaining.toLocaleString()} remaining`}
                    </p>
                  </td>
                  <td className="px-4 py-3 text-xs">
                    <span className="font-medium text-novaArc-elements-textPrimary">{u.projects_created.toLocaleString()}</span>
                    <span className="text-novaArc-elements-textSecondary"> / {limits.projects === null ? '∞' : limits.projects.toLocaleString()}</span>
                  </td>
                  <td className="px-4 py-3 text-xs">
                    <span className="font-medium text-novaArc-elements-textPrimary">{u.deployments_created.toLocaleString()}</span>
                    <span className="text-novaArc-elements-textSecondary"> / {limits.deploymentsPerMonth === null ? '∞' : limits.deploymentsPerMonth.toLocaleString()}</span>
                  </td>
                  <td className="px-4 py-3 text-xs font-medium text-emerald-300">{u.bonus_ai_tokens.toLocaleString()}</td>
                  <td className="px-4 py-3">
                    <span className={`px-2 py-0.5 rounded-full text-xs ${
                      u.status === 'active' ? 'bg-green-500/20 text-green-400' :
                      u.status === 'pending' ? 'bg-yellow-500/20 text-yellow-400' :
                      'bg-red-500/20 text-red-400'
                    }`}>
                      {u.status}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-novaArc-elements-textSecondary text-xs">
                    {new Date(u.created_at).toLocaleDateString()}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2 whitespace-nowrap">
                      {/* View as user (impersonate) */}
                      <Form method="post" action="/api/admin/impersonate" reloadDocument>
                        <input type="hidden" name="userId" value={u.id} />
                        <button
                          type="submit"
                          disabled={isSubmitting || u.id === admin.id}
                          className="text-xs px-2 py-1 rounded bg-indigo-500/20 text-indigo-300 hover:bg-indigo-500/30 transition-colors disabled:opacity-50"
                          title={u.id === admin.id ? 'You cannot view as yourself' : `Open the app as ${u.email}`}
                        >
                          View as
                        </button>
                      </Form>
                      {/* Activate / Deactivate */}
                      {u.status !== 'active' ? (
                        <Form method="post">
                          <input type="hidden" name="intent" value="activate" />
                          <input type="hidden" name="userId" value={u.id} />
                          <button type="submit" disabled={isSubmitting}
                            className="text-xs px-2 py-1 rounded bg-green-500/20 text-green-400 hover:bg-green-500/30 transition-colors disabled:opacity-50">
                            Activate
                          </button>
                        </Form>
                      ) : (
                        <Form method="post">
                          <input type="hidden" name="intent" value="deactivate" />
                          <input type="hidden" name="userId" value={u.id} />
                          <button type="submit" disabled={isSubmitting}
                            className="text-xs px-2 py-1 rounded bg-red-500/20 text-red-400 hover:bg-red-500/30 transition-colors disabled:opacity-50">
                            Deactivate
                          </button>
                        </Form>
                      )}
                      {/* Reset password link */}
                      <Form method="post">
                        <input type="hidden" name="intent" value="reset-link" />
                        <input type="hidden" name="userId" value={u.id} />
                        <button type="submit" disabled={isSubmitting}
                          className="text-xs px-2 py-1 rounded bg-novaArc-elements-background-depth-3 text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary transition-colors disabled:opacity-50">
                          Reset pwd
                        </button>
                      </Form>

                      <Form method="post">
                        <input type="hidden" name="intent" value="usage-reset" />
                        <input type="hidden" name="userId" value={u.id} />
                        <button
                          type="submit"
                          disabled={isSubmitting}
                          className="text-xs px-2 py-1 rounded bg-amber-500/20 text-amber-300 hover:bg-amber-500/30 transition-colors disabled:opacity-50"
                        >
                          Reset usage
                        </button>
                      </Form>

                      <Form method="post" className="flex items-center gap-1">
                        <input type="hidden" name="intent" value="grant-bonus" />
                        <input type="hidden" name="userId" value={u.id} />
                        <input
                          name="bonusTokens"
                          type="number"
                          min={1}
                          step={1000}
                          defaultValue={100000}
                          className="w-24 bg-novaArc-elements-background-depth-1 border border-novaArc-elements-borderColor rounded px-1 py-0.5 text-xs"
                        />
                        <button
                          type="submit"
                          disabled={isSubmitting}
                          className="text-xs px-2 py-1 rounded bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30 transition-colors disabled:opacity-50"
                        >
                          Bonus
                        </button>
                      </Form>

                      <Form
                        method="post"
                        onSubmit={(event) => {
                          if (!confirm(`Delete ${u.email}? This will also delete all projects owned by this user.`)) {
                            event.preventDefault();
                          }
                        }}
                      >
                        <input type="hidden" name="intent" value="delete-user" />
                        <input type="hidden" name="userId" value={u.id} />
                        <button
                          type="submit"
                          disabled={isSubmitting || u.id === admin.id}
                          className="text-xs px-2 py-1 rounded bg-red-600/25 text-red-300 hover:bg-red-600/35 transition-colors disabled:opacity-50"
                          title={u.id === admin.id ? 'You cannot delete your own account' : 'Delete user and owned projects'}
                        >
                          Delete user
                        </button>
                      </Form>
                    </div>
                  </td>
                </tr>
                );
              })}
            </tbody>
          </table>
          </div>
        </div>
        <p className="mt-3 text-xs text-novaArc-elements-textSecondary">{users.length} user{users.length !== 1 ? 's' : ''} shown</p>
      </main>
    </div>
  );
}
