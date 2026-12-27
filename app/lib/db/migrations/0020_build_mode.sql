-- ============================================================
-- NovaArc D1 Schema — Migration 0020: Build Mode
-- Stores the user-selected build mode (Website, Mobile, Design,
-- Slides, Data Visualization, Spreadsheet, Animation, Video,
-- 3D Game, Document) per project so the AI applies the matching
-- build contract on every message. NULL / 'auto' = let the system
-- infer the build shape from the prompt (legacy behavior).
-- ============================================================

ALTER TABLE projects ADD COLUMN build_mode TEXT;
