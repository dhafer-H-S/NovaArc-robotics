/**
 * Input 1 — the Asset Preparation pipeline.
 *
 * Marketing Org must SOURCE the real product assets the generation engine needs,
 * the way a power user would prepare them by hand:
 *   COLLECT  — every scraped product image (images_json + primary).
 *   ANALYZE  — one vision pass scores + types each image (hero/detail/lifestyle/
 *              variant, quality, clean-background). Cached on the product.
 *   SELECT   — pick the best asset(s) for the requested content type.
 *   PROCESS  — when the chosen hero has no clean background, remove it → a
 *              transparent PNG (cached) so the product composites cleanly.
 *   PACKAGE  — { heroImageUrl, supportingUrls, colors, dims }.
 *
 * Every step degrades safely: with no vision key or on any failure it falls back
 * to the product's primary image, so a package is ALWAYS produced.
 */
import { execute, stringifyJson, parseJson } from '~/lib/db/client';
import { removeImageBackground, buildAssetPublicUrl } from '~/lib/media';
import type { AssetPackage, ImageAssetMeta, ContentType, StoreProductRow } from './types';

const VISION_MODEL = 'anthropic/claude-opus-4.8';
const MAX_IMAGES = 6;
const REACH_TIMEOUT_MS = 8_000;

const IMAGE_TYPES: ReadonlyArray<ImageAssetMeta['type']> = ['hero', 'detail', 'lifestyle', 'variant'];

function parseJsonLoose(text: string): any {
  const arrMatch = text?.match(/\[[\s\S]*\]/);
  const objMatch = text?.match(/\{[\s\S]*\}/);
  const candidate = arrMatch?.[0] ?? objMatch?.[0];

  if (!candidate) {
    return null;
  }

  try {
    return JSON.parse(candidate);
  } catch {
    return null;
  }
}

/** Collect every http(s) product image URL, primary first, de-duplicated. */
export function collectProductImageUrls(product: StoreProductRow): string[] {
  const fromJson = parseJson<string[]>(product.images_json, []);
  const all = [product.primary_image_url, ...(Array.isArray(fromJson) ? fromJson : [])]
    .map((u) => (typeof u === 'string' ? u.trim() : ''))
    .filter((u) => /^https?:\/\//i.test(u));

  return [...new Set(all)].slice(0, MAX_IMAGES);
}

/** Verify a URL is a reachable image (Range GET of 1 byte). */
async function isReachable(url: string): Promise<boolean> {
  try {
    const ctrl = new AbortController();
    const to = setTimeout(() => ctrl.abort(), REACH_TIMEOUT_MS);
    const res = await fetch(url, { headers: { Range: 'bytes=0-0' }, signal: ctrl.signal }).finally(() =>
      clearTimeout(to),
    );

    return res.ok && (res.headers.get('content-type') ?? '').startsWith('image/');
  } catch {
    return false;
  }
}

function coerceMeta(raw: any, url: string): ImageAssetMeta {
  const type = IMAGE_TYPES.includes(raw?.type) ? raw.type : 'hero';
  const qualityRaw = typeof raw?.quality_score === 'number' ? raw.quality_score : Number(raw?.quality_score);
  const qualityScore = Number.isFinite(qualityRaw) ? Math.max(1, Math.min(10, Math.round(qualityRaw))) : 5;
  const width = Number.isFinite(Number(raw?.width)) ? Number(raw.width) : null;
  const height = Number.isFinite(Number(raw?.height)) ? Number(raw.height) : null;

  return {
    url,
    type,
    qualityScore,
    hasCleanBackground: raw?.has_clean_background === true || raw?.has_clean_background === 'true',
    width,
    height,
  };
}

/** Deterministic fallback meta when vision is unavailable: primary is the hero. */
function fallbackMeta(urls: string[]): ImageAssetMeta[] {
  return urls.map((url, i) => ({
    url,
    type: i === 0 ? 'hero' : 'detail',
    qualityScore: i === 0 ? 7 : 5,
    hasCleanBackground: false,
    width: null,
    height: null,
  }));
}

const ANALYSIS_PROMPT = `You are a visual-asset intelligence agent for e-commerce marketing.
You are given several photos of the SAME product, in order. For EACH image (in the same order) decide:
  type: "hero" (clean primary product shot) | "detail" (close-up / texture) | "lifestyle" (in a real environment / in use) | "variant" (a colour/size variant)
  quality_score: 1-10 (resolution, lighting, how usable for an ad)
  has_clean_background: true if the product sits on a plain white/transparent/solid background (easy to cut out), false for busy/lifestyle backgrounds
Return ONLY a minified JSON array, one object per image IN ORDER:
[{"type":"...","quality_score":0,"has_clean_background":true|false}]`;

/**
 * Analyze + cache the product's images (run once per product). Returns scored
 * metadata for each reachable image. Falls back to a deterministic ordering when
 * vision is unavailable so selection always has data to work with.
 */
export async function analyzeProductImages(env: Env, product: StoreProductRow): Promise<ImageAssetMeta[]> {
  const cached = product.images_meta_json ? parseJson<ImageAssetMeta[]>(product.images_meta_json, []) : [];

  if (product.assets_prepared_at && cached.length > 0) {
    return cached;
  }

  const urls = collectProductImageUrls(product);

  if (urls.length === 0) {
    return [];
  }

  let metas: ImageAssetMeta[] = fallbackMeta(urls);

  if (env.OPENROUTER_API_KEY) {
    try {
      const content: any[] = [{ type: 'text', text: `${ANALYSIS_PROMPT}\n\nProduct: ${product.title}` }];

      for (const url of urls) {
        content.push({ type: 'image_url', image_url: { url } });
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
          model: VISION_MODEL,
          temperature: 0.1,
          max_tokens: 500,
          messages: [{ role: 'user', content }],
        }),
      });

      if (res.ok) {
        const payload = (await res.json()) as any;
        const parsed = parseJsonLoose(payload?.choices?.[0]?.message?.content ?? '');

        if (Array.isArray(parsed) && parsed.length > 0) {
          metas = urls.map((url, i) => coerceMeta(parsed[i] ?? {}, url));
        }
      }
    } catch {
      // keep the fallback ordering
    }
  }

  await execute(
    env.DB,
    `UPDATE store_products SET images_meta_json = ?, assets_prepared_at = datetime('now') WHERE id = ?`,
    stringifyJson(metas),
    product.id,
  ).catch(() => undefined);

  return metas;
}

