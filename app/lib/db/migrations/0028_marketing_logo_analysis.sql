-- ============================================================
-- NovaArc D1 Schema — Migration 0028: Brand logo analysis
-- The store logo is scraped, stored in R2, and analyzed by a vision
-- model so its colours / wordmark / symbol / style feed the brand DNA
-- and on-brand content generation.
-- ============================================================

-- Stable R2 object key for the persisted logo (projects/{id}/brand/logo.*).
ALTER TABLE project_brand ADD COLUMN logo_storage_key TEXT;

-- Structured logo insights from the vision pass.
ALTER TABLE project_brand ADD COLUMN logo_colors_json TEXT;   -- ["#hex", ...] dominant logo colours
ALTER TABLE project_brand ADD COLUMN logo_type TEXT;          -- wordmark | lettermark | symbol | combination | emblem
ALTER TABLE project_brand ADD COLUMN logo_description TEXT;   -- short human/AI description of the logo
ALTER TABLE project_brand ADD COLUMN logo_has_transparency INTEGER; -- 1 if the logo appears to have a transparent/!solid background
