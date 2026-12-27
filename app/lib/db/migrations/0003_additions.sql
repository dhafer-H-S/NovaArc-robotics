-- ============================================================
-- NovaArc D1 Schema — Migration 0003: Gap fill
-- Adds missing columns + new tables required by all 24 specs.
-- Apply: wrangler d1 migrations apply novaarc --remote
-- ============================================================

PRAGMA foreign_keys = ON;

-- ============================================================
-- FIX: project_interactions
-- Code writes starred_at; column was missing from schema.
-- ============================================================
ALTER TABLE project_interactions ADD COLUMN starred_at TEXT;

-- ============================================================
-- FIX: token_events
-- API routes reference tokens_delta, model, description.
-- amount + direction remain as original NOT NULL columns.
-- ============================================================
ALTER TABLE token_events ADD COLUMN tokens_delta INTEGER;
ALTER TABLE token_events ADD COLUMN model        TEXT;
ALTER TABLE token_events ADD COLUMN description  TEXT;

-- Backfill tokens_delta from amount for existing debit rows
UPDATE token_events SET tokens_delta = amount WHERE tokens_delta IS NULL AND direction = 'debit';

-- ============================================================
-- FIX: payment_events
-- Admin route selects provider, status, description.
-- ============================================================
ALTER TABLE payment_events ADD COLUMN provider    TEXT;
ALTER TABLE payment_events ADD COLUMN status      TEXT NOT NULL DEFAULT 'succeeded';
ALTER TABLE payment_events ADD COLUMN description TEXT;

-- ============================================================
-- ADD: missing project columns
-- ============================================================
ALTER TABLE projects ADD COLUMN preview_image_url TEXT;
ALTER TABLE projects ADD COLUMN seed_prompt       TEXT;

-- ============================================================
-- ADD: missing user column
-- ============================================================
ALTER TABLE users ADD COLUMN last_active_at TEXT;

-- ============================================================
-- NEW TABLE: project ownership transfers
-- ============================================================
CREATE TABLE IF NOT EXISTS transfers (
  id           TEXT PRIMARY KEY,
  project_id   TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  from_user_id TEXT NOT NULL REFERENCES users(id)    ON DELETE CASCADE,
  -- target_type: 'user' | 'workspace'
  target_type  TEXT NOT NULL DEFAULT 'user',
  -- target_id: email address for user transfers, workspace_id for workspace
  target_id    TEXT NOT NULL,
  -- status: 'invitation_sent' | 'accepted' | 'rejected' | 'canceled' | 'expired'
  status       TEXT NOT NULL DEFAULT 'invitation_sent',
  invite_token TEXT NOT NULL,
  expires_at   TEXT NOT NULL,
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at   TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_transfers_project ON transfers(project_id);
CREATE INDEX IF NOT EXISTS idx_transfers_token   ON transfers(invite_token);
CREATE INDEX IF NOT EXISTS idx_transfers_status  ON transfers(status);

-- ============================================================
-- NEW TABLE: marketing lead capture
-- Stores enterprise demo, pricing quote, and careers interest leads.
-- ============================================================
CREATE TABLE IF NOT EXISTS marketing_leads (
  id           TEXT PRIMARY KEY,
  -- type: 'enterprise_demo' | 'pricing_quote' | 'careers_interest'
  type         TEXT NOT NULL,
  email        TEXT NOT NULL,
  -- JSON blob: company, teamSize, message, repId, requirements, areas, etc.
  payload_json TEXT NOT NULL DEFAULT '{}',
  source_page  TEXT,
  -- status: 'new' | 'contacted' | 'closed'
  status       TEXT NOT NULL DEFAULT 'new',
  created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_marketing_leads_type    ON marketing_leads(type, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_marketing_leads_email   ON marketing_leads(email);
CREATE INDEX IF NOT EXISTS idx_marketing_leads_status  ON marketing_leads(status);

-- ============================================================
-- NEW TABLE: help hub feedback
-- ============================================================
CREATE TABLE IF NOT EXISTS help_feedback (
  id         TEXT PRIMARY KEY,
  user_id    TEXT REFERENCES users(id) ON DELETE SET NULL,
  doc_id     TEXT NOT NULL,
  helpful    INTEGER NOT NULL DEFAULT 1,
  comment    TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_help_feedback_doc ON help_feedback(doc_id, created_at DESC);

-- ============================================================
-- NEW TABLE: per-user daily token usage
-- Tracks daily consumption for daily_limit enforcement.
-- ============================================================
CREATE TABLE IF NOT EXISTS daily_token_usage (
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  date        TEXT NOT NULL,    -- 'YYYY-MM-DD'
  tokens_used INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, date)
);

CREATE INDEX IF NOT EXISTS idx_daily_token_usage_date ON daily_token_usage(date);
