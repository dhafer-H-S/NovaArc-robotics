/**
 * MarketingJobRoom — Durable Object that generates one piece of marketing
 * content (poster / video / story) for a single product.
 *
 * The heavy work (creative brief → image model / Remotion render → R2 → vault)
 * lives in the Pages app so app/lib/media.ts and the render container are not
 * duplicated. This DO provides durability:
 *   - Posters complete in a single HMAC call.
 *   - Videos / stories render asynchronously (any exact duration via Remotion), so
 *     the DO starts the render then polls it across alarm ticks until it is done.
 * Genuine failures retry with exponential backoff; an in-progress render simply
 * reschedules a short poll (not counted as a failure).
 */
import type { MarketingEnv, GenerationJob } from './types';
import { signBody } from './hmac';
import { advanceQueuedJobs } from './campaign';

const MAX_ATTEMPTS = 6;
// The Pages endpoint may need to cold-boot the Remotion container on the first
// call (install + bundle), so give it a generous budget before treating as timeout.
const GENERATE_TIMEOUT_MS = 280_000;
const RENDER_POLL_MS = 6_000;
// ~25 min of polling at 6s — comfortably covers the container's 18 min render cap.
const MAX_RENDER_POLLS = 250;
// A transient 5xx / network blip while STARTING (before a render is in flight) is
// retried as a short pending tick instead of burning a hard attempt.
const MAX_START_RETRIES = 6;

type DriveResult = { kind: 'done'; assetId: string } | { kind: 'pending'; job: GenerationJob };

export class MarketingJobRoom {
  private state: DurableObjectState;
  private env: MarketingEnv;

  constructor(state: DurableObjectState, env: MarketingEnv) {
    this.state = state;
    this.env = env;
  }

  /** Fire-and-forget: dispatch the next batch of queued jobs. */
  private advanceQueue(): void {
    advanceQueuedJobs(this.env).catch(() => undefined);
  }

  async fetch(request: Request): Promise<Response> {
    if (request.method !== 'POST') return new Response('POST only', { status: 405 });

    let job: GenerationJob;
    try {
      job = (await request.json()) as GenerationJob;
    } catch {
      return Response.json({ ok: false, error: 'invalid job payload' }, { status: 400 });
    }
    if (!job.jobId || !job.projectId || !job.productId) {
      return Response.json({ ok: false, error: 'missing job fields' }, { status: 400 });
    }

    job.attempt = 0;
    job.pollCount = 0;
    job.startRetries = 0;
    await this.state.storage.put('job', job);
    await this.state.storage.setAlarm(Date.now());
    return Response.json({ ok: true, queued: true, jobId: job.jobId });
  }

  async alarm(): Promise<void> {
    const job = (await this.state.storage.get<GenerationJob>('job')) ?? null;
    if (!job) return;

    const attempt = (job.attempt ?? 0) + 1;

    await this.env.DB.prepare(
      `UPDATE marketing_jobs SET status = 'processing', attempt_count = ?, started_at = COALESCE(started_at, datetime('now')), updated_at = datetime('now') WHERE id = ?`,
    )
      .bind(attempt, job.jobId)
      .run()
      .catch(() => undefined);

    try {
      const result = await this.drive(job);

      if (result.kind === 'pending') {
        // Render still in flight — persist continuation state and poll again soon.
        await this.state.storage.put('job', result.job);
        await this.state.storage.setAlarm(Date.now() + RENDER_POLL_MS);
        return;
      }

      await this.env.DB.prepare(
        `UPDATE marketing_jobs SET status = 'completed', asset_id = ?, completed_at = datetime('now'), updated_at = datetime('now') WHERE id = ?`,
      )
        .bind(result.assetId, job.jobId)
        .run();
      await this.state.storage.delete('job');
      console.log(`[MarketingJob] completed ${job.jobId} asset=${result.assetId}`);

      // trigger the next batch of queued jobs (fire-and-forget)
      this.advanceQueue();
    } catch (err) {
      console.error(`[MarketingJob] attempt ${attempt} failed for ${job.jobId}:`, err);
      if (attempt >= MAX_ATTEMPTS) {
        await this.env.DB.prepare(
          `UPDATE marketing_jobs SET status = 'failed', error_message = ?, updated_at = datetime('now') WHERE id = ?`,
        )
          .bind(String(err).slice(0, 500), job.jobId)
          .run()
          .catch(() => undefined);
        await this.state.storage.delete('job');

        // trigger the next batch even on permanent failure
        this.advanceQueue();
        return;
      }
      job.attempt = attempt;
      await this.state.storage.put('job', job);
      const delayMs = Math.min(120_000, 15_000 * Math.pow(2, Math.max(0, attempt - 1)));
      await this.state.storage.setAlarm(Date.now() + delayMs);
    }
  }

