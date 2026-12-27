/**
 * Per-product visual analysis (Pages side).
 *
 * Fetches a product's primary image and runs a vision pass (Claude via OpenRouter)
 * to understand WHAT the product is and HOW it sits in the frame, then caches the
 * result on store_products. This powers product-specific prompts and crop-safe
 * video motion (flat artwork must never be cropped; lifestyle photos can zoom/pan).
 *
 * Runs at generation time (cached afterwards) so every generated piece is
 * product-aware without analyzing the whole catalogue up front.
 */
import { execute, stringifyJson, parseJson } from '~/lib/db/client';
import type { ProductVisual, StoreProductRow } from './types';

const VISION_MODEL = 'anthropic/claude-opus-4.8';
const IMG_FETCH_TIMEOUT_MS = 15_000;
const MAX_IMG_BYTES = 6 * 1024 * 1024;

const PRODUCT_PROMPT = `You are analyzing a single e-commerce PRODUCT photo to plan marketing content.
Return ONLY minified JSON (no markdown) with exactly these keys:
{
  "subject": "one of: flat_art | apparel | object | lifestyle | other",
  "composition": "one of: full_bleed | centered | with_margins",
  "colors": ["#hex", ...] (1-4 dominant colours, most prominent first),
  "crop_safe": true | false,
  "prompt": "one vivid sentence of creative direction for a marketing visual of THIS product, describing the ideal hero presentation (no text overlays mentioned)"
}
Guidance:
- subject "flat_art" = a poster, framed print, canvas, wall art, or any 2D artwork where the WHOLE image is the product.
- crop_safe MUST be false for flat_art / posters / framed pieces (cropping them ruins the product). crop_safe true only for photographic/lifestyle shots with a clear subject and safe margins.
- composition: full_bleed = product fills frame edge to edge; centered = product centered with background; with_margins = product sits inside clear padding.`;

function normHex(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }

  const s = value.trim();

  return /^#[0-9a-fA-F]{3,8}$/.test(s) ? s : null;
}

function nullableStr(value: unknown, max = 280): string | null {
  if (typeof value !== 'string') {
    return null;
  }

  const s = value.trim();

  return s && s.toLowerCase() !== 'null' ? s.slice(0, max) : null;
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

function bufferToBase64(bytes: ArrayBuffer): string {
  const arr = new Uint8Array(bytes);
  let binary = '';
  const chunk = 0x8000;

  for (let i = 0; i < arr.length; i += chunk) {
    binary += String.fromCharCode.apply(null, Array.from(arr.subarray(i, i + chunk)) as unknown as number[]);
  }

  return btoa(binary);
}

/** Read intrinsic dimensions from PNG/JPEG/GIF headers. Returns null if unknown. */
function readImageSize(bytes: ArrayBuffer): { width: number; height: number } | null {
  const v = new DataView(bytes);
  const len = v.byteLength;

  if (len < 24) {
    return null;
  }

  if (v.getUint32(0) === 0x89504e47) {
    return { width: v.getUint32(16), height: v.getUint32(20) };
  }

  if (v.getUint8(0) === 0x47 && v.getUint8(1) === 0x49 && v.getUint8(2) === 0x46) {
    return { width: v.getUint16(6, true), height: v.getUint16(8, true) };
  }

  if (v.getUint8(0) === 0xff && v.getUint8(1) === 0xd8) {
    let offset = 2;

    while (offset + 9 < len) {
      if (v.getUint8(offset) !== 0xff) {
        offset += 1;
        continue;
      }

      const marker = v.getUint8(offset + 1);

      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { width: v.getUint16(offset + 7), height: v.getUint16(offset + 5) };
      }

      const segLen = v.getUint16(offset + 2);

      if (segLen <= 0) {
        break;
      }

      offset += 2 + segLen;
    }
  }

  return null;
}

