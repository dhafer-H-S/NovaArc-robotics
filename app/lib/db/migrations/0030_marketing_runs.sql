-- ============================================================
-- NovaArc D1 Schema — Migration 0030: Universal execution engine
--
-- A "run" is one autonomous execution of a free-form user intent. The Layer 1
-- interpreter turns the request into an execution plan (JSON); the plan's tasks
-- become marketing_jobs dispatched to durable MarketingJobRoom workers. Every
-- state transition is persisted so a run can never be lost (always-awake).
-- ============================================================

CREATE TABLE IF NOT EXISTS marketing_runs (
  id                TEXT PRIMARY KEY,
  project_id        TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id           TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  raw_request       TEXT NOT NULL,                      -- the user's free-form intent
  goal              TEXT,                               -- one-sentence final state (interpreter)
  plan_json         TEXT,                               -- full normalized execution plan
  priority          TEXT NOT NULL DEFAULT 'parallel'
                    CHECK (priority IN ('sequential', 'parallel')),
  max_retries       INTEGER NOT NULL DEFAULT 3,
  estimated_assets  INTEGER NOT NULL DEFAULT 0,
  status            TEXT NOT NULL DEFAULT 'queued'
                    CHECK (status IN ('queued','interpreting','executing','supervising','completed','partial','timed_out','failed')),
  stop_condition    TEXT,                               -- exact condition that ends the run
  supervisor_json   TEXT,                               -- final delivery report (Layer 3)
  error_message     TEXT,
  campaign_id       TEXT,                               -- umbrella campaign carrying the run's jobs
  deadline_at       TEXT,                               -- hard timeout boundary
  created_at        TEXT NOT NULL DEFAULT (datetime('now')),
  started_at        TEXT,
  completed_at      TEXT,
  updated_at        TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_marketing_runs_project ON marketing_runs(project_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_marketing_runs_status ON marketing_runs(status);

-- An umbrella campaign carries a run's jobs (marketing_jobs.campaign_id is a
-- NOT NULL FK). run_id marks these so the normal campaigns list can hide them.
ALTER TABLE marketing_campaigns ADD COLUMN run_id TEXT;

-- Jobs gain run/task context for the execution engine.
ALTER TABLE marketing_jobs ADD COLUMN run_id TEXT;                 -- the run this task belongs to (NULL for plain campaign jobs)
ALTER TABLE marketing_jobs ADD COLUMN task_id TEXT;               -- the plan task this job came from
ALTER TABLE marketing_jobs ADD COLUMN success_criteria_json TEXT; -- checkable conditions for this task
ALTER TABLE marketing_jobs ADD COLUMN flagged_reason TEXT;        -- set when a job is FLAGGED (attempted, failed QA)

CREATE INDEX IF NOT EXISTS idx_marketing_jobs_run ON marketing_jobs(run_id, status);
