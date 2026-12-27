/**
 * Input 2 — the autonomous Prompt-Writer agent.
 *
 * Writes the generation prompt a skilled user would write, from the real product
 * + brand data, and returns it as a verifiable structured object:
 *   { mainPrompt, negativePrompt, referenceStrength, stylePreset, motionPrompt }
 *
 * The model is creative; `normalizePromptPackage` is the safety net — it clamps
 * every field to a valid range and falls back to a deterministic prompt built
 * from the creative brief when the model output is unusable. A package is ALWAYS
 * produced so generation never lacks a prompt.
 */
import {
  type PromptPackage,
  type PromptStylePreset,
  type ContentType,
  type FormatSize,
  type BrandRow,
  type ProductVisual,
  type StoreProductRow,
  type AssetPackage,
  PROMPT_STYLE_PRESETS,
  formatSizeToPixels,
} from './types';
import type { CreativeBrief } from './creative';

const PROMPT_MODEL = 'anthropic/claude-opus-4.8';

const REFERENCE_STRENGTH_MIN = 0.3;
const REFERENCE_STRENGTH_MAX = 0.5;
const REFERENCE_STRENGTH_DEFAULT = 0.4;

function clampStrength(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(v);

  if (!Number.isFinite(n)) {
    return REFERENCE_STRENGTH_DEFAULT;
  }

  return Math.max(REFERENCE_STRENGTH_MIN, Math.min(REFERENCE_STRENGTH_MAX, n));
}

