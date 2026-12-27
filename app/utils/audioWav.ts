/**
 * Browser-side audio helpers for voice dictation.
 *
 * A recorded audio blob (webm/opus, mp4/aac, ogg, …) is decoded and re-encoded
 * as a 16 kHz mono 16-bit PCM WAV — the format most reliably accepted by
 * speech-to-text models, and produced identically across all browsers.
 */

const TARGET_SAMPLE_RATE = 16000;

type AudioContextCtor = typeof AudioContext;

function getAudioContextCtor(): AudioContextCtor | null {
  if (typeof window === 'undefined') {
    return null;
  }

  const withWebkit = window as typeof window & { webkitAudioContext?: AudioContextCtor };

  return window.AudioContext ?? withWebkit.webkitAudioContext ?? null;
}

/**
 * Mix every channel of an AudioBuffer down to mono and resample it to the
 * target rate using linear interpolation.
 */
function toMonoAtRate(audioBuffer: AudioBuffer, targetRate: number): Float32Array {
  const channelCount = audioBuffer.numberOfChannels;
  const sourceLength = audioBuffer.length;
  const mono = new Float32Array(sourceLength);

  for (let channel = 0; channel < channelCount; channel++) {
    const data = audioBuffer.getChannelData(channel);

    for (let i = 0; i < sourceLength; i++) {
      mono[i] += data[i] / channelCount;
    }
  }

  if (audioBuffer.sampleRate === targetRate) {
    return mono;
  }

  const ratio = audioBuffer.sampleRate / targetRate;
  const targetLength = Math.round(sourceLength / ratio);
  const resampled = new Float32Array(targetLength);

  for (let i = 0; i < targetLength; i++) {
    const position = i * ratio;
    const indexBefore = Math.floor(position);
    const indexAfter = Math.min(indexBefore + 1, sourceLength - 1);
    const fraction = position - indexBefore;
    resampled[i] = mono[indexBefore] * (1 - fraction) + mono[indexAfter] * fraction;
  }

  return resampled;
}

/**
 * Encode mono float PCM samples as a 16-bit little-endian WAV blob.
 */
function encodeWav(samples: Float32Array, sampleRate: number): Blob {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);

  const writeText = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) {
      view.setUint8(offset + i, text.charCodeAt(i));
    }
  };

  writeText(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  writeText(8, 'WAVE');
  writeText(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeText(36, 'data');
  view.setUint32(40, samples.length * 2, true);

  let offset = 44;

  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += 2;
  }

  return new Blob([view], { type: 'audio/wav' });
}

/**
 * Decode a recorded audio blob and re-encode it as a 16 kHz mono WAV blob.
 * Throws if the browser has no Web Audio API or cannot decode the input.
 */
export async function convertRecordingToWav(blob: Blob): Promise<Blob> {
  const CONTEXT_CTOR = getAudioContextCtor();

  if (!CONTEXT_CTOR) {
    throw new Error('Web Audio API is unavailable');
  }

  const arrayBuffer = await blob.arrayBuffer();
  const context = new CONTEXT_CTOR();

  try {
    const audioBuffer = await context.decodeAudioData(arrayBuffer);
    const mono = toMonoAtRate(audioBuffer, TARGET_SAMPLE_RATE);

    return encodeWav(mono, TARGET_SAMPLE_RATE);
  } finally {
    await context.close();
  }
}
