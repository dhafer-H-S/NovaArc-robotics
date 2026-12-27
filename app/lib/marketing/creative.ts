/**
 * Marketing creative engine.
 *
 * Turns a scraped product + the store's Brand DNA into:
 *   1. a creative brief (headline / subhead / CTA / key message), and
 *   2. a VisualIntentAssetPlan the existing media pipeline
 *      (generateAndStoreImageAsset / createPendingGeneratedVideoAsset) consumes.
 *
 * A deterministic template brief is always available; when an OpenRouter key is
 * present we upgrade it with a Claude-written brief for punchier copy.
 */
import type { VisualIntentAssetPlan } from '~/lib/media';
import {
  type ContentType,
  type FormatSize,
  type StoreProductRow,
  type BrandRow,
  type ProductVisual,
  formatSizeToAspectRatio,
  formatSizeToPixels,
  normalizeLanguage,
  DEFAULT_LANGUAGE,
} from './types';
import { chatComplete, resolveTextProviders } from '~/lib/.server/llm/providers';

export interface CreativeBrief {
  headline: string;
  subhead: string;
  cta: string;
  keyMessage: string;
  visualDescription: string;
}

/**
 * Localized fallback CTAs for the deterministic template brief (the LLM path
 * handles every other language). Keyed by a lowercased language name; falls back
 * to English.
 */
const FALLBACK_CTA: Record<string, { poster: string; other: string }> = {
  english: { poster: 'Shop now', other: 'Shop the collection' },
  french: { poster: 'Achetez maintenant', other: 'Découvrir la collection' },
  spanish: { poster: 'Compra ahora', other: 'Ver la colección' },
  german: { poster: 'Jetzt kaufen', other: 'Kollektion entdecken' },
  italian: { poster: 'Acquista ora', other: 'Scopri la collezione' },
  portuguese: { poster: 'Compre agora', other: 'Ver a coleção' },
  arabic: { poster: 'تسوق الآن', other: 'اكتشف المجموعة' },
  turkish: { poster: 'Hemen al', other: 'Koleksiyonu keşfet' },
};

