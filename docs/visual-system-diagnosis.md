# Visual System Diagnosis Report (pre-fix)

Date: 2026-06-05
Scope: NovaArc media generation, media panel persistence/replacement, preview publish flow, Pexels attribution behavior.

## Audit 1 — Image/Video Generation Pipeline

### 1) API generation code presence
- **Exists**:
  - `app/lib/media.ts` has:
    - `generateAndStoreImageAsset(...)` (OpenRouter image generation)
    - `createPendingGeneratedVideoAsset(...)` (OpenRouter video job creation)
    - `processPendingVideoJobs(...)` (OpenRouter video polling/completion)
    - `fetchAndStorePexelsAsset(...)` (Pexels photos/videos fetched server-side then uploaded to R2)
- **Missing**:
  - No `fal.ai` integration found.
  - No `@fal-ai/client` usage.

### 2) Visual intent detection step
- **Exists**:
  - `runVisualIntentDetection(...)` in `app/lib/media.ts`.
  - Called from `runVisualAssetPipeline(...)`.
  - Pipeline called in `app/routes/api.chat.ts` before LLM response stream.
- **Partially broken/weak**:
  - Planner prompt/schema currently looser than requested strict JSON contract.

### 3) Env vars
- **Present**:
  - `OPENROUTER_API_KEY` present in local env files.
- **Missing in typed runtime config**:
  - `FAL_KEY`/`FALAI_API_KEY` not declared in `worker-configuration.d.ts`.
- **Likely missing in local env**:
  - No clear `PEXELS_API_KEY`/`FAL_KEY` coverage in local env wiring.

### 4) Error logging
- **Exists**:
  - Pipeline has non-fatal logging and fallback behavior (`[MediaPipeline] ... failed`).
- **Gap**:
  - Generated videos can remain pending and appear as if generation failed from user POV unless polling completes and UI updates quickly.

### 5) Build trigger behavior
- **Exists**:
  - Asset pipeline is invoked before code generation in chat.
- **Gap**:
  - Video generation path can be async-pending (OpenRouter jobs), so immediate URL replacement may not happen.

---

## Audit 2 — Media Panel and Video Storage

### 1) Media panel location and data source
- `app/components/workbench/MediaPanel.tsx`.
- Loads from `GET /api/projects/:id/assets`.
- Subscribes to `WS /api/projects/:id/assets/ws` and fallback polls.

### 2) `project_assets` table
- **Exists** in migration `0018_visual_assets.sql`.
- Includes source/type/purpose/url/thumbnail/storage keys/status, plus usage/jobs tables.

### 3) Video URL persistence
- **Exists** for:
  - Pexels videos (saved immediately to R2, URL stored in DB)
  - Completed generated videos (stored after polling completion)
- **Gap**:
  - Pending generated videos exist with empty `url` until completed.

### 4) Media panel API endpoint
- **Exists**:
  - `app/routes/api.projects.$id.assets.ts` (+ asset detail route + WS route).

### 5) Requesting video changes
- **Partially exists**:
  - Replace currently supports upload-based replacement (`replaceAssetId`) only.
- **Missing**:
  - No dedicated “generate new video” / “find on Pexels” replacement API flow in panel.
  - Chat-level explicit replacement orchestration is limited.

---

## Audit 3 — Publish/Preview Loading Loop

### 1) Publish flow
- Publish endpoint: `app/routes/api.projects.$id.deploy.ts`.
- Writes build files to R2 under `projects/{projectId}/site/current/*`.
- Returns public URL: `${PUBLIC_APP_URL}/site/{projectId}/`.

### 2) Serving published preview content
- Route: `app/routes/site.$projectId.$.ts`.
- Reads latest `project_deploys.r2_prefix`, serves static content from R2.

### 3) Why loading loop can happen
- In-app preview route `app/routes/preview.$projectId.$.ts` returns a self-refreshing “Starting dev server…” page for top-level 500/503 and can repeatedly poll/reload.
- This behavior can appear as an infinite loading loop in preview iframe scenarios.

### 4) Network behavior
- Preview route proxies to container and rewrites paths/import maps.
- Published site route serves static output directly from R2 and is separate from live preview proxy.

---

## Audit 4 — Pexels Watermarks/Attribution in Preview

### 1) Embedding source
- Pexels assets are downloaded server-side and re-hosted in R2 (`fetchAndStorePexelsAsset`).
- Build output should reference NovaArc asset URLs, not raw Pexels URLs, after pipeline/autofix.

### 2) Attribution/watermark appearance source
- Not image watermark pixels from Pexels.
- Attribution text behavior is influenced by:
  - prompt instructions in asset manifest block
  - autofix footer attribution injection in `visual-autofix.ts`.

### 3) Overlay injection code
- No hard evidence of intentional image-overlay watermark renderer in app UI core.
- However, generated HTML/CSS may contain AI-added attribution labels if prompt constraints are weak.

---

## Summary — What exists / broken / missing

### Exists
- Core media pipeline, DB schema, panel APIs, websocket broadcast, publish-to-R2, static site serving.

### Broken or fragile
- No fal.ai integration despite requirement.
- Video replacement UX/API incomplete (upload-only replace path).
- Preview proxy startup page can self-refresh repeatedly (loop-like behavior).
- Attribution behavior not yet constrained to strict single-line footer-only rule.

### Missing entirely
- Explicit fal-first + fallback generation waterfall.
- Panel-level Generate/Pexels replace-video options.
- Strong post-build checks for attribution overlays + preview self-references + strict Pexels footer rule.
- Env typing/wiring for `FAL_KEY`.
