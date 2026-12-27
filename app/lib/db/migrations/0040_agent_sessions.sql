-- ============================================================
-- NovaArc D1 Schema — Migration 0040: Agent browser sessions
--
-- Encrypted, per-user + per-domain website SESSIONS (cookies) that let a
-- browser agent act as the signed-in user WITHOUT re-entering a password, and
-- without ever performing Google/Apple OAuth inside the remote browser (which
-- Cloudflare Browser Rendering is always flagged as a bot for).
--
-- Two ways a row is created:
--   1. Persistence  — after the user signs in once in the live browser (native
--      email/password), the agents worker captures the site cookies here.
--   2. Import       — the user connects an already-logged-in account from their
--      OWN browser (NovaArc extension); those cookies are stored here. This is
--      the only path that works for Google/Apple-backed logins.
--
-- The cookie blob is ENCRYPTED at rest (AES-GCM) by the agents worker; only the
-- worker holds the key. Pages can list/delete (revoke) rows but never decrypts.
--
-- Apply: wrangler d1 migrations apply novaarc --remote
-- ============================================================

CREATE TABLE IF NOT EXISTS agent_sessions (
  id                TEXT PRIMARY KEY,                     -- asess_*
  user_id           TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  -- registrable domain the session belongs to, e.g. 'linkedin.com', 'canva.com'.
  domain            TEXT NOT NULL,
  -- human label shown in the UI (e.g. 'LinkedIn').
  label             TEXT NOT NULL DEFAULT '',
  -- how this session was obtained: 'captured' (live sign-in) | 'imported' (extension).
  source            TEXT NOT NULL DEFAULT 'captured'
                    CHECK (source IN ('captured', 'imported')),
  -- AES-GCM ciphertext (base64) of the JSON cookie array. Never stored in plaintext.
  encrypted_cookies TEXT NOT NULL,
  -- soonest cookie expiry (unix seconds) if known, for surfacing "expires in N days".
  expires_at        INTEGER,
  created_at        TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at        TEXT NOT NULL DEFAULT (datetime('now')),
  last_used_at      TEXT,
  UNIQUE (user_id, domain)
);
CREATE INDEX IF NOT EXISTS idx_agent_sessions_user ON agent_sessions(user_id, updated_at DESC);
