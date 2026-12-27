/**
 * /api/internal/marketing/generate — internal, HMAC-authenticated endpoint.
 *
 * Called by the marketing worker's MarketingJobRoom to generate one piece of
 * content for a product. Runs here (not in the worker) so the existing media
 * pipeline in app/lib/media.ts and the Remotion render container are reused.
 *
 * Posters are generated synchronously (image model → vault).
 *
 * Videos / stories are composited with Remotion so ANY user-requested duration is
 * honored EXACTLY (durationInFrames = seconds × fps) — there is no short AI-clip
 * ceiling. Rendering is async and can take minutes, so the Durable Object drives it
 * in two phases:
 *   - start: build the brief + Remotion project, create a pending vault asset, and
 *            kick off the container render → returns { rendering, renderJobId }.
 *   - poll:  check the render; when done, store the MP4 and mark the asset saved
 *            → returns { done, assetId }.
 */
import type { ActionFunctionArgs } from '@remix-run/cloudflare';
import { json } from '@remix-run/cloudflare';
import { queryOne, execute, stringifyJson, parseJson, newId } from '~/lib/db/client';
import { createOrUpdateAssetRecord, buildAssetPublicUrl } from '~/lib/media';
import { verifyMarketingSignature } from '~/lib/marketing/hmac';
import { linkVaultAsset } from '~/lib/marketing/service';
import { synthesizeCreativeBrief, type CreativeBrief } from '~/lib/marketing/creative';
import { buildMarketingPosterProject } from '~/lib/marketing/remotion-template';
import { startMarketingRender, pollMarketingRender, fetchMarketingRenderResult } from '~/lib/marketing/render';
import { getOrAnalyzeProductVisual } from '~/lib/marketing/product-vision';
import { verifyProductAuthenticity, skippedQa, type QaResult } from '~/lib/marketing/qa';
import { prepareAssetPackage } from '~/lib/marketing/asset-prep';
import { writeGenerationPrompt } from '~/lib/marketing/prompt-writer';
import { createMotionJob, pollMotionJob, fetchMotionVideo } from '~/lib/marketing/motion-video';
import type { AssetPackage, PromptPackage, SelectedMedia } from '~/lib/marketing/types';
import {
  type StoreProductRow,
  type BrandRow,
  type ContentType,
  type FormatSize,
  type ProductVisual,
  isContentType,
  isFormatSize,
  formatSizeToPixels,
  pickExactDurationSeconds,
  parseSelectedMedia,
  motionAspectRatio,
  clampMotionDuration,
  MOTION_MODEL,
} from '~/lib/marketing/types';

interface GenerateBody {
  jobId: string;
  projectId: string;
  campaignId: string;
  userId: string;
  productId: string;
  contentType: ContentType;
  formatSize: FormatSize;
  language?: string | null;
  videoMinSeconds: number | null;
  videoMaxSeconds: number | null;

  /** Video render continuation: present once the render has started. */
  renderJobId?: string | null;

  /** Reused asset id across render phases / start retries. */
  assetId?: string | null;
}

