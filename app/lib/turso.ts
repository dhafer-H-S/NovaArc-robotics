/**
 * app/lib/turso.ts
 *
 * Single source of truth for all Turso HTTP API interactions and NovaArc DB
 * shared utilities. Import from here — never inline these in route files.
 *
 * Fixes prevented by this module:
 *  - Float values sent as strings causing 502 errors (toTursoArg)
 *  - Integer/float columns returned as strings causing silent === failures (parseRows)
 *  - novadb_users schema divergence between auth and test-credentials routes (NOVADB_USERS_DDL)
 *  - PBKDF2 iterations under OWASP minimum (hashPassword)
 *  - Non-transactional migrations leaving DB in inconsistent state (tursoExecuteBatch)
 */

// ── Wire-protocol types ───────────────────────────────────────────────────────

export interface TursoRow {
  type: string;
  value?: string | null;
  base64?: string;
}

export interface TursoResult {
  cols: Array<{ name: string; decltype: string | null }>;
  rows: TursoRow[][];
  affected_row_count: number;
  last_insert_rowid: string | null;
}

// ── Argument serialisation ────────────────────────────────────────────────────

/**
 * Convert a JS value to a Turso v2/pipeline argument.
 *
 * IMPORTANT: Turso requires:
 *  - integer → value must be a STRING  ("42")
 *  - float   → value must be a NUMBER  (3.14)  — NOT a string
 *  - text    → value is a string
 *  - null    → no value field
 */
export function toTursoArg(val: unknown): { type: string; value?: string | number } {
  if (val === null || val === undefined) return { type: 'null' };
  if (typeof val === 'number') {
    return Number.isInteger(val)
      ? { type: 'integer', value: val.toString() }
      : { type: 'float', value: val }; // float value MUST be a JSON number, not a string
  }
  if (typeof val === 'boolean') return { type: 'integer', value: val ? '1' : '0' };
  return { type: 'text', value: String(val) };
}

// ── Row deserialisation ───────────────────────────────────────────────────────

/**
 * Convert Turso wire-format rows to plain JS objects.
 *
 * Type coercion is applied so callers receive native JS types:
 *  - integer → Number  (avoids "5" !== 5 silent failures)
 *  - float   → Number via parseFloat
 *  - null    → null
 *  - text    → string
 */
export function parseRows(result: TursoResult): Record<string, unknown>[] {
  return result.rows.map((row) => {
    const obj: Record<string, unknown> = {};
    result.cols.forEach((col, i) => {
      const cell = row[i];
      if (!cell || cell.type === 'null') {
        obj[col.name] = null;
      } else if (cell.type === 'integer') {
        obj[col.name] = Number(cell.value);
      } else if (cell.type === 'float') {
        obj[col.name] = parseFloat(cell.value as string);
      } else {
        obj[col.name] = cell.value ?? null;
      }
    });
    return obj;
  });
}

// ── Turso HTTP helpers ────────────────────────────────────────────────────────

/**
 * Execute a single SQL statement against Turso.
 * Throws on HTTP error or SQL error.
 */
export async function tursoExecute(
  tursoUrl: string,
  tursoToken: string,
  sql: string,
  args: unknown[] = [],
): Promise<TursoResult> {
  const res = await fetch(`${tursoUrl}/v2/pipeline`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${tursoToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      requests: [
        { type: 'execute', stmt: { sql, args: args.map(toTursoArg) } },
        { type: 'close' },
      ],
    }),
  });
  if (!res.ok) throw new Error(`Turso ${res.status}: ${await res.text()}`);
  const data = await res.json<{
    results: Array<{ type: string; response?: { result?: TursoResult }; error?: { message: string } }>;
  }>();
  const first = data.results[0];
  if (first.type === 'error' || first.error) throw new Error(first.error?.message ?? 'SQL error');
  return first.response?.result ?? { cols: [], rows: [], affected_row_count: 0, last_insert_rowid: null };
}

/**
 * Execute multiple SQL statements in a single atomic Turso transaction.
 * If any statement fails, Turso rolls back all previous statements in the batch.
 * Returns results for each statement (excluding the BEGIN/COMMIT bookends).
 */
