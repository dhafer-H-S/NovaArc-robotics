/**
 * Campaign expansion — turn a marketing_campaign into per-product generation
 * jobs, each dispatched to its own MarketingJobRoom DO for durable execution.
 *
 * Shared by the HTTP router (manual "Run campaign") and the cron scheduler
 * (recurring campaigns + new-product auto-generation).
 */
import type { MarketingEnv, GenerationJob } from './types';

interface CampaignRow {
  id: string;
  project_id: string;
  user_id: string;
  content_type: 'poster' | 'video' | 'animated_post' | 'story';
  format_size: string;
  scope_kind: 'all' | 'category' | 'single';
  scope_ref: string | null;
  language: string;
  video_min_seconds: number | null;
  video_max_seconds: number | null;
  status: string;
}

/** Resolve the active products a campaign targets. */
async function resolveScopedProductIds(
  env: MarketingEnv,
  projectId: string,
  campaign: CampaignRow,
  limit = 1000,
): Promise<string[]> {
  if (campaign.scope_kind === 'single' && campaign.scope_ref) {
    const rows = await env.DB.prepare(
      `SELECT id FROM store_products WHERE project_id = ? AND id = ? AND status = 'active'`,
    )
      .bind(projectId, campaign.scope_ref)
      .all<{ id: string }>();
    return rows.results.map((r) => r.id);
  }

  if (campaign.scope_kind === 'category' && campaign.scope_ref) {
    const rows = await env.DB.prepare(
      `SELECT sp.id FROM store_products sp
       WHERE sp.project_id = ? AND sp.status = 'active'
         AND sp.product_type = (SELECT title FROM store_categories WHERE id = ?)
       ORDER BY sp.last_seen_at DESC LIMIT ?`,
    )
      .bind(projectId, campaign.scope_ref, limit)
      .all<{ id: string }>();
    return rows.results.map((r) => r.id);
  }

  const rows = await env.DB.prepare(
    `SELECT id FROM store_products WHERE project_id = ? AND status = 'active' ORDER BY last_seen_at DESC LIMIT ?`,
  )
    .bind(projectId, limit)
    .all<{ id: string }>();

  return rows.results.map((r) => r.id);
}

