-- ============================================================
-- NovaArc D1 Schema — Migration 0017: Monthly usage tracking
-- Tracks per-user per-month usage for server-side plan enforcement.
-- Apply: wrangler d1 migrations apply novaarc --remote
-- ============================================================

CREATE TABLE IF NOT EXISTS user_usage_monthly (
  user_id              TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  usage_month          TEXT NOT NULL, -- YYYY-MM
  ai_tokens_used       INTEGER NOT NULL DEFAULT 0,
  projects_created     INTEGER NOT NULL DEFAULT 0,
  deployments_created  INTEGER NOT NULL DEFAULT 0,
  bonus_ai_tokens      INTEGER NOT NULL DEFAULT 0,
  reset_count          INTEGER NOT NULL DEFAULT 0,
  created_at           TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at           TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, usage_month)
);

CREATE INDEX IF NOT EXISTS idx_user_usage_monthly_month
  ON user_usage_monthly(usage_month);

-- Best-effort backfill for current month token usage from legacy subscriptions.
INSERT OR IGNORE INTO user_usage_monthly (user_id, usage_month, ai_tokens_used, created_at, updated_at)
SELECT user_id, strftime('%Y-%m', 'now'), COALESCE(tokens_used, 0), datetime('now'), datetime('now')
FROM subscriptions;
