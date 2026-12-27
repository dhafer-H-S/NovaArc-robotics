-- ============================================================
-- NovaArc D1 Schema — Migration 0001: Initial schema
-- Apply: wrangler d1 migrations apply novaarc --remote
-- ============================================================

-- D1 manages WAL mode internally; PRAGMA foreign_keys is not supported in D1 batch mode
-- Foreign key constraints are enforced at the application layer instead

-- ============================================================
-- USERS
-- ============================================================
CREATE TABLE IF NOT EXISTS users (
  id                  TEXT PRIMARY KEY,
  external_account_id TEXT,
  email               TEXT NOT NULL,
  username            TEXT NOT NULL,
  display_name        TEXT NOT NULL DEFAULT '',
  bio                 TEXT NOT NULL DEFAULT '',
  avatar_url          TEXT,
  locale              TEXT NOT NULL DEFAULT 'en-US',
  timezone            TEXT NOT NULL DEFAULT 'UTC',
  -- role: 'user' | 'superadmin'
  role                TEXT NOT NULL DEFAULT 'user',
  -- status: 'active' | 'suspended' | 'deleted'
  status              TEXT NOT NULL DEFAULT 'active',
  -- account_type: 'standard' | 'demo'
  account_type        TEXT NOT NULL DEFAULT 'standard',
  password_hash       TEXT,           -- null when using OAuth only
  created_at          TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at          TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email    ON users(email);
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username ON users(username);
CREATE INDEX IF NOT EXISTS idx_users_role            ON users(role);
CREATE INDEX IF NOT EXISTS idx_users_status          ON users(status);
CREATE INDEX IF NOT EXISTS idx_users_account_type    ON users(account_type);

-- ============================================================
-- WORKSPACES
-- ============================================================
CREATE TABLE IF NOT EXISTS workspaces (
  id            TEXT PRIMARY KEY,
  -- type: 'personal' | 'team' | 'enterprise'
  type          TEXT NOT NULL DEFAULT 'personal',
  name          TEXT NOT NULL,
  owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_workspaces_owner ON workspaces(owner_user_id);

CREATE TABLE IF NOT EXISTS workspace_members (
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  -- role: 'owner' | 'admin' | 'member'
  role         TEXT NOT NULL DEFAULT 'member',
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (workspace_id, user_id)
);

-- ============================================================
-- PROJECTS
-- ============================================================
CREATE TABLE IF NOT EXISTS projects (
  id              TEXT PRIMARY KEY,
  workspace_id    TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  owner_user_id   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title           TEXT NOT NULL,
  description     TEXT NOT NULL DEFAULT '',
  -- status: 'active' | 'archived' | 'deleted'
  status          TEXT NOT NULL DEFAULT 'active',
  -- visibility: 'private' | 'team' | 'link'
  visibility      TEXT NOT NULL DEFAULT 'private',
  last_edited_at  TEXT NOT NULL DEFAULT (datetime('now')),
  created_at      TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at      TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_projects_workspace_last_edited
  ON projects(workspace_id, last_edited_at DESC);
CREATE INDEX IF NOT EXISTS idx_projects_owner   ON projects(owner_user_id);
CREATE INDEX IF NOT EXISTS idx_projects_status  ON projects(status);

-- Full-text search for project title
CREATE VIRTUAL TABLE IF NOT EXISTS projects_fts
  USING fts5(project_id UNINDEXED, title, content='');

-- ============================================================
-- PROJECT MEMBERSHIPS
-- ============================================================
CREATE TABLE IF NOT EXISTS project_memberships (
  project_id    TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  -- role: 'owner' | 'co_owner' | 'editor' | 'viewer'
  role          TEXT NOT NULL DEFAULT 'viewer',
  -- invite_status: 'pending' | 'accepted' | 'rejected'
  invite_status TEXT NOT NULL DEFAULT 'accepted',
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at    TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (project_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_project_memberships_user
  ON project_memberships(user_id, invite_status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_project_memberships_project
  ON project_memberships(project_id, invite_status);

-- ============================================================
-- PROJECT INVITES
-- ============================================================
CREATE TABLE IF NOT EXISTS project_invites (
  id              TEXT PRIMARY KEY,
  project_id      TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  invited_email   TEXT NOT NULL,
  invited_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  -- role to grant on accept
  role            TEXT NOT NULL DEFAULT 'viewer',
  -- status: 'pending' | 'accepted' | 'rejected' | 'expired'
  status          TEXT NOT NULL DEFAULT 'pending',
  created_by      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at      TEXT,
  created_at      TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at      TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_project_invites_project ON project_invites(project_id);
CREATE INDEX IF NOT EXISTS idx_project_invites_email   ON project_invites(invited_email, status);

-- ============================================================
-- PROJECT INTERACTIONS (star + recency per user)
-- ============================================================
CREATE TABLE IF NOT EXISTS project_interactions (
  project_id     TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id        TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  is_starred     INTEGER NOT NULL DEFAULT 0,
  last_viewed_at TEXT,
  created_at     TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at     TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (project_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_project_interactions_starred
  ON project_interactions(user_id, is_starred, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_project_interactions_recent
  ON project_interactions(user_id, last_viewed_at DESC);

-- ============================================================
-- USER SETTINGS
-- ============================================================
CREATE TABLE IF NOT EXISTS user_settings (
  user_id           TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  -- JSON: { theme, showTokenUsageInChat, soundNotification, defaultModel,
  --         editorLineWrapping, showOpenSourceDesignSystems }
  general_json      TEXT NOT NULL DEFAULT '{}',
  -- JSON: { dynamicReasoning: bool, imageGeneration: bool }
  add_ons_json      TEXT NOT NULL DEFAULT '{}',
  knowledge_text    TEXT NOT NULL DEFAULT '',
  knowledge_version INTEGER NOT NULL DEFAULT 0,
  updated_at        TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Knowledge version history
CREATE TABLE IF NOT EXISTS knowledge_versions (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  version      INTEGER NOT NULL,
  content      TEXT NOT NULL,
  updated_by   TEXT NOT NULL,
  created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_knowledge_versions_user
  ON knowledge_versions(user_id, version DESC);

-- ============================================================
-- SUBSCRIPTIONS
-- ============================================================
CREATE TABLE IF NOT EXISTS subscriptions (
  user_id                  TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  -- tier: 'free' | 'pro' | 'teams' | 'enterprise' | 'demo'
  tier                     TEXT NOT NULL DEFAULT 'free',
  -- billing_cycle: 'monthly' | 'yearly'
  billing_cycle            TEXT NOT NULL DEFAULT 'monthly',
  -- status: 'active' | 'past_due' | 'canceled'
  status                   TEXT NOT NULL DEFAULT 'active',
  monthly_token_quota      INTEGER NOT NULL DEFAULT 1000000,
  tokens_used              INTEGER NOT NULL DEFAULT 0,
  -- fixed budget for demo accounts (does not refill)
  token_budget             INTEGER,
  daily_limit              INTEGER NOT NULL DEFAULT 300000,
  rollover_tokens          INTEGER NOT NULL DEFAULT 0,
  next_refill_at           TEXT,
  downgrade_scheduled_at   TEXT,
  -- demo account expiry
  expires_at               TEXT,
  -- plan label for demo accounts (display only)
  plan_label               TEXT,
  provider_customer_id     TEXT,
  created_at               TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at               TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_subscriptions_tier   ON subscriptions(tier);
CREATE INDEX IF NOT EXISTS idx_subscriptions_status ON subscriptions(status);

-- Token event log (credit/debit)
CREATE TABLE IF NOT EXISTS token_events (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  amount     INTEGER NOT NULL,
  -- direction: 'credit' | 'debit'
  direction  TEXT NOT NULL,
  -- source: 'chat' | 'reload' | 'refill' | 'admin_grant' | 'demo_init'
  source     TEXT NOT NULL,
  metadata   TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_token_events_user ON token_events(user_id, created_at DESC);

-- Payment event log
CREATE TABLE IF NOT EXISTS payment_events (
  id                TEXT PRIMARY KEY,
  user_id           TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider_event_id TEXT,
  -- event_type: 'checkout_completed' | 'subscription_renewed' | 'subscription_canceled' |
  --             'downgrade_scheduled' | 'token_reload' | 'refund'
  event_type        TEXT NOT NULL,
  amount_cents      INTEGER NOT NULL DEFAULT 0,
  currency          TEXT NOT NULL DEFAULT 'USD',
  plan_id           TEXT,
  metadata          TEXT NOT NULL DEFAULT '{}',
  created_at        TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_payment_events_user ON payment_events(user_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_payment_events_provider
  ON payment_events(provider_event_id) WHERE provider_event_id IS NOT NULL;

-- ============================================================
-- CONNECTORS (MCP)
-- ============================================================
CREATE TABLE IF NOT EXISTS connectors (
  id                          TEXT PRIMARY KEY,
  user_id                     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  catalog_key                 TEXT,               -- built-in catalog key e.g. 'notion'
  provider                    TEXT NOT NULL,      -- 'notion' | 'github' | 'custom' etc.
  name                        TEXT NOT NULL,
  url                         TEXT,
  -- transport: 'http' | 'sse'
  transport                   TEXT NOT NULL DEFAULT 'http',
  -- auth_type: 'api_key' | 'mcp_oauth' | 'none'
  auth_type                   TEXT NOT NULL DEFAULT 'none',
  -- encrypted secret pointer (never store plaintext keys)
  encrypted_secret_ref        TEXT,
  -- status: 'connected' | 'offline' | 'error' | 'pending'
  status                      TEXT NOT NULL DEFAULT 'pending',
  auto_enable_for_new_projects INTEGER NOT NULL DEFAULT 0,
  -- JSON array of tool objects: [{name, enabled}]
  tools_json                  TEXT NOT NULL DEFAULT '[]',
  updated_at                  TEXT NOT NULL DEFAULT (datetime('now')),
  created_at                  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_connectors_user   ON connectors(user_id);
CREATE INDEX IF NOT EXISTS idx_connectors_status ON connectors(user_id, status);

-- Per-project connector enable/disable overrides
CREATE TABLE IF NOT EXISTS project_connector_overrides (
  project_id   TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  connector_id TEXT NOT NULL REFERENCES connectors(id) ON DELETE CASCADE,
  enabled      INTEGER NOT NULL DEFAULT 1,
  updated_at   TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (project_id, connector_id)
);

-- ============================================================
-- APP INTEGRATIONS (Supabase, Netlify, Figma, GitHub)
-- ============================================================
CREATE TABLE IF NOT EXISTS app_integrations (
  id             TEXT PRIMARY KEY,
  user_id        TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  -- provider: 'supabase' | 'netlify' | 'figma' | 'github'
  provider       TEXT NOT NULL,
  -- status: 'connected' | 'disconnected' | 'error' | 'pending'
  status         TEXT NOT NULL DEFAULT 'disconnected',
  account_label  TEXT,
  scopes_json    TEXT NOT NULL DEFAULT '[]',
  connected_at   TEXT,
  revoke_url     TEXT,
  management_url TEXT,
  can_connect    INTEGER NOT NULL DEFAULT 1,
  status_detail  TEXT,
  updated_at     TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_app_integrations_user_provider
  ON app_integrations(user_id, provider);

-- ============================================================
-- CLOUD / DOMAINS
-- ============================================================
CREATE TABLE IF NOT EXISTS domains (
  domain_id      TEXT PRIMARY KEY,
  user_id        TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  hostname       TEXT NOT NULL,
  project_id     TEXT REFERENCES projects(id) ON DELETE SET NULL,
  -- status: 'verification_required' | 'active' | 'error'
  status         TEXT NOT NULL DEFAULT 'verification_required',
  -- ssl_status: 'pending' | 'issued' | 'error'
  ssl_status     TEXT NOT NULL DEFAULT 'pending',
  dns_records    TEXT NOT NULL DEFAULT '[]',   -- JSON
  verified_at    TEXT,
  last_checked_at TEXT,
  created_at     TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at     TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_domains_user ON domains(user_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_domains_hostname ON domains(hostname);

-- ============================================================
-- SHARED SITES
-- ============================================================
CREATE TABLE IF NOT EXISTS shared_sites (
  site_id        TEXT PRIMARY KEY,
  title          TEXT NOT NULL,
  site_url       TEXT NOT NULL,
  owner_user_id  TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  -- site_status: 'active' | 'disabled' | 'archived'
  site_status    TEXT NOT NULL DEFAULT 'active',
  created_at     TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at     TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_shared_sites_owner ON shared_sites(owner_user_id);

CREATE TABLE IF NOT EXISTS shared_site_members (
  site_id    TEXT NOT NULL REFERENCES shared_sites(site_id) ON DELETE CASCADE,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  -- role: 'owner' | 'co_owner' | 'editor' | 'viewer'
  role       TEXT NOT NULL DEFAULT 'viewer',
  can_edit   INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (site_id, user_id)
);

-- ============================================================
-- SESSIONS
-- ============================================================
CREATE TABLE IF NOT EXISTS sessions (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  -- also written to KV for fast O(1) validation
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_sessions_user       ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);

-- ============================================================
-- AUDIT EVENTS
-- ============================================================
CREATE TABLE IF NOT EXISTS audit_events (
  id            TEXT PRIMARY KEY,
  actor_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  -- entity_type: 'user' | 'project' | 'connector' | 'billing' | 'auth' | 'admin'
  entity_type   TEXT NOT NULL,
  entity_id     TEXT,
  -- action: e.g. 'profile_updated', 'project_deleted', 'login', 'session_created'
  action        TEXT NOT NULL,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  ip            TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_audit_actor     ON audit_events(actor_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_entity    ON audit_events(entity_type, entity_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_created   ON audit_events(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_action    ON audit_events(action);

-- ============================================================
-- ACTIVE WORKSPACE (per user)
-- ============================================================
CREATE TABLE IF NOT EXISTS user_active_workspace (
  user_id      TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  updated_at   TEXT NOT NULL DEFAULT (datetime('now'))
);
