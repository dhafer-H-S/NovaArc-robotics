-- ============================================================
-- NovaArc D1 Schema — Migration 0034: Chat Mode
-- Stores the user-selected CHAT mode (agent | plan | ask) per
-- project so the assistant applies the matching behavior on every
-- turn: agent = build now, plan = interview then build, ask =
-- discuss only. NULL = 'agent' (default). Distinct from build_mode,
-- which selects WHAT artifact to build.
-- ============================================================

ALTER TABLE projects ADD COLUMN chat_mode TEXT;