  /**
   * Advance the job by one step against the Pages internal endpoint. Returns
   * `done` with the asset id, or `pending` (render still running) to reschedule.
   * Throws on a genuine failure (handled by the backoff path).
   */
  private async drive(job: GenerationJob): Promise<DriveResult> {
    const secret = this.env.MARKETING_HMAC_SECRET;
    if (!secret) throw new Error('MARKETING_HMAC_SECRET not configured on marketing worker.');

    const body = JSON.stringify({
      jobId: job.jobId,
      projectId: job.projectId,
      campaignId: job.campaignId,
      userId: job.userId,
      productId: job.productId,
      contentType: job.contentType,
      formatSize: job.formatSize,
      language: job.language ?? null,
      videoMinSeconds: job.videoMinSeconds ?? null,
      videoMaxSeconds: job.videoMaxSeconds ?? null,
      // Render continuation (null on the first call).
      assetId: job.assetId ?? null,
      renderJobId: job.renderJobId ?? null,
    });
    const signed = await signBody(secret, body);

    // A transient failure while STARTING (no render in flight yet) — e.g. a cold
    // container boot returning a 502 or a network blip — is soft-retried as a
    // short pending tick rather than burning a hard attempt. Once a renderJobId
    // exists the render is durable in the container and we only poll it.
    const softRetryStart = (reason: string): DriveResult | null => {
      if (job.renderJobId) {
        return null;
      }

      const startRetries = (job.startRetries ?? 0) + 1;
      if (startRetries > MAX_START_RETRIES) {
        return null;
      }

      console.warn(`[MarketingJob] transient start failure (${reason}) for ${job.jobId}, soft-retry ${startRetries}`);
      return { kind: 'pending', job: { ...job, startRetries } };
    };

    const ctrl = new AbortController();
    const to = setTimeout(() => ctrl.abort(), GENERATE_TIMEOUT_MS);
    try {
      let res: Response;
      try {
        res = await fetch(`${this.env.PUBLIC_APP_URL}/api/internal/marketing/generate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...signed },
          body,
          signal: ctrl.signal,
        });
      } catch (netErr) {
        const soft = softRetryStart('network');
        if (soft) {
          return soft;
        }
        throw netErr;
      }

      const text = await res.text();
      if (!res.ok) {
        // 5xx / 429 are transient (cold boot, gateway, rate limit) → soft-retry start.
        if (res.status >= 500 || res.status === 429) {
          const soft = softRetryStart(`http ${res.status}`);
          if (soft) {
            return soft;
          }
        }
        throw new Error(`generation endpoint ${res.status}: ${text.slice(0, 300)}`);
      }
      let parsed: any = null;
      try {
        parsed = JSON.parse(text);
      } catch {
        throw new Error('generation endpoint returned non-JSON');
      }
      if (!parsed?.ok) {
        throw new Error(`generation failed: ${parsed?.error ?? 'unknown'}`);
      }

      // Render in progress — capture continuation state and keep polling.
      if (parsed.rendering) {
        const pollCount = (job.pollCount ?? 0) + 1;
        if (pollCount > MAX_RENDER_POLLS) {
          throw new Error('render timed out');
        }
        return {
          kind: 'pending',
          job: {
            ...job,
            assetId: parsed.assetId ?? job.assetId ?? null,
            renderJobId: parsed.renderJobId ?? job.renderJobId ?? null,
            pollCount,
          },
        };
      }

      if (!parsed.assetId) {
        throw new Error('generation produced no asset');
      }
      return { kind: 'done', assetId: parsed.assetId as string };
    } finally {
      clearTimeout(to);
    }
  }
}
