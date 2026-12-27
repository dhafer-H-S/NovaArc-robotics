-- ============================================================
-- NovaArc D1 Schema — Migration 0037: Robotics Universal Parts Library
--
-- Wokwi only ships ~50 fixed parts, so advanced builds (Jetson, Pixhawk,
-- RealSense, LiDAR, industrial modules, ...) had nothing to render or wire.
-- This table is NovaArc's OWN, GROWING parts library: a global catalog of
-- module/part definitions the system can render and wire. It is seeded with
-- advanced built-in modules and is EXTENDED AT RUNTIME by the agentic Part
-- Foundry, which synthesizes a definition for any part a build needs (grounded
-- from the internet) and persists it here so the system "learns" it once and
-- reuses it forever.
--
-- Apply: wrangler d1 migrations apply novaarc --remote
-- ============================================================

CREATE TABLE IF NOT EXISTS robotics_parts (
  id             TEXT PRIMARY KEY,                       -- rpart_*
  type           TEXT NOT NULL UNIQUE,                   -- canonical kebab id, e.g. 'mod-jetson-orin-nx'
  label          TEXT NOT NULL,                          -- human name shown on the module box
  category       TEXT,                                   -- compute|camera|lidar|flight-controller|sensor|esc|motor|gps|power|frame|connectivity|board|actuator|other
  pins_json      TEXT,                                   -- JSON array of pin / interface names on the module
  interfaces_json TEXT,                                  -- JSON map { pinName: interfaceType } (USB3, CSI, UART, CAN, PWR, ...)
  render_json    TEXT,                                   -- JSON { color, icon, width, height } render hints
  description    TEXT,                                   -- one-line spec / what it is
  datasheet_url  TEXT,                                   -- manufacturer/product/datasheet URL
  source_url     TEXT,                                   -- URL the definition was grounded from (if any)
  image_asset_id TEXT,                                   -- optional generated/fetched visual (project_assets.id)
  aliases_json   TEXT,                                   -- JSON array of alternate names that map to this part
  source         TEXT NOT NULL DEFAULT 'ai'              -- 'builtin' | 'ai' | 'web'
                 CHECK (source IN ('builtin', 'ai', 'web')),
  created_at     TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at     TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_robotics_parts_type ON robotics_parts(type);
CREATE INDEX IF NOT EXISTS idx_robotics_parts_category ON robotics_parts(category);