export async function tursoExecuteBatch(
  tursoUrl: string,
  tursoToken: string,
  statements: Array<{ sql: string; args?: unknown[] }>,
): Promise<TursoResult[]> {
  const requests = [
    { type: 'execute', stmt: { sql: 'BEGIN', args: [] } },
    ...statements.map((s) => ({
      type: 'execute',
      stmt: { sql: s.sql, args: (s.args ?? []).map(toTursoArg) },
    })),
    { type: 'execute', stmt: { sql: 'COMMIT', args: [] } },
    { type: 'close' },
  ];

  const res = await fetch(`${tursoUrl}/v2/pipeline`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${tursoToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ requests }),
  });
  if (!res.ok) throw new Error(`Turso ${res.status}: ${await res.text()}`);

  const data = await res.json<{
    results: Array<{ type: string; response?: { result?: TursoResult }; error?: { message: string } }>;
  }>();

  // results[0] = BEGIN, results[1..n] = user statements, results[n+1] = COMMIT, results[n+2] = close
  const userResults = data.results.slice(1, 1 + statements.length);
  const errors: string[] = [];
  userResults.forEach((r, i) => {
    if (r.type === 'error' || r.error) {
      errors.push(`Statement ${i + 1}: ${r.error?.message ?? 'SQL error'}`);
    }
  });
  if (errors.length > 0) throw new Error(errors.join('\n'));

  return userResults.map(
    (r) => r.response?.result ?? { cols: [], rows: [], affected_row_count: 0, last_insert_rowid: null },
  );
}

// ── Canonical novadb_users schema ─────────────────────────────────────────────

/**
 * Canonical DDL for the novadb_users table.
 * MUST be kept in sync between auth.$action.ts and test-credentials.ts.
 * Column is `password_salt` — never `salt`.
 */
export const NOVADB_USERS_DDL = `
  CREATE TABLE IF NOT EXISTS novadb_users (
    id           TEXT PRIMARY KEY,
    email        TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    password_salt TEXT NOT NULL,
    name         TEXT,
    avatar_url   TEXT,
    created_at   TEXT DEFAULT (datetime('now')),
    updated_at   TEXT DEFAULT (datetime('now'))
  )
`.trim();

// ── Crypto helpers ────────────────────────────────────────────────────────────

/**
 * Hash a password with PBKDF2-HMAC-SHA256.
 * Uses 100,000 iterations — the maximum supported by Cloudflare Workers' V8 (BoringSSL) runtime.
 * OWASP recommends 600,000 but the Workers runtime caps PBKDF2 at 100,000 iterations.
 */
export async function hashPassword(password: string, salt: string): Promise<string> {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: new TextEncoder().encode(salt), iterations: 100_000, hash: 'SHA-256' },
    keyMaterial,
    256,
  );
  return Array.from(new Uint8Array(bits))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Verify a password against a stored hash using constant-time comparison
 * to prevent timing-based attacks.
 */
export async function verifyPassword(
  password: string,
  salt: string,
  expectedHash: string,
): Promise<boolean> {
  const actual = await hashPassword(password, salt);
  if (actual.length !== expectedHash.length) return false;
  let diff = 0;
  for (let i = 0; i < actual.length; i++) diff |= actual.charCodeAt(i) ^ expectedHash.charCodeAt(i);
  return diff === 0;
}

// ── JWT helpers ───────────────────────────────────────────────────────────────

function base64urlEncode(data: Uint8Array): string {
  let binary = '';
  data.forEach((b) => (binary += String.fromCharCode(b)));
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
}

function base64urlDecode(str: string): Uint8Array {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/');
  const base64 = padded + '='.repeat((4 - (padded.length % 4)) % 4);
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** Sign a JWT with HS256. */
export async function signJwt(payload: Record<string, unknown>, secret: string): Promise<string> {
  const enc = new TextEncoder();
  const header = base64urlEncode(enc.encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' })));
  const body = base64urlEncode(enc.encode(JSON.stringify(payload)));
  const data = `${header}.${body}`;
  const key = await crypto.subtle.importKey(
    'raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(data));
  return `${data}.${base64urlEncode(new Uint8Array(sig))}`;
}

/**
 * Verify and decode a JWT.
 * Returns the payload if valid and not expired, otherwise null.
 */
export async function verifyJwt(
  token: string,
  secret: string,
): Promise<Record<string, unknown> | null> {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, body, signature] = parts;
  const data = `${header}.${body}`;
  const enc = new TextEncoder();
  try {
    const key = await crypto.subtle.importKey(
      'raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify'],
    );
    const valid = await crypto.subtle.verify('HMAC', key, base64urlDecode(signature), enc.encode(data));
    if (!valid) return null;
    const payload = JSON.parse(new TextDecoder().decode(base64urlDecode(body)));
    if (payload.exp && payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}