export async function action({ request, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;

  if (request.method !== 'POST') {
    return json({ ok: false, error: 'POST only' }, { status: 405 });
  }

  const secret = env.MARKETING_HMAC_SECRET;

  if (!secret) {
    return json({ ok: false, error: 'generation not configured' }, { status: 503 });
  }

  const rawBody = await request.text();
  const valid = await verifyMarketingSignature({
    secret,
    rawBody,
    timestamp: request.headers.get('x-marketing-timestamp'),
    signature: request.headers.get('x-marketing-signature'),
  });

  if (!valid) {
    return json({ ok: false, error: 'invalid signature' }, { status: 401 });
  }

  let body: GenerateBody;

  try {
    body = JSON.parse(rawBody) as GenerateBody;
  } catch {
    return json({ ok: false, error: 'invalid json' }, { status: 400 });
  }

  if (!body.projectId || !body.productId || !isContentType(body.contentType) || !isFormatSize(body.formatSize)) {
    return json({ ok: false, error: 'missing or invalid fields' }, { status: 400 });
  }

  // a render already in flight: just advance it (no product/brief reload needed)
  if (body.renderJobId && body.assetId) {
    return body.contentType === 'poster' ? pollPosterRender(env, body) : pollMotionRender(env, body);
  }

  // load product + brand + plan tier
  const [product, brand, sub] = await Promise.all([
    queryOne<StoreProductRow>(
      env.DB,
      `SELECT * FROM store_products WHERE project_id = ? AND id = ?`,
      body.projectId,
      body.productId,
    ),
    queryOne<BrandRow>(env.DB, `SELECT * FROM project_brand WHERE project_id = ?`, body.projectId),
    queryOne<{ tier: string }>(env.DB, `SELECT tier FROM subscriptions WHERE user_id = ?`, body.userId),
  ]);

  if (!product) {
    return json({ ok: false, error: 'product not found' }, { status: 404 });
  }

  const planTier = sub?.tier ?? 'free';

  /**
   * Analyze THIS product's primary image (cached after first run) so prompts +
   * motion are tailored to the product and never crop flat artwork.
   */
  const visual = await getOrAnalyzeProductVisual(env, product);

  // poster — synchronous image model (grok) or exact Remotion still composite
  if (body.contentType === 'poster') {
    // reuse a stored brief across retries; otherwise synthesize once
    const brief = await loadOrSynthesizeBrief(env, body, product, brand, visual);

    return generatePoster(env, body, product, brand, brief, planTier, visual);
  }

  /**
   * Motion (video | animated post | story) — external image-to-video model driven
   * by the media the user selected + the approved prompt (both read from the job
   * row). Submitting hands back the model's job id as the render poll handle.
   */
  return startMotionRender(env, body, product, brand, visual);
}

// ── Brief ─────────────────────────────────────────────────────────────────────

async function loadOrSynthesizeBrief(
  env: Env,
  body: GenerateBody,
  product: StoreProductRow,
  brand: BrandRow | null,
  visual: ProductVisual | null,
): Promise<CreativeBrief> {
  const existing = await queryOne<{ brief_json: string | null }>(
    env.DB,
    `SELECT brief_json FROM marketing_jobs WHERE id = ?`,
    body.jobId,
  );
  const stored = existing?.brief_json ? parseJson<CreativeBrief | null>(existing.brief_json, null) : null;

  if (stored && stored.headline) {
    return stored;
  }

  const brief = await synthesizeCreativeBrief(
    env,
    product,
    brand,
    body.contentType,
    body.language ?? undefined,
    visual,
  );
  await execute(
    env.DB,
    `UPDATE marketing_jobs SET brief_json = ?, updated_at = datetime('now') WHERE id = ?`,
    stringifyJson(brief),
    body.jobId,
  ).catch(() => undefined);

  return brief;
}

const GROK_IMAGE_MODEL = 'x-ai/grok-imagine-image-quality';

/**
 * Generate a marketing poster via xAI grok-imagine-image-quality through
 * OpenRouter. This model accepts a product image + text and produces a
 * composed poster with the real product, typography, and brand direction.
 * Returns the JPEG bytes, or null when the model is unavailable.
 */
async function generatePosterWithGrokViaOpenRouter(
  env: Env,
  params: {
    productImageUrl: string;
    prompt: string;
    productTitle: string;
    headline: string;
    cta: string;
    brand: BrandRow | null;
    formatSize: FormatSize;
    language?: string | null;
  },
): Promise<ArrayBuffer | null> {
  if (!env.OPENROUTER_API_KEY || !params.productImageUrl) {
    return null;
  }

  const { productImageUrl, productTitle, headline, cta, brand, formatSize } = params;
  const colors = [brand?.primary_color, brand?.accent_color, brand?.secondary_color].filter(Boolean).join(', ');
  const lang =
    params.language && params.language.toLowerCase() !== 'english' ? ` Write ALL text in ${params.language}.` : '';
  const sizeMap: Record<string, string> = {
    '1:1': '1:1 square',
    '9:16': '9:16 vertical',
    '16:9': '16:9 landscape',
    '4:5': '4:5 portrait',
    a4: 'A4 portrait',
  };
  const sizeLabel = sizeMap[formatSize] ?? '1:1 square';

  const textPrompt = [
    `Create a professional ${sizeLabel} marketing poster for this product: ${productTitle}.`,
    'Use the SUPPLIED product image as the real product — keep it faithful and recognizable, do not redraw or replace it.',
    'Place it as the hero on a dramatic background with luxury editorial lighting, realistic shadow and depth.',
    `Add bold headline text "${headline}" in elegant serif typography at the top.`,
    `Add call-to-action text "${cta}" at the bottom.`,
    colors ? `Brand colors: ${colors}.` : '',
    'Clean composition, premium ad campaign feel, commercial photography quality for paid social media, no watermarks.',
    lang,
  ]
    .filter(Boolean)
    .join(' ');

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
        model: GROK_IMAGE_MODEL,
        max_tokens: 1024,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'image_url', image_url: { url: productImageUrl } },
              { type: 'text', text: textPrompt },
            ],
          },
        ],
      }),
    });

    if (!res.ok) {
      return null;
    }

    const payload = (await res.json()) as any;
    const images = payload?.choices?.[0]?.message?.images;

    if (!Array.isArray(images) || images.length === 0) {
      return null;
    }

    const dataUri = images[0]?.image_url?.url;

    if (typeof dataUri !== 'string' || !dataUri.startsWith('data:image/')) {
      return null;
    }

    const [, b64] = dataUri.split(',', 2);

    if (!b64) {
      return null;
    }

    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);

    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }

    return bytes.buffer;
  } catch (err) {
    console.error('[Marketing] grok poster via OpenRouter failed:', err);

    return null;
  }
}