function fallbackCta(language: string, contentType: ContentType): string {
  const key = language.trim().toLowerCase();
  const entry =
    FALLBACK_CTA[key] ??
    FALLBACK_CTA[Object.keys(FALLBACK_CTA).find((k) => key.includes(k)) ?? 'english'] ??
    FALLBACK_CTA.english;

  return contentType === 'poster' ? entry.poster : entry.other;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function firstSentence(text: string | null | undefined, max = 160): string {
  if (!text) {
    return '';
  }

  const clean = text.replace(/\s+/g, ' ').trim();
  const match = clean.match(/^.*?[.!?](\s|$)/);

  return (match ? match[0] : clean).trim().slice(0, max);
}

function brandToneWords(brand: BrandRow | null): string {
  if (!brand) {
    return 'clean, modern, premium';
  }

  const parts = [brand.tone, brand.visual_style, brand.typography_style].filter(Boolean) as string[];

  return parts.length ? parts.join(', ') : 'clean, modern, premium';
}

function brandColorPhrase(brand: BrandRow | null): string {
  if (!brand) {
    return '';
  }

  const colors = [brand.primary_color, brand.secondary_color, brand.accent_color].filter(Boolean) as string[];

  return colors.length ? `brand colors ${colors.join(', ')}` : '';
}

/** Deterministic, always-available creative brief. */
export function buildTemplateBrief(
  product: StoreProductRow,
  brand: BrandRow | null,
  contentType: ContentType,
  language: string = DEFAULT_LANGUAGE,
): CreativeBrief {
  const keyMessage = firstSentence(product.description) || product.title;
  const cta = fallbackCta(language, contentType);

  return {
    headline: product.title.slice(0, 60),
    subhead: keyMessage.slice(0, 90),
    cta,
    keyMessage,
    visualDescription: `${product.title}${product.product_type ? `, a ${product.product_type}` : ''}`,
  };
}

function parseJsonLoose(text: string): Record<string, any> | null {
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

/** Upgrade the template brief with an LLM-written one when possible. */
export async function synthesizeCreativeBrief(
  env: Env,
  product: StoreProductRow,
  brand: BrandRow | null,
  contentType: ContentType,
  language: string = DEFAULT_LANGUAGE,
  visual: ProductVisual | null = null,
): Promise<CreativeBrief> {
  const lang = normalizeLanguage(language);
  const fallback = buildTemplateBrief(product, brand, contentType, lang);

  if (resolveTextProviders(env).length === 0) {
    return fallback;
  }

  const tone = brandToneWords(brand);
  const sys = `You are a senior brand copywriter. Write concise, on-brand marketing copy for a single product ${contentType}. Brand tone: ${tone}. Write ALL copy (headline, subhead, cta, key_message) natively in ${lang} — idiomatic and culturally natural for that language/dialect, never a literal translation. Keep visual_description in English (it is an instruction to an image model, not shown to viewers). Return ONLY minified JSON with keys: headline (<=6 words), subhead (<=14 words), cta (<=4 words), key_message (<=18 words), visual_description (one vivid sentence describing the ideal hero visual, no text overlays mentioned).`;

  // per-product visual analysis (when available) grounds the copy + visual direction in this product's actual look
  const visualLine = visual
    ? `\nProduct visual analysis: subject=${visual.subject ?? 'n/a'}, composition=${visual.composition ?? 'n/a'}${visual.colors.length ? `, colours=${visual.colors.join(', ')}` : ''}${visual.prompt ? `. Art direction: ${visual.prompt}` : ''}`
    : '';
  const user =
    `Product: ${product.title}\nType: ${product.product_type ?? 'n/a'}\nDescription: ${(product.description ?? '').slice(0, 600)}\nPrice: ${product.price ?? 'n/a'} ${product.currency ?? ''}\nTarget language/dialect: ${lang}${visualLine}`.trim();

  const result = await chatComplete(env, {
    tier: 'general',
    system: sys,
    user,
    temperature: 0.6,
    maxTokens: 400,
    jsonMode: true,
  });

  const parsed = result ? parseJsonLoose(result.content) : null;

  if (!parsed) {
    return fallback;
  }

  return {
    headline: String(parsed.headline ?? fallback.headline).slice(0, 80),
    subhead: String(parsed.subhead ?? fallback.subhead).slice(0, 120),
    cta: String(parsed.cta ?? fallback.cta).slice(0, 30),
    keyMessage: String(parsed.key_message ?? fallback.keyMessage).slice(0, 160),
    visualDescription: String(parsed.visual_description ?? fallback.visualDescription).slice(0, 300),
  };
}

// ── Asset plan builders ─────────────────────────────────────────────────────────

/** Build the image generation plan for a poster / story still. */
export function buildImageAssetPlan(
  brief: CreativeBrief,
  product: StoreProductRow,
  brand: BrandRow | null,
  formatSize: FormatSize,
  contentType: ContentType,
  language: string = DEFAULT_LANGUAGE,
  visual: ProductVisual | null = null,
  usesReferenceImage = false,
): VisualIntentAssetPlan {
  const colors = brandColorPhrase(brand);
  const tone = brandToneWords(brand);
  const lang = normalizeLanguage(language);
  const langNote =
    lang.toLowerCase() === 'english'
      ? ''
      : ` All on-image text is written in ${lang}; reproduce it EXACTLY as given, with correct accents/characters, do not translate or anglicize it.`;
  const headlineDirective = `Include bold, perfectly legible headline text "${brief.headline}" and a small call-to-action "${brief.cta}".${langNote}`;

  // for flat artwork the product is the image -- present it whole, framed, never cropped
  const isFlatArt = visual?.subject === 'flat_art';
  const productDirective = visual?.prompt ? `Product art direction: ${visual.prompt}.` : '';
  const flatArtDirective = isFlatArt
    ? 'The product is a flat artwork/print — show the ENTIRE piece, beautifully framed or mounted in a styled interior, never cropped or bleeding off the edges.'
    : 'Product presented as the clear hero with generous negative space for text.';

  /*
   * When the real product photo is supplied as a reference (image-to-image), the
   * model must build the design AROUND that exact product, never replace/redraw it.
   */
  const referenceDirective = usesReferenceImage
    ? 'Use the SUPPLIED product image as the real product — keep it faithful and recognizable, do not redraw, replace, or invent a different product. Compose a polished marketing poster around this exact product.'
    : '';

  const description = [
    `Professional marketing ${contentType === 'story' ? 'story graphic' : 'poster'} for "${product.title}".`,
    referenceDirective,
    brief.visualDescription,
    productDirective,
    flatArtDirective,
    colors ? `Use the ${colors} as the dominant palette.` : '',
    `Overall mood: ${tone}.`,
    headlineDirective,
    `Clean composition, premium brand-campaign feel, no clutter, no fake logos, no watermarks.`,
  ]
    .filter(Boolean)
    .join(' ');

  return {
    id: `mkt_${product.id}`,
    type: 'image',
    purpose: 'product_shot',
    description,
    style: 'photographic',
    source_preference: 'generate',
    use_uploaded_asset: null,
    dimensions: formatSizeToPixels(formatSize),
    aspect_ratio: formatSizeToAspectRatio(formatSize),
    placement: 'marketing_poster',
  };
}

/** Build the video generation plan for a product reel / story / promo clip. */
export function buildVideoAssetPlan(
  brief: CreativeBrief,
  product: StoreProductRow,
  brand: BrandRow | null,
  formatSize: FormatSize,
): VisualIntentAssetPlan {
  const colors = brandColorPhrase(brand);
  const tone = brandToneWords(brand);

  const description = [
    `Short, dynamic product promo video for "${product.title}".`,
    `Open on a striking hero shot of the product${colors ? ` against a ${colors} backdrop` : ''}.`,
    brief.visualDescription,
    `Smooth cinematic motion, lifestyle context, ${tone} grading.`,
    `Clean and premium, steady camera, no text overlays baked in, no fast jarring cuts.`,
  ]
    .filter(Boolean)
    .join(' ');

  return {
    id: `mkt_${product.id}`,
    type: 'video',
    purpose: 'demo_video',
    description,
    style: 'cinematic',
    source_preference: 'generate',
    use_uploaded_asset: null,
    dimensions: formatSizeToPixels(formatSize),
    aspect_ratio: formatSizeToAspectRatio(formatSize),
    placement: 'marketing_video',
  };
}
