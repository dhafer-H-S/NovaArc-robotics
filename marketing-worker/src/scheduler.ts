/**
 * Always-on scheduler tick (cron-driven).
 *
 *   1. Advance recurring campaigns whose next run is due.
 *   2. Re-scrape connected stores daily so newly added products are detected;
 *      StoreIngestRoom auto-generates content for genuinely new products.
 */
import type { MarketingEnv, IngestJob } from './types';
import { enqueueCampaignJobs, advanceQueuedJobs } from './campaign';
import { signBody } from './hmac';

const RESCRAPE_INTERVAL_HOURS = 24;

interface DueCampaign {
  id: string;
  project_id: string;
  schedule: 'daily' | 'weekly';
}

interface OrgRow {
  project_id: string;
  user_id: string;
  store_url: string;
}

function nextRunExpr(schedule: 'daily' | 'weekly'): string {
  return schedule === 'weekly' ? "datetime('now', '+7 days')" : "datetime('now', '+1 day')";
}

export async function runScheduledTick(env: MarketingEnv): Promise<void> {
  await advanceRecurringCampaigns(env);
  await advanceQueuedJobs(env);
  await rescrapeStaleStores(env);
  await finalizeOpenRuns(env);
}

/**
 * Ping the Pages app to finalize autonomous runs (set terminal status + write
 * the delivery report) for users who have logged out. The generation itself
 * already ran on the Durable Objects; this only settles the run-level state.
 */
async function finalizeOpenRuns(env: MarketingEnv): Promise<void> {
  const secret = env.MARKETING_HMAC_SECRET;
  const appUrl = env.PUBLIC_APP_URL;

  if (!secret || !appUrl) {
    return;
  }

  try {
    const body = JSON.stringify({ at: Date.now() });
    const headers = await signBody(secret, body);
    await fetch(`${appUrl.replace(/\/$/, '')}/api/internal/marketing/finalize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body,
    });
  } catch (err) {
    console.error('[marketing][finalizeOpenRuns]', err);
  }
}

/** Enqueue jobs for recurring campaigns whose next_run_at is due, then reschedule. */
async function advanceRecurringCampaigns(env: MarketingEnv): Promise<void> {
  const due = await env.DB.prepare(
    `SELECT id, project_id, schedule
     FROM marketing_campaigns
     WHERE status = 'active' AND schedule IN ('daily', 'weekly')
       AND (next_run_at IS NULL OR next_run_at <= datetime('now'))
     LIMIT 100`,
  )
    .all<DueCampaign>()
    .then((r) => r.results);

  for (const campaign of due) {
    try {
      await enqueueCampaignJobs(env, campaign.project_id, campaign.id);
      await env.DB.prepare(
        `UPDATE marketing_campaigns
         SET next_run_at = ${nextRunExpr(campaign.schedule)}, updated_at = datetime('now')
         WHERE id = ?`,
      )
        .bind(campaign.id)
        .run();
    } catch (err) {
      console.error(`[marketing][scheduler] campaign ${campaign.id} failed:`, err);
    }
  }
}

/** Trigger a durable re-scrape for stores not scraped within the interval. */
async function rescrapeStaleStores(env: MarketingEnv): Promise<void> {
  const stale = await env.DB.prepare(
    `SELECT project_id, user_id, store_url
     FROM marketing_orgs
     WHERE ingest_status = 'ready'
       AND (last_scraped_at IS NULL OR last_scraped_at <= datetime('now', '-${RESCRAPE_INTERVAL_HOURS} hours'))
     LIMIT 50`,
  )
    .all<OrgRow>()
    .then((r) => r.results);

  for (const org of stale) {
    try {
      const job: IngestJob = {
        projectId: org.project_id,
        userId: org.user_id,
        storeUrl: org.store_url,
        platform: 'shopify',
        isRescrape: true,
      };
      const id = env.STORE_INGEST.idFromName(org.project_id);
      const room = env.STORE_INGEST.get(id);
      await room.fetch('https://ingest.internal/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(job),
      });
    } catch (err) {
      console.error(`[marketing][scheduler] re-scrape ${org.project_id} failed:`, err);
    }
  }
}
