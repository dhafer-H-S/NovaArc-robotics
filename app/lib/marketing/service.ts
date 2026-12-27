/**
 * Marketing Org service layer.
 *
 * A Marketing Org is a specialized project (projects.kind = 'marketing') so it
 * inherits the per-project asset vault (project_assets), brand model
 * (project_brand), R2 namespace, and memberships. Satellite tables
 * (marketing_orgs, store_products, store_categories, marketing_campaigns,
 * marketing_jobs, marketing_asset_links) are all keyed by project_id.
 */
import { queryOne, queryMany, execute, newId, writeAuditEvent, stringifyJson } from '~/lib/db/client';
import { getPlanLimits } from '~/lib/planLimits';
import { incrementMonthlyUsage } from '~/lib/usage';
import {
  type MarketingOrgRow,
  type StoreProductRow,
  type StoreCategoryRow,
  type MarketingCampaignRow,
  type MarketingJobRow,
  type BrandRow,
  type ContentType,
  type FormatSize,
  type ScopeKind,
  type Schedule,
  type SelectedMedia,
  normalizeDurationRange,
  normalizeLanguage,
  isMotionContentType,
  clampMotionDuration,
  MOTION_MODEL,
} from './types';

// ── URL + title helpers ────────────────────────────────────────────────────────

