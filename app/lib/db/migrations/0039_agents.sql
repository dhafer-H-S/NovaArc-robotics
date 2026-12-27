-- ============================================================
-- NovaArc D1 Schema — Migration 0039: Agents
--
-- User-created AI agents. Unlike marketing orgs / robotics builds (which are
-- specialized projects.kind rows), an agent is its OWN reusable actor: the user
-- defines its purpose, personality (instructions), a set of curated skills, and
-- an optional live-browser capability, then chats with it, assigns it into a
-- project's builder chat, pins it to the nav, and runs computer-use sessions.
--
-- Tables:
--   agents                     — the agent definition (owner-scoped).
--   agent_project_assignments  — makes an agent selectable in a project's chat.
--   agent_conversations        — standalone chat threads with an agent.
--   agent_runs                 — a tool/browser execution session for an agent.
--   user_pinned_agents         — agents the user pinned to the sidebar nav.
--
-- Apply: wrangler d1 migrations apply novaarc --remote
-- ============================================================

-- The agent definition. Owner-scoped; workspace_id kept for future team sharing.
CREATE TABLE IF NOT EXISTS agents (
  id                TEXT PRIMARY KEY,                     -- agt_*
  owner_user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  workspace_id      TEXT REFERENCES workspaces(id) ON DELETE SET NULL,
  name              TEXT NOT NULL,
  -- avatar: an emoji or a Phosphor icon class (e.g. 'i-ph:robot-bold'); rendered in lists/nav.
  avatar            TEXT NOT NULL DEFAULT 'i-ph:robot-bold',
  -- one-line summary shown in lists.
  description       TEXT NOT NULL DEFAULT '',
  -- what the agent is FOR (raw purpose captured in the wizard; grounds the interview).
  purpose           TEXT NOT NULL DEFAULT '',
  -- the agent's SYSTEM PROMPT / personality (composed from the wizard + interview).
  instructions      TEXT NOT NULL DEFAULT '',
  -- selected skill ids + optional per-skill config: [{ "id": "web_browsing", "config": {...} }].
  skills_json       TEXT NOT NULL DEFAULT '[]',
  -- model routing hint: 'default' (platform brain) | 'claude' (vision+tools) | explicit model id.
  model             TEXT NOT NULL DEFAULT 'default',
  -- coarse permissions the agent was granted: { "browser": bool, "projectFiles": bool, "web": bool }.
  permissions_json  TEXT NOT NULL DEFAULT '{}',
  -- true when any selected skill needs the live browser workspace (computer-use).
  requires_browser  INTEGER NOT NULL DEFAULT 0,
  -- status: 'active' | 'archived' | 'deleted'
  status            TEXT NOT NULL DEFAULT 'active'
                    CHECK (status IN ('active', 'archived', 'deleted')),
  -- visibility: 'private' (owner only) | 'workspace' (future team sharing)
  visibility        TEXT NOT NULL DEFAULT 'private',
  created_at        TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at        TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_agents_owner ON agents(owner_user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_agents_status ON agents(status);

-- Assigning an agent to a project makes it a selectable option in that project's
-- builder chat (alongside Agent / Plan / Ask). One row per (agent, project).
CREATE TABLE IF NOT EXISTS agent_project_assignments (
  agent_id     TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  project_id   TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (agent_id, project_id)
);
CREATE INDEX IF NOT EXISTS idx_agent_assignments_project ON agent_project_assignments(project_id);
CREATE INDEX IF NOT EXISTS idx_agent_assignments_agent ON agent_project_assignments(agent_id);

-- A standalone conversation thread with an agent (on the Agents page). Messages
-- themselves live in R2 (messages_r2_key), mirroring project chat persistence.
CREATE TABLE IF NOT EXISTS agent_conversations (
  id              TEXT PRIMARY KEY,                       -- aconv_*
  agent_id        TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  user_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  -- optional project context when the chat is about a specific project.
  project_id      TEXT REFERENCES projects(id) ON DELETE SET NULL,
  title           TEXT NOT NULL DEFAULT 'New conversation',
  messages_r2_key TEXT,                                   -- pointer to R2 messages.json
  last_message_at TEXT,
  created_at      TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at      TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_agent_conversations_agent ON agent_conversations(agent_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_agent_conversations_user ON agent_conversations(user_id, updated_at DESC);

-- A computer-use / tool execution session. Survives logout via a Durable Object
-- in the agents worker; browser_session_id ties it to a Browser Rendering session.
CREATE TABLE IF NOT EXISTS agent_runs (
  id                 TEXT PRIMARY KEY,                    -- arun_*
  agent_id           TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  conversation_id    TEXT REFERENCES agent_conversations(id) ON DELETE SET NULL,
  user_id            TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  goal               TEXT NOT NULL DEFAULT '',
  -- status: queued | running | awaiting_user (needs a human sign-in / decision) |
  --         paused | done | failed
  status             TEXT NOT NULL DEFAULT 'queued'
                     CHECK (status IN ('queued', 'running', 'awaiting_user', 'paused', 'done', 'failed')),
  browser_session_id TEXT,                                -- Browser Rendering session id (kept alive)
  log_r2_key         TEXT,                                -- pointer to the full step/action log in R2
  error_message      TEXT,
  started_at         TEXT,
  finished_at        TEXT,
  created_at         TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at         TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_agent_runs_agent ON agent_runs(agent_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_agent_runs_user ON agent_runs(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_agent_runs_status ON agent_runs(status);

-- Agents the user pinned to the sidebar nav, in display order.
CREATE TABLE IF NOT EXISTS user_pinned_agents (
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  agent_id   TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  position   INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, agent_id)
);
CREATE INDEX IF NOT EXISTS idx_user_pinned_agents_user ON user_pinned_agents(user_id, position);
