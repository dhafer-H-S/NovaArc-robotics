/**
 * app/lib/services/session.ts
 *
 * Session creation, refresh, and revocation helpers.
 * Called by the auth API routes.
 */

import { nanoid } from 'nanoid';
import { execute, queryOne, writeAuditEvent } from '~/lib/db/client';
import { buildSessionCookie, clearSessionCookie } from '~/lib/middleware/auth';

const SESSION_IDLE_HOURS = 12;
const SESSION_MAX_DAYS = 30;

export function sessionExpiresAt(idleOnly = true): Date {
  const hours = idleOnly ? SESSION_IDLE_HOURS : SESSION_MAX_DAYS * 24;
  const d = new Date();
  d.setHours(d.getHours() + hours);
  return d;
}

/** Create a new session row in D1 and a KV cache entry. */
export async function createSession(
  db: D1Database,
  kv: KVNamespace,
  userId: string,
  ip: string | null,
): Promise<{ sessionId: string; cookie: string; expiresAt: Date }> {
  const sessionId = nanoid(40);
  const expiresAt = sessionExpiresAt();
  const expiresAtStr = expiresAt.toISOString();

  await execute(
    db,
    `INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (?, ?, ?, datetime('now'))`,
    sessionId,
    userId,
    expiresAtStr,
  );

  // Write KV cache (userId only — full user fetched by auth middleware on first use)
  await kv.put(
    `session:${sessionId}`,
    JSON.stringify({ userId, expiresAt: expiresAtStr }),
    { expirationTtl: SESSION_IDLE_HOURS * 3600 },
  );

  await writeAuditEvent({
    db,
    actorUserId: userId,
    entityType: 'auth',
    entityId: sessionId,
    action: 'session_created',
    ip,
  });

  return {
    sessionId,
    cookie: buildSessionCookie(sessionId, expiresAt),
    expiresAt,
  };
}

/** Revoke a session from D1 and KV. */
export async function revokeSession(
  db: D1Database,
  kv: KVNamespace,
  sessionId: string,
  userId: string,
  ip: string | null,
): Promise<string> {
  await execute(db, `DELETE FROM sessions WHERE id = ? AND user_id = ?`, sessionId, userId);
  await kv.delete(`session:${sessionId}`);

  await writeAuditEvent({
    db,
    actorUserId: userId,
    entityType: 'auth',
    entityId: sessionId,
    action: 'session_revoked',
    ip,
  });

  return clearSessionCookie();
}

/** Rotate a session: revoke old, create new. */
export async function rotateSession(
  db: D1Database,
  kv: KVNamespace,
  oldSessionId: string,
  userId: string,
  ip: string | null,
): Promise<{ sessionId: string; cookie: string; expiresAt: Date }> {
  await execute(db, `DELETE FROM sessions WHERE id = ?`, oldSessionId);
  await kv.delete(`session:${oldSessionId}`);
  return createSession(db, kv, userId, ip);
}

/**
 * Clear KV session cache entries for all active sessions belonging to a user.
 * Sessions remain valid; this only forces fresh DB reads on subsequent requests
 * so role/plan/status changes propagate immediately.
 */
export async function invalidateUserSessionCache(
  db: D1Database,
  kv: KVNamespace,
  userId: string,
): Promise<number> {
  const sessions = await db
    .prepare(`SELECT id FROM sessions WHERE user_id = ? AND expires_at > datetime('now')`)
    .bind(userId)
    .all<{ id: string }>();

  const ids = sessions.results.map((s) => s.id);
  await Promise.allSettled(ids.map((id) => kv.delete(`session:${id}`)));
  return ids.length;
}

/** Ensure a personal workspace exists for the user (called after first login). */
export async function ensurePersonalWorkspace(db: D1Database, userId: string, name: string) {
  const existing = await queryOne<{ id: string }>(
    db,
    `SELECT id FROM workspaces WHERE owner_user_id = ? AND type = 'personal'`,
    userId,
  );
  if (existing) return existing.id;

  const { nanoid } = await import('nanoid');
  const wsId = `ws_${nanoid(16)}`;
  await execute(
    db,
    `INSERT INTO workspaces (id, type, name, owner_user_id, created_at, updated_at)
     VALUES (?, 'personal', ?, ?, datetime('now'), datetime('now'))`,
    wsId,
    name,
    userId,
  );
  await execute(
    db,
    `INSERT INTO workspace_members (workspace_id, user_id, role, created_at) VALUES (?, ?, 'owner', datetime('now'))`,
    wsId,
    userId,
  );
  await execute(
    db,
    `INSERT OR REPLACE INTO user_active_workspace (user_id, workspace_id, updated_at) VALUES (?, ?, datetime('now'))`,
    userId,
    wsId,
  );
  return wsId;
}

/** Upsert a subscription row with free defaults. */
export async function ensureSubscription(db: D1Database, userId: string) {
  await execute(
    db,
    `INSERT OR IGNORE INTO subscriptions
      (user_id, tier, billing_cycle, status, monthly_token_quota, tokens_used, daily_limit, next_refill_at, created_at, updated_at)
     VALUES (?, 'free', 'monthly', 'active', 1000000, 0, 300000,
             datetime('now', '+1 month'), datetime('now'), datetime('now'))`,
    userId,
  );
}

/** Upsert default user_settings. */
export async function ensureUserSettings(db: D1Database, userId: string) {
  await execute(
    db,
    `INSERT OR IGNORE INTO user_settings
      (user_id, general_json, add_ons_json, knowledge_text, knowledge_version, updated_at)
     VALUES (?, '{}', '{}', '', 0, datetime('now'))`,
    userId,
  );
}