export function deriveStoreTitle(storeUrl: string): string {
  try {
    const host = new URL(/^https?:\/\//i.test(storeUrl) ? storeUrl : `https://${storeUrl}`).hostname
      .toLowerCase()
      .replace(/^www\./, '');
    const base = host.split('.')[0] ?? host;

    return base.charAt(0).toUpperCase() + base.slice(1);
  } catch {
    return 'Store';
  }
}

export function normalizeStoreUrlInput(input: string): string {
  const raw = (input || '').trim();

  if (!raw) {
    throw new Error('Store URL is required.');
  }

  const withScheme = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  const url = new URL(withScheme); // throws on invalid
  const host = url.hostname.toLowerCase().replace(/^www\./, '');

  if (!host.includes('.')) {
    throw new Error('Invalid store domain.');
  }

  return `https://${host}`;
}

// ── Access control ──────────────────────────────────────────────────────────────

/** Return the org row if the user owns/has access to it, else null. */
export async function getMarketingOrg(env: Env, projectId: string, userId: string): Promise<MarketingOrgRow | null> {
  return queryOne<MarketingOrgRow>(
    env.DB,
    `SELECT mo.*, p.title
     FROM marketing_orgs mo
     JOIN projects p ON p.id = mo.project_id
     WHERE mo.project_id = ? AND p.status != 'deleted'
       AND (mo.user_id = ? OR p.owner_user_id = ?
            OR EXISTS (SELECT 1 FROM project_memberships pm WHERE pm.project_id = mo.project_id AND pm.user_id = ?))`,
    projectId,
    userId,
    userId,
    userId,
  );
}

export async function assertOrgAccess(env: Env, projectId: string, userId: string): Promise<MarketingOrgRow> {
  const org = await getMarketingOrg(env, projectId, userId);

  if (!org) {
    throw new Response('Marketing org not found', { status: 404 });
  }

  return org;
}

// ── Org CRUD ────────────────────────────────────────────────────────────────────

export async function listMarketingOrgs(env: Env, userId: string): Promise<MarketingOrgRow[]> {
  return queryMany<MarketingOrgRow>(
    env.DB,
    `SELECT mo.*, p.title
     FROM marketing_orgs mo
     JOIN projects p ON p.id = mo.project_id
     WHERE mo.user_id = ? AND p.status != 'deleted'
     ORDER BY mo.updated_at DESC
     LIMIT 100`,
    userId,
  );
}

export interface CreateOrgResult {
  projectId: string;
}

/** Create a marketing-org project + marketing_orgs row, then trigger first ingest. */
export async function createMarketingOrg(params: {
  env: Env;
  userId: string;
  planTier: string;
  storeUrl: string;
  ip?: string | null;
}): Promise<CreateOrgResult> {
  const { env, userId, planTier, ip } = params;
  const storeUrl = normalizeStoreUrlInput(params.storeUrl);
  const title = deriveStoreTitle(storeUrl);

  // plan: project count cap (marketing orgs count as projects)
  const planLimits = getPlanLimits(planTier);

  if (planLimits.projects !== null) {
    const countRow = await queryOne<{ n: number }>(
      env.DB,
      `SELECT COUNT(*) as n FROM projects WHERE owner_user_id = ? AND status != 'deleted'`,
      userId,
    );

    if ((countRow?.n ?? 0) >= planLimits.projects) {
      throw new Response(`Your ${planTier} plan limit of ${planLimits.projects} projects has been reached.`, {
        status: 402,
      });
    }
  }

  // resolve active workspace
  const ws = await queryOne<{ workspace_id: string }>(
    env.DB,
    `SELECT workspace_id FROM user_active_workspace WHERE user_id = ?`,
    userId,
  );
  const workspaceId = ws?.workspace_id;

  if (!workspaceId) {
    throw new Response('No active workspace found', { status: 400 });
  }

  const projectId = newId('prj');
  await execute(
    env.DB,
    `INSERT INTO projects (id, workspace_id, owner_user_id, title, description, visibility, db_provider, kind, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'private', 'inherit', 'marketing', 'active', datetime('now'), datetime('now'))`,
    projectId,
    workspaceId,
    userId,
    title,
    `Marketing Org for ${storeUrl}`,
  );

  await execute(
    env.DB,
    `INSERT INTO marketing_orgs (project_id, user_id, store_url, platform, store_name, ingest_status, created_at, updated_at)
     VALUES (?, ?, ?, 'shopify', ?, 'pending', datetime('now'), datetime('now'))`,
    projectId,
    userId,
    storeUrl,
    title,
  );

  await execute(
    env.DB,
    `INSERT INTO project_memberships (project_id, user_id, role, invite_status, created_at, updated_at)
     VALUES (?, ?, 'owner', 'accepted', datetime('now'), datetime('now'))`,
    projectId,
    userId,
  );

  await execute(env.DB, `INSERT OR REPLACE INTO projects_fts (project_id, title) VALUES (?, ?)`, projectId, title);

  await writeAuditEvent({
    db: env.DB,
    actorUserId: userId,
    entityType: 'marketing_org',
    entityId: projectId,
    action: 'marketing_org_created',
    metadata: { storeUrl },
    ip,
  });

  await incrementMonthlyUsage(env.DB, userId, { projectsCreated: 1 }).catch(() => undefined);

  await triggerIngest(env, projectId, userId, storeUrl, false);

  return { projectId };
}

export async function deleteMarketingOrg(env: Env, projectId: string, userId: string): Promise<void> {
  await assertOrgAccess(env, projectId, userId);
  await execute(env.DB, `UPDATE projects SET status = 'deleted', updated_at = datetime('now') WHERE id = ?`, projectId);
  await writeAuditEvent({
    db: env.DB,
    actorUserId: userId,
    entityType: 'marketing_org',
    entityId: projectId,
    action: 'marketing_org_deleted',
  });
}

// ── Worker triggers (always-on marketing worker) ──────────────────────────────────

export async function triggerIngest(
  env: Env,
  projectId: string,
  userId: string,
  storeUrl: string,
  isRescrape: boolean,
): Promise<boolean> {
  const marketing = (env as unknown as { MARKETING?: Fetcher }).MARKETING;

  if (!marketing?.fetch) {
    console.warn('[marketing] MARKETING service binding unavailable — cannot trigger ingest.');
    return false;
  }

  try {
    /**
     * The worker persists the job to a Durable Object + alarm, so once this POST
     * is accepted the scrape/brand-DNA work runs entirely server-side and survives
     * the user logging out, closing the tab, or the worker being evicted.
     */
    const res = await marketing.fetch(`https://marketing.internal/ingest/${encodeURIComponent(projectId)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectId, userId, storeUrl, platform: 'shopify', isRescrape }),
    });
    return res.ok;
  } catch (err) {
    console.error('[marketing] triggerIngest error:', err);
    return false;
  }
}

export async function triggerCampaignRun(env: Env, projectId: string, campaignId: string): Promise<number> {
  const marketing = (env as unknown as { MARKETING?: Fetcher }).MARKETING;

  if (!marketing?.fetch) {
    console.warn('[marketing] MARKETING service binding unavailable — cannot run campaign.');
    return 0;
  }

  try {
    const res = await marketing.fetch(`https://marketing.internal/campaign/${encodeURIComponent(projectId)}/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ campaignId }),
    });

    if (!res.ok) {
      return 0;
    }

    const data = (await res.json().catch(() => ({}))) as { enqueued?: number };

    return data.enqueued ?? 0;
  } catch (err) {
    console.error('[marketing] triggerCampaignRun error:', err);
    return 0;
  }
}