/**
 * Poster — autonomous input prep + two faithful modes, both guaranteeing the
 * poster is about the user's REAL product:
 *   0. ASSET PREP — source + score the product images, background-remove a clean
 *      hero, and have the prompt-writer author the generation prompt.
 *   1. Flat artwork (posters/prints) -> exact Remotion still composite: the actual
 *      product image is placed verbatim (contain, never cropped) on a brand design.
 *   2. Everything else -> reference-guided image-to-image with the real product
 *      (clean hero + supporting angles); the Layer 6 QA gate enforces fidelity and
 *      falls back to a clean composite on drift.
 */
async function generatePoster(
  env: Env,
  body: GenerateBody,
  product: StoreProductRow,
  brand: BrandRow | null,
  brief: CreativeBrief,
  planTier: string,
  visual: ProductVisual | null,
): Promise<Response> {
  const referenceImageUrl = product.primary_image_url?.trim() || null;

  // input 1 — prepare the real-product asset package (scored images, clean hero)
  const assetPackage = await prepareAssetPackage(env, product, body.userId, body.contentType);
  await persistAssetPackage(env, body.jobId, assetPackage);

  const cleanHero = assetPackage.heroImageUrl || referenceImageUrl;

  // input 2 — write the generation prompt from the real product + brand + brief
  const promptPackage = await writeGenerationPrompt(env, {
    product,
    visual,
    brand,
    brief,
    contentType: body.contentType,
    format: body.formatSize,
    assetPackage,
  });

  /**
   * Interactive poster: honor the user's approved prompt when present, so the
   * poster reflects exactly what they wrote (or drafted with the system) rather
   * than only the auto-written prompt.
   */
  const jobPrompt = await queryOne<{ user_prompt: string | null }>(
    env.DB,
    `SELECT user_prompt FROM marketing_jobs WHERE id = ?`,
    body.jobId,
  );

  if (jobPrompt?.user_prompt?.trim()) {
    promptPackage.mainPrompt = jobPrompt.user_prompt.trim();
  }

  await persistPromptPackage(env, body.jobId, promptPackage);

  /**
   * Mode 2a — xAI grok-imagine-image-quality via OpenRouter. Accepts the real
   * product image + a text prompt and generates a stunning composed poster with
   * the product as the hero, typography, and brand direction. The proven best
   * quality path — produces real ad-quality posters. Response returns the image
   * in choices[0].message.images[0].image_url.url as a base64 data URI.
   */
  const grokPosterBytes = await generatePosterWithGrokViaOpenRouter(env, {
    productImageUrl: cleanHero ?? referenceImageUrl ?? '',
    prompt: promptPackage.mainPrompt,
    productTitle: product.title,
    headline: brief.headline,
    cta: brief.cta,
    brand,
    formatSize: body.formatSize,
    language: body.language,
  });

  if (grokPosterBytes && grokPosterBytes.byteLength > 0) {
    const assetId = newId('ast');
    const storageKey = `projects/${body.projectId}/generated/${assetId}.jpg`;
    await env.R2.put(storageKey, grokPosterBytes, { httpMetadata: { contentType: 'image/jpeg' } });

    await createOrUpdateAssetRecord(env, {
      id: assetId,
      projectId: body.projectId,
      userId: body.userId,
      source: 'ai_generated',
      assetType: 'image',
      purpose: `Marketing ${body.contentType}`,
      filename: `${assetId}.jpg`,
      originalName: `${product.title}.jpg`,
      extension: 'jpg',
      fileSizeBytes: grokPosterBytes.byteLength,
      mimeType: 'image/jpeg',
      url: buildAssetPublicUrl(env, assetId),
      storageKey,
      promptUsed: promptPackage.mainPrompt,
      modelUsed: 'x-ai/grok-imagine-image-quality',
      saveStatus: 'saved',
    });

    if (referenceImageUrl) {
      const qa = await verifyProductAuthenticity(env, {
        productImageUrl: referenceImageUrl,
        generatedImageUrl: buildAssetPublicUrl(env, assetId),
        productTitle: product.title,
      });

      if (qa.verdict === 'reject') {
        await discardAsset(env, assetId);
        await persistQa(
          env,
          body.jobId,
          { ...skippedQa(), reason: `re-approached after grok reject: ${qa.reason}` },
          'composite_fallback',
        );

        return startPosterComposite(env, body, product, brand, brief, cleanHero ?? referenceImageUrl);
      }

      await fileAssetIntoVault(env, body, assetId);
      await persistQa(env, body.jobId, qa, 'grok_image');

      return json({ ok: true, assetId, done: true });
    }

    await fileAssetIntoVault(env, body, assetId);
    await persistQa(env, body.jobId, skippedQa('no reference image'), 'grok_image');

    return json({ ok: true, assetId, done: true });
  }

  /**
   * Grok unavailable or returned no image → fall back to the pixel-faithful
   * Remotion composite of the real product (guaranteed authentic).
   */
  if (referenceImageUrl) {
    await persistQa(
      env,
      body.jobId,
      skippedQa('grok poster unavailable — direct composite of the real product'),
      'composite_fallback',
    );

    return startPosterComposite(env, body, product, brand, brief, cleanHero ?? referenceImageUrl);
  }

  return json({ ok: false, error: 'no reference image available for poster' }, { status: 502 });
}

