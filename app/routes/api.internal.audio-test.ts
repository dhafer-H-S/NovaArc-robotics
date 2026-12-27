/**
 * TEMPORARY smoke-test route for the audio intelligence system.
 * POST /api/internal/audio-test  (gated by INTERNAL_TOKEN)
 *   Body: { projectId, userId, prompt?, instrumental? }
 *   Creates a pending audio row and runs minimax/music-2.6 generation in the
 *   background via ctx.waitUntil (mirrors the real pipeline), returns the row id
 *   immediately so the CF edge ~100s timeout is never hit.
 * GET /api/internal/audio-test?assetId=...  -> current row (poll until saved).
 * DELETE THIS FILE after verification.
 */
import { json, type ActionFunctionArgs, type LoaderFunctionArgs } from '@remix-run/cloudflare';
import { newId } from '~/lib/db/client';
import {
  buildAssetPublicUrl,
  createOrUpdateAssetRecord,
  enqueueAudioJob,
  getAssetById,
  type AudioTrackPlan,
} from '~/lib/media';

function authed(request: Request, env: any): boolean {
  const authHeader = request.headers.get('Authorization') ?? '';
  const internalToken = env.INTERNAL_TOKEN as string | undefined;
  return Boolean(internalToken) && authHeader === `Bearer ${internalToken}`;
}