/**
 * Retry a single failed generation job: clean up the dead asset + job rows, then
 * re-enqueue generation for that product on the campaign. Durable — the new job
 * runs on the marketing worker's Durable Object regardless of session.
 */
export async function retryFailedJob(env: Env, projectId: string, jobId: string): Promise<boolean> {
  const job = await queryOne<{
    campaign_id: string;
    product_id: string | null;
    asset_id: string | null;
    selected_media_json: string | null;
  }>(
    env.DB,
    `SELECT campaign_id, product_id, asset_id, selected_media_json FROM marketing_jobs WHERE id = ? AND project_id = ?`,
    jobId,
    projectId,
  );

  if (!job || !job.product_id) {
    return false;
  }

  // remove the failed asset (and its vault link) so the retry starts clean
  if (job.asset_id) {
    await execute(env.DB, `DELETE FROM marketing_asset_links WHERE asset_id = ?`, job.asset_id).catch(() => undefined);
    await execute(env.DB, `DELETE FROM project_assets WHERE id = ?`, job.asset_id).catch(() => undefined);
  }

  /**
   * Interactive jobs carry the user's approved media + prompt on the row, so we
   * re-run the SAME job in place (reset its lifecycle, then re-dispatch) instead
   * of deleting + recreating a generic campaign job — the retry then reproduces
   * exactly what the user selected.
   */
  if (job.selected_media_json) {
    await execute(
      env.DB,
      `UPDATE marketing_jobs
         SET status = 'queued', attempt_count = 0, asset_id = NULL, error_message = NULL,
             started_at = NULL, completed_at = NULL, updated_at = datetime('now')
       WHERE id = ?`,
      jobId,
    ).catch(() => undefined);

    return triggerInteractiveJob(env, projectId, jobId);
  }

  // legacy campaign job — delete the dead row + re-enqueue through the campaign
  await execute(env.DB, `DELETE FROM marketing_jobs WHERE id = ?`, jobId).catch(() => undefined);

  const marketing = (env as unknown as { MARKETING?: Fetcher }).MARKETING;

  if (!marketing?.fetch) {
    return false;
  }

  try {
    const res = await marketing.fetch(`https://marketing.internal/campaign/${encodeURIComponent(projectId)}/retry`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ campaignId: job.campaign_id, productIds: [job.product_id] }),
    });

    return res.ok;
  } catch (err) {
    console.error('[marketing] retryFailedJob error:', err);
    return false;
  }
}

// ── Products + categories + brand ────────────────────────────────────────────────

export async function listProducts(
  env: Env,
  projectId: string,
  opts: { status?: 'active' | 'removed' | 'all'; limit?: number } = {},
): Promise<StoreProductRow[]> {
  const status = opts.status ?? 'active';
  const limit = Math.min(opts.limit ?? 200, 1000);

  if (status === 'all') {
    return queryMany<StoreProductRow>(
      env.DB,
      `SELECT * FROM store_products WHERE project_id = ? ORDER BY last_seen_at DESC LIMIT ?`,
      projectId,
      limit,
    );
  }

  return queryMany<StoreProductRow>(
    env.DB,
    `SELECT * FROM store_products WHERE project_id = ? AND status = ? ORDER BY last_seen_at DESC LIMIT ?`,
    projectId,
    status,
    limit,
  );
}

export async function getProduct(env: Env, projectId: string, productId: string): Promise<StoreProductRow | null> {
  return queryOne<StoreProductRow>(
    env.DB,
    `SELECT * FROM store_products WHERE project_id = ? AND id = ?`,
    projectId,
    productId,
  );
}

export async function listCategories(env: Env, projectId: string): Promise<StoreCategoryRow[]> {
  return queryMany<StoreCategoryRow>(
    env.DB,
    `SELECT * FROM store_categories WHERE project_id = ? ORDER BY products_count DESC, title ASC LIMIT 200`,
    projectId,
  );
}

export async function getBrand(env: Env, projectId: string): Promise<BrandRow | null> {
  return queryOne<BrandRow>(env.DB, `SELECT * FROM project_brand WHERE project_id = ?`, projectId);
}

// ── Campaigns ─────────────────────────────────────────────────────────────────────

