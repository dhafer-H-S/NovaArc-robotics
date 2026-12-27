/**
 * /api/marketing/:projectId/product/:productId/prompt — author a generation
 * prompt for ONE product from a short user seed, grounded in the product's real
 * media. Powers the interactive studio's "Generate prompt" action: the user MUST
 * type a seed idea first; the system then writes the detailed, editable prompt.
 */
import { json } from '@remix-run/cloudflare';
import type { ActionFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { requireAuth } from '~/lib/middleware/auth';
import { assertOrgAccess, getProduct, getBrand } from '~/lib/marketing/service';
import { getOrAnalyzeProductVisual } from '~/lib/marketing/product-vision';
import { writeUserGuidedPrompt } from '~/lib/marketing/prompt-writer';
import { isContentType, type ContentType } from '~/lib/marketing/types';

interface PromptRequestBody {
  seed?: string;
  contentType?: string;
  mediaUrls?: string[];
}

export async function action({ request, context, params }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const projectId = params.projectId!;
  const productId = params.productId!;

  if (request.method !== 'POST') {
    return json({ ok: false, error: 'POST only' }, { status: 405 });
  }

  let user;

  try {
    user = await requireAuth(request, env, context.requestId ?? nanoid(12));
  } catch {
    return json({ ok: false, error: 'unauthorized' }, { status: 401 });
  }

  await assertOrgAccess(env, projectId, user.id);

  const body = (await request.json().catch(() => null)) as PromptRequestBody | null;
  const seed = (body?.seed ?? '').trim();

  // must type something first — even when asking the system to write the prompt
  if (!seed) {
    return json({ ok: false, error: 'Write a short idea first, then generate the prompt.' }, { status: 400 });
  }

  const contentType: ContentType = isContentType(body?.contentType) ? body!.contentType : 'video';
  const mediaUrls = Array.isArray(body?.mediaUrls)
    ? body!.mediaUrls.filter((u): u is string => typeof u === 'string' && /^https?:\/\//i.test(u)).slice(0, 8)
    : [];

  const product = await getProduct(env, projectId, productId);

  if (!product) {
    return json({ ok: false, error: 'Product not found.' }, { status: 404 });
  }

  const [brand, visual] = await Promise.all([getBrand(env, projectId), getOrAnalyzeProductVisual(env, product)]);

  const prompt = await writeUserGuidedPrompt(env, {
    product,
    visual,
    brand,
    contentType,
    seed,
    mediaUrls,
  });

  return json({ ok: true, prompt });
}