async function fetchImage(url: string): Promise<{ bytes: ArrayBuffer; contentType: string } | null> {
  const ctrl = new AbortController();
  const to = setTimeout(() => ctrl.abort(), IMG_FETCH_TIMEOUT_MS);

  try {
    const res = await fetch(url, {
      headers: { Accept: 'image/*', 'User-Agent': 'NovaArcMarketingBot/1.0 (+https://novaarc.dev)' },
      signal: ctrl.signal,
    });

    if (!res.ok) {
      return null;
    }

    const contentType = (res.headers.get('content-type') ?? 'image/jpeg').split(';')[0].trim();

    if (!contentType.startsWith('image/')) {
      return null;
    }

    const bytes = await res.arrayBuffer();

    if (!bytes.byteLength || bytes.byteLength > MAX_IMG_BYTES) {
      return null;
    }

    return { bytes, contentType };
  } catch {
    return null;
  } finally {
    clearTimeout(to);
  }
}

/** Convert a stored row's visual_* columns into a parsed ProductVisual. */
export function productVisualFromRow(row: StoreProductRow): ProductVisual | null {
  if (!row.visual_analyzed_at) {
    return null;
  }

  return {
    subject: row.visual_subject,
    composition: row.visual_composition,
    colors: row.visual_colors_json ? parseJson<string[]>(row.visual_colors_json, []) : [],
    aspect: row.visual_aspect,
    prompt: row.visual_prompt,
    cropSafe: row.visual_crop_safe === 1,
  };
}

/**
 * Return the product's visual analysis, running + caching it on first use.
 * Always resolves; when vision is unavailable returns a conservative default
 * (cropSafe=false) so flat artwork is never wrongly cropped.
 */
export async function getOrAnalyzeProductVisual(env: Env, product: StoreProductRow): Promise<ProductVisual> {
  const cached = productVisualFromRow(product);

  if (cached) {
    return cached;
  }

  const imageUrl = product.primary_image_url;
  const fallback: ProductVisual = {
    subject: null,
    composition: null,
    colors: [],
    aspect: null,
    prompt: null,
    cropSafe: false,
  };

  if (!imageUrl || !/^https?:\/\//i.test(imageUrl)) {
    return fallback;
  }

  const fetched = await fetchImage(imageUrl);

  if (!fetched) {
    return fallback;
  }

  const size = readImageSize(fetched.bytes);
  const aspect = size && size.height > 0 ? Number((size.width / size.height).toFixed(3)) : null;
  fallback.aspect = aspect;

  let result: ProductVisual = { ...fallback };

  if (env.OPENROUTER_API_KEY) {
    try {
      const dataUrl = `data:${fetched.contentType};base64,${bufferToBase64(fetched.bytes)}`;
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
          max_tokens: 360,
          messages: [
            {
              role: 'user',
              content: [
                {
                  type: 'text',
                  text: `${PRODUCT_PROMPT}\n\nProduct: ${product.title}\nType: ${product.product_type ?? 'n/a'}`,
                },
                { type: 'image_url', image_url: { url: dataUrl } },
              ],
            },
          ],
        }),
      });

      if (res.ok) {
        const payload = (await res.json()) as any;
        const parsed = parseJsonLoose(payload?.choices?.[0]?.message?.content ?? '');

        if (parsed) {
          const subject = nullableStr(parsed.subject, 30);
          const isFlatArt = subject === 'flat_art';
          const cropSafeRaw = typeof parsed.crop_safe === 'boolean' ? parsed.crop_safe : false;

          result = {
            subject,
            composition: nullableStr(parsed.composition, 30),
            colors: Array.isArray(parsed.colors)
              ? (parsed.colors.map(normHex).filter(Boolean) as string[]).slice(0, 4)
              : [],
            aspect,
            prompt: nullableStr(parsed.prompt, 280),

            // hard guard: flat artwork / posters are never crop-safe
            cropSafe: isFlatArt ? false : cropSafeRaw,
          };
        }
      }
    } catch {
      result = { ...fallback };
    }
  }

  // cache on the product row (best-effort)
  await execute(
    env.DB,
    `UPDATE store_products
     SET visual_subject = ?, visual_composition = ?, visual_colors_json = ?, visual_aspect = ?,
         visual_prompt = ?, visual_crop_safe = ?, visual_analyzed_at = datetime('now'), updated_at = datetime('now')
     WHERE id = ?`,
    result.subject,
    result.composition,
    result.colors.length ? stringifyJson(result.colors) : null,
    result.aspect,
    result.prompt,
    result.cropSafe ? 1 : 0,
    product.id,
  ).catch(() => undefined);

  return result;
}
