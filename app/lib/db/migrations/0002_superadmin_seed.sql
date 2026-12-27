-- ============================================================
-- NovaArc D1 Schema — Migration 0002: Super admin seed
-- This runs after 0001_initial_schema.sql
--
-- The password hash and email come from Wrangler secrets.
-- Run this migration AFTER setting secrets:
--
--   wrangler secret put SUPERADMIN_EMAIL
--   wrangler secret put SUPERADMIN_PASSWORD_HASH
--
-- Then apply:
--   wrangler d1 migrations apply novaarc --remote
--
-- The worker reads SUPERADMIN_EMAIL + SUPERADMIN_PASSWORD_HASH
-- at startup and upserts this row via the seed endpoint:
--   POST /api/v1/internal/seed-superadmin  (internal, no public route)
--
-- Direct SQL seed (for local dev with wrangler d1 execute):
--   Replace <EMAIL> and <BCRYPT_HASH> before running.
-- ============================================================

-- Super admin user
INSERT OR IGNORE INTO users (
  id,
  email,
  username,
  display_name,
  role,
  status,
  account_type,
  password_hash,
  created_at,
  updated_at
) VALUES (
  'usr_superadmin_01',
  '__SUPERADMIN_EMAIL__',      -- replaced by seed endpoint at startup
  'superadmin',
  'Super Admin',
  'superadmin',
  'active',
  'standard',
  '__SUPERADMIN_PASSWORD_HASH__', -- bcrypt hash, replaced by seed endpoint
  datetime('now'),
  datetime('now')
);

-- Personal workspace for super admin
INSERT OR IGNORE INTO workspaces (
  id,
  type,
  name,
  owner_user_id,
  created_at,
  updated_at
) VALUES (
  'ws_superadmin_personal',
  'personal',
  'Super Admin',
  'usr_superadmin_01',
  datetime('now'),
  datetime('now')
);

-- Workspace membership
INSERT OR IGNORE INTO workspace_members (
  workspace_id,
  user_id,
  role,
  created_at
) VALUES (
  'ws_superadmin_personal',
  'usr_superadmin_01',
  'owner',
  datetime('now')
);

-- Active workspace
INSERT OR IGNORE INTO user_active_workspace (
  user_id,
  workspace_id,
  updated_at
) VALUES (
  'usr_superadmin_01',
  'ws_superadmin_personal',
  datetime('now')
);

-- Unlimited subscription for super admin (enterprise tier, no expiry)
INSERT OR IGNORE INTO subscriptions (
  user_id,
  tier,
  billing_cycle,
  status,
  monthly_token_quota,
  tokens_used,
  daily_limit,
  next_refill_at,
  created_at,
  updated_at
) VALUES (
  'usr_superadmin_01',
  'enterprise',
  'yearly',
  'active',
  999999999,
  0,
  999999999,
  datetime('now', '+1 year'),
  datetime('now'),
  datetime('now')
);

-- Default settings for super admin
INSERT OR IGNORE INTO user_settings (
  user_id,
  general_json,
  add_ons_json,
  knowledge_text,
  knowledge_version,
  updated_at
) VALUES (
  'usr_superadmin_01',
  '{"theme":"dark","showTokenUsageInChat":true,"soundNotification":false,"defaultModel":"standard","editorLineWrapping":true,"showOpenSourceDesignSystems":true}',
  '{"dynamicReasoning":true,"imageGeneration":true}',
  '',
  0,
  datetime('now')
);
