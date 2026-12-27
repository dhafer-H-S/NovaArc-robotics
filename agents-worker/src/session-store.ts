/**
 * Per-user + per-domain website session store (D1 `agent_sessions`).
 *
 * Cookies are encrypted with AGENT_SESSION_KEY before they touch the database.
 * These let a browser agent resume a signed-in session without a password, and
 * are the only viable path for Google/Apple-backed logins (their interactive
 * OAuth can't run in Cloudflare Browser Rendering).
 */
import type { AgentsEnv } from './types';
import { encryptJson, decryptJson } from './crypto';

/** A browser cookie as returned by / accepted by Puppeteer. */
export interface StoredCookie {
  name: string;
  value: string;
  domain: string;
  path?: string;
  expires?: number;
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: 'Strict' | 'Lax' | 'None';
}

/** Reduce a hostname to its registrable domain (eTLD+1, simple heuristic). */
export function registrableDomain(hostOrUrl: string): string {
  let host = hostOrUrl;
  try {
    if (/^https?:\/\//i.test(hostOrUrl)) host = new URL(hostOrUrl).hostname;
  } catch {
    // treat as bare host
  }
  host = host.replace(/^www\./i, '').toLowerCase();
  const parts = host.split('.').filter(Boolean);
  if (parts.length <= 2) return host;
  // Handle a few common two-label public suffixes (co.uk, com.au, ...).
  const twoLabelTlds = new Set(['co.uk', 'com.au', 'co.jp', 'co.in', 'com.br', 'co.nz', 'com.mx']);
  const lastTwo = parts.slice(-2).join('.');
  if (twoLabelTlds.has(lastTwo)) return parts.slice(-3).join('.');
  return lastTwo;
}

function newSessionId(): string {
  return `asess_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
}

/** Soonest expiry across cookies (unix seconds), or null if none/session-only. */
function soonestExpiry(cookies: StoredCookie[]): number | null {
  const future = cookies.map((c) => c.expires).filter((e): e is number => typeof e === 'number' && e > 0);
  return future.length ? Math.floor(Math.min(...future)) : null;
}

/** Store (upsert) an encrypted session for a user + domain. */
export async function putSession(
  env: AgentsEnv,
  userId: string,
  domain: string,
  cookies: StoredCookie[],
  opts: { label?: string; source?: 'captured' | 'imported' } = {},
): Promise<void> {
  const secret = env.AGENT_SESSION_KEY;
  if (!secret || !cookies.length) return;

  const encrypted = await encryptJson(secret, cookies);
  const expiresAt = soonestExpiry(cookies);
  const label = opts.label || domain;
  const source = opts.source || 'captured';

  await env.DB.prepare(
    `INSERT INTO agent_sessions (id, user_id, domain, label, source, encrypted_cookies, expires_at, last_used_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(user_id, domain) DO UPDATE SET
       label = excluded.label,
       source = excluded.source,
       encrypted_cookies = excluded.encrypted_cookies,
       expires_at = excluded.expires_at,
       updated_at = datetime('now'),
       last_used_at = datetime('now')`,
  )
    .bind(newSessionId(), userId, domain, label, source, encrypted, expiresAt)
    .run();
}

/** Load + decrypt a stored session for a user + domain (marks it used). */
export async function getSession(env: AgentsEnv, userId: string, domain: string): Promise<StoredCookie[] | null> {
  const secret = env.AGENT_SESSION_KEY;
  if (!secret) return null;

  const row = await env.DB.prepare(`SELECT encrypted_cookies FROM agent_sessions WHERE user_id = ? AND domain = ?`)
    .bind(userId, domain)
    .first<{ encrypted_cookies: string }>();
  if (!row?.encrypted_cookies) return null;

  try {
    const cookies = await decryptJson<StoredCookie[]>(secret, row.encrypted_cookies);
    await env.DB.prepare(`UPDATE agent_sessions SET last_used_at = datetime('now') WHERE user_id = ? AND domain = ?`)
      .bind(userId, domain)
      .run();
    return Array.isArray(cookies) ? cookies : null;
  } catch {
    return null; // key rotated or corrupt — treat as no session
  }
}

/** Domains this user has a stored session for. */
export async function listSessionDomains(env: AgentsEnv, userId: string): Promise<string[]> {
  const res = await env.DB.prepare(`SELECT domain FROM agent_sessions WHERE user_id = ?`).bind(userId).all<{ domain: string }>();
  return (res.results ?? []).map((r) => r.domain);
}
