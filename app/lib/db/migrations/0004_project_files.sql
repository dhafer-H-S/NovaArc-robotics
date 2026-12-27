-- ============================================================
-- NovaArc D1 Schema — Migration 0004: Project file snapshots
-- Stores generated project files server-side so projects can
-- be restored without re-running AI generation on any device.
-- Apply: wrangler d1 migrations apply novaarc --remote
-- ============================================================

ALTER TABLE projects ADD COLUMN files_json TEXT;