function coerceStyle(v: unknown, dflt: PromptStylePreset): PromptStylePreset {
  return (PROMPT_STYLE_PRESETS as readonly string[]).includes(v as string) ? (v as PromptStylePreset) : dflt;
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

function brandColors(brand: BrandRow | null): string[] {
  if (!brand) {
    return [];
  }

  return [brand.primary_color, brand.accent_color, brand.secondary_color, brand.background_color].filter(
    (c): c is string => typeof c === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(c),
  );
}

/** Default style preset per content type when the model omits one. */
function defaultStyle(contentType: ContentType): PromptStylePreset {
  return contentType === 'video' ? 'cinematic' : 'photorealistic';
}

/**
 * Deterministic prompt built from the creative brief — always valid, used as the
 * fallback and as the seed the LLM upgrades.
 */
export function buildFallbackPromptPackage(
  brief: CreativeBrief,
  product: StoreProductRow,
  brand: BrandRow | null,
  contentType: ContentType,
): PromptPackage {
  const colors = brandColors(brand);
  const colorPhrase = colors.length ? ` Brand colours: ${colors.join(', ')}.` : '';
  const style = defaultStyle(contentType);
  const motion =
    contentType === 'video'
      ? 'Slow cinematic push toward the product; gentle parallax; the product is on screen the entire time.'
      : '';

  return {
    mainPrompt:
      `${product.title}: ${brief.visualDescription || brief.keyMessage}. The real product is the hero, shown faithfully and centered.${colorPhrase} Commercial photography quality, shot for paid social media advertising, no watermarks, no text unless specified.`.trim(),
    negativePrompt:
      'distorted product, wrong colours, extra products, text artifacts, watermark, low quality, blurry, deformed, cluttered background',
    referenceStrength: REFERENCE_STRENGTH_DEFAULT,
    stylePreset: style,
    motionPrompt: motion,
  };
}

/**
 * Clamp a raw (possibly model-authored) prompt object to a valid package. Pure +
 * deterministic so it can be unit-tested. Falls back to the brief-built prompt
 * for any missing/empty field.
 */
export function normalizePromptPackage(raw: unknown, fallback: PromptPackage, contentType: ContentType): PromptPackage {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>;

  const mainPrompt =
    typeof obj.main_prompt === 'string' && obj.main_prompt.trim()
      ? obj.main_prompt.trim().slice(0, 1500)
      : fallback.mainPrompt;
  const negativePrompt =
    typeof obj.negative_prompt === 'string' && obj.negative_prompt.trim()
      ? obj.negative_prompt.trim().slice(0, 600)
      : fallback.negativePrompt;
  const referenceStrength =
    obj.reference_strength != null ? clampStrength(obj.reference_strength) : fallback.referenceStrength;
  const stylePreset = coerceStyle(obj.style_preset, fallback.stylePreset);

  // motion only applies to video; stills never carry a motion prompt
  let motionPrompt = '';

  if (contentType === 'video') {
    motionPrompt =
      typeof obj.motion_prompt === 'string' && obj.motion_prompt.trim()
        ? obj.motion_prompt.trim().slice(0, 400)
        : fallback.motionPrompt;
  }

  return { mainPrompt, negativePrompt, referenceStrength, stylePreset, motionPrompt };
}

function buildSystemPrompt(contentType: ContentType, format: FormatSize): string {
  const px = formatSizeToPixels(format);

  return [
    'You are an expert prompt engineer for AI image and video generation that produces commercial marketing content.',
    'You are given the REAL product, its visual analysis, the brand, and a creative brief. Write the generation prompt a senior creative would write.',
    '',
    'Return ONLY minified JSON with these keys:',
    '{"main_prompt":"...","negative_prompt":"...","reference_strength":0.4,"style_preset":"photorealistic|cinematic|editorial","motion_prompt":"..."}',
    '',
    'Rules:',
    '- Start with the product — name and describe it FIRST. The real product image is attached as reference; instruct to preserve its exact appearance, colour and shape.',
    '- Specify lighting before style. Name colours by hex, never generic colour names.',
    `- Target format ${format} (${px.width}x${px.height}px).`,
    contentType === 'video'
      ? '- motion_prompt: describe camera motion in the first 10 words (e.g. "slow dolly push toward product"). The product stays on screen throughout.'
      : '- motion_prompt: empty string (this is a still).',
    '- reference_strength between 0.3 and 0.5 (lower preserves the real product more).',
    '- Never use vague words: beautiful, amazing, stunning, perfect.',
    '- End main_prompt with: "commercial photography quality, shot for paid social media advertising, no watermarks, no text unless specified".',
  ].join('\n');
}

/**
 * Write the structured generation prompt. Calls the model when a key is present,
 * then normalizes; otherwise returns the deterministic fallback. Never throws.
 */
export async function writeGenerationPrompt(
  env: Env,
  params: {
    product: StoreProductRow;
    visual: ProductVisual | null;
    brand: BrandRow | null;
    brief: CreativeBrief;
    contentType: ContentType;
    format: FormatSize;
    assetPackage: AssetPackage;
  },
): Promise<PromptPackage> {
  const { product, visual, brand, brief, contentType, format, assetPackage } = params;
  const fallback = buildFallbackPromptPackage(brief, product, brand, contentType);

  if (!env.OPENROUTER_API_KEY) {
    return fallback;
  }

  const colors = brandColors(brand);
  const visualLine = visual
    ? `Product visual: subject=${visual.subject ?? 'n/a'}, composition=${visual.composition ?? 'n/a'}${visual.colors.length ? `, colours=${visual.colors.join(', ')}` : ''}.`
    : '';
  const user = [
    `Product: ${product.title}`,
    `Type: ${product.product_type ?? 'n/a'}`,
    visualLine,
    `Brand colours (hex): ${colors.length ? colors.join(', ') : 'n/a'}`,
    `Brand tone: ${brand?.tone ?? 'n/a'}; visual style: ${brand?.visual_style ?? 'n/a'}.`,
    `Creative brief — headline: "${brief.headline}"; key message: "${brief.keyMessage}"; visual direction: ${brief.visualDescription}.`,
    `Hero image is ${assetPackage.heroIsClean ? 'a background-removed transparent PNG' : 'the original product photo'}.`,
  ]
    .filter(Boolean)
    .join('\n');

  try {
    const content: any[] = [
      { type: 'text', text: `${buildSystemPrompt(contentType, format)}\n\n${user}` },
      { type: 'image_url', image_url: { url: assetPackage.heroImageUrl } },
    ];

    const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.OPENROUTER_API_KEY}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': env.OPENROUTER_HTTP_REFERER ?? 'https://novaarc.dev',
        'X-Title': env.OPENROUTER_APP_TITLE ?? 'NovaArc Marketing',
      },
      body: JSON.stringify({
        model: env.OPENROUTER_MODEL ?? PROMPT_MODEL,
        temperature: 0.4,
        max_tokens: 700,
        messages: [{ role: 'user', content }],
      }),
    });

    if (!res.ok) {
      return fallback;
    }

    const payload = (await res.json()) as any;
    const parsed = parseJsonLoose(payload?.choices?.[0]?.message?.content ?? '');

    return normalizePromptPackage(parsed, fallback, contentType);
  } catch {
    return fallback;
  }
}

