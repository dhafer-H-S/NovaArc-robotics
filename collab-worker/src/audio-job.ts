/**
 * AudioJobRoom — Durable Object that generates audio tracks.
 *
 * Audio generation path:
 *   - music / bgm / sfx / song: minimax/music-2.6
 *
 * Audio generation can exceed Pages waitUntil limits, so the Pages app enqueues
 * a job here (via COLLAB binding) and the DO alarm performs the long-running work.
 */

export interface AudioJobEnv {
  AUDIO_JOBS: DurableObjectNamespace;
  DB: D1Database;
  R2: R2Bucket;
  CLOUDFLARE_ACCOUNT_ID?: string;
  CF_ACCOUNT_ID?: string;
  CLOUDFLARE_AI_IMAGE_TOKEN?: string;
  CF_AI_IMAGE_TOKEN?: string;
  CLOUDFLARE_AI_TOKEN?: string;
  CF_AI_TOKEN?: string;
  CLOUDFLARE_API_TOKEN?: string;
  CLOUDFLARE_AI_GATEWAY_ID?: string;
  CF_AI_GATEWAY_ID?: string;
}

interface AudioJob {
  projectId: string;
  userId: string;
  assetId: string;
  storageKey: string;
  mimeType: string;
  durationSeconds: number | null;
  trackType?: string;
  /** ONLY the fields minimax/music-2.6 accepts — assembled by the Pages app. */
  input: Record<string, unknown>;
  attempt?: number;
}

const MUSIC_MODEL = 'minimax/music-2.6';
const MAX_ATTEMPTS = 4;
const FETCH_TIMEOUT_MS = 170_000;
// Vocal/song-style generations can run noticeably longer than instrumental
// music. Give them a larger request budget before treating as timeout.
const VOCAL_FETCH_TIMEOUT_MS = 320_000;

const MP3_BITRATE_TABLE: number[][] = [
  // MPEG 2.5
  [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256],
  // Reserved
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  // MPEG 2
  [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256, 320],
  // MPEG 1
  [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448, 0],
];

const MP3_SAMPLE_RATE_TABLE: number[][] = [
  // MPEG 2.5
  [11025, 12000, 8000, 0],
  // Reserved
  [0, 0, 0, 0],
  // MPEG 2
  [22050, 24000, 16000, 0],
  // MPEG 1
  [44100, 48000, 32000, 0],
];

export class AudioJobRoom {
  private state: DurableObjectState;
  private env: AudioJobEnv;

  constructor(state: DurableObjectState, env: AudioJobEnv) {
    this.state = state;
    this.env = env;
  }

  async fetch(request: Request): Promise<Response> {
    if (request.method !== 'POST') {
      return new Response('POST only', { status: 405 });
    }

    let job: AudioJob;
    try {
      job = (await request.json()) as AudioJob;
    } catch {
      return Response.json({ ok: false, error: 'invalid job payload' }, { status: 400 });
    }

    if (!job.projectId || !job.assetId || !job.storageKey || !job.input) {
      return Response.json({ ok: false, error: 'missing job fields' }, { status: 400 });
    }

    job.attempt = 0;
    await this.state.storage.put('job', job);
    // Fire as soon as possible — the alarm does the long-running work.
    await this.state.storage.setAlarm(Date.now());

    return Response.json({ ok: true, queued: true, assetId: job.assetId });
  }

  async alarm(): Promise<void> {
    const job = (await this.state.storage.get<AudioJob>('job')) ?? null;

    if (!job) {
      return;
    }

    const attempt = (job.attempt ?? 0) + 1;

    try {
      const generated = await this.generate(job);
      const bytes = generated.bytes;
      const mimeType = generated.mimeType || job.mimeType || 'audio/mpeg';
      const measuredDuration = inferAudioDurationSeconds(bytes, mimeType, job.durationSeconds ?? null);

      await this.env.R2.put(job.storageKey, bytes, {
        httpMetadata: { contentType: mimeType },
        customMetadata: { projectId: job.projectId, userId: job.userId, source: 'ai_generated' },
      });

      // Verify the object is readable before marking the row saved.
      const head = await this.env.R2.head(job.storageKey);

      await this.env.DB.prepare(
        `UPDATE project_assets
         SET storage_key = ?, file_size_bytes = ?, mime_type = ?, has_audio = 1,
             duration_seconds = COALESCE(?, duration_seconds),
             audio_duration_seconds = COALESCE(?, audio_duration_seconds),
             save_status = ?, updated_at = datetime('now')
         WHERE id = ?`,
      )
        .bind(
          job.storageKey,
          bytes.byteLength,
          mimeType,
          measuredDuration,
          measuredDuration,
          head ? 'saved' : 'save_failed',
          job.assetId,
        )
        .run();

      await this.state.storage.delete('job');
      console.log(`[AudioJob] saved ${job.assetId} (${bytes.byteLength} bytes) project=${job.projectId}`);
    } catch (err) {
      console.error(`[AudioJob] attempt ${attempt} failed for ${job.assetId}:`, err);
      if (attempt >= MAX_ATTEMPTS) {
        await this.env.DB.prepare(
          `UPDATE project_assets SET save_status = 'save_failed', updated_at = datetime('now') WHERE id = ?`,
        )
          .bind(job.assetId)
          .run()
          .catch(() => undefined);
        await this.state.storage.delete('job');
        return;
      }

      // Persist incremented attempt and retry with backoff.
      job.attempt = attempt;
      await this.state.storage.put('job', job);
      // Exponential-ish backoff with a cap to reduce immediate retry storms when
      // the upstream model/gateway is under load.
      const delayMs = Math.min(120_000, 15_000 * Math.pow(2, Math.max(0, attempt - 1)));
      await this.state.storage.setAlarm(Date.now() + delayMs);
    }
  }

