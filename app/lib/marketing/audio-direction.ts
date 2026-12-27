/**
 * Input 3 — the Audio Direction agent.
 *
 * Marketing videos are silent by default. This agent decides the music direction
 * from the brand's personality and the creative brief, returning a verifiable
 * structured object:
 *   { musicStyle, bpm, voiceover, voiceoverScript, soundDesignMoments }
 *
 * The music itself is produced by the EXISTING durable audio pipeline
 * (minimax/music-2.6 via the AudioJobRoom). This module only decides direction
 * and turns it into a music-generation prompt. `normalizeAudioConfig` is a pure
 * safety net so a valid config is always produced.
 */
import { type AudioConfig, type BrandRow, type ContentType } from './types';
import type { CreativeBrief } from './creative';
import { chatComplete, resolveTextProviders } from '~/lib/.server/llm/providers';

const BPM_MIN = 60;
const BPM_MAX = 160;
const BPM_DEFAULT = 100;

function clampBpm(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(v);

  if (!Number.isFinite(n)) {
    return BPM_DEFAULT;
  }

  return Math.max(BPM_MIN, Math.min(BPM_MAX, Math.round(n)));
}

function parseJsonLoose(text: string): Record<string, any> | null {
  const match = text?.match(/\{[\s\S]*\}/);

  if (!match) {
    return null;
  }

  try {
    return JSON.parse(match[0]) as Record<string, any>;
  } catch {
    return null;
  }
}

/** Deterministic audio direction from the brand tone — always valid. */
export function fallbackAudioConfig(brand: BrandRow | null): AudioConfig {
  const tone = `${brand?.tone ?? ''} ${brand?.visual_style ?? ''}`.toLowerCase();

  let musicStyle = 'warm, uplifting modern background music';
  let bpm = 100;

  if (/lux|premium|elegant|sophisticat/.test(tone)) {
    musicStyle = 'minimal piano, sparse and elegant with breathing room';
    bpm = 75;
  } else if (/energ|bold|vibrant|sport|dynamic/.test(tone)) {
    musicStyle = 'uptempo electronic, driving and energetic';
    bpm = 124;
  } else if (/tech|modern|clean|minimal/.test(tone)) {
    musicStyle = 'clean ambient electronic, smooth and modern';
    bpm = 110;
  } else if (/warm|natural|organic|home|life/.test(tone)) {
    musicStyle = 'acoustic guitar with warm natural texture';
    bpm = 95;
  }

  return {
    musicStyle,
    bpm,
    voiceover: false,
    voiceoverScript: null,
    soundDesignMoments: [
      { timecode: '00:00', event: 'subtle tone on product reveal' },
      { timecode: 'end', event: 'soft musical accent on the call to action' },
    ],
  };
}

/** Clamp a raw (possibly model-authored) audio object to a valid config. Pure. */
export function normalizeAudioConfig(raw: unknown, fallback: AudioConfig): AudioConfig {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>;

  const musicStyle =
    typeof obj.music_style === 'string' && obj.music_style.trim()
      ? obj.music_style.trim().slice(0, 200)
      : fallback.musicStyle;
  const bpm = obj.bpm != null ? clampBpm(obj.bpm) : fallback.bpm;
  const voiceover = obj.voiceover === true || obj.voiceover === 'true';
  const voiceoverScript =
    voiceover && typeof obj.voiceover_script === 'string' && obj.voiceover_script.trim()
      ? obj.voiceover_script.trim().slice(0, 300)
      : null;

  const soundDesignMoments = Array.isArray(obj.sound_design_moments)
    ? obj.sound_design_moments
        .filter((m: any) => m && typeof m.timecode === 'string' && typeof m.event === 'string')
        .map((m: any) => ({ timecode: m.timecode.slice(0, 12), event: String(m.event).slice(0, 120) }))
        .slice(0, 6)
    : fallback.soundDesignMoments;

  return { musicStyle, bpm, voiceover, voiceoverScript, soundDesignMoments };
}

/** Turn a config into an instrumental music-generation prompt for minimax. */
export function musicPromptFromConfig(config: AudioConfig): string {
  return `${config.musicStyle}, ${config.bpm} BPM, instrumental, seamless, suitable as background music for a short product advertisement, no vocals`.slice(
    0,
    600,
  );
}

/**
 * Decide the audio direction for a video. Calls the model when a key is present,
 * then normalizes; otherwise returns the deterministic fallback. Never throws.
 * Only meaningful for motion content (video/story); callers skip it for posters.
 */
export async function decideAudioDirection(
  env: Env,
  params: { brand: BrandRow | null; brief: CreativeBrief; contentType: ContentType },
): Promise<AudioConfig> {
  const { brand, brief, contentType } = params;
  const fallback = fallbackAudioConfig(brand);

  if (contentType === 'poster' || resolveTextProviders(env).length === 0) {
    return fallback;
  }

  const sys = [
    'You are a music supervisor for short product advertising videos.',
    'Given the brand personality and creative brief, choose the music direction.',
    'Return ONLY minified JSON: {"music_style":"...","bpm":000,"voiceover":true|false,"voiceover_script":"...","sound_design_moments":[{"timecode":"00:01","event":"..."}]}.',
    'Guidance: luxury→minimal piano sparse; energetic→uptempo electronic 120-128; warm/lifestyle→acoustic; tech→clean ambient. Marketing background music is instrumental; only set voiceover true for direct/conversion tones (script <=25 words).',
  ].join('\n');
  const user = `Brand tone: ${brand?.tone ?? 'n/a'}; visual style: ${brand?.visual_style ?? 'n/a'}; demographic: ${brand?.target_demographic ?? 'n/a'}.\nCreative brief — headline: "${brief.headline}"; key message: "${brief.keyMessage}".`;

  const result = await chatComplete(env, {
    tier: 'general',
    system: sys,
    user,
    temperature: 0.4,
    maxTokens: 300,
    jsonMode: true,
  });

  const parsed = result ? parseJsonLoose(result.content) : null;

  return normalizeAudioConfig(parsed, fallback);
}
