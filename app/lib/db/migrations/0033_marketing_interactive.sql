-- ============================================================
-- NovaArc D1 Schema — Migration 0033: interactive per-product studio
--
-- Video + animated-post creation moves from autonomous autopilot to an
-- interactive, human-in-the-loop, per-product flow: the user picks which product
-- media to animate, writes (or AI-drafts then edits) a prompt, and approves. The
-- approved selection is persisted on the job row so the generation endpoint can
-- drive the external image-to-video model (alibaba/happyhorse-1.1) with the
-- user's exact media + prompt + duration.
--
-- All columns are plain (no CHECK), so 'animated_post' — a new content type that
-- lives only on marketing_jobs / marketing_asset_links, never on
-- marketing_campaigns (whose content_type CHECK stays poster|video|story) — is
-- stored without a constraint rebuild.
-- ============================================================

-- Ordered media the user selected for image-to-video:
--   [{ "url": "...", "role": "first_frame" | "last_frame" | "reference" }]
ALTER TABLE marketing_jobs ADD COLUMN selected_media_json TEXT;

-- The approved generation prompt (user-authored or AI-drafted then edited).
ALTER TABLE marketing_jobs ADD COLUMN user_prompt TEXT;

-- Provenance of user_prompt: 'user' | 'ai_generated' | 'ai_edited'.
ALTER TABLE marketing_jobs ADD COLUMN prompt_source TEXT;

-- Exact user-chosen duration in seconds (clamped to the model's 3-15s range).
ALTER TABLE marketing_jobs ADD COLUMN target_duration_seconds INTEGER;

-- The motion model used for this job (e.g. 'alibaba/happyhorse-1.1').
ALTER TABLE marketing_jobs ADD COLUMN motion_model TEXT;