  private accountId(): string | null {
    return this.env.CLOUDFLARE_ACCOUNT_ID?.trim() || this.env.CF_ACCOUNT_ID?.trim() || null;
  }

  private token(): string | null {
    return (
      this.env.CLOUDFLARE_AI_IMAGE_TOKEN?.trim() ||
      this.env.CF_AI_IMAGE_TOKEN?.trim() ||
      this.env.CLOUDFLARE_AI_TOKEN?.trim() ||
      this.env.CF_AI_TOKEN?.trim() ||
      this.env.CLOUDFLARE_API_TOKEN?.trim() ||
      null
    );
  }

  private gatewayId(): string {
    return this.env.CLOUDFLARE_AI_GATEWAY_ID?.trim() || this.env.CF_AI_GATEWAY_ID?.trim() || 'default';
  }

  /** Generate audio bytes via minimax/music-2.6. */
  private async generate(job: AudioJob): Promise<{ bytes: ArrayBuffer; mimeType: string }> {
    return this.generateMusic(job);
  }

  /** Calls AI Gateway /run for music generation and downloads returned URL. */
  private async generateMusic(job: AudioJob): Promise<{ bytes: ArrayBuffer; mimeType: string }> {
    const accountId = this.accountId();
    const token = this.token();

    if (!accountId || !token) {
      throw new Error('Cloudflare account id or AI token missing on collab worker.');
    }

    const ctrl = new AbortController();
    // Vocal/song requests (is_instrumental=false) are slower.
    const isVocal = job.input?.is_instrumental === false;
    const timeoutMs = isVocal ? VOCAL_FETCH_TIMEOUT_MS : FETCH_TIMEOUT_MS;
    const to = setTimeout(() => ctrl.abort(), timeoutMs);

    try {
      const res = await fetch(
        `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/run`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
            'cf-aig-gateway-id': this.gatewayId(),
          },
          body: JSON.stringify({ model: MUSIC_MODEL, input: job.input }),
          signal: ctrl.signal,
        },
      );

      const text = await res.text();
      if (!res.ok) {
        console.error('[AudioJob][Music] full_error_response=', text);
      }
      let parsed: any = null;
      try {
        parsed = JSON.parse(text);
      } catch {
        /* keep raw */
      }

      if (!res.ok || parsed?.success === false) {
        const detail =
          (Array.isArray(parsed?.errors) && parsed.errors[0]?.message) || `status ${res.status}: ${text.slice(0, 200)}`;
        throw new Error(`AI Gateway run failed: ${detail}`);
      }

      const root = parsed?.result ?? parsed?.data ?? parsed;
      const audioUrl =
        (typeof root?.audio === 'string' && root.audio) ||
        (typeof root?.result?.audio === 'string' && root.result.audio) ||
        (typeof root?.audio_url === 'string' && root.audio_url) ||
        null;

      if (!audioUrl || !/^https?:\/\//i.test(audioUrl)) {
        throw new Error(`No audio URL in gateway response: ${text.slice(0, 200)}`);
      }

      const bytes = await this.download(audioUrl);
      return { bytes, mimeType: job.mimeType || 'audio/mpeg' };
    } finally {
      clearTimeout(to);
    }
  }

  private async download(url: string): Promise<ArrayBuffer> {
    const res = await fetch(url);

    if (!res.ok) {
      throw new Error(`Audio download failed (${res.status})`);
    }

    return res.arrayBuffer();
  }
}

function inferAudioDurationSeconds(bytes: ArrayBuffer, mimeType: string, fallback: number | null): number | null {
  try {
    const wav = tryReadWavDuration(bytes);
    if (wav && wav > 0) {
      return roundDuration(wav);
    }

    const likelyMp3 = /mpeg|mp3/i.test(mimeType) || isLikelyMp3(bytes);
    if (likelyMp3) {
      const mp3 = tryReadMp3Duration(bytes);
      if (mp3 && mp3 > 0) {
        return roundDuration(mp3);
      }
    }
  } catch {
    // Fallback below
  }

  if (typeof fallback === 'number' && Number.isFinite(fallback) && fallback > 0) {
    return roundDuration(fallback);
  }

  return null;
}

