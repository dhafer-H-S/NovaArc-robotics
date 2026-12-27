/**
 * Visual Generation Diagnosis Report (Phase 1 — mandatory pre-implementation)
 * Date: 2026-06-06
 *
 * This report was produced by tracing the live code paths currently used in production.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * 1A) Exact build trigger mapping
 * ─────────────────────────────────────────────────────────────────────────────
 * a) Receives user message:
 *    - UI sender: app/components/chat/Chat.client.tsx (useChat + append with projectId)
 *    - API route: app/routes/api.chat.ts
 *    - function: chatAction(...)
 *
 * b) Calls LLM to generate code:
 *    - app/routes/api.chat.ts -> streamText(messages, env, options, model)
 *    - implementation wrapper: app/lib/.server/llm/stream-text.ts (streamText)
 *
 * c) Writes generated code to project files:
 *    - streamed assistant artifacts parsed by: app/lib/hooks/useMessageParser.ts
 *    - actions executed by: app/lib/stores/workbench.ts (runAction)
 *    - file write execution: app/lib/runtime/action-runner.ts (#runFileAction)
 *      which calls /api/container/:projectId/file and persists snapshot via
 *      /api/project/:projectId/files
 *
 * d) Triggers preview update:
 *    - action-runner schedules /api/project/:projectId/mtime update
 *    - workbench store updates lastArtifactClosedAt / lastFileSavedAt
 *    - Preview component reloads iframe on these state changes
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * 1B) Where visual generation exists + reachability
 * ─────────────────────────────────────────────────────────────────────────────
 * Found in app/lib/media.ts:
 *   - runVisualIntentDetection(...)
 *   - runVisualAssetPipeline(...)
 *   - fetchAndStorePexelsAsset(...)
 *   - generateAndStoreImageAsset(...)
 *   - createPendingGeneratedVideoAsset(...)
 *   - processPendingVideoJobs(...)
 *   - buildAssetManifestPromptBlock(...)
 *
 * Reachability status:
 *   - CONNECTED: api.chat.ts calls runVisualAssetPipeline before streamText
 *   - CONNECTED: media asset routes call processPendingVideoJobs for pending videos
 *
 * Dead code status:
 *   - No dead/unreachable primary visual pipeline blocks were found in the above path.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * 1C) Environment variable availability diagnosis
 * ─────────────────────────────────────────────────────────────────────────────
 * Local files checked (.dev.vars, .env.local):
 *   - OPENROUTER_API_KEY: present
 *   - FAL_KEY / FALAI_API_KEY: missing
 *   - PEXELS_API_KEY: missing
 *
 * Cloudflare Pages production secrets:
 *   - OPENROUTER_API_KEY: present
 *   - PEXELS_API_KEY: present
 *   - FAL_KEY: missing
 *
 * Cloudflare Pages preview secrets:
 *   - none listed (effectively missing for visual generation)
 *
 * Impact:
 *   - fal.ai generation path cannot execute without FAL_KEY.
 *   - preview deployments cannot run visual pipeline providers without secrets.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * 1D) project_assets table status
 * ─────────────────────────────────────────────────────────────────────────────
 * Remote D1 confirms tables exist:
 *   - project_assets
 *   - asset_usage
 *   - asset_generation_jobs
 *   - build_validation_logs
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * 1E) Media Panel data-source diagnosis
 * ─────────────────────────────────────────────────────────────────────────────
 * Media panel component: app/components/workbench/MediaPanel.tsx
 *
 * Data source:
 *   - GET /api/projects/:id/assets for initial load
 *   - WS /api/projects/:id/assets/ws for realtime updates
 *
 * API route:
 *   - app/routes/api.projects.$id.assets.ts
 *   - Returns assets + grouped sections (uploaded/generated/stock)
 *
 * Conclusion:
 *   - Media panel is connected to DB-backed API (not static stub).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * 1F) User plan/type diagnosis
 * ─────────────────────────────────────────────────────────────────────────────
 * Plan tier source:
 *   - subscriptions.tier, resolved in app/lib/middleware/auth.ts (requireAuth)
 *   - surfaced as session user planTier
 *
 * Build pipeline usage:
 *   - api.chat.ts passes user.planTier into runVisualAssetPipeline
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Summary (what exists vs missing)
 * ─────────────────────────────────────────────────────────────────────────────
 * EXISTS:
 *   - Visual intent detection, asset resolution pipeline, Pexels ingestion,
 *     fal/OpenRouter generation paths, DB persistence, media websocket updates,
 *     and manifest prompt injection are implemented and wired.
 *
 * MISSING / BLOCKING:
 *   - FAL_KEY not configured in deployed envs (production + preview), so fal path
 *     is not active in live runtime.
 *   - Preview environment secrets are empty, so E2E against preview cannot validate
 *     provider-backed generation.
 *
 * IMPROVEMENT GAPS TO IMPLEMENT NOW:
 *   - Enforce explicit per-plan visual build caps in intent + materialization path.
 *   - Strengthen observability logs for [FAL]/[PEXELS]/[R2] success traces.
 *   - Tighten planner constraints so demo/free behavior strictly matches plan policy.
 */

export const VISUAL_GENERATION_DIAGNOSIS_VERSION = '2026-06-06';