export async function listCampaigns(env: Env, projectId: string): Promise<MarketingCampaignRow[]> {
  // run-owned umbrella campaigns (run_id set) are an engine implementation detail; hide them
  return queryMany<MarketingCampaignRow>(
    env.DB,
    `SELECT * FROM marketing_campaigns WHERE project_id = ? AND run_id IS NULL ORDER BY created_at DESC LIMIT 100`,
    projectId,
  );
}

export async function getCampaign(
  env: Env,
  projectId: string,
  campaignId: string,
): Promise<MarketingCampaignRow | null> {
  return queryOne<MarketingCampaignRow>(
    env.DB,
    `SELECT * FROM marketing_campaigns WHERE project_id = ? AND id = ?`,
    projectId,
    campaignId,
  );
}

export interface CreateCampaignInput {
  env: Env;
  projectId: string;
  userId: string;
  name: string;
  contentType: ContentType;
  formatSize: FormatSize;
  scopeKind: ScopeKind;
  scopeRef: string | null;
  schedule: Schedule;
  language?: string | null;
  videoMinSeconds?: number | null;
  videoMaxSeconds?: number | null;
}

export async function createCampaign(input: CreateCampaignInput): Promise<string> {
  const { env, projectId, userId, name, contentType, formatSize, scopeKind, scopeRef, schedule } = input;
  const language = normalizeLanguage(input.language);

  const isMotion = contentType === 'video' || contentType === 'story';
  const duration = isMotion
    ? normalizeDurationRange(input.videoMinSeconds, input.videoMaxSeconds)
    : { min: null, max: null };

  // recurring campaigns get an immediate next_run_at so the scheduler picks them up
  const nextRunExpr =
    schedule === 'daily' ? `datetime('now', '+1 day')` : schedule === 'weekly' ? `datetime('now', '+7 days')` : 'NULL';

  const campaignId = newId('mcmp');
  await execute(
    env.DB,
    `INSERT INTO marketing_campaigns
       (id, project_id, user_id, name, content_type, format_size, scope_kind, scope_ref, schedule, language,
        video_min_seconds, video_max_seconds, status, next_run_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ${nextRunExpr}, datetime('now'), datetime('now'))`,
    campaignId,
    projectId,
    userId,
    name.slice(0, 200),
    contentType,
    formatSize,
    scopeKind,
    scopeRef,
    schedule,
    language,
    duration.min,
    duration.max,
  );

  await writeAuditEvent({
    db: env.DB,
    actorUserId: userId,
    entityType: 'marketing_campaign',
    entityId: campaignId,
    action: 'marketing_campaign_created',
    metadata: { projectId, contentType, schedule, language },
  });

  return campaignId;
}

// ── Interactive studio (per-product, human-in-the-loop) ─────────────────────────

/**
 * Interactive jobs need a campaign row (marketing_jobs.campaign_id is a NOT NULL
 * FK) but aren't user-facing campaigns. We keep ONE hidden umbrella campaign per
 * project, marked with run_id='studio' (a sentinel, not a real run) so the normal
 * campaigns list — which shows only run_id IS NULL rows — never surfaces it. It is
 * stored as content_type='video' to satisfy the campaigns CHECK; the real content
 * type (including 'animated_post') lives on each job + vault link.
 */
async function ensureStudioCampaign(env: Env, projectId: string, userId: string): Promise<string> {
  const existing = await queryOne<{ id: string }>(
    env.DB,
    `SELECT id FROM marketing_campaigns WHERE project_id = ? AND run_id = 'studio' LIMIT 1`,
    projectId,
  );

  if (existing) {
    return existing.id;
  }

  const campaignId = newId('mcmp');
  await execute(
    env.DB,
    `INSERT INTO marketing_campaigns
       (id, project_id, user_id, name, content_type, format_size, scope_kind, scope_ref, schedule, language,
        video_min_seconds, video_max_seconds, status, run_id, next_run_at, created_at, updated_at)
     VALUES (?, ?, ?, 'Interactive Studio', 'video', '1:1', 'single', NULL, 'once', 'English',
        NULL, NULL, 'active', 'studio', NULL, datetime('now'), datetime('now'))`,
    campaignId,
    projectId,
    userId,
  );

  return campaignId;
}

export interface CreateInteractiveJobInput {
  env: Env;
  projectId: string;
  userId: string;
  productId: string;
  contentType: ContentType;
  formatSize: FormatSize;

