-- ============================================================
-- NovaArc D1 Schema — Migration 0036: Robotics
--
-- The Robotics workspace lets a user turn a hardware idea into a buildable
-- project: brainstorm -> product visual -> components (BOM) -> wiring
-- (Wokwi diagram.json) -> firmware -> packaged showcase. Each robotics project
-- is backed by a normal projects row (kind='robotics') so files, assets, ZIP
-- download, checkpoints and the workbench all reuse existing infrastructure.
-- The robotics_* tables hold the structured, phase-by-phase build state.
--
-- Apply: wrangler d1 migrations apply novaarc --remote
-- ============================================================

CREATE TABLE IF NOT EXISTS robotics_projects (
  id               TEXT PRIMARY KEY,                     -- rob_*
  project_id       TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, -- backing projects row
  user_id          TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title            TEXT NOT NULL,
  -- origin: 'scratch' (new build) | 'improve' (continue an existing personal build)
  origin           TEXT NOT NULL DEFAULT 'scratch'
                   CHECK (origin IN ('scratch', 'improve')),
  -- target_platform: 'arduino' | 'esp32' | 'esp8266' | 'pico' | 'raspberrypi' | 'microbit' | 'unknown'
  target_platform  TEXT NOT NULL DEFAULT 'unknown',
  -- current_phase: intake | brainstorm | visual | components | wiring | firmware | package | done
  current_phase    TEXT NOT NULL DEFAULT 'intake',
  -- status: 'active' | 'archived' | 'deleted'
  status           TEXT NOT NULL DEFAULT 'active',
  spec_json        TEXT,                                 -- evolving structured spec (idea, requirements, constraints, brainstorm Q&A)
  reference_asset_id TEXT,                               -- uploaded photo of an existing build (origin='improve')
  summary          TEXT,                                 -- one-line human summary of the project
  created_at       TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at       TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_robotics_projects_user ON robotics_projects(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_robotics_projects_project ON robotics_projects(project_id);
CREATE INDEX IF NOT EXISTS idx_robotics_projects_status ON robotics_projects(status);

-- Bill of materials: one row per suggested electrical component.
CREATE TABLE IF NOT EXISTS robotics_components (
  id            TEXT PRIMARY KEY,                        -- rcmp_*
  robotics_id   TEXT NOT NULL REFERENCES robotics_projects(id) ON DELETE CASCADE,
  name          TEXT NOT NULL,                           -- e.g. "DHT22 temperature/humidity sensor"
  category      TEXT,                                    -- e.g. "sensor" | "actuator" | "board" | "power" | "passive"
  quantity      INTEGER NOT NULL DEFAULT 1,
  spec          TEXT,                                    -- key spec, e.g. "3.3-5V, I2C"
  purpose       TEXT,                                    -- why it's needed in this build
  est_price_usd REAL,                                    -- optional estimated unit price
  buy_url       TEXT,                                    -- optional purchase link
  sort_order    INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_robotics_components_project ON robotics_components(robotics_id, sort_order);

-- Wiring: latest revision holds the Wokwi diagram.json + human-readable notes.
CREATE TABLE IF NOT EXISTS robotics_wiring (
  id            TEXT PRIMARY KEY,                        -- rwir_*
  robotics_id   TEXT NOT NULL REFERENCES robotics_projects(id) ON DELETE CASCADE,
  diagram_json  TEXT,                                    -- Wokwi diagram.json (parts + connections)
  notes         TEXT,                                    -- human-readable wiring guide (markdown)
  image_asset_id TEXT,                                   -- optional AI-generated wiring image (project_assets.id)
  revision      INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_robotics_wiring_project ON robotics_wiring(robotics_id, revision DESC);

-- Phases drive the live timeline / showcase. One row per phase per project.
CREATE TABLE IF NOT EXISTS robotics_phases (
  id            TEXT PRIMARY KEY,                        -- rph_*
  robotics_id   TEXT NOT NULL REFERENCES robotics_projects(id) ON DELETE CASCADE,
  -- phase: intake | brainstorm | visual | components | wiring | firmware | package
  phase         TEXT NOT NULL,
  -- status: 'pending' | 'active' | 'done' | 'failed'
  status        TEXT NOT NULL DEFAULT 'pending',
  summary       TEXT,                                    -- short outcome note for the timeline
  sort_order    INTEGER NOT NULL DEFAULT 0,
  started_at    TEXT,
  completed_at  TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_robotics_phases_project ON robotics_phases(robotics_id, sort_order);
CREATE UNIQUE INDEX IF NOT EXISTS idx_robotics_phases_unique ON robotics_phases(robotics_id, phase);
