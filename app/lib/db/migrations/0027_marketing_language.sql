-- ============================================================
-- NovaArc D1 Schema — Migration 0027: Marketing content language
-- Lets a campaign declare the language / dialect its generated copy
-- (headlines, sub-headers, CTAs) should be written in — not English-only.
-- Free-form so any language or regional dialect is supported
-- (e.g. "French", "Parisian French", "Tunisian Arabic", "Spanish (Mexico)").
-- ============================================================

ALTER TABLE marketing_campaigns ADD COLUMN language TEXT NOT NULL DEFAULT 'English';
