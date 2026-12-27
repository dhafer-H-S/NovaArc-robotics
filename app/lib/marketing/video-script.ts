/**
 * Video Script Agent — writes a scene-by-scene video script from the product,
 * brand, and creative brief. Each scene has a purpose (hook, hero, detail, proof,
 * cta), timing, motion direction, and text animation. The script drives the
 * Remotion composition so every video has a narrative arc, not just a slideshow.
 */
import { type BrandRow, type StoreProductRow, type ProductVisual } from './types';
import type { CreativeBrief } from './creative';
import { chatComplete, resolveTextProviders } from '~/lib/.server/llm/providers';

export type SceneType = 'hook' | 'hero' | 'detail' | 'feature' | 'proof' | 'cta';

export interface VideoScene {
  id: string;
  type: SceneType;

  /** Which product image index to use (0 = hero, 1+ = supporting angles). */
  imageIndex: number;

  /** Duration of this scene in seconds. */
  durationSeconds: number;

  /** Camera motion direction for the image. */
  motion: 'zoom_in' | 'zoom_out' | 'pan_left' | 'pan_right' | 'ken_burns' | 'static' | 'reveal';

  /** Primary text to show in this scene (empty = no text overlay). */
  text: string;

  /** Secondary/smaller text. */
  subtext: string;

  /** How the text enters the scene. */
  textAnimation: 'fade_up' | 'slide_left' | 'slide_right' | 'pop' | 'typewriter' | 'none';

  /** Transition INTO this scene from the previous one. */
  transition: 'cut' | 'crossfade' | 'zoom_through' | 'wipe_left' | 'fade_black';
}

export interface VideoScript {
  scenes: VideoScene[];
  totalDurationSeconds: number;
}

const SCENE_TYPES: readonly SceneType[] = ['hook', 'hero', 'detail', 'feature', 'proof', 'cta'];

const MOTIONS: readonly VideoScene['motion'][] = [
  'zoom_in',
  'zoom_out',
  'pan_left',
  'pan_right',
  'ken_burns',
  'static',
  'reveal',
];

const TEXT_ANIMS: readonly VideoScene['textAnimation'][] = [
  'fade_up',
  'slide_left',
  'slide_right',
  'pop',
  'typewriter',
  'none',
];

const TRANSITIONS: readonly VideoScene['transition'][] = [
  'cut',
  'crossfade',
  'zoom_through',
  'wipe_left',
  'fade_black',
];

function coerce<T extends string>(v: unknown, valid: readonly T[], dflt: T): T {
  return (valid as readonly string[]).includes(v as string) ? (v as T) : dflt;
}

function normalizeScene(raw: any, index: number, imageCount: number, budget: number): VideoScene | null {
  if (!raw || typeof raw !== 'object') {
    return null;
  }

  const dur =
    typeof raw.duration_seconds === 'number' ? Math.max(1, Math.min(budget, Math.round(raw.duration_seconds))) : 3;

  return {
    id: `scene_${index + 1}`,
    type: coerce(raw.type, SCENE_TYPES, 'hero'),
    imageIndex:
      typeof raw.image_index === 'number'
        ? Math.max(0, Math.min(imageCount - 1, Math.round(raw.image_index)))
        : Math.min(index, imageCount - 1),
    durationSeconds: dur,
    motion: coerce(raw.motion, MOTIONS, 'ken_burns'),
    text: typeof raw.text === 'string' ? raw.text.trim().slice(0, 80) : '',
    subtext: typeof raw.subtext === 'string' ? raw.subtext.trim().slice(0, 120) : '',
    textAnimation: coerce(raw.text_animation, TEXT_ANIMS, 'fade_up'),
    transition: index === 0 ? 'fade_black' : coerce(raw.transition, TRANSITIONS, 'crossfade'),
  };
}

/**
 * Deterministic fallback script — a 5-act structure that works for any product.
 * Used when the model is unavailable; always yields a valid, renderable script.
 */
export function fallbackVideoScript(
  brief: CreativeBrief,
  product: StoreProductRow,
  durationSeconds: number,
  imageCount: number,
): VideoScript {
  const total = Math.max(3, durationSeconds);
  const hookDur = Math.max(1, Math.round(total * 0.12));
  const heroDur = Math.max(2, Math.round(total * 0.28));
  const detailDur = Math.max(1, Math.round(total * 0.24));
  const proofDur = Math.max(1, Math.round(total * 0.16));
  const ctaDur = Math.max(1, total - hookDur - heroDur - detailDur - proofDur);

  const scenes: VideoScene[] = [
    {
      id: 'scene_1',
      type: 'hook',
      imageIndex: 0,
      durationSeconds: hookDur,
      motion: 'reveal',
      text: '',
      subtext: '',
      textAnimation: 'none',
      transition: 'fade_black',
    },
    {
      id: 'scene_2',
      type: 'hero',
      imageIndex: 0,
      durationSeconds: heroDur,
      motion: 'zoom_in',
      text: brief.headline,
      subtext: brief.subhead,
      textAnimation: 'fade_up',
      transition: 'crossfade',
    },
    {
      id: 'scene_3',
      type: 'detail',
      imageIndex: Math.min(1, imageCount - 1),
      durationSeconds: detailDur,
      motion: 'pan_left',
      text: brief.keyMessage.slice(0, 60),
      subtext: '',
      textAnimation: 'slide_left',
      transition: 'crossfade',
    },
    {
      id: 'scene_4',
      type: 'proof',
      imageIndex: Math.min(2, imageCount - 1),
      durationSeconds: proofDur,
      motion: 'ken_burns',
      text: product.price ? `${product.price} ${product.currency ?? ''}`.trim() : '',
      subtext: product.product_type ?? '',
      textAnimation: 'pop',
      transition: 'zoom_through',
    },
    {
      id: 'scene_5',
      type: 'cta',
      imageIndex: 0,
      durationSeconds: ctaDur,
      motion: 'static',
      text: brief.cta,
      subtext: brief.headline,
      textAnimation: 'pop',
      transition: 'fade_black',
    },
  ];

  return { scenes, totalDurationSeconds: total };
}