function newJobId(): string {
  return `mjob_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
}

async function dispatchJob(env: MarketingEnv, job: GenerationJob): Promise<void> {
  const id = env.MARKETING_JOBS.idFromName(job.jobId);
  const room = env.MARKETING_JOBS.get(id);
  await room.fetch('https://job.internal/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(job),
  });
}

/**
 * Mark a job as dispatched the moment its DO has accepted it. This flips the row
 * out of the `status='queued' AND attempt_count=0` selection window so a
 * concurrent advanceQueuedJobs() call (triggered by another job completing)
 * cannot re-select and double-dispatch the same job before its DO alarm fires.
 */
async function markDispatched(env: MarketingEnv, jobId: string): Promise<void> {
  await env.DB.prepare(
    `UPDATE marketing_jobs
     SET status = 'processing', attempt_count = 1,
         started_at = COALESCE(started_at, datetime('now')), updated_at = datetime('now')
     WHERE id = ? AND attempt_count = 0`,
  )
    .bind(jobId)
    .run();
}

async function getCampaign(env: MarketingEnv, projectId: string, campaignId: string): Promise<CampaignRow | null> {
  return env.DB.prepare(
    `SELECT id, project_id, user_id, content_type, format_size, scope_kind, scope_ref,
            language, video_min_seconds, video_max_seconds, status
     FROM marketing_campaigns WHERE id = ? AND project_id = ?`,
  )
    .bind(campaignId, projectId)
    .first<CampaignRow>();
}

/**
 * Max jobs to dispatch in one batch. The container can only render ~1-2 at a
 * time, so dispatching more just queues retries. The scheduler advances the
 * next batch once the current one is terminal.
 */
const BATCH_SIZE = 5;

async function insertAndDispatch(
  env: MarketingEnv,
  projectId: string,
  campaign: CampaignRow,
  productIds: string[],
): Promise<number> {
  let enqueued = 0;

  for (const productId of productIds) {
    const jobId = newJobId();
    await env.DB.prepare(
      `INSERT INTO marketing_jobs (id, project_id, campaign_id, product_id, user_id, content_type, format_size, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'queued', datetime('now'), datetime('now'))`,
    )
      .bind(jobId, projectId, campaign.id, productId, campaign.user_id, campaign.content_type, campaign.format_size)
      .run();

    /*
     * only dispatch the first BATCH_SIZE immediately; the rest stay queued and
     * are dispatched by advanceQueuedJobs() as in-flight jobs complete
     */
    if (enqueued < BATCH_SIZE) {
      await dispatchJob(env, {
        jobId,
        projectId,
        campaignId: campaign.id,
        userId: campaign.user_id,
        productId,
        contentType: campaign.content_type,
        formatSize: campaign.format_size,
        language: campaign.language,
        videoMinSeconds: campaign.video_min_seconds,
        videoMaxSeconds: campaign.video_max_seconds,
      });
      await markDispatched(env, jobId);
    }

    enqueued += 1;
  }

  return enqueued;
}

/**
 * Advance queued jobs that haven't been dispatched yet. Called on every job
 * completion and on the scheduler tick. It maintains a steady concurrency of
 * BATCH_SIZE by only dispatching enough jobs to refill the open slots — counting
 * jobs already in flight first. This prevents the concurrency from ballooning
 * (a fresh batch dispatched on every completion would otherwise overwhelm the
 * render container / image API and stall a large campaign).
 */
export async function advanceQueuedJobs(env: MarketingEnv): Promise<number> {
  // Count jobs already in flight (dispatched, not yet terminal). A dispatched
  // job is marked attempt_count>=1 immediately (markDispatched), so it leaves
  // the queued window even before its DO alarm flips it to 'processing'.
  const inflight = await env.DB.prepare(
    `SELECT COUNT(*) AS n
     FROM marketing_jobs j
     JOIN marketing_campaigns c ON c.id = j.campaign_id
     WHERE c.status = 'active'
       AND (j.status = 'processing' OR (j.status = 'queued' AND j.attempt_count >= 1))`,
  ).first<{ n: number }>();

  const slots = Math.max(0, BATCH_SIZE - (inflight?.n ?? 0));

  if (slots === 0) {
    return 0;
  }

  const queued = await env.DB.prepare(
    `SELECT j.id, j.project_id, j.campaign_id, j.product_id, j.user_id,
            c.content_type, c.format_size, c.language, c.video_min_seconds, c.video_max_seconds
     FROM marketing_jobs j
     JOIN marketing_campaigns c ON c.id = j.campaign_id
     WHERE j.status = 'queued'
       AND c.status = 'active'
       AND j.attempt_count = 0
     ORDER BY j.created_at ASC
     LIMIT ?`,
  )
    .bind(slots)
    .all<{
      id: string;
      project_id: string;
      campaign_id: string;
      product_id: string;
      user_id: string;
      content_type: string;
      format_size: string;
      language: string | null;
      video_min_seconds: number | null;
      video_max_seconds: number | null;
    }>();

  let dispatched = 0;

  for (const row of queued.results) {
    try {
      await dispatchJob(env, {
        jobId: row.id,
        projectId: row.project_id,
        campaignId: row.campaign_id,
        userId: row.user_id,
        productId: row.product_id,
        contentType: row.content_type as 'poster' | 'video' | 'animated_post' | 'story',
        formatSize: row.format_size,
        language: row.language,
        videoMinSeconds: row.video_min_seconds,
        videoMaxSeconds: row.video_max_seconds,
      });
      // Mark dispatched immediately so a concurrent advance can't re-select it.
      await markDispatched(env, row.id);
      dispatched += 1;
    } catch {
      // Leave the job queued (attempt_count=0) so a later tick retries dispatch.
    }
  }

  return dispatched;
}

/** Enqueue generation jobs for every product in a campaign's scope. */
export async function enqueueCampaignJobs(env: MarketingEnv, projectId: string, campaignId: string): Promise<number> {
  const campaign = await getCampaign(env, projectId, campaignId);

  if (!campaign || campaign.status === 'paused') {
    return 0;
  }

  const productIds = await resolveScopedProductIds(env, projectId, campaign);
  const enqueued = await insertAndDispatch(env, projectId, campaign, productIds);

  await env.DB.prepare(
    `UPDATE marketing_campaigns SET last_run_at = datetime('now'), updated_at = datetime('now') WHERE id = ?`,
  )
    .bind(campaign.id)
    .run();

  return enqueued;
}

/**
 * Enqueue generation jobs for a specific set of products in a campaign — used by
 * the scheduler when it detects newly added products and wants content only for
 * those, regardless of the campaign's normal scope.
 */
export async function enqueueCampaignJobsForProducts(
  env: MarketingEnv,
  projectId: string,
  campaignId: string,
  productIds: string[],
): Promise<number> {
  if (productIds.length === 0) {
    return 0;
  }

  const campaign = await getCampaign(env, projectId, campaignId);

  if (!campaign || campaign.status === 'paused') {
    return 0;
  }

  return insertAndDispatch(env, projectId, campaign, productIds);
}

/**
 * Dispatch a single already-inserted interactive job (created by the Pages app
 * with the user's approved media + prompt on the row) to its Durable Object.
 * Unlike campaign expansion, the job row already exists — we just resolve its
 * campaign context and hand it to a MarketingJobRoom for durable execution.
 */
export async function dispatchInteractiveJob(env: MarketingEnv, projectId: string, jobId: string): Promise<boolean> {
  const row = await env.DB.prepare(
    `SELECT j.id, j.project_id, j.campaign_id, j.product_id, j.user_id, j.content_type, j.format_size,
            j.target_duration_seconds, c.language
     FROM marketing_jobs j
     JOIN marketing_campaigns c ON c.id = j.campaign_id
     WHERE j.id = ? AND j.project_id = ? AND j.status = 'queued' AND j.attempt_count = 0`,
  )
    .bind(jobId, projectId)
    .first<{
      id: string;
      project_id: string;
      campaign_id: string;
      product_id: string | null;
      user_id: string;
      content_type: string;
      format_size: string;
      target_duration_seconds: number | null;
      language: string | null;
    }>();

  if (!row || !row.product_id) {
    return false;
  }

  // exact duration: the interactive flow pins min=max so the model gets one length
  const dur = row.target_duration_seconds ?? null;

  await dispatchJob(env, {
    jobId: row.id,
    projectId: row.project_id,
    campaignId: row.campaign_id,
    userId: row.user_id,
    productId: row.product_id,
    contentType: row.content_type as 'poster' | 'video' | 'animated_post' | 'story',
    formatSize: row.format_size,
    language: row.language,
    videoMinSeconds: dur,
    videoMaxSeconds: dur,
  });
  await markDispatched(env, row.id);

  return true;
}
