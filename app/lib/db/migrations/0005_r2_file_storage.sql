-- ============================================================
-- NovaArc D1 Schema — Migration 0005: R2 file storage pointer
-- Adds a lightweight R2 object key pointer column. The actual
-- file snapshot content moves to Cloudflare R2 (no size cap).
-- files_json is kept (not dropped) for backwards-compat reads
-- of existing projects; it is nulled out on each project's next
-- save, acting as a lazy migration with no bulk backfill needed.
-- Apply: wrangler d1 migrations apply novaarc --remote
-- ============================================================

ALTER TABLE projects ADD COLUMN files_r2_key TEXT;
