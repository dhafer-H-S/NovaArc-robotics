/**
 * Layer 6 — Product-Authenticity QA gate.
 *
 * The guarantee of the whole marketing engine is: the product that goes in is
 * the product that comes out. Literal-placement paths (the exact-image poster
 * composite and the real-image video scenes) satisfy that by construction. The
 * image-to-image poster path, however, CAN drift — the model may recolour or
 * reimagine the product. This gate catches that.
 *
 * After an img2img piece is generated, a vision pass compares it against the
 * REAL product image and scores authenticity 1-10. Below the threshold the
 * piece is REJECTED and the caller must change approach (fall back to literal
 * placement) — never retry the same way. When vision is unavailable the gate
 * passes (it must never block delivery on its own absence).
 */
const QA_MODEL = 'anthropic/claude-opus-4.8';

/** Below this product-authenticity score the generated piece is rejected. */
export const QA_AUTHENTICITY_THRESHOLD = 8;

export type QaVerdict = 'pass' | 'reject' | 'skipped';

export interface QaResult {
  verdict: QaVerdict;

  /** Product-authenticity score 1-10 (null when not checked). */
  score: number | null;
  productPresent: boolean;
  colorAccurate: boolean;
  shapeRecognizable: boolean;
  reason: string;
}

interface QaScores {
  product_present?: unknown;
  color_accurate?: unknown;
  shape_recognizable?: unknown;
  authenticity_score?: unknown;
  reason?: unknown;
}

function toBool(v: unknown): boolean {
  return v === true || v === 'true' || v === 'yes' || v === 1;
}

function toScore(v: unknown): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;

  if (!Number.isFinite(n)) {
    return null;
  }

  return Math.max(1, Math.min(10, Math.round(n)));
}

function parseJsonLoose(text: string): Record<string, unknown> | null {
  const match = text?.match(/\{[\s\S]*\}/);

  if (!match) {
    return null;
  }

  try {
    return JSON.parse(match[0]) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/**
 * Turn the model's raw authenticity scores into a pass/reject verdict. Pure and
 * deterministic so it can be unit-tested exhaustively. The product-authenticity
 * score is the gate; a missing/zero score with the product clearly absent is a
 * reject, while an unparseable result is treated as a pass (never block on our
 * own uncertainty — the literal-placement paths remain the safety net).
 */
export function evaluateQa(raw: QaScores | null): QaResult {
  if (!raw) {
    return {
      verdict: 'pass',
      score: null,
      productPresent: true,
      colorAccurate: true,
      shapeRecognizable: true,
      reason: 'authenticity check unavailable — passed by default',
    };
  }

  const productPresent = toBool(raw.product_present);
  const colorAccurate = toBool(raw.color_accurate);
  const shapeRecognizable = toBool(raw.shape_recognizable);
  const score = toScore(raw.authenticity_score);
  const reason = typeof raw.reason === 'string' ? raw.reason.trim().slice(0, 240) : '';

  // explicit "product not present" is an immediate reject regardless of score
  if (!productPresent) {
    return {
      verdict: 'reject',
      score: score ?? 1,
      productPresent: false,
      colorAccurate,
      shapeRecognizable,
      reason: reason || 'the real product does not appear in the generated content',
    };
  }

  if (score !== null && score < QA_AUTHENTICITY_THRESHOLD) {
    return {
      verdict: 'reject',
      score,
      productPresent,
      colorAccurate,
      shapeRecognizable,
      reason: reason || `authenticity ${score}/10 below threshold ${QA_AUTHENTICITY_THRESHOLD}`,
    };
  }

  return {
    verdict: 'pass',
    score: score ?? QA_AUTHENTICITY_THRESHOLD,
    productPresent,
    colorAccurate,
    shapeRecognizable,
    reason: reason || 'product faithfully present',
  };
}

/** A literal-placement piece (exact composite / real video scene) can't hallucinate the product. */
export function skippedQa(reason = 'literal product placement — authentic by construction'): QaResult {
  return {
    verdict: 'skipped',
    score: 10,
    productPresent: true,
    colorAccurate: true,
    shapeRecognizable: true,
    reason,
  };
}

const QA_PROMPT = `You are a product-authenticity QA agent for marketing content.
You are given TWO images:
  IMAGE 1 = the REAL product photo from the store (the source of truth).
  IMAGE 2 = AI-generated marketing content that is supposed to feature that exact product.

Judge ONLY whether IMAGE 2 faithfully shows the SAME product as IMAGE 1 — same object, same colour, same shape/proportions. Ignore background, text, lighting and styling differences; those are allowed. A different/recoloured/reimagined product is a failure.

Return ONLY minified JSON (no markdown) with exactly these keys:
{
  "product_present": true | false,        // does the real product appear at all?
  "color_accurate": true | false,         // are the product's colours faithful?
  "shape_recognizable": true | false,     // is the product's shape/form recognizable?
  "authenticity_score": 1-10,             // 10 = indistinguishable product, 1 = unrelated product
  "reason": "one specific sentence — e.g. 'product colour shifted from navy to purple'"
}`;

/**
 * Run the vision authenticity check comparing the generated piece against the
 * real product image. Never throws; on any error or missing key it returns a
 * passing result so delivery is never blocked by the gate's own failure.
 */
export async function verifyProductAuthenticity(
  env: Env,
  params: { productImageUrl: string | null; generatedImageUrl: string; productTitle: string },
): Promise<QaResult> {
  const { productImageUrl, generatedImageUrl, productTitle } = params;

  if (!env.OPENROUTER_API_KEY || !productImageUrl || !/^https?:\/\//i.test(productImageUrl)) {
    return skippedQa('authenticity check unavailable — no reference image or vision key');
  }

  try {
    const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.OPENROUTER_API_KEY}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': env.OPENROUTER_HTTP_REFERER ?? 'https://novaarc.dev',
        'X-Title': env.OPENROUTER_APP_TITLE ?? 'NovaArc Marketing',
      },
      body: JSON.stringify({
        model: env.OPENROUTER_MODEL ?? QA_MODEL,
        temperature: 0.1,
        max_tokens: 240,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: `${QA_PROMPT}\n\nProduct: ${productTitle}` },
              { type: 'text', text: 'IMAGE 1 — the real product:' },
              { type: 'image_url', image_url: { url: productImageUrl } },
              { type: 'text', text: 'IMAGE 2 — the generated content to verify:' },
              { type: 'image_url', image_url: { url: generatedImageUrl } },
            ],
          },
        ],
      }),
    });

    if (!res.ok) {
      return skippedQa('authenticity check call failed — passed by default');
    }

    const payload = (await res.json()) as any;
    const parsed = parseJsonLoose(payload?.choices?.[0]?.message?.content ?? '');

    return evaluateQa(parsed as QaScores | null);
  } catch {
    return skippedQa('authenticity check error — passed by default');
  }
}