/**
 * Deterministic prompt built from the user's seed + the real product — always
 * valid, used as the fallback when the model is unavailable.
 */
function buildSeedFallbackPrompt(
  product: StoreProductRow,
  brand: BrandRow | null,
  seed: string,
  isMotion: boolean,
): string {
  const colors = brandColors(brand);
  const colorPhrase = colors.length ? ` Brand colours: ${colors.join(', ')}.` : '';
  const motion = isMotion
    ? ' Slow cinematic camera push toward the product; the product stays on screen the entire time.'
    : '';

  return `${product.title}: ${seed.trim()}. The real product is the hero, shown faithfully and centered.${colorPhrase}${motion} Commercial quality, shot for paid social media advertising, no watermarks, no text unless specified.`.trim();
}

/**
 * Expand a short user seed into a full, editable generation prompt for THIS
 * product, grounded in the product's real image(s). Powers the interactive
 * studio: the user must type a seed idea; the system writes the detailed prompt
 * they can then review and edit. The attached product image keeps the model
 * anchored to the correct product (so a scene-by-scene script is about the right
 * item). Never throws — returns a deterministic seed-built prompt on failure.
 */
export async function writeUserGuidedPrompt(
  env: Env,
  params: {
    product: StoreProductRow;
    visual: ProductVisual | null;
    brand: BrandRow | null;
    contentType: ContentType;
    seed: string;
    mediaUrls: string[];
  },
): Promise<string> {
  const { product, visual, brand, contentType, seed, mediaUrls } = params;
  const isMotion = contentType === 'video' || contentType === 'animated_post' || contentType === 'story';
  const fallback = buildSeedFallbackPrompt(product, brand, seed, isMotion);

  if (!env.OPENROUTER_API_KEY || !seed.trim()) {
    return fallback;
  }

  const colors = brandColors(brand);
  const visualLine = visual
    ? `Product visual: subject=${visual.subject ?? 'n/a'}, composition=${visual.composition ?? 'n/a'}${visual.colors.length ? `, colours=${visual.colors.join(', ')}` : ''}.`
    : '';

  const sys = [
    isMotion
      ? 'You are an expert prompt engineer for AI image-to-video generation of commercial product content.'
      : 'You are an expert prompt engineer for AI image generation of commercial product content.',
    "Expand the user's short idea into ONE detailed, production-ready generation prompt for THIS specific product.",
    'The attached image IS the real product — keep it faithful and recognizable; never replace or redraw it.',
    isMotion
      ? 'Describe camera motion, pacing, lighting, and mood. If the user asks for a scene-by-scene or frame-by-frame script, write it as short ordered beats. The product stays on screen throughout.'
      : 'Describe composition, lighting, and mood.',
    'Write ONLY the prompt text — no preamble, no markdown, no quotes. Max 220 words.',
  ].join('\n');

  const user = [
    `Product: ${product.title}`,
    product.product_type ? `Type: ${product.product_type}` : '',
    visualLine,
    colors.length ? `Brand colours (hex): ${colors.join(', ')}` : '',
    brand?.tone ? `Brand tone: ${brand.tone}` : '',
    '',
    `User idea: ${seed.trim().slice(0, 800)}`,
  ]
    .filter(Boolean)
    .join('\n');

  try {
    const content: any[] = [{ type: 'text', text: `${sys}\n\n${user}` }];
    const groundingImage = mediaUrls.find((u) => /^https?:\/\//i.test(u));

    if (groundingImage) {
      content.push({ type: 'image_url', image_url: { url: groundingImage } });
    }

    const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.OPENROUTER_API_KEY}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': env.OPENROUTER_HTTP_REFERER ?? 'https://novaarc.dev',
        'X-Title': env.OPENROUTER_APP_TITLE ?? 'NovaArc Marketing',
      },
      body: JSON.stringify({
        model: env.OPENROUTER_MODEL ?? PROMPT_MODEL,
        temperature: 0.6,
        max_tokens: 500,
        messages: [{ role: 'user', content }],
      }),
    });

    if (!res.ok) {
      return fallback;
    }

    const payload = (await res.json()) as any;
    const text = payload?.choices?.[0]?.message?.content;

    if (typeof text === 'string' && text.trim().length > 0) {
      return text.trim().slice(0, 2000);
    }

    return fallback;
  } catch {
    return fallback;
  }
}
