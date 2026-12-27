-- ============================================================
-- NovaArc D1 Schema — Migration 0032: autonomous input-preparation layer
--
-- Marketing Org must source the engine's inputs itself: real product assets
-- (scored, selected, background-removed) + an expert generation prompt + audio
-- direction. These columns cache each agent's structured output so a job is a
-- durable, resumable chain of validated steps.
-- ============================================================

-- Asset Preparation (Input 1): per-product image intelligence + clean hero cache.
ALTER TABLE store_products ADD COLUMN images_meta_json TEXT;     -- [{url,type,qualityScore,hasCleanBackground,width,height}]
ALTER TABLE store_products ADD COLUMN hero_clean_asset_id TEXT;  -- project_assets id of the background-removed transparent hero PNG
ALTER TABLE store_products ADD COLUMN assets_prepared_at TEXT;   -- when image intelligence last ran

-- Per-job agent outputs (the verifiable JSON each step hands to the next).
ALTER TABLE marketing_jobs ADD COLUMN asset_package_json TEXT;   -- {heroImageUrl,supportingUrls,colors,dims}
ALTER TABLE marketing_jobs ADD COLUMN prompt_package_json TEXT;  -- {mainPrompt,negativePrompt,referenceStrength,stylePreset,motionPrompt}
ALTER TABLE marketing_jobs ADD COLUMN audio_config_json TEXT;    -- {musicStyle,bpm,voiceover,voiceoverScript,soundDesignMoments}
ALTER TABLE marketing_jobs ADD COLUMN audio_asset_id TEXT;       -- project_assets id of the generated music track (video only)