/**
 * Select the asset set for a content type:
 *   poster/story -> a single best hero (lifestyle preferred for story);
 *   video        -> hero + up to 3 supporting angles.
 */
export function selectAssets(
  metas: ImageAssetMeta[],
  contentType: ContentType,
): { hero: ImageAssetMeta | null; supporting: ImageAssetMeta[] } {
  if (metas.length === 0) {
    return { hero: null, supporting: [] };
  }

  const byQuality = [...metas].sort((a, b) => b.qualityScore - a.qualityScore);

  if (contentType === 'story') {
    const lifestyle = byQuality.find((m) => m.type === 'lifestyle');
    const hero = lifestyle ?? byQuality[0];

    return { hero, supporting: [] };
  }

  const hero = byQuality.find((m) => m.type === 'hero') ?? byQuality[0];

  if (contentType === 'video') {
    const supporting = byQuality.filter((m) => m.url !== hero.url).slice(0, 3);

    return { hero, supporting };
  }

  return { hero, supporting: [] };
}

/**
 * Prepare the real-product asset package for a generation job. Runs analysis
 * (cached), selects the hero + supporting images, and — when the hero has a busy
 * background — removes it to a transparent PNG (cached on the product). Always
 * returns a package; on any failure it falls back to the primary image.
 */
export async function prepareAssetPackage(
  env: Env,
  product: StoreProductRow,
  userId: string,
  contentType: ContentType,
): Promise<AssetPackage> {
  const primary = product.primary_image_url?.trim() || '';
  const baseColors = product.visual_colors_json ? parseJson<string[]>(product.visual_colors_json, []) : [];
  const baseDims = { width: null as number | null, height: null as number | null };

  const fallback: AssetPackage = {
    heroImageUrl: primary,
    heroIsClean: false,
    supportingUrls: [],
    colors: Array.isArray(baseColors) ? baseColors : [],
    dims: baseDims,
  };

  const metas = await analyzeProductImages(env, product);
  const { hero, supporting } = selectAssets(metas, contentType);

  if (!hero) {
    return fallback;
  }

  let heroImageUrl = hero.url;
  let heroIsClean = false;

  /**
   * Reuse a previously cleaned hero, or remove the background now when the chosen
   * hero has a busy background (posters/stories benefit most from a clean cut-out).
   */
  const wantsClean = !hero.hasCleanBackground && (contentType === 'poster' || contentType === 'story');

  if (wantsClean) {
    if (product.hero_clean_asset_id) {
      heroImageUrl = buildAssetPublicUrl(env, product.hero_clean_asset_id);
      heroIsClean = true;
    } else {
      const cleaned = await removeImageBackground({ env, projectId: product.project_id, userId, imageUrl: hero.url });

      if (cleaned) {
        heroImageUrl = cleaned.url;
        heroIsClean = true;
        await execute(
          env.DB,
          `UPDATE store_products SET hero_clean_asset_id = ? WHERE id = ?`,
          cleaned.assetId,
          product.id,
        ).catch(() => undefined);
      }
    }
  }

  // only keep supporting URLs that are actually reachable
  const reachableSupporting: string[] = [];

  for (const m of supporting) {
    if (await isReachable(m.url)) {
      reachableSupporting.push(m.url);
    }
  }

  return {
    heroImageUrl: heroImageUrl || primary,
    heroIsClean,
    supportingUrls: reachableSupporting,
    colors: Array.isArray(baseColors) ? baseColors : [],
    dims: { width: hero.width, height: hero.height },
  };
}
