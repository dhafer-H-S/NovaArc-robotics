/// <reference types="@cloudflare/workers-types" />

/** Cloudflare bindings available to the agents worker. */
export interface AgentsEnv {
  DB: D1Database;
  R2: R2Bucket;
  /** Cloudflare Browser Rendering binding. */
  BROWSER: Fetcher;
  AGENT_BROWSER: DurableObjectNamespace;

  PUBLIC_APP_URL: string;
  /** OpenRouter key (vision + tool model). Set via `wrangler secret put`. */
  OPENROUTER_API_KEY?: string;
  /** Shared HMAC secret with the Pages app (reserved for signed callbacks). */
  AGENTS_HMAC_SECRET?: string;
  /** AES-GCM key for encrypting stored website session cookies. */
  AGENT_SESSION_KEY?: string;
}

/** The agent definition + goal handed to a browser room to start a run. */
export interface StartRunPayload {
  runId: string;
  agentId: string;
  userId: string;
  agentName: string;
  instructions: string;
  /** Skill ids the agent has (drives which sites/actions are in scope). */
  skills: string[];
  /** Sign-in sites the agent's skills reference (surfaced to the user). */
  signInSites: string[];
  /** The concrete task the user asked for. */
  goal: string;
  /** Optional starting URL. */
  startUrl?: string;
}

// ── WebSocket protocol ────────────────────────────────────────────────────────

/** Messages the browser client sends to the room. */
export type ClientMessage =
  | { type: 'start'; goal: string; startUrl?: string }
  | { type: 'user_click'; x: number; y: number }
  | { type: 'user_key'; key: string }
  | { type: 'user_type'; text: string }
  | { type: 'user_scroll'; dy: number }
  | { type: 'focus_main' } // close any popup and return to the main page
  | { type: 'user_done' } // human finished manual interaction (e.g. signed in) — resume
  | { type: 'stop' };

/** Messages the room sends to the browser client. */
export type ServerMessage =
  | { type: 'status'; status: RunStatus; detail?: string }
  | { type: 'screenshot'; data: string; url: string; width: number; height: number }
  | { type: 'thought'; text: string }
  | { type: 'action'; tool: string; detail: string }
  | { type: 'ask_user'; reason: string }
  | { type: 'done'; summary: string }
  | { type: 'error'; message: string };

export type RunStatus = 'idle' | 'starting' | 'running' | 'awaiting_user' | 'paused' | 'done' | 'failed';
