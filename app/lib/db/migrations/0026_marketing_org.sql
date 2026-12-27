-- ============================================================
-- NovaArc D1 Schema — Migration 0026: Marketing Org
-- Autonomous content factory. A Marketing Org is a specialized
-- project (projects.kind = 'marketing') that connects a Shopify
-- store, scrapes it into a structured profile + brand DNA, and
-- autonomously generates posters/videos per product into the
-- shared per-project asset vault (project_assets).
-- ============================================================

-- ------------------------------------------------------------
-- Project kind marker — distinguishes marketing orgs from apps
-- so the regular /projects listing can exclude them.
-- ------------------------------------------------------------
ALTER TABLE projects ADD COLUMN kind TEXT NOT NULL DEFAULT 'app';
CREATE INDEX IF NOT EXISTS idx_projects_kind ON projects(kind);

-- ------------------------------------------------------------
-- marketing_orgs — 1:1 with a project. Holds the connected
-- store, ingest lifecycle, and new-product detection state.
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS marketing_orgs (
  project_id      TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  user_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  store_url       TEXT NOT NULL,                       -- normalized store base URL (https://host)
  store_domain    TEXT,                                -- e.g. mystore.myshopify.com
  platform        TEXT NOT NULL DEFAULT 'shopify',     -- 'shopify' (v1)
  store_name      TEXT,
  currency        TEXT,
  ingest_status   TEXT NOT NULL DEFAULT 'pending'      -- pending | scraping | ready | failed
                  CHECK (ingest_status IN ('pending', 'scraping', 'ready', 'failed')),
  ingest_error    TEXT,
  products_count  INTEGER NOT NULL DEFAULT 0,
  categories_count INTEGER NOT NULL DEFAULT 0,
  products_hash   TEXT,                                -- content hash of product id set, for diffing
  last_scraped_at TEXT,
  created_at      TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at      TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_marketing_orgs_user ON marketing_orgs(user_id);
CREATE INDEX IF NOT EXISTS idx_marketing_orgs_status ON marketing_orgs(ingest_status);

-- ------------------------------------------------------------
-- store_categories — Shopify collections (product groupings)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS store_categories (
  id              TEXT PRIMARY KEY,
  project_id      TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  external_id     TEXT,                                -- Shopify collection id
  handle          TEXT,
  title           TEXT NOT NULL,
  description     TEXT,
  image_url       TEXT,
  products_count  INTEGER NOT NULL DEFAULT 0,
  created_at      TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at      TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_store_categories_project ON store_categories(project_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_store_categories_ext ON store_categories(project_id, external_id);

-- ------------------------------------------------------------
-- store_products — normalized products scraped from the store.
-- images_json holds all product image URLs; status tracks
-- whether a product is still present on re-scrape.
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS store_products (
  id                TEXT PRIMARY KEY,
  project_id        TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  external_id       TEXT NOT NULL,                     -- Shopify product id
  handle            TEXT,
  title             TEXT NOT NULL,
  description       TEXT,                              -- plaintext (HTML stripped)
  vendor            TEXT,
  product_type      TEXT,
  tags              TEXT,                              -- comma-separated
  price             REAL,
  currency          TEXT,
  primary_image_url TEXT,
  images_json       TEXT NOT NULL DEFAULT '[]',
  product_url       TEXT,                              -- canonical product page URL
  status            TEXT NOT NULL DEFAULT 'active'     -- active | removed
                    CHECK (status IN ('active', 'removed')),
  first_seen_at     TEXT NOT NULL DEFAULT (datetime('now')),
  last_seen_at      TEXT NOT NULL DEFAULT (datetime('now')),
  created_at        TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at        TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_store_products_project ON store_products(project_id, status);
CREATE UNIQUE INDEX IF NOT EXISTS idx_store_products_ext ON store_products(project_id, external_id);

-- ------------------------------------------------------------
-- marketing_campaigns — user content configuration. Drives both
-- one-time and recurring autonomous generation. video_min/max
-- seconds capture the user's required duration range.
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS marketing_campaigns (
  id                TEXT PRIMARY KEY,
  project_id        TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id           TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name              TEXT NOT NULL,
  content_type      TEXT NOT NULL                      -- poster | video | story
                    CHECK (content_type IN ('poster', 'video', 'story')),
  format_size       TEXT NOT NULL DEFAULT '1:1',       -- 1:1 | 9:16 | 16:9 | 4:5 | a4
  scope_kind        TEXT NOT NULL DEFAULT 'all'        -- all | category | single
                    CHECK (scope_kind IN ('all', 'category', 'single')),
  scope_ref         TEXT,                              -- category id or product id (scope dependent)
  schedule          TEXT NOT NULL DEFAULT 'once'       -- once | daily | weekly
                    CHECK (schedule IN ('once', 'daily', 'weekly')),
  video_min_seconds INTEGER,                           -- duration range floor (video/story)
  video_max_seconds INTEGER,                           -- duration range ceiling (video/story)
  status            TEXT NOT NULL DEFAULT 'active'     -- active | paused | completed
                    CHECK (status IN ('active', 'paused', 'completed')),
  last_run_at       TEXT,
  next_run_at       TEXT,                              -- when the scheduler should next fire (recurring)
  created_at        TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at        TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_marketing_campaigns_project ON marketing_campaigns(project_id);
CREATE INDEX IF NOT EXISTS idx_marketing_campaigns_due ON marketing_campaigns(status, next_run_at);

-- ------------------------------------------------------------
-- marketing_jobs — per-product generation job lifecycle. Mirrors
-- build_jobs: durable status tracking advanced by MarketingJobRoom.
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS marketing_jobs (
  id              TEXT PRIMARY KEY,
  project_id      TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  campaign_id     TEXT NOT NULL REFERENCES marketing_campaigns(id) ON DELETE CASCADE,
  product_id      TEXT REFERENCES store_products(id) ON DELETE CASCADE,
  user_id         TEXT NOT NULL,
  content_type    TEXT NOT NULL,
  format_size     TEXT NOT NULL,
  status          TEXT NOT NULL DEFAULT 'queued'       -- queued | processing | completed | failed
                  CHECK (status IN ('queued', 'processing', 'completed', 'failed')),
  asset_id        TEXT,                                -- resulting project_assets.id
  brief_json      TEXT,                                -- synthesized creative brief
  attempt_count   INTEGER NOT NULL DEFAULT 0,
  max_attempts    INTEGER NOT NULL DEFAULT 3,
  error_message   TEXT,
  created_at      TEXT NOT NULL DEFAULT (datetime('now')),
  started_at      TEXT,
  completed_at    TEXT,
  updated_at      TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_marketing_jobs_project ON marketing_jobs(project_id, status);
CREATE INDEX IF NOT EXISTS idx_marketing_jobs_campaign ON marketing_jobs(campaign_id, status);
CREATE INDEX IF NOT EXISTS idx_marketing_jobs_product ON marketing_jobs(product_id);

-- ------------------------------------------------------------
-- marketing_asset_links — connects generated vault assets
-- (project_assets) to the product/campaign/job that produced
-- them, so the vault can organize by product · campaign · date.
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS marketing_asset_links (
  asset_id      TEXT PRIMARY KEY REFERENCES project_assets(id) ON DELETE CASCADE,
  project_id    TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  campaign_id   TEXT REFERENCES marketing_campaigns(id) ON DELETE SET NULL,
  product_id    TEXT REFERENCES store_products(id) ON DELETE SET NULL,
  job_id        TEXT REFERENCES marketing_jobs(id) ON DELETE SET NULL,
  content_type  TEXT NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_marketing_asset_links_project ON marketing_asset_links(project_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_marketing_asset_links_product ON marketing_asset_links(product_id);
CREATE INDEX IF NOT EXISTS idx_marketing_asset_links_campaign ON marketing_asset_links(campaign_id);

-- ------------------------------------------------------------
-- project_brand — extend with scraped Brand DNA fields. These are
-- additive; existing color columns (primary/secondary/accent/bg)
-- remain in use.
-- ------------------------------------------------------------
ALTER TABLE project_brand ADD COLUMN logo_url TEXT;
ALTER TABLE project_brand ADD COLUMN tone TEXT;                 -- luxury | minimal | playful | bold | warm
ALTER TABLE project_brand ADD COLUMN typography_style TEXT;     -- serif | sans | display (+ formal/casual)
ALTER TABLE project_brand ADD COLUMN visual_style TEXT;         -- clean | vibrant | dark | editorial | lifestyle
ALTER TABLE project_brand ADD COLUMN target_demographic TEXT;
ALTER TABLE project_brand ADD COLUMN brand_dna_json TEXT;       -- full extracted brand DNA JSON
