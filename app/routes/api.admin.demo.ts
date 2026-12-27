/**
 * Admin — Demo account management
 *
 * GET    /api/v1/admin/demo           — list all demo accounts
 * POST   /api/v1/admin/demo           — create demo account
 * PATCH  /api/v1/admin/demo/:id       — update demo account (extend, change budget)
 * DELETE /api/v1/admin/demo/:id       — deactivate demo account
 */
import type { ActionFunctionArgs, LoaderFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { queryMany, queryOne, execute, errorResponse, newId, writeAuditEvent } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';
import { requireAdmin } from '~/lib/middleware/requireAdmin';
import { getClientIp } from '~/lib/middleware/rateLimit';
import { ensurePersonalWorkspace, ensureUserSettings, invalidateUserSessionCache } from '~/lib/services/session';

interface DemoRow {
  id: string;
  email: string;
  display_name: string;
  status: string;
  created_at: string;
  token_budget: number | null;
  tokens_used: number;
  expires_at: string | null;
  plan_label: string | null;
}

export async function loader({ request, context }: LoaderFunctionArgs) {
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
  const limit = Math.min(parseInt(url.searchParams.get('limit') ?? '50', 10), 200);
  const cursor = url.searchParams.get('cursor');
  const decodedCursor = cursor ? atob(cursor) : null;

  const rows = await queryMany<DemoRow>(
    env.DB,
    `SELECT u.id, u.email, u.display_name, u.status, u.created_at,
            s.token_budget, s.tokens_used, s.expires_at, s.plan_label
     FROM users u
     LEFT JOIN subscriptions s ON s.user_id = u.id
     WHERE u.account_type = 'demo' AND (? IS NULL OR u.id < ?)
     ORDER BY u.created_at DESC LIMIT ?`,
    decodedCursor, decodedCursor, limit + 1,
  );

  const hasMore = rows.length > limit;
  if (hasMore) rows.pop();
  const nextCursor = hasMore && rows.length > 0 ? btoa(rows[rows.length - 1].id) : null;

  return new Response(
    JSON.stringify({
      items: rows.map((r) => ({
        id: r.id, email: r.email, displayName: r.display_name, status: r.status,
        tokenBudget: r.token_budget, tokensUsed: r.tokens_used,
        expiresAt: r.expires_at, planLabel: r.plan_label, createdAt: r.created_at,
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

  const method = request.method.toUpperCase();
  const targetId = params.id;

  // ── CREATE ────────────────────────────────────────────────────────────────
  if (method === 'POST') {
    let body: {
      email?: string;
      displayName?: string;
      tokenBudget?: number;
      expiresInDays?: number;
      planLabel?: string;
      password?: string;
    };
    try {
      body = await request.json();
    } catch {
      return errorResponse('invalid_payload', 'Request body must be JSON', 400, requestId);
    }

    if (!body.email) return errorResponse('validation_error', 'email is required', 400, requestId);
    if (!body.tokenBudget || body.tokenBudget < 1) {
      return errorResponse('validation_error', 'tokenBudget must be a positive integer', 400, requestId);
    }

    // Check email uniqueness
    const existing = await queryOne<{ id: string }>(env.DB, `SELECT id FROM users WHERE email = ?`, body.email);
    if (existing) return errorResponse('conflict', 'Email already in use', 409, requestId);

    const demoId = newId('usr');
    const expiresInDays = body.expiresInDays ?? 30;
    const expiresAt = new Date(Date.now() + expiresInDays * 24 * 60 * 60 * 1000).toISOString();
    const displayName = body.displayName ?? `Demo ${demoId.slice(-6)}`;

    // Hash password if provided, otherwise generate a random one
    let passwordHash: string | null = null;
    if (body.password) {
      const bcrypt = await import('bcryptjs');
      passwordHash = await bcrypt.hash(body.password, 12);
    }

    await execute(
      env.DB,
      `INSERT INTO users (id, email, display_name, role, status, account_type, password_hash, created_at, updated_at)
       VALUES (?, ?, ?, 'user', 'active', 'demo', ?, datetime('now'), datetime('now'))`,
      demoId, body.email, displayName, passwordHash,
    );

    await execute(
      env.DB,
      `INSERT INTO subscriptions (user_id, tier, billing_cycle, status, monthly_token_quota, tokens_used,
        daily_limit, token_budget, expires_at, plan_label, next_refill_at, created_at, updated_at)
       VALUES (?, 'demo', 'none', 'active', 0, 0, ?, ?, ?, ?, datetime('now'), datetime('now'), datetime('now'))`,
      demoId,
      Math.min(body.tokenBudget, 100_000), // daily_limit = budget cap
      body.tokenBudget,
      expiresAt,
      body.planLabel ?? 'Demo',
      expiresAt, // next_refill_at = never (same as expires)
    );

    await ensurePersonalWorkspace(env.DB, demoId, displayName);
    await ensureUserSettings(env.DB, demoId);

    await writeAuditEvent({
      db: env.DB, actorUserId: admin.id, entityType: 'user', entityId: demoId,
      action: 'demo_account_created', metadata: { email: body.email, tokenBudget: body.tokenBudget, expiresInDays }, ip,
    });

    return new Response(JSON.stringify({ id: demoId, expiresAt }), {
      status: 201, headers: { 'Content-Type': 'application/json' },
    });
  }

  // ── UPDATE ────────────────────────────────────────────────────────────────
  if (method === 'PATCH' && targetId) {
    let body: { tokenBudget?: number; expiresInDays?: number; planLabel?: string; status?: string };
    try {
      body = await request.json();
    } catch {
      return errorResponse('invalid_payload', 'Request body must be JSON', 400, requestId);
    }

    const subUpdates: string[] = [];
    const subValues: (string | number | null)[] = [];

    if (typeof body.tokenBudget === 'number' && body.tokenBudget > 0) {
      subUpdates.push('token_budget = ?');
      subValues.push(body.tokenBudget);
    }
    if (typeof body.expiresInDays === 'number' && body.expiresInDays > 0) {
      const newExpiry = new Date(Date.now() + body.expiresInDays * 24 * 60 * 60 * 1000).toISOString();
      subUpdates.push('expires_at = ?', 'next_refill_at = ?');
      subValues.push(newExpiry, newExpiry);
    }
    if (body.planLabel) { subUpdates.push('plan_label = ?'); subValues.push(body.planLabel); }

    if (subUpdates.length > 0) {
      subUpdates.push(`updated_at = datetime('now')`);
      subValues.push(targetId);
      await execute(env.DB, `UPDATE subscriptions SET ${subUpdates.join(', ')} WHERE user_id = ?`, ...subValues);
    }

    if (body.status === 'active' || body.status === 'suspended') {
      await execute(
        env.DB,
        `UPDATE users SET status = ?, updated_at = datetime('now') WHERE id = ? AND account_type = 'demo'`,
        body.status, targetId,
      );
      await invalidateUserSessionCache(env.DB, env.SESSIONS, targetId);
    }

    await writeAuditEvent({
      db: env.DB, actorUserId: admin.id, entityType: 'user', entityId: targetId,
      action: 'demo_account_updated', ip,
    });

    return new Response(JSON.stringify({ ok: true }), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    });
  }

  // ── DEACTIVATE ────────────────────────────────────────────────────────────
  if (method === 'DELETE' && targetId) {
    await execute(
      env.DB,
      `UPDATE users SET status = 'suspended', updated_at = datetime('now') WHERE id = ? AND account_type = 'demo'`,
      targetId,
    );
    await invalidateUserSessionCache(env.DB, env.SESSIONS, targetId);
    await writeAuditEvent({
      db: env.DB, actorUserId: admin.id, entityType: 'user', entityId: targetId,
      action: 'demo_account_deactivated', ip,
    });
    return new Response(JSON.stringify({ ok: true }), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    });
  }

  return errorResponse('method_not_allowed', 'Unsupported method', 405, requestId);
}