function parseJsonLoose(text: string): any {
  const match = text?.match(/\{[\s\S]*\}/);

  if (!match) {
    return null;
  }

  try {
    return JSON.parse(match[0]);
  } catch {
    return null;
  }
}

/**
 * Normalize a raw (model-authored) script into a valid VideoScript. Pure and
 * deterministic. Ensures total duration matches the budget and every scene is
 * valid. Returns null when the input is unusable (caller uses fallback).
 */
export function normalizeVideoScript(raw: unknown, durationSeconds: number, imageCount: number): VideoScript | null {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, any>) : null;

  if (!obj || !Array.isArray(obj.scenes) || obj.scenes.length === 0) {
    return null;
  }

  let remaining = durationSeconds;
  const scenes: VideoScene[] = [];

  for (let i = 0; i < Math.min(obj.scenes.length, 8); i++) {
    const scene = normalizeScene(obj.scenes[i], i, imageCount, remaining);

    if (!scene) {
      continue;
    }

    scenes.push(scene);
    remaining -= scene.durationSeconds;

    if (remaining <= 0) {
      break;
    }
  }

  if (scenes.length === 0) {
    return null;
  }

  const used = scenes.reduce((sum, s) => sum + s.durationSeconds, 0);
  const diff = durationSeconds - used;

  if (diff > 0) {
    scenes[scenes.length - 1].durationSeconds += diff;
  }

  return { scenes, totalDurationSeconds: durationSeconds };
}

/**
 * Write a scene-by-scene video script. Calls Claude to plan a cinematic narrative
 * arc, then normalizes; falls back to the deterministic 5-act structure when the
 * model is unavailable. Never throws.
 */
export async function writeVideoScript(
  env: Env,
  params: {
    product: StoreProductRow;
    visual: ProductVisual | null;
    brand: BrandRow | null;
    brief: CreativeBrief;
    durationSeconds: number;
    imageCount: number;
    language?: string | null;
  },
): Promise<VideoScript> {
  const { product, visual, brand, brief, durationSeconds, imageCount } = params;
  const fallback = fallbackVideoScript(brief, product, durationSeconds, imageCount);

  if (resolveTextProviders(env).length === 0) {
    return fallback;
  }

  const lang =
    params.language && params.language.toLowerCase() !== 'english'
      ? ` All on-screen text must be in ${params.language}.`
      : '';

  const sys = [
    'You are a senior video creative director for product advertising.',
    `Plan a ${durationSeconds}-second marketing video for: ${product.title}.`,
    `You have ${imageCount} product image(s) (index 0 = hero, 1+ = supporting angles).`,
    '',
    'Write a scene-by-scene script as JSON: {"scenes":[...]}',
    'Each scene: {type, image_index, duration_seconds, motion, text, subtext, text_animation, transition}',
    '',
    'type: hook | hero | detail | feature | proof | cta',
    'motion: zoom_in | zoom_out | pan_left | pan_right | ken_burns | static | reveal',
    'text_animation: fade_up | slide_left | slide_right | pop | typewriter | none',
    'transition: cut | crossfade | zoom_through | wipe_left | fade_black',
    '',
    'Rules:',
    '- Scene 1: ALWAYS hook (1-2s, dramatic reveal from black, no text).',
    '- Scene 2: hero product shot with headline text.',
    '- Middle: details, features, or social proof. Vary motions.',
    '- Last: ALWAYS CTA (brand + call-to-action, clean lock-up).',
    `- Total of ALL duration_seconds MUST equal exactly ${durationSeconds}.`,
    '- Max 6 scenes. Text speaks to DESIRE, not description. Be punchy.',
    lang,
  ].join('\n');

  const user = [
    `Product: ${product.title}`,
    `Type: ${product.product_type ?? 'n/a'}`,
    visual?.prompt ? `Visual: ${visual.prompt}` : '',
    `Brand tone: ${brand?.tone ?? 'n/a'}`,
    `Headline: "${brief.headline}"`,
    `CTA: "${brief.cta}"`,
    `Key message: "${brief.keyMessage}"`,
    product.price ? `Price: ${product.price} ${product.currency ?? ''}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const result = await chatComplete(env, {
    tier: 'general',
    system: sys,
    user,
    temperature: 0.5,
    maxTokens: 800,
    jsonMode: true,
  });

  const parsed = result ? parseJsonLoose(result.content) : null;

  return normalizeVideoScript(parsed, durationSeconds, imageCount) ?? fallback;
}