/** Start an exact Remotion still composite of the real product image (poster PNG). */
async function startPosterComposite(
  env: Env,
  body: GenerateBody,
  product: StoreProductRow,
  brand: BrandRow | null,
  brief: CreativeBrief,
  imageUrl: string,
): Promise<Response> {
  const assetId = body.assetId ?? newId('ast');
  const { width, height } = formatSizeToPixels(body.formatSize);

  const project = buildMarketingPosterProject({
    imageUrl,
    headline: brief.headline,
    subhead: brief.subhead,
    cta: brief.cta,
    colors: {
      primary: brand?.primary_color ?? null,
      secondary: brand?.secondary_color ?? null,
      accent: brand?.accent_color ?? null,
      background: brand?.background_color ?? null,
      text: null,
    },
    width,
    height,
  });

  const storageKey = `projects/${body.projectId}/marketing/${assetId}.png`;

  await createOrUpdateAssetRecord(env, {
    id: assetId,
    projectId: body.projectId,
    userId: body.userId,
    source: 'ai_generated',
    assetType: 'image',
    purpose: `Marketing ${body.contentType}`,
    filename: `${assetId}.png`,
    originalName: `${product.title}.png`,
    extension: 'png',
    mimeType: 'image/png',
    url: buildAssetPublicUrl(env, assetId),
    storageKey,
    promptUsed: brief.visualDescription,
    modelUsed: 'remotion-still',
    width,
    height,
    saveStatus: 'pending',
  });

  await fileAssetIntoVault(env, body, assetId);

  const renderJobId = await startMarketingRender(
    env,
    body.projectId,
    project.files,
    project.compositionId,
    project.entry,
    'still',
  );

  return json({ ok: true, assetId, rendering: true, renderJobId });
}