export async function loader({ request, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;

  if (!authed(request, env)) {
    return json({ error: 'unauthorized' }, { status: 401 });
  }

  const url = new URL(request.url);

  // ?debug=read -> read the KV-stored raw probe result.
  if (url.searchParams.get('debug') === 'read') {
    const e = env as any;
    const stored = await e.SESSIONS?.get?.('audio_probe_result');
    return json({ ok: true, stored: stored ? JSON.parse(stored) : null });
  }

  // ?debug=raw -> kick off ONE direct gateway POST inside waitUntil, store the
  // result/timing in KV, return immediately. Removes edge + curl timeouts from the path.
  if (url.searchParams.get('debug') === 'raw') {
    const e = env as any;
    const accountId = (e.CLOUDFLARE_ACCOUNT_ID || e.CF_ACCOUNT_ID || '').trim();
    const token = (
      e.CLOUDFLARE_AI_IMAGE_TOKEN ||
      e.CF_AI_IMAGE_TOKEN ||
      e.CLOUDFLARE_AI_TOKEN ||
      e.CF_AI_TOKEN ||
      e.CLOUDFLARE_API_TOKEN ||
      ''
    ).trim();
    const gatewayId = (e.CLOUDFLARE_AI_GATEWAY_ID || e.CF_AI_GATEWAY_ID || 'default').trim();

    if (!accountId || !token) {
      return json({ ok: false, hasAccount: Boolean(accountId), hasToken: Boolean(token) });
    }

    await e.SESSIONS?.put?.('audio_probe_result', JSON.stringify({ status: 'running', startedAt: Date.now() }));

    // Run INLINE (not waitUntil) so the Worker stays alive for the whole open
    // request (~100s edge budget) instead of the ~30s waitUntil grace. This
    // measures minimax's true synchronous duration.
    const started = Date.now();
    try {
      const ctrl = new AbortController();
      const to = setTimeout(() => ctrl.abort(), 98_000);
      const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/run`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          'cf-aig-gateway-id': gatewayId,
        },
        body: JSON.stringify({
          model: 'minimax/music-2.6',
          input: {
            prompt: 'Short uplifting instrumental jingle, warm piano, hopeful, 90 BPM',
            is_instrumental: true,
            lyrics_optimizer: false,
            format: 'mp3',
            bitrate: 128000,
            sample_rate: 44100,
          },
        }),
        signal: ctrl.signal,
      });
      clearTimeout(to);
      const text = await res.text();
      let parsed: any = null;
      try {
        parsed = JSON.parse(text);
      } catch {
        /* keep raw */
      }
      const result = parsed?.result ?? parsed?.data ?? parsed;
      return json({
        status: 'done',
        httpStatus: res.status,
        elapsedMs: Date.now() - started,
        hasResultAudio: typeof result?.audio === 'string',
        audioPrefix: typeof result?.audio === 'string' ? result.audio.slice(0, 90) : null,
        requestId: result?.request_id ?? result?.job_id ?? result?.task_id ?? result?.id ?? parsed?.request_id ?? null,
        rawHead: text.slice(0, 900),
      });
    } catch (err) {
      return json({
        status: 'error',
        elapsedMs: Date.now() - started,
        aborted: err instanceof Error && err.name === 'AbortError',
        error: err instanceof Error ? `${err.name}: ${err.message}` : String(err),
      });
    }
  }

  const assetId = url.searchParams.get('assetId');

  if (!assetId) {
    return json({ error: 'assetId required' }, { status: 400 });
  }

  const row = await getAssetById(env, assetId);

  if (!row) {
    return json({ ok: false, found: false });
  }

  return json({
    ok: true,
    found: true,
    asset: {
      id: row.id,
      asset_type: row.asset_type,
      save_status: row.save_status,
      url: row.url,
      storage_key: row.storage_key,
      mime_type: row.mime_type,
      file_size_bytes: row.file_size_bytes,
      audio_format: row.audio_format,
      audio_is_instrumental: row.audio_is_instrumental,
      has_audio: row.has_audio,
      model_used: row.model_used,
    },
  });
}

export async function action({ request, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;

  if (request.method !== 'POST') {
    return json({ error: 'POST only' }, { status: 405 });
  }

  if (!authed(request, env)) {
    return json({ error: 'unauthorized' }, { status: 401 });
  }

  const body = (await request.json().catch(() => ({}))) as {
    projectId?: string;
    userId?: string;
    prompt?: string;
    instrumental?: boolean;
  };

  if (!body.projectId || !body.userId) {
    return json({ error: 'projectId and userId required' }, { status: 400 });
  }

  try {
    const track: AudioTrackPlan = {
      id: 'smoke_test_track',
      type: 'background_music',
      purpose: 'background_music',
      prompt:
        body.prompt ??
        'Uplifting cinematic corporate background music, soft piano and warm strings, gentle build, hopeful and premium, 90 BPM, seamless loop',
      is_instrumental: body.instrumental ?? true,
      lyrics_optimizer: false,
      lyrics: null,
      duration_hint: 20,
      placement: 'global background loop',
      mute_source_video: true,
      format: 'mp3',
      bitrate: 128000,
      sample_rate: 44100,
    };

    // Pending row (mirrors createPendingAudioRow) so we have a stable id to poll.
    const assetId = newId('ast');
    const storageKey = `projects/${body.projectId}/audio/${assetId}.mp3`;
    const pending = await createOrUpdateAssetRecord(env, {
      id: assetId,
      projectId: body.projectId,
      userId: body.userId,
      source: 'ai_generated',
      assetType: 'audio',
      purpose: track.type,
      filename: `${assetId}.mp3`,
      originalName: `${track.id}.mp3`,
      extension: 'mp3',
      mimeType: 'audio/mpeg',
      url: buildAssetPublicUrl(env, assetId),
      storageKey,
      promptUsed: track.prompt,
      modelUsed: 'minimax/music-2.6',
      audioFormat: 'mp3',
      audioIsInstrumental: track.is_instrumental,
      hasAudio: true,
      saveStatus: 'pending',
    });

    // Offload the 90-101s generation to the collab worker's AudioJobRoom DO.
    const enqueued = await enqueueAudioJob({
      env,
      projectId: body.projectId,
      userId: body.userId,
      asset: pending,
      track,
    });

    return json({ ok: true, enqueued, assetId, poll: `/api/internal/audio-test?assetId=${assetId}` });
  } catch (err) {
    return json({ ok: false, error: err instanceof Error ? `${err.message}\n${err.stack ?? ''}` : String(err) }, { status: 500 });
  }
}
