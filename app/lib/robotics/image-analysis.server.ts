/**
 * Concept-image analysis (server-only, vision).
 *
 * Runs a vision pass over the generated Info-page concept image to extract a
 * CAD-oriented geometry description of the object, so the 3D-model generator can
 * reproduce THE SAME THING as a real solid. The image becomes the visual source of
 * truth for the prototype — not just the text prompt.
 *
 * Reads the image bytes straight from R2 (by asset id), base64-encodes them, and
 * asks a vision model (Claude via OpenRouter) for a structured description. Never
 * throws — returns null when vision is unavailable or the image can't be read.
 */
import { getAssetById } from '~/lib/media';

const MAX_IMG_BYTES = 6 * 1024 * 1024;

export interface ConceptImageAnalysis {
  /** one-line: what the object is */
  subject: string;
  /** detailed, CAD-oriented description of the geometry a modeller could reproduce */
  geometry: string;
  /** the main solid shapes that make up the object (e.g. "central hub cylinder", "3 looped blades") */
  shapes: string[];
  /** relative proportions / overall stance */
  proportions: string;
  /** notable features: holes, fillets, ribs, cutouts, mounting points */
  features: string[];
  /** dominant colours (hex) */
  colors: string[];
  /** true if the image shows a single mechanical part (no electronics/scene clutter) */
  singlePart: boolean;
  analyzedAt: string;
}

const PROMPT = `You are a mechanical CAD engineer studying a product/concept image to RECREATE the object as a 3D model.
Look ONLY at the main object in the image (ignore any background, breadboard, table, or scene). Describe its
GEOMETRY precisely enough that another engineer could rebuild it in CAD from your description alone.
Return ONLY minified JSON (no markdown) with exactly these keys:
{
  "subject": "short name of the object",
  "geometry": "2-4 sentence precise description of the 3D form: overall shape, how the parts connect, symmetry, curvature, taper, any twist — written for a CAD modeller",
  "shapes": ["the primary solid features, e.g. 'central bored hub cylinder', '3 looped toroidal blades at 120°', 'rounded rectangular base'"],
  "proportions": "relative sizes and overall stance, e.g. 'hub ~1/5 of total diameter; blades sweep out ~2x the hub radius'",
  "features": ["notable details: through-holes, fillets, ribs, cutouts, mounting bosses, screen window, vents"],
  "colors": ["#hex", ...],
  "singlePart": true | false
}
Be concrete about counts, symmetry (radial/mirror), and whether edges are sharp or filleted. Do not mention
the background or any text.`;

function bufferToBase64(bytes: ArrayBuffer): string {
  const arr = new Uint8Array(bytes);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < arr.length; i += chunk) {
    binary += String.fromCharCode.apply(null, Array.from(arr.subarray(i, i + chunk)) as unknown as number[]);
  }
  return btoa(binary);
}

function parseJsonLoose(text: string): Record<string, unknown> | null {
  const match = text?.match(/\{[\s\S]*\}/);
  if (!match) return null;
  try {
    return JSON.parse(match[0]) as Record<string, unknown>;
  } catch {
    return null;
  }
}

const str = (v: unknown, max = 600): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const strArr = (v: unknown, max = 12): string[] =>
  Array.isArray(v) ? v.map((x) => String(x).trim()).filter(Boolean).slice(0, max) : [];

/** Read a saved asset's image bytes from R2 (original variant). */
async function readAssetImage(env: Env, assetId: string): Promise<{ bytes: ArrayBuffer; contentType: string } | null> {
  const asset = await getAssetById(env, assetId).catch(() => null);
  if (!asset || !asset.storage_key || asset.save_status !== 'saved') return null;
  const obj = await env.R2.get(asset.storage_key).catch(() => null);
  if (!obj) return null;
  const bytes = await obj.arrayBuffer();
  if (!bytes.byteLength || bytes.byteLength > MAX_IMG_BYTES) return null;
  // Detect the REAL type from magic bytes — the stored mime_type is often wrong (a
  // PNG-named asset can hold JPEG bytes), and the vision API rejects a mismatch.
  const contentType = sniffImageType(bytes) ?? (asset.mime_type ?? 'image/png').split(';')[0].trim();
  return { bytes, contentType };
}

/** Identify the image type from its header bytes (PNG/JPEG/GIF/WebP). */
function sniffImageType(buf: ArrayBuffer): string | null {
  const b = new Uint8Array(buf.slice(0, 16));
  if (b.length < 4) return null;
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'image/gif';
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46) return 'image/webp';
  return null;
}

/**
 * Analyze the concept image for `assetId` and return a CAD-oriented geometry
 * description, or null if vision is unavailable / the image can't be read.
 */
export async function analyzeConceptImage(
  env: Env,
  assetId: string,
  idea: string,
): Promise<ConceptImageAnalysis | null> {
  if (!env.OPENROUTER_API_KEY) return null;
  const img = await readAssetImage(env, assetId);
  if (!img) return null;

  try {
    const dataUrl = `data:${img.contentType};base64,${bufferToBase64(img.bytes)}`;
    // Use the account's configured OpenRouter model (vision-capable Claude); fall back
    // to a known vision slug. An invalid hardcoded slug returns 400.
    const model = 'anthropic/claude-opus-4.8';
    const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.OPENROUTER_API_KEY}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': env.OPENROUTER_HTTP_REFERER ?? 'https://novaarc.dev',
        'X-Title': env.OPENROUTER_APP_TITLE ?? 'NovaArc Robotics',
      },
      body: JSON.stringify({
        model,
        temperature: 0.1,
        max_tokens: 600,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: `${PROMPT}\n\nThe user asked to build: ${idea}` },
              { type: 'image_url', image_url: { url: dataUrl } },
            ],
          },
        ],
      }),
      signal: AbortSignal.timeout(45_000),
    });
    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      console.warn(`[ImageAnalysis] vision call ${res.status}: ${errBody.slice(0, 160)}`);
      return null;
    }
    const payload = (await res.json().catch(() => null)) as {
      choices?: Array<{ message?: { content?: string } }>;
    } | null;
    const parsed = parseJsonLoose(payload?.choices?.[0]?.message?.content ?? '');
    if (!parsed) return null;

    const geometry = str(parsed.geometry);
    if (!geometry) return null;
    return {
      subject: str(parsed.subject, 120) || idea.slice(0, 120),
      geometry,
      shapes: strArr(parsed.shapes),
      proportions: str(parsed.proportions, 300),
      features: strArr(parsed.features),
      colors: strArr(parsed.colors, 6).filter((c) => /^#[0-9a-fA-F]{3,8}$/.test(c)),
      singlePart: parsed.singlePart === true,
      analyzedAt: new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

/** Render an analysis into a compact brief the CAD generator can consume. */
export function analysisToBrief(a: ConceptImageAnalysis): string {
  const lines = [
    `OBJECT (from the concept image): ${a.subject}`,
    `GEOMETRY: ${a.geometry}`,
  ];
  if (a.shapes.length) lines.push(`MAIN SHAPES: ${a.shapes.join('; ')}`);
  if (a.proportions) lines.push(`PROPORTIONS: ${a.proportions}`);
  if (a.features.length) lines.push(`FEATURES: ${a.features.join('; ')}`);
  if (a.colors.length) lines.push(`COLOURS: ${a.colors.join(', ')}`);
  return lines.join('\n');
}