  /** Ordered media the user selected (with first_frame / last_frame / reference roles). */
  selectedMedia: SelectedMedia[];

  /** The approved generation prompt (user-authored or AI-drafted then edited). */
  prompt: string;
  promptSource: 'user' | 'ai_generated' | 'ai_edited';

  /** Exact clip length (motion only). */
  durationSeconds?: number | null;
}

/**
 * Create + dispatch ONE approved interactive generation job for a single product.
 * The user's selected media + approved prompt are persisted on the job row so the
 * generation endpoint can drive the external image-to-video model. Fires on
 * approval (durable via the marketing worker's Durable Object).
 */
export async function createInteractiveJob(input: CreateInteractiveJobInput): Promise<string> {
  const { env, projectId, userId, productId, contentType, formatSize } = input;
  const campaignId = await ensureStudioCampaign(env, projectId, userId);
  const isMotion = isMotionContentType(contentType);
  const durationSeconds = isMotion ? clampMotionDuration(input.durationSeconds) : null;
  const jobId = newId('mjob');

  await execute(
    env.DB,
    `INSERT INTO marketing_jobs
       (id, project_id, campaign_id, product_id, user_id, content_type, format_size, status,
        selected_media_json, user_prompt, prompt_source, target_duration_seconds, motion_model,
        created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?, ?, ?, ?, datetime('now'), datetime('now'))`,
    jobId,
    projectId,
    campaignId,
    productId,
    userId,
    contentType,
    formatSize,
    stringifyJson(input.selectedMedia ?? []),
    input.prompt.slice(0, 4000),
    input.promptSource,
    durationSeconds,
    isMotion ? MOTION_MODEL : null,
  );

  await writeAuditEvent({
    db: env.DB,
    actorUserId: userId,
    entityType: 'marketing_job',
    entityId: jobId,
    action: 'marketing_interactive_job_created',
    metadata: { projectId, productId, contentType, promptSource: input.promptSource },
  });

  await triggerInteractiveJob(env, projectId, jobId);

  return jobId;
}

