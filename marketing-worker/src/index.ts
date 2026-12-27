/**
 * nova-arc-marketing — always-on worker entrypoint.
 *
 * HTTP routes (called by the Pages app via the MARKETING service binding):
 *   GET  /health
 *   POST /ingest/:projectId          → (re-)scrape a store + extract Brand DNA
 *   POST /campaign/:projectId/run     → enqueue generation jobs for a campaign
 *   POST /campaign/:projectId/retry   → re-enqueue generation for specific products
 *
 * scheduled() (cron): advance recurring campaigns + detect new products.
 */
import type { MarketingEnv, IngestJob } from './types';
import { StoreIngestRoom } from './store-ingest';
import { MarketingJobRoom } from './marketing-job';
import { runScheduledTick } from './scheduler';
import { enqueueCampaignJobs, enqueueCampaignJobsForProducts, advanceQueuedJobs, dispatchInteractiveJob } from './campaign';

export { StoreIngestRoom, MarketingJobRoom };

const PROJECT_ID_RE = /^[\w-]{1,128}$/;

export default {
  async fetch(request: Request, env: MarketingEnv): Promise<Response> {
    const url = new URL(request.url);
    const parts = url.pathname.split('/').filter(Boolean);
    const [segment, projectId, sub] = parts;

    if (segment === 'health' && !projectId && request.method === 'GET') {
      return Response.json({ ok: true, service: 'nova-arc-marketing', ts: Date.now() });
    }

    // POST /ingest/:projectId — kick off a durable scrape on a StoreIngestRoom.
    if (segment === 'ingest') {
      if (request.method !== 'POST') return new Response('POST only', { status: 405 });
      if (!projectId || !PROJECT_ID_RE.test(projectId)) {
        return new Response('invalid projectId', { status: 400 });
      }
      let job: IngestJob;
      try {
        job = (await request.json()) as IngestJob;
      } catch {
        return Response.json({ ok: false, error: 'invalid job payload' }, { status: 400 });
      }
      job.projectId = projectId;
      const id = env.STORE_INGEST.idFromName(projectId);
      const room = env.STORE_INGEST.get(id);
      return room.fetch('https://ingest.internal/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(job),
      });
    }

    // POST /campaign/:projectId/run — enqueue generation jobs for a campaign.
    if (segment === 'campaign' && sub === 'run') {
      if (request.method !== 'POST') return new Response('POST only', { status: 405 });
      if (!projectId || !PROJECT_ID_RE.test(projectId)) {
        return new Response('invalid projectId', { status: 400 });
      }
      let body: { campaignId?: string };
      try {
        body = (await request.json()) as { campaignId?: string };
      } catch {
        return Response.json({ ok: false, error: 'invalid payload' }, { status: 400 });
      }
      if (!body.campaignId) {
        return Response.json({ ok: false, error: 'campaignId required' }, { status: 400 });
      }
      const enqueued = await enqueueCampaignJobs(env, projectId, body.campaignId);
      return Response.json({ ok: true, enqueued });
    }

    // POST /campaign/:projectId/retry — re-enqueue generation for specific products.
    if (segment === 'campaign' && sub === 'retry') {
      if (request.method !== 'POST') return new Response('POST only', { status: 405 });
      if (!projectId || !PROJECT_ID_RE.test(projectId)) {
        return new Response('invalid projectId', { status: 400 });
      }
      let body: { campaignId?: string; productIds?: string[] };
      try {
        body = (await request.json()) as { campaignId?: string; productIds?: string[] };
      } catch {
        return Response.json({ ok: false, error: 'invalid payload' }, { status: 400 });
      }
      if (!body.campaignId || !Array.isArray(body.productIds) || body.productIds.length === 0) {
        return Response.json({ ok: false, error: 'campaignId and productIds required' }, { status: 400 });
      }
      const enqueued = await enqueueCampaignJobsForProducts(env, projectId, body.campaignId, body.productIds);
      return Response.json({ ok: true, enqueued });
    }

    // POST /job/:projectId/run — dispatch a single approved interactive job (created by Pages).
    if (segment === 'job' && sub === 'run') {
      if (request.method !== 'POST') return new Response('POST only', { status: 405 });
      if (!projectId || !PROJECT_ID_RE.test(projectId)) {
        return new Response('invalid projectId', { status: 400 });
      }
      let body: { jobId?: string };
      try {
        body = (await request.json()) as { jobId?: string };
      } catch {
        return Response.json({ ok: false, error: 'invalid payload' }, { status: 400 });
      }
      if (!body.jobId) {
        return Response.json({ ok: false, error: 'jobId required' }, { status: 400 });
      }
      const dispatched = await dispatchInteractiveJob(env, projectId, body.jobId);
      return Response.json({ ok: dispatched, dispatched: dispatched ? 1 : 0 });
    }

    // POST /advance — dispatch the next batch of queued jobs (called after a job completes)
    if (segment === 'advance' && request.method === 'POST') {
      const dispatched = await advanceQueuedJobs(env);
      return Response.json({ ok: true, dispatched });
    }

    return new Response('not found', { status: 404 });
  },

  async scheduled(_event: ScheduledController, env: MarketingEnv, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(runScheduledTick(env).catch((err) => console.error('[marketing][scheduled]', err)));
  },
};
