/**
 * POST /api/transcribe.
 *
 * Accepts a short audio recording (multipart field "audio", or a raw audio
 * body) and returns `{ text }` transcribed by Cloudflare Workers AI Whisper.
 *
 * This powers cross-browser voice dictation: the client records with
 * MediaRecorder (supported everywhere, including Firefox) and we transcribe
 * server-side, avoiding the unreliable browser SpeechRecognition cloud service.
 */
import type { ActionFunctionArgs } from '@remix-run/cloudflare';
import { Buffer } from 'node:buffer';
import { nanoid } from 'nanoid';
import { errorResponse, jsonResponse } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';

const WHISPER_MODEL = '@cf/openai/whisper-large-v3-turbo';

// 25 MB ceiling — generous for ~60s of audio while bounding abuse
const MAX_AUDIO_BYTES = 25 * 1024 * 1024;

function getAccountId(env: Env): string | null {
  return env.CLOUDFLARE_ACCOUNT_ID?.trim() || env.CF_ACCOUNT_ID?.trim() || null;
}

function getAiToken(env: Env): string | null {
  return (
    env.CLOUDFLARE_AI_IMAGE_TOKEN?.trim() ||
    env.CF_AI_IMAGE_TOKEN?.trim() ||
    env.CLOUDFLARE_AI_TOKEN?.trim() ||
    env.CF_AI_TOKEN?.trim() ||
    env.CLOUDFLARE_API_TOKEN?.trim() ||
    null
  );
}

async function readAudioBytes(request: Request): Promise<ArrayBuffer | null> {
  const contentType = request.headers.get('Content-Type') ?? '';

  if (contentType.includes('multipart/form-data')) {
    const form = await request.formData();
    const file = form.get('audio');

    if (file instanceof File) {
      return file.arrayBuffer();
    }

    return null;
  }

  return request.arrayBuffer();
}

export async function action({ request, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  let user;

  try {
    user = await requireAuth(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  if (request.method !== 'POST') {
    return errorResponse('method_not_allowed', 'Use POST to transcribe audio', 405, requestId);
  }

  const accountId = getAccountId(env);
  const token = getAiToken(env);

  if (!accountId || !token) {
    return errorResponse('not_configured', 'Voice transcription is not configured on the server.', 503, requestId);
  }

  let audioBuffer: ArrayBuffer | null;

  try {
    audioBuffer = await readAudioBytes(request);
  } catch {
    return errorResponse('invalid_payload', 'Could not read the audio payload.', 400, requestId);
  }

  if (!audioBuffer || audioBuffer.byteLength === 0) {
    return errorResponse('empty_audio', 'No audio was received.', 400, requestId);
  }

  if (audioBuffer.byteLength > MAX_AUDIO_BYTES) {
    return errorResponse('audio_too_large', 'The recording is too long. Keep it under a minute.', 413, requestId);
  }

  const base64Audio = Buffer.from(new Uint8Array(audioBuffer)).toString('base64');
  const runUrl = `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${WHISPER_MODEL}`;

  let response: Response;

  try {
    response = await fetch(runUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ audio: base64Audio }),
    });
  } catch {
    return errorResponse('upstream_unreachable', 'Could not reach the transcription service.', 502, requestId);
  }

  const payload = await response
    .json<{
      success?: boolean;
      result?: { text?: string };
      errors?: Array<{ message?: string }>;
    }>()
    .catch(() => null);

  if (!response.ok || !payload || payload.success === false) {
    const detail = payload?.errors?.[0]?.message ?? `status ${response.status}`;

    console.warn(`[transcribe] whisper failed for user=${user.id} requestId=${requestId}: ${detail}`);

    return errorResponse('transcription_failed', 'Transcription failed. Please try again.', 502, requestId);
  }

  const text = (payload.result?.text ?? '').trim();

  return jsonResponse({ text });
}