/** Dispatch a single interactive job to the marketing worker's Durable Object. */
export async function triggerInteractiveJob(env: Env, projectId: string, jobId: string): Promise<boolean> {
  const marketing = (env as unknown as { MARKETING?: Fetcher }).MARKETING;

  if (!marketing?.fetch) {
    return false;
  }

  try {
    const res = await marketing.fetch(`https://marketing.internal/job/${encodeURIComponent(projectId)}/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jobId }),
    });

    return res.ok;
  } catch (err) {
    console.error('[marketing] triggerInteractiveJob error:', err);

    return false;
  }
}

export async function setCampaignStatus(
  env: Env,
  projectId: string,
  campaignId: string,
  status: 'active' | 'paused' | 'completed',
): Promise<void> {
  await execute(
    env.DB,
    `UPDATE marketing_campaigns SET status = ?, updated_at = datetime('now') WHERE project_id = ? AND id = ?`,
    status,
    projectId,
    campaignId,
  );
}

/** Delete a campaign and all its jobs + vault links. */
export async function deleteCampaign(env: Env, projectId: string, campaignId: string): Promise<void> {
  const jobs = await queryMany<{ id: string; asset_id: string | null }>(
    env.DB,
    `SELECT id, asset_id FROM marketing_jobs WHERE project_id = ? AND campaign_id = ?`,
    projectId,
    campaignId,
  );

  for (const j of jobs) {
    if (j.asset_id) {
      await execute(env.DB, `DELETE FROM marketing_asset_links WHERE asset_id = ?`, j.asset_id).catch(() => undefined);
      await execute(env.DB, `DELETE FROM project_assets WHERE id = ?`, j.asset_id).catch(() => undefined);
    }
  }

  await execute(env.DB, `DELETE FROM marketing_jobs WHERE project_id = ? AND campaign_id = ?`, projectId, campaignId);
  await execute(env.DB, `DELETE FROM marketing_campaigns WHERE project_id = ? AND id = ?`, projectId, campaignId);
}

/** Delete specific vault assets by id (bulk). */
export async function deleteVaultAssets(env: Env, projectId: string, assetIds: string[]): Promise<number> {
  let deleted = 0;

  for (const assetId of assetIds) {
    await execute(
      env.DB,
      `DELETE FROM marketing_asset_links WHERE project_id = ? AND asset_id = ?`,
      projectId,
      assetId,
    ).catch(() => undefined);
    await execute(env.DB, `DELETE FROM project_assets WHERE id = ? AND project_id = ?`, assetId, projectId).catch(
      () => undefined,
    );
    deleted += 1;
  }

  return deleted;
}

/** Delete ALL vault assets for a project. */
export async function deleteAllVaultAssets(env: Env, projectId: string): Promise<number> {
  const assets = await queryMany<{ asset_id: string }>(
    env.DB,
    `SELECT asset_id FROM marketing_asset_links WHERE project_id = ?`,
    projectId,
  );

  for (const a of assets) {
    await execute(env.DB, `DELETE FROM project_assets WHERE id = ?`, a.asset_id).catch(() => undefined);
  }

  await execute(env.DB, `DELETE FROM marketing_asset_links WHERE project_id = ?`, projectId);

  return assets.length;
}

// ── Jobs ────────────────────────────────────────────────────────────────────────

export async function listRecentJobs(env: Env, projectId: string, limit = 50): Promise<MarketingJobRow[]> {
  return queryMany<MarketingJobRow>(
    env.DB,
    `SELECT * FROM marketing_jobs WHERE project_id = ? ORDER BY created_at DESC LIMIT ?`,
    projectId,
    Math.min(limit, 200),
  );
}

export async function getJobCounts(
  env: Env,
  projectId: string,
): Promise<Record<'queued' | 'processing' | 'completed' | 'failed', number>> {
  const rows = await queryMany<{ status: string; n: number }>(
    env.DB,
    `SELECT status, COUNT(*) AS n FROM marketing_jobs WHERE project_id = ? GROUP BY status`,
    projectId,
  );
  const counts = { queued: 0, processing: 0, completed: 0, failed: 0 };

  for (const r of rows) {
    if (r.status in counts) {
      counts[r.status as keyof typeof counts] = r.n;
    }
  }

  return counts;
}

// ── Vault ───────────────────────────────────────────────────────────────────────

export interface VaultAssetRow {
  id: string;
  url: string;
  thumbnail_url: string | null;
  asset_type: string;
  mime_type: string | null;
  save_status: string | null;
  created_at: string;
  content_type: string;
  product_id: string | null;
  campaign_id: string | null;
  product_title: string | null;
  campaign_name: string | null;
  job_id: string | null;
  job_status: string | null;
  job_error: string | null;
  qa_score: number | null;
  qa_verdict: string | null;
  qa_approach: string | null;
}

export async function listVaultAssets(env: Env, projectId: string, limit = 1000): Promise<VaultAssetRow[]> {
  return queryMany<VaultAssetRow>(
    env.DB,
    `SELECT pa.id, pa.url, pa.thumbnail_url, pa.asset_type, pa.mime_type, pa.save_status, pa.created_at,
            mal.content_type, mal.product_id, mal.campaign_id,
            sp.title AS product_title, mc.name AS campaign_name,
            mj.id AS job_id, mj.status AS job_status, mj.error_message AS job_error,
            mj.qa_score AS qa_score, mj.qa_verdict AS qa_verdict, mj.qa_approach AS qa_approach
     FROM marketing_asset_links mal
     JOIN project_assets pa ON pa.id = mal.asset_id
     LEFT JOIN store_products sp ON sp.id = mal.product_id
     LEFT JOIN marketing_campaigns mc ON mc.id = mal.campaign_id
     LEFT JOIN marketing_jobs mj ON mj.id = mal.job_id
     WHERE mal.project_id = ?
     ORDER BY mal.created_at DESC
     LIMIT ?`,
    projectId,
    Math.min(limit, 2000),
  );
}

/** Create the link row that files a generated asset into the marketing vault. */
export async function linkVaultAsset(params: {
  env: Env;
  assetId: string;
  projectId: string;
  campaignId: string | null;
  productId: string | null;
  jobId: string | null;
  contentType: string;
}): Promise<void> {
  const { env, assetId, projectId, campaignId, productId, jobId, contentType } = params;
  await execute(
    env.DB,
    `INSERT INTO marketing_asset_links (asset_id, project_id, campaign_id, product_id, job_id, content_type, created_at)
     VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(asset_id) DO UPDATE SET
       campaign_id = excluded.campaign_id, product_id = excluded.product_id,
       job_id = excluded.job_id, content_type = excluded.content_type`,
    assetId,
    projectId,
    campaignId,
    productId,
    jobId,
    contentType,
  );
}
