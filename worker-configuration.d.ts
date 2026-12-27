interface Env {
  // ── AI provider keys (existing) ──────────────────────────────────────────
  ANTHROPIC_API_KEY?: string;
  /** Hyperfusion — fallback OpenAI-compatible text inference host (used when OpenRouter is unset or fails). */
  HYPERFUSION_API_KEY?: string;
  /** Optional override for the Hyperfusion model (otherwise chosen per task tier). */
  HYPERFUSION_MODEL?: string;
  /** Optional override for the Hyperfusion base URL (defaults to https://api.hyperfusion.io/v1). */
  HYPERFUSION_BASE_URL?: string;
  /** Set to "1" to stream the interactive chat on the strongest reasoning model (visible thinking) when the Hyperfusion fallback is active. Default: gemma. */
  STREAMING_REASONING?: string;
  OPENROUTER_API_KEY?: string;
  OPENROUTER_MODEL?: string;
  OPENROUTER_HTTP_REFERER?: string;
  OPENROUTER_APP_TITLE?: string;
  /** Primary fal.ai credential (preferred name) */
  FAL_KEY?: string;
  /** Alternate fal.ai credential alias supported by some deployments */
  FAL_API_KEY?: string;
  /** Backward-compatible alias for fal credential */
  FALAI_API_KEY?: string;
  PEXELS_API_KEY?: string;

  // ── Cloudflare AI REST credentials (optional) ────────────────────────────
  /** Cloudflare account ID used for AI Gateway REST calls to /accounts/{id}/ai/run */
  CLOUDFLARE_ACCOUNT_ID?: string;
  /** Optional alias for Cloudflare account ID */
  CF_ACCOUNT_ID?: string;
  /** Optional dedicated token for Cloudflare xAI image generation */
  CLOUDFLARE_AI_IMAGE_TOKEN?: string;
  /** Optional alias for Cloudflare xAI image token */
  CF_AI_IMAGE_TOKEN?: string;
  /** Optional dedicated token for Cloudflare xAI video generation */
  CLOUDFLARE_AI_VIDEO_TOKEN?: string;
  /** Optional alias for Cloudflare xAI video token */
  CF_AI_VIDEO_TOKEN?: string;
  /** Optional shared Cloudflare AI token fallback (image + video) */
  CLOUDFLARE_AI_TOKEN?: string;
  /** Optional alias for shared Cloudflare AI token */
  CF_AI_TOKEN?: string;
  /** Optional generic Cloudflare API token fallback */
  CLOUDFLARE_API_TOKEN?: string;
  /** AI Gateway id to route third-party model calls through (defaults to "default") */
  CLOUDFLARE_AI_GATEWAY_ID?: string;
  /** Optional alias for AI Gateway id */
  CF_AI_GATEWAY_ID?: string;

  /** Optional container worker HTTP API base URL (legacy/alternate to CONTAINERS service binding) */
  CONTAINER_API_URL?: string;

  // ── R2 S3 API credentials (for presigned upload URLs) ────────────────────
  /** Cloudflare account ID that owns the R2 bucket (S3 endpoint host). */
  R2_ACCOUNT_ID?: string;
  /** R2 S3 Access Key ID (from an R2 API token with Object Read & Write). */
  R2_ACCESS_KEY_ID?: string;
  /** R2 S3 Secret Access Key. */
  R2_SECRET_ACCESS_KEY?: string;
  /** R2 bucket name for generated assets (e.g. "novaarc-assets"). */
  R2_BUCKET_NAME?: string;

  // ── Cloudflare storage bindings ──────────────────────────────────────────
  /** Cloudflare D1 — primary relational database */
  DB: D1Database;
  /** Cloudflare KV — session store and rate-limit counters */
  SESSIONS: KVNamespace;
  /** Cloudflare R2 — avatars and project assets */
  R2: R2Bucket;

  // ── Security secrets (set via wrangler secret put) ───────────────────────
  /** 64-char random hex used to sign session cookies */
  SESSION_SECRET: string;
  /** Used for HMAC-signed CSRF tokens */
  CSRF_SECRET: string;
  /** Super admin bootstrap email */
  SUPERADMIN_EMAIL: string;
  /** bcrypt hash of super admin password */
  SUPERADMIN_PASSWORD_HASH: string;

  // ── OAuth / external providers (set via wrangler secret put) ────────────────
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
  FIGMA_CLIENT_ID?: string;
  FIGMA_CLIENT_SECRET?: string;
  NOTION_CLIENT_ID?: string;
  NOTION_CLIENT_SECRET?: string;
  LINEAR_CLIENT_ID?: string;
  LINEAR_CLIENT_SECRET?: string;
  NETLIFY_CLIENT_ID?: string;
  NETLIFY_CLIENT_SECRET?: string;
  SLACK_CLIENT_ID?: string;
  SLACK_CLIENT_SECRET?: string;

  // ── NovaArc Database (Turso-backed) ─────────────────────────────────────
  /** Turso management API token (set via wrangler pages secret put TURSO_API_TOKEN) */
  TURSO_API_TOKEN?: string;
  /** Turso organization slug, e.g. "dhaferhs" (set via wrangler pages secret put TURSO_ORG) */
  TURSO_ORG?: string;
  /** HMAC-SHA256 secret for signing NovaArc DB user JWTs (set via wrangler pages secret put NOVADB_JWT_SECRET) */
  NOVADB_JWT_SECRET?: string;

  // ── App config ───────────────────────────────────────────────────────────
  APP_ENV: string;
  PUBLIC_APP_URL: string;

  // ── Cloudflare Containers — live preview engine ──────────────────────────
  /** Service binding to the nova-arc-containers Worker */
  CONTAINERS: Fetcher;

  // ── Collaborative editing relay ───────────────────────────────────────────
  /** Service binding to the nova-arc-collab Worker (Yjs Durable Objects) */
  COLLAB: Fetcher;

  // ── Marketing Org — always-on worker ──────────────────────────────────────
  /** Service binding to the nova-arc-marketing Worker (store ingest + content jobs + cron) */
  MARKETING: Fetcher;
  /** Shared HMAC secret verifying internal generation callbacks from the marketing worker */
  MARKETING_HMAC_SECRET?: string;

  // ── Agents — live-browser worker ──────────────────────────────────────────
  /** Service binding to the nova-arc-agents Worker (Browser Rendering + AgentBrowserRoom DO) */
  AGENTS: Fetcher;
  /** Shared HMAC secret verifying internal run-status callbacks from the agents worker */
  AGENTS_HMAC_SECRET?: string;
}
