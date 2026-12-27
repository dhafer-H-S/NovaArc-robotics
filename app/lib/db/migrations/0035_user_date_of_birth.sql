-- ============================================================
-- NovaArc D1 Schema — Migration 0035: User Date of Birth
-- Stores each user's date of birth (ISO 'YYYY-MM-DD'), collected at signup.
-- Used to compute age; users under 15 receive the yellow "kids" theme.
-- NULL for pre-existing accounts (treated as adults / normal theme).
-- ============================================================

ALTER TABLE users ADD COLUMN date_of_birth TEXT;
