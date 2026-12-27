-- ============================================================
-- NovaArc D1 Schema — Migration 0016: Message storage pointer
-- Adds the R2 object-key pointer for a project's chat message
-- history. Without this column, every server load and every
-- message-bearing save of /api/project/:id/files throws
-- ("no such column: messages_r2_key"), which silently breaks
-- cross-device chat persistence and triggers "Save failed".
-- files_r2_key (0005) already stores the file snapshot pointer;
-- this is the matching pointer for projects/{id}/messages.json.
-- Apply: wrangler d1 migrations apply novaarc --remote
-- ============================================================

ALTER TABLE projects ADD COLUMN messages_r2_key TEXT;
