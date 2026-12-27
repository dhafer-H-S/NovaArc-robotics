/**
 * app/lib/db/client.ts
 *
 * Typed D1 query helpers.
 * Always import `db` from the Cloudflare request context — never instantiate globally.
 */

import { nanoid } from 'nanoid';

// ── ID generation ────────────────────────────────────────────────────────────

/** Generate a stable prefixed ID (e.g. "usr_xK9mQ2...") */
export function newId(prefix: string): string {
  return `${prefix}_${nanoid(16)}`;
}

// ── Core query helpers ───────────────────────────────────────────────────────

/**
 * Execute a SELECT and return the first matching row, or null.
 */
export async function queryOne<T>(
  db: D1Database,
  sql: string,
  ...params: (string | number | boolean | null)[]
): Promise<T | null> {
  const stmt = db.prepare(sql).bind(...params);
  const result = await stmt.first<T>();
  return result ?? null;
}

/**
 * Execute a SELECT and return all matching rows.
 */
export async function queryMany<T>(
  db: D1Database,
  sql: string,
  ...params: (string | number | boolean | null)[]
): Promise<T[]> {
  const stmt = db.prepare(sql).bind(...params);
  const result = await stmt.all<T>();
  return result.results;
}

/**
 * Execute a mutation (INSERT / UPDATE / DELETE).
 * Returns the D1Result with changes and last_row_id.
 */
export async function execute(
  db: D1Database,
  sql: string,
  ...params: (string | number | boolean | null)[]
): Promise<D1Response> {
  return db.prepare(sql).bind(...params).run();
}

// ── Cursor-based pagination ──────────────────────────────────────────────────

export interface PageInfo {
  nextCursor: string | null;
  totalCount?: number;
}

export interface PaginatedResult<T> {
  items: T[];
  pageInfo: PageInfo;
}

/**
 * Run a paginated query using an opaque base64 cursor.
 *
 * @param db       - D1 database binding
 * @param sql      - SELECT query. Must include `WHERE ... AND id > ?` or similar
 *                   cursor anchor as the LAST parameter placeholder.
 * @param cursor   - opaque cursor string (base64) from a prior response, or undefined
 * @param limit    - max rows to return (capped at 100)
 * @param params   - query parameters BEFORE the cursor placeholder
 */
export async function paginate<T extends { id: string }>(
  db: D1Database,
  sql: string,
  cursor: string | null | undefined,
  limit: number,
  ...params: (string | number | boolean | null)[]
): Promise<PaginatedResult<T>> {
  const cap = Math.min(limit, 100);
  const decodedCursor = cursor ? atob(cursor) : null;

  const rows = await queryMany<T>(db, sql, ...params, decodedCursor, cap + 1);

  const hasMore = rows.length > cap;
  if (hasMore) rows.pop();

  const nextCursor = hasMore && rows.length > 0
    ? btoa(rows[rows.length - 1].id)
    : null;

  return { items: rows, pageInfo: { nextCursor } };
}

// ── JSON column helpers ──────────────────────────────────────────────────────

export function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function stringifyJson(value: unknown): string {
  return JSON.stringify(value);
}

// ── Audit log helper ─────────────────────────────────────────────────────────

export interface AuditParams {
  db: D1Database;
  actorUserId: string | null;
  entityType: string;
  entityId: string | null;
  action: string;
  metadata?: Record<string, unknown>;
  ip?: string | null;
}

export async function writeAuditEvent({
  db,
  actorUserId,
  entityType,
  entityId,
  action,
  metadata = {},
  ip = null,
}: AuditParams): Promise<void> {
  await execute(
    db,
    `INSERT INTO audit_events (id, actor_user_id, entity_type, entity_id, action, metadata_json, ip, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))`,
    newId('evt'),
    actorUserId,
    entityType,
    entityId,
    action,
    stringifyJson(metadata),
    ip,
  );
}

// ── Standard error response helper ───────────────────────────────────────────

export function errorResponse(
  code: string,
  message: string,
  status: number,
  requestId: string,
): Response {
  return new Response(
    JSON.stringify({ error: { code, message, requestId } }),
    {
      status,
      headers: { 'Content-Type': 'application/json' },
    },
  );
}

export function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}