// ── Video / story (Remotion render — exact arbitrary duration) ──────────────────

function collectProductImages(product: StoreProductRow): string[] {
  const images = parseJson<string[]>(product.images_json, []);
  const all = Array.isArray(images) ? images.filter((u) => typeof u === 'string') : [];

  if (product.primary_image_url && !all.includes(product.primary_image_url)) {
    all.unshift(product.primary_image_url);
  }

  return all.filter((u) => /^https?:\/\//i.test(u)).slice(0, 12);
}

/**
 * Verify image URLs are actually reachable before handing them to the renderer.
 * A dead/403 image URL is the #1 cause of a render stalling, so we drop unreachable
 * ones up front. Best-effort + bounded; falls back to the unverified list if all
 * checks fail (so we never end up with zero scenes).
 */
async function reachableImages(urls: string[]): Promise<string[]> {
  const checks = await Promise.all(
    urls.map(async (url) => {
      try {
        const ctrl = new AbortController();
        const to = setTimeout(() => ctrl.abort(), 8_000);

        // range GET of 1 byte: cheaper than full GET, more reliable than HEAD on CDNs
        const res = await fetch(url, { headers: { Range: 'bytes=0-0' }, signal: ctrl.signal }).finally(() =>
          clearTimeout(to),
        );
        const ct = res.headers.get('content-type') ?? '';

        return res.ok && ct.startsWith('image/') ? url : null;
      } catch {
        return null;
      }
    }),
  );
  const ok = checks.filter((u): u is string => Boolean(u));

  return ok.length > 0 ? ok : urls;
}

// ── Motion (video / animated post / story) — external image-to-video model ──────

/** Fallback ordered media from the product when the user selected none. */
function fallbackMediaFromProduct(product: StoreProductRow): SelectedMedia[] {
  const urls = collectProductImages(product);

  return urls.slice(0, 3).map(
    (url, i): SelectedMedia => ({
      url,
      role: i === 0 ? 'first_frame' : 'reference',
    }),
  );
}

/**
 * Resolve the media + prompt + duration for a motion job from the interactive
 * selection persisted on the job row. Falls back to the product's own images and
 * a brief-derived prompt so a render never lacks inputs.
 */
async function resolveMotionInputs(
  env: Env,
  body: GenerateBody,
  product: StoreProductRow,
  brand: BrandRow | null,
  visual: ProductVisual | null,
): Promise<{ media: SelectedMedia[]; prompt: string; durationSeconds: number }> {
  const jobRow = await queryOne<{
    selected_media_json: string | null;
    user_prompt: string | null;
    target_duration_seconds: number | null;
  }>(
    env.DB,
    `SELECT selected_media_json, user_prompt, target_duration_seconds FROM marketing_jobs WHERE id = ?`,
    body.jobId,
  );

  // media the user picked (validated), else the product's own images
  const selected = parseSelectedMedia(jobRow?.selected_media_json);
  const candidate = selected.length > 0 ? selected : fallbackMediaFromProduct(product);

  // drop unreachable URLs so a dead image never stalls the model
  const reachable = await reachableImages(candidate.map((m) => m.url));
  const media = candidate.filter((m) => reachable.includes(m.url));
  const finalMedia = media.length > 0 ? media : candidate; // never end up with zero

  // the approved prompt, or a brief-derived fallback
  let prompt = jobRow?.user_prompt?.trim() ?? '';

  if (!prompt) {
    const brief = await loadOrSynthesizeBrief(env, body, product, brand, visual);
    prompt = [brief.visualDescription, brief.keyMessage].filter(Boolean).join('. ').slice(0, 2000);
  }

  const durationSeconds = clampMotionDuration(
    jobRow?.target_duration_seconds ?? pickExactDurationSeconds(body.videoMinSeconds, body.videoMaxSeconds),
  );

  return { media: finalMedia, prompt, durationSeconds };
}

/**
 * Motion — submit the user's selected media + approved prompt to the external
 * image-to-video model, create the pending vault asset, and hand the model's job
 * id back as the render handle the DO polls. Submitting first means a failed
 * submit is soft-retried by the DO without leaving an orphaned pending asset.
 */
async function startMotionRender(
  env: Env,
  body: GenerateBody,
  product: StoreProductRow,
  brand: BrandRow | null,
  visual: ProductVisual | null,
): Promise<Response> {
  const { media, prompt, durationSeconds } = await resolveMotionInputs(env, body, product, brand, visual);
  const aspectRatio = motionAspectRatio(body.formatSize);

  const renderJobId = await createMotionJob(env, { prompt, media, aspectRatio, durationSeconds });

  if (!renderJobId) {
    return json({ ok: false, error: 'motion model submit failed' }, { status: 502 });
  }

  // pending vault asset so the UI shows a "rendering" tile immediately
  const assetId = newId('ast');
  const { width, height } = formatSizeToPixels(body.formatSize);
  const storageKey = `projects/${body.projectId}/marketing/${assetId}.mp4`;

  await createOrUpdateAssetRecord(env, {
    id: assetId,
    projectId: body.projectId,
    userId: body.userId,
    source: 'ai_generated',
    assetType: 'video',
    purpose: `Marketing ${body.contentType}`,
    filename: `${assetId}.mp4`,
    originalName: `${product.title}.mp4`,
    extension: 'mp4',
    mimeType: 'video/mp4',
    url: buildAssetPublicUrl(env, assetId),
    storageKey,
    promptUsed: prompt,
    modelUsed: MOTION_MODEL,
    width,
    height,
    durationSeconds,
    saveStatus: 'pending',
  });
  await fileAssetIntoVault(env, body, assetId);

  await execute(
    env.DB,
    `UPDATE marketing_jobs SET motion_model = ?, target_duration_seconds = ?, updated_at = datetime('now') WHERE id = ?`,
    MOTION_MODEL,
    durationSeconds,
    body.jobId,
  ).catch(() => undefined);

  return json({ ok: true, assetId, rendering: true, renderJobId });
}

/**
 * Motion poll — advance the external render. While the model works, returns
 * `rendering` so the DO polls again; on completion downloads the MP4 into R2 and
 * marks the asset saved; on failure marks it save_failed.
 */
async function pollMotionRender(env: Env, body: GenerateBody): Promise<Response> {
  const assetId = body.assetId as string;
  const renderJobId = body.renderJobId as string;

  const { status, contentUrl, error } = await pollMotionJob(env, renderJobId);

  if (status === 'rendering') {
    return json({ ok: true, assetId, rendering: true, renderJobId });
  }

  if (status === 'failed' || status === 'unknown') {
    await execute(
      env.DB,
      `UPDATE project_assets SET save_status = 'save_failed', updated_at = datetime('now') WHERE id = ?`,
      assetId,
    ).catch(() => undefined);

    return json({ ok: false, error: error ?? 'motion generation failed' }, { status: 502 });
  }

  // done — download the finished MP4 and persist it
  const bytes = contentUrl ? await fetchMotionVideo(env, contentUrl) : null;

  if (!bytes) {
    return json({ ok: false, error: 'motion produced no output' }, { status: 502 });
  }

  const storageKey = `projects/${body.projectId}/marketing/${assetId}.mp4`;
  await env.R2.put(storageKey, bytes, {
    httpMetadata: { contentType: 'video/mp4' },
    customMetadata: { projectId: body.projectId, source: 'ai_generated', kind: 'marketing-motion' },
  });

  await execute(
    env.DB,
    `UPDATE project_assets SET storage_key = ?, file_size_bytes = ?, mime_type = 'video/mp4',
       save_status = 'saved', updated_at = datetime('now') WHERE id = ?`,
    storageKey,
    bytes.byteLength,
    assetId,
  );

  return json({ ok: true, assetId, done: true });
}

/**
 * Poster still poll — advance the container render of an exact Remotion poster
 * composite. When done, stores the PNG and marks the asset saved. (Reached only
 * for posters; motion content is polled by pollMotionRender.)
 */
async function pollPosterRender(env: Env, body: GenerateBody): Promise<Response> {
  const assetId = body.assetId as string;
  const renderJobId = body.renderJobId as string;

  const { status, error } = await pollMarketingRender(env, body.projectId, renderJobId);

  if (status === 'unknown') {
    /**
     * The container doesn't recognize this jobId — likely the container was
     * redeployed (new image) and lost in-flight jobs. Fail immediately so the
     * DO retries with a fresh render instead of polling forever.
     */
    await execute(
      env.DB,
      `UPDATE project_assets SET save_status = 'save_failed', updated_at = datetime('now') WHERE id = ?`,
      assetId,
    ).catch(() => undefined);

    return json({ ok: false, error: 'render job lost (container redeployed)' }, { status: 502 });
  }

  if (status === 'rendering') {
    return json({ ok: true, assetId, rendering: true, renderJobId });
  }

  if (status === 'failed') {
    await execute(
      env.DB,
      `UPDATE project_assets SET save_status = 'save_failed', updated_at = datetime('now') WHERE id = ?`,
      assetId,
    ).catch(() => undefined);

    return json({ ok: false, error: error ?? 'render failed' }, { status: 502 });
  }

  // done: fetch the rendered PNG and persist it
  const bytes = await fetchMarketingRenderResult(env, body.projectId, renderJobId);

  if (!bytes) {
    return json({ ok: false, error: 'render produced no output' }, { status: 502 });
  }

  const storageKey = `projects/${body.projectId}/marketing/${assetId}.png`;
  await env.R2.put(storageKey, bytes, {
    httpMetadata: { contentType: 'image/png' },
    customMetadata: { projectId: body.projectId, source: 'ai_generated', kind: 'marketing-render' },
  });

  await execute(
    env.DB,
    `UPDATE project_assets SET storage_key = ?, file_size_bytes = ?, mime_type = 'image/png',
       save_status = 'saved', updated_at = datetime('now') WHERE id = ?`,
    storageKey,
    bytes.byteLength,
    assetId,
  );

  return json({ ok: true, assetId, done: true });
}

// ── Shared ──────────────────────────────────────────────────────────────────────

async function fileAssetIntoVault(env: Env, body: GenerateBody, assetId: string): Promise<void> {
  await linkVaultAsset({
    env,
    assetId,
    projectId: body.projectId,
    campaignId: body.campaignId ?? null,
    productId: body.productId ?? null,
    jobId: body.jobId ?? null,
    contentType: body.contentType,
  });
  await execute(
    env.DB,
    `UPDATE marketing_jobs SET asset_id = ?, updated_at = datetime('now') WHERE id = ?`,
    assetId,
    body.jobId,
  ).catch(() => undefined);
}

/** Persist the Layer 6 authenticity verdict + the placement approach that shipped. */
async function persistQa(env: Env, jobId: string, qa: QaResult, approach: string): Promise<void> {
  await execute(
    env.DB,
    `UPDATE marketing_jobs SET qa_score = ?, qa_verdict = ?, qa_reason = ?, qa_approach = ?, updated_at = datetime('now') WHERE id = ?`,
    qa.score,
    qa.verdict,
    qa.reason,
    approach,
    jobId,
  ).catch(() => undefined);
}

/** Persist the prepared real-product asset package (Input 1) as a job checkpoint. */
async function persistAssetPackage(env: Env, jobId: string, pkg: AssetPackage): Promise<void> {
  await execute(
    env.DB,
    `UPDATE marketing_jobs SET asset_package_json = ?, updated_at = datetime('now') WHERE id = ?`,
    stringifyJson(pkg),
    jobId,
  ).catch(() => undefined);
}

/** Persist the generated prompt package (Input 2) as a job checkpoint. */
async function persistPromptPackage(env: Env, jobId: string, pkg: PromptPackage): Promise<void> {
  await execute(
    env.DB,
    `UPDATE marketing_jobs SET prompt_package_json = ?, updated_at = datetime('now') WHERE id = ?`,
    stringifyJson(pkg),
    jobId,
  ).catch(() => undefined);
}

/** Discard a rejected asset (vault link + asset row) so a re-approach starts clean. */
async function discardAsset(env: Env, assetId: string): Promise<void> {
  await execute(env.DB, `DELETE FROM marketing_asset_links WHERE asset_id = ?`, assetId).catch(() => undefined);
  await execute(env.DB, `DELETE FROM project_assets WHERE id = ?`, assetId).catch(() => undefined);
}