function roundDuration(value: number): number {
  return Math.round(value * 100) / 100;
}

function isLikelyMp3(bytes: ArrayBuffer): boolean {
  const view = new Uint8Array(bytes);
  if (view.length < 4) return false;

  const tag = String.fromCharCode(view[0], view[1], view[2]);
  if (tag === 'ID3') {
    return true;
  }

  for (let i = 0; i < Math.min(64, view.length - 1); i++) {
    if (view[i] === 0xff && (view[i + 1] & 0xe0) === 0xe0) {
      return true;
    }
  }

  return false;
}

function tryReadWavDuration(bytes: ArrayBuffer): number | null {
  const view = new DataView(bytes);
  if (view.byteLength < 44) return null;

  const riff = readAscii(view, 0, 4);
  const wave = readAscii(view, 8, 4);
  if (riff !== 'RIFF' || wave !== 'WAVE') {
    return null;
  }

  let offset = 12;
  let byteRate = 0;
  let dataSize = 0;

  while (offset + 8 <= view.byteLength) {
    const chunkId = readAscii(view, offset, 4);
    const chunkSize = view.getUint32(offset + 4, true);
    const chunkDataOffset = offset + 8;

    if (chunkId === 'fmt ' && chunkSize >= 8 && chunkDataOffset + 8 <= view.byteLength) {
      byteRate = view.getUint32(chunkDataOffset + 4, true);
    }

    if (chunkId === 'data') {
      dataSize = chunkSize;
      break;
    }

    offset = chunkDataOffset + chunkSize + (chunkSize % 2);
  }

  if (byteRate > 0 && dataSize > 0) {
    return dataSize / byteRate;
  }

  return null;
}

function tryReadMp3Duration(bytes: ArrayBuffer): number | null {
  const view = new DataView(bytes);
  const total = view.byteLength;
  if (total < 4) return null;

  let offset = 0;

  // Skip ID3v2 tag if present.
  if (readAscii(view, 0, 3) === 'ID3' && total >= 10) {
    const size =
      ((view.getUint8(6) & 0x7f) << 21) |
      ((view.getUint8(7) & 0x7f) << 14) |
      ((view.getUint8(8) & 0x7f) << 7) |
      (view.getUint8(9) & 0x7f);
    offset = 10 + size;
  }

  let totalSamples = 0;
  let frameCount = 0;
  let parsedSampleRate = 0;

  while (offset + 4 <= total) {
    const b1 = view.getUint8(offset);
    const b2 = view.getUint8(offset + 1);
    const b3 = view.getUint8(offset + 2);
    const b4 = view.getUint8(offset + 3);

    if (b1 !== 0xff || (b2 & 0xe0) !== 0xe0) {
      offset += 1;
      continue;
    }

    const versionBits = (b2 >> 3) & 0x03;
    const layerBits = (b2 >> 1) & 0x03;
    const bitrateIndex = (b3 >> 4) & 0x0f;
    const sampleRateIndex = (b3 >> 2) & 0x03;
    const paddingBit = (b3 >> 1) & 0x01;

    if (versionBits === 1 || layerBits !== 1 || bitrateIndex === 0 || bitrateIndex === 15 || sampleRateIndex === 3) {
      offset += 1;
      continue;
    }

    const sampleRate = MP3_SAMPLE_RATE_TABLE[versionBits]?.[sampleRateIndex] ?? 0;
    const kbps = MP3_BITRATE_TABLE[versionBits]?.[bitrateIndex] ?? 0;
    if (sampleRate <= 0 || kbps <= 0) {
      offset += 1;
      continue;
    }

    const bitrate = kbps * 1000;
    const samplesPerFrame = versionBits === 3 ? 1152 : 576;
    const frameSize = Math.floor(((versionBits === 3 ? 144 : 72) * bitrate) / sampleRate) + paddingBit;

    if (frameSize <= 0 || offset + frameSize > total) {
      offset += 1;
      continue;
    }

    // Basic plausibility check against next frame sync when possible.
    if (offset + frameSize + 1 < total) {
      const n1 = view.getUint8(offset + frameSize);
      const n2 = view.getUint8(offset + frameSize + 1);
      if (!(n1 === 0xff && (n2 & 0xe0) === 0xe0) && frameCount === 0) {
        offset += 1;
        continue;
      }
    }

    totalSamples += samplesPerFrame;
    frameCount += 1;
    parsedSampleRate = sampleRate;
    offset += frameSize;
  }

  if (frameCount > 0 && parsedSampleRate > 0) {
    return totalSamples / parsedSampleRate;
  }

  return null;
}

function readAscii(view: DataView, start: number, length: number): string {
  let out = '';
  for (let i = 0; i < length; i++) {
    out += String.fromCharCode(view.getUint8(start + i));
  }
  return out;
}
