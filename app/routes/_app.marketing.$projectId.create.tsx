/**
 * _app.marketing.$projectId.create.tsx — Interactive Studio.
 *
 * The per-product, human-in-the-loop creation flow that replaces autopilot: the
 * user picks products, and for EACH one selects which media to animate, writes
 * (or AI-drafts then edits) a prompt, then approves. Each approval fires one
 * durable generation job (external image-to-video model → Vault). "All products"
 * still walks the user through media + prompt for every product, one by one.
 */
import { json, redirect } from '@remix-run/cloudflare';
import type { ActionFunctionArgs, LoaderFunctionArgs } from '@remix-run/cloudflare';
import { Link, useFetcher, useLoaderData } from '@remix-run/react';
import { useEffect, useMemo, useState } from 'react';
import { nanoid } from 'nanoid';
import { requireAuth } from '~/lib/middleware/auth';
import { assertOrgAccess, listProducts, createInteractiveJob } from '~/lib/marketing/service';
import {
  isContentType,
  isFormatSize,
  isMotionContentType,
  parseSelectedMedia,
  MOTION_DURATION_MIN,
  MOTION_DURATION_MAX,
  MOTION_DEFAULT_DURATION,
  type ContentType,
  type FormatSize,
  type MediaRole,
} from '~/lib/marketing/types';
import { parseJson } from '~/lib/db/client';
import { classNames } from '~/utils/classNames';

// ── Loader ──────────────────────────────────────────────────────────────────

interface WizardImage {
  url: string;
  type: string | null;
  quality: number | null;
}

interface WizardProduct {
  id: string;
  title: string;
  price: number | null;
  currency: string | null;
  images: WizardImage[];
}

/** Collect a product's usable image URLs (primary first), deduped, http(s) only. */
function collectProductImages(primary: string | null, imagesJson: string): string[] {
  const list = parseJson<string[]>(imagesJson, []);
  const all = Array.isArray(list) ? list.filter((u): u is string => typeof u === 'string') : [];

  if (primary && !all.includes(primary)) {
    all.unshift(primary);
  }

  return Array.from(new Set(all.filter((u) => /^https?:\/\//i.test(u)))).slice(0, 12);
}

function metaLookup(metaJson: string | null): Record<string, { type: string | null; quality: number | null }> {
  const parsed = parseJson<Array<{ url?: string; type?: string; qualityScore?: number }>>(metaJson ?? '[]', []);
  const map: Record<string, { type: string | null; quality: number | null }> = {};

  if (Array.isArray(parsed)) {
    for (const m of parsed) {
      if (m && typeof m.url === 'string') {
        map[m.url] = { type: m.type ?? null, quality: typeof m.qualityScore === 'number' ? m.qualityScore : null };
      }
    }
  }

  return map;
}

export async function loader({ request, context, params }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const projectId = params.projectId!;
  let user;

  try {
    user = await requireAuth(request, env, context.requestId ?? nanoid(12));
  } catch {
    throw redirect('/login');
  }
  await assertOrgAccess(env, projectId, user.id);

  const products = await listProducts(env, projectId, { status: 'active', limit: 1000 });
  const mapped: WizardProduct[] = products.map((p) => {
    const urls = collectProductImages(p.primary_image_url, p.images_json);
    const meta = metaLookup(p.images_meta_json);

    return {
      id: p.id,
      title: p.title,
      price: p.price,
      currency: p.currency,
      images: urls.map((url) => ({ url, type: meta[url]?.type ?? null, quality: meta[url]?.quality ?? null })),
    };
  });

  const url = new URL(request.url);

  return json({
    projectId,
    products: mapped,
    presetProductId: url.searchParams.get('product'),
    presetType: url.searchParams.get('type'),
  });
}

// ── Action (approve & generate one product) ─────────────────────────────────

export async function action({ request, context, params }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const projectId = params.projectId!;
  let user;

  try {
    user = await requireAuth(request, env, context.requestId ?? nanoid(12));
  } catch {
    return json({ ok: false, error: 'unauthorized' }, { status: 401 });
  }
  await assertOrgAccess(env, projectId, user.id);

  const fd = await request.formData();
  const productId = String(fd.get('productId') ?? '');
  const contentTypeRaw = String(fd.get('contentType') ?? '');
  const formatSizeRaw = String(fd.get('formatSize') ?? '');
  const prompt = String(fd.get('prompt') ?? '').trim();
  const promptSourceRaw = String(fd.get('promptSource') ?? 'user');
  const durationSeconds = Number(fd.get('durationSeconds') ?? 0);
  const mediaRaw = String(fd.get('media') ?? '[]');

  if (!productId) {
    return json({ ok: false, error: 'Pick a product first.' }, { status: 400 });
  }

  if (!isContentType(contentTypeRaw)) {
    return json({ ok: false, error: 'Invalid content type.' }, { status: 400 });
  }

  if (!isFormatSize(formatSizeRaw)) {
    return json({ ok: false, error: 'Invalid format.' }, { status: 400 });
  }

  if (!prompt) {
    return json({ ok: false, error: 'Write or generate a prompt first.' }, { status: 400 });
  }

  const media = parseSelectedMedia(mediaRaw);
  const isMotion = isMotionContentType(contentTypeRaw);

  if (isMotion && media.length === 0) {
    return json({ ok: false, error: 'Select at least one image to animate.' }, { status: 400 });
  }

  const promptSource = promptSourceRaw === 'ai_generated' || promptSourceRaw === 'ai_edited' ? promptSourceRaw : 'user';

  const jobId = await createInteractiveJob({
    env,
    projectId,
    userId: user.id,
    productId,
    contentType: contentTypeRaw,
    formatSize: formatSizeRaw,
    selectedMedia: media,
    prompt,
    promptSource,
    durationSeconds: isMotion ? durationSeconds : null,
  });

  return json({ ok: true, jobId, productId });
}

// ── UI constants ────────────────────────────────────────────────────────────

const CONTENT_CHOICES: { value: ContentType; label: string; icon: string; hint: string }[] = [
  { value: 'animated_post', label: 'Animated post', icon: 'i-ph:sparkle-bold', hint: 'Short looping social clip' },
  { value: 'video', label: 'Video', icon: 'i-ph:film-slate-bold', hint: 'Longer product video' },
  { value: 'poster', label: 'Poster', icon: 'i-ph:image-square-bold', hint: 'Still image ad' },
];

const FORMAT_CHOICES: { value: FormatSize; label: string }[] = [
  { value: '1:1', label: 'Square 1:1' },
  { value: '9:16', label: 'Vertical 9:16' },
  { value: '16:9', label: 'Landscape 16:9' },
];

type ScopeChoice = 'single' | 'several' | 'all';

function defaultFormat(ct: ContentType): FormatSize {
  return ct === 'video' ? '9:16' : '1:1';
}

function defaultDuration(ct: ContentType): number {
  if (ct === 'video' || ct === 'animated_post' || ct === 'story') {
    return MOTION_DEFAULT_DURATION[ct];
  }

  return MOTION_DEFAULT_DURATION.video;
}

// ── Component ─────────────────────────────────────────────────────────────────

export default function MarketingCreate() {
  const { projectId, products, presetProductId, presetType } = useLoaderData<typeof loader>();

  const presetCt: ContentType = isContentType(presetType) ? presetType : 'animated_post';

  const [contentType, setContentType] = useState<ContentType>(presetCt);
  const [scope, setScope] = useState<ScopeChoice>(presetProductId ? 'single' : 'several');
  const [queue, setQueue] = useState<string[]>(presetProductId ? [presetProductId] : []);
  const [started, setStarted] = useState<boolean>(Boolean(presetProductId));
  const [cursor, setCursor] = useState(0);
  const [done, setDone] = useState<{ productId: string; title: string }[]>([]);

  // product multi-select on the setup screen (scope = single | several)
  const [selectedSetupIds, setSelectedSetupIds] = useState<string[]>([]);

  const productById = useMemo(() => {
    const map: Record<string, WizardProduct> = {};

    for (const p of products) {
      map[p.id] = p;
    }

    return map;
  }, [products]);

  const isMotion = isMotionContentType(contentType);

  function beginQueue(ids: string[]) {
    if (ids.length === 0) {
      return;
    }

    setQueue(ids);
    setCursor(0);
    setDone([]);
    setStarted(true);
  }

  function startSetup() {
    if (scope === 'all') {
      beginQueue(products.map((p) => p.id));
    } else {
      beginQueue(selectedSetupIds);
    }
  }

  function toggleSetupProduct(id: string) {
    setSelectedSetupIds((prev) => {
      if (scope === 'single') {
        return [id];
      }

      return prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
    });
  }

  function onProductApproved(productId: string) {
    const title = productById[productId]?.title ?? 'Product';
    setDone((prev) => [...prev, { productId, title }]);

    if (cursor + 1 < queue.length) {
      setCursor((c) => c + 1);
    } else {
      setStarted(false);
      setQueue([]);
      setCursor(0);
    }
  }

  const allDoneView = !started && done.length > 0 && queue.length === 0;

  return (
    <div className="px-6 py-6 max-w-4xl mx-auto">
      <div className="flex items-center justify-between mb-5">
        <div>
          <h2 className="text-lg font-semibold text-novaArc-elements-textPrimary">Create</h2>
          <p className="text-sm text-novaArc-elements-textSecondary">
            Pick your media and prompt for each product — approve to generate.
          </p>
        </div>
        <Link
          to={`/marketing/${projectId}/vault`}
          className="text-xs font-medium text-accent hover:underline whitespace-nowrap"
        >
          Go to Vault →
        </Link>
      </div>

      {allDoneView ? (
        <DonePanel projectId={projectId} done={done} onRestart={() => setDone([])} />
      ) : started && queue.length > 0 ? (
        <ProductStep
          key={queue[cursor]}
          projectId={projectId}
          product={productById[queue[cursor]]}
          contentType={contentType}
          isMotion={isMotion}
          stepIndex={cursor}
          stepTotal={queue.length}
          onApproved={onProductApproved}
        />
      ) : (
        <SetupPanel
          products={products}
          contentType={contentType}
          setContentType={(ct) => {
            setContentType(ct);
          }}
          scope={scope}
          setScope={(s) => {
            setScope(s);
            setSelectedSetupIds([]);
          }}
          selectedIds={selectedSetupIds}
          toggleProduct={toggleSetupProduct}
          onStart={startSetup}
        />
      )}
    </div>
  );
}

// ── Setup panel (content type + scope + product picking) ────────────────────

function SetupPanel({
  products,
  contentType,
  setContentType,
  scope,
  setScope,
  selectedIds,
  toggleProduct,
  onStart,
}: {
  products: WizardProduct[];
  contentType: ContentType;
  setContentType: (ct: ContentType) => void;
  scope: ScopeChoice;
  setScope: (s: ScopeChoice) => void;
  selectedIds: string[];
  toggleProduct: (id: string) => void;
  onStart: () => void;
}) {
  const needsPicker = scope === 'single' || scope === 'several';
  const canStart = scope === 'all' ? products.length > 0 : selectedIds.length > 0;
  const startLabel =
    scope === 'all'
      ? `Start with all ${products.length} products`
      : selectedIds.length > 0
        ? `Start with ${selectedIds.length} product${selectedIds.length > 1 ? 's' : ''}`
        : 'Select products to start';

  return (
    <div className="space-y-6">
      <section>
        <h3 className="text-sm font-semibold text-novaArc-elements-textPrimary mb-2">What are you making?</h3>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {CONTENT_CHOICES.map((c) => (
            <button
              key={c.value}
              type="button"
              onClick={() => setContentType(c.value)}
              className={classNames(
                'flex items-start gap-3 rounded-xl border p-3 text-left transition-colors',
                contentType === c.value
                  ? 'border-accent bg-accent/5'
                  : 'border-novaArc-elements-borderColor hover:border-novaArc-elements-borderColorActive',
              )}
            >
              <div className={classNames(c.icon, 'w-5 h-5 text-accent mt-0.5')} />
              <div>
                <div className="text-sm font-medium text-novaArc-elements-textPrimary">{c.label}</div>
                <div className="text-xs text-novaArc-elements-textTertiary">{c.hint}</div>
              </div>
            </button>
          ))}
        </div>
      </section>

      <section>
        <h3 className="text-sm font-semibold text-novaArc-elements-textPrimary mb-2">Which products?</h3>
        <div className="flex flex-wrap gap-2">
          {(['single', 'several', 'all'] as ScopeChoice[]).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setScope(s)}
              className={classNames(
                'px-3 py-1.5 rounded-full text-xs font-medium border transition-colors capitalize',
                scope === s
                  ? 'border-accent text-novaArc-elements-textPrimary bg-accent/5'
                  : 'border-novaArc-elements-borderColor text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary',
              )}
            >
              {s === 'single' ? 'One product' : s === 'several' ? 'Several products' : 'All products'}
            </button>
          ))}
        </div>
        {scope === 'all' && (
          <p className="text-xs text-novaArc-elements-textTertiary mt-2">
            You'll still pick the media and prompt for each product, one by one.
          </p>
        )}
      </section>

      {needsPicker && (
        <section>
          <div className="flex items-center justify-between mb-2">
            <h3 className="text-sm font-semibold text-novaArc-elements-textPrimary">
              {scope === 'single' ? 'Choose a product' : 'Choose products'}
            </h3>
            <span className="text-xs text-novaArc-elements-textTertiary">{products.length} available</span>
          </div>
          {products.length === 0 ? (
            <div className="rounded-xl border border-dashed border-novaArc-elements-borderColor py-10 text-center">
              <p className="text-sm text-novaArc-elements-textSecondary">No products found yet.</p>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 max-h-96 overflow-y-auto pr-1">
              {products.map((p) => {
                const selected = selectedIds.includes(p.id);

                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => toggleProduct(p.id)}
                    className={classNames(
                      'rounded-xl border overflow-hidden text-left transition-all',
                      selected
                        ? 'border-accent ring-2 ring-accent/30'
                        : 'border-novaArc-elements-borderColor hover:border-novaArc-elements-borderColorActive',
                    )}
                  >
                    <div className="aspect-square bg-novaArc-elements-background-depth-3 relative">
                      {p.images[0] ? (
                        <img
                          src={p.images[0].url}
                          alt={p.title}
                          className="w-full h-full object-cover"
                          loading="lazy"
                        />
                      ) : (
                        <div className="i-ph:image-bold w-8 h-8 text-novaArc-elements-textTertiary absolute inset-0 m-auto" />
                      )}
                      {selected && (
                        <div className="absolute top-1.5 right-1.5 i-ph:check-circle-fill w-5 h-5 text-accent bg-white rounded-full" />
                      )}
                    </div>
                    <div className="p-2">
                      <p className="text-xs font-medium text-novaArc-elements-textPrimary truncate">{p.title}</p>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>
      )}

      <div className="flex justify-end pt-2">
        <button
          type="button"
          disabled={!canStart}
          onClick={onStart}
          className="px-4 py-2 rounded-lg bg-accent text-white text-sm font-medium disabled:opacity-50 disabled:cursor-not-allowed hover:opacity-90 transition-opacity"
        >
          {startLabel}
        </button>
      </div>
    </div>
  );
}

// ── Per-product step (media picker + prompt + approve) ──────────────────────

function ProductStep({
  projectId,
  product,
  contentType,
  isMotion,
  stepIndex,
  stepTotal,
  onApproved,
}: {
  projectId: string;
  product: WizardProduct | undefined;
  contentType: ContentType;
  isMotion: boolean;
  stepIndex: number;
  stepTotal: number;
  onApproved: (productId: string) => void;
}) {
  const promptFetcher = useFetcher<{ ok: boolean; prompt?: string; error?: string }>();
  const genFetcher = useFetcher<{ ok: boolean; jobId?: string; productId?: string; error?: string }>();

  const [selected, setSelected] = useState<string[]>([]);
  const [useLastFrame, setUseLastFrame] = useState(false);
  const [seed, setSeed] = useState('');
  const [prompt, setPrompt] = useState('');
  const [promptEdited, setPromptEdited] = useState(false);
  const [format, setFormat] = useState<FormatSize>(defaultFormat(contentType));
  const [duration, setDuration] = useState<number>(defaultDuration(contentType));

  const generatedPrompt = promptFetcher.data?.ok ? promptFetcher.data.prompt : undefined;

  // adopt the AI-written prompt into the editable box when it arrives
  useEffect(() => {
    if (promptFetcher.state === 'idle' && promptFetcher.data?.ok && promptFetcher.data.prompt) {
      setPrompt(promptFetcher.data.prompt);
      setPromptEdited(false);
    }
  }, [promptFetcher.state, promptFetcher.data]);

  // advance once this product's job is created (keyed per product → fires once)
  useEffect(() => {
    if (genFetcher.state === 'idle' && genFetcher.data?.ok && genFetcher.data.productId) {
      onApproved(genFetcher.data.productId);
    }
  }, [genFetcher.state, genFetcher.data]);

  if (!product) {
    return (
      <div className="rounded-xl border border-novaArc-elements-borderColor p-6 text-sm text-novaArc-elements-textSecondary">
        Product unavailable.
      </div>
    );
  }

  // narrowed alias so the hoisted handlers below keep the non-null type
  const activeProduct = product;

  function toggleImage(url: string) {
    setSelected((prev) => (prev.includes(url) ? prev.filter((u) => u !== url) : [...prev, url]));
  }

  function roleFor(url: string): { label: string; role: MediaRole } {
    const idx = selected.indexOf(url);

    if (idx === 0) {
      return { label: 'Start', role: 'first_frame' };
    }

    if (useLastFrame && idx === selected.length - 1 && selected.length > 1) {
      return { label: 'End', role: 'last_frame' };
    }

    return { label: 'Ref', role: 'reference' };
  }

  const mediaPayload = selected.map((url) => ({ url, role: roleFor(url).role }));

  const generating = promptFetcher.state !== 'idle';
  const submitting = genFetcher.state !== 'idle';
  const canGeneratePrompt = seed.trim().length > 0 && !generating;
  const canApprove = prompt.trim().length > 0 && (!isMotion || selected.length > 0) && !submitting;

  function generatePrompt() {
    promptFetcher.submit(JSON.stringify({ seed: seed.trim(), contentType, mediaUrls: selected }), {
      method: 'POST',
      action: `/api/marketing/${projectId}/product/${encodeURIComponent(activeProduct.id)}/prompt`,
      encType: 'application/json',
    });
  }

  function approve() {
    const promptSource = promptEdited && generatedPrompt ? 'ai_edited' : generatedPrompt ? 'ai_generated' : 'user';
    const fd = new FormData();
    fd.set('productId', activeProduct.id);
    fd.set('contentType', contentType);
    fd.set('formatSize', format);
    fd.set('prompt', prompt.trim());
    fd.set('promptSource', promptSource);
    fd.set('durationSeconds', String(duration));
    fd.set('media', JSON.stringify(mediaPayload));
    genFetcher.submit(fd, { method: 'POST' });
  }

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-3">
        <div className="h-14 w-14 rounded-lg overflow-hidden bg-novaArc-elements-background-depth-3 flex-shrink-0">
          {product.images[0] && (
            <img src={product.images[0].url} alt={product.title} className="w-full h-full object-cover" />
          )}
        </div>
        <div className="min-w-0">
          <h3 className="text-base font-semibold text-novaArc-elements-textPrimary truncate">{product.title}</h3>
          <p className="text-xs text-novaArc-elements-textTertiary">
            Product {stepIndex + 1} of {stepTotal}
          </p>
        </div>
      </div>

      {/* media picker */}
      <section>
        <div className="flex items-center justify-between mb-2">
          <h4 className="text-sm font-semibold text-novaArc-elements-textPrimary">
            {isMotion ? 'Select media to animate' : 'Reference media'}
          </h4>
          {isMotion && selected.length >= 2 && (
            <label className="flex items-center gap-1.5 text-xs text-novaArc-elements-textSecondary cursor-pointer">
              <input type="checkbox" checked={useLastFrame} onChange={(e) => setUseLastFrame(e.target.checked)} />
              Use last as end frame
            </label>
          )}
        </div>
        {product.images.length === 0 ? (
          <p className="text-xs text-novaArc-elements-textTertiary">This product has no usable images.</p>
        ) : (
          <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
            {product.images.map((img) => {
              const idx = selected.indexOf(img.url);
              const isSel = idx >= 0;
              const meta = isSel ? roleFor(img.url) : null;

              return (
                <button
                  key={img.url}
                  type="button"
                  onClick={() => toggleImage(img.url)}
                  className={classNames(
                    'relative aspect-square rounded-lg overflow-hidden border transition-all',
                    isSel
                      ? 'border-accent ring-2 ring-accent/30'
                      : 'border-novaArc-elements-borderColor hover:border-novaArc-elements-borderColorActive',
                  )}
                >
                  <img src={img.url} alt="" className="w-full h-full object-cover" loading="lazy" />
                  {isSel && (
                    <>
                      <span className="absolute top-1 left-1 h-5 w-5 rounded-full bg-accent text-white text-[10px] font-bold flex items-center justify-center">
                        {idx + 1}
                      </span>
                      <span className="absolute bottom-1 left-1 right-1 text-[10px] font-medium text-white bg-black/60 rounded px-1 text-center">
                        {meta?.label}
                      </span>
                    </>
                  )}
                </button>
              );
            })}
          </div>
        )}
        {isMotion && (
          <p className="text-xs text-novaArc-elements-textTertiary mt-2">
            The first image you pick is the start frame; extra images guide the look.
          </p>
        )}
      </section>

      {/* prompt */}
      <section className="space-y-2">
        <h4 className="text-sm font-semibold text-novaArc-elements-textPrimary">Prompt</h4>
        <div className="flex gap-2">
          <input
            type="text"
            value={seed}
            onChange={(e) => setSeed(e.target.value)}
            placeholder="Describe your idea in a few words…"
            className="flex-1 rounded-lg border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 px-3 py-2 text-sm text-novaArc-elements-textPrimary placeholder:text-novaArc-elements-textTertiary focus:outline-none focus:border-accent"
          />
          <button
            type="button"
            onClick={generatePrompt}
            disabled={!canGeneratePrompt}
            className="px-3 py-2 rounded-lg border border-accent text-accent text-sm font-medium disabled:opacity-50 disabled:cursor-not-allowed hover:bg-accent/5 transition-colors whitespace-nowrap"
            title="Type an idea, then let the system write the full prompt"
          >
            {generating ? 'Writing…' : 'Generate prompt'}
          </button>
        </div>
        {promptFetcher.data && !promptFetcher.data.ok && (
          <p className="text-xs text-red-500">{promptFetcher.data.error}</p>
        )}
        <textarea
          value={prompt}
          onChange={(e) => {
            setPrompt(e.target.value);
            setPromptEdited(true);
          }}
          rows={5}
          placeholder="Write the prompt here, or generate one from your idea above. You can edit it freely."
          className="w-full rounded-lg border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 px-3 py-2 text-sm text-novaArc-elements-textPrimary placeholder:text-novaArc-elements-textTertiary focus:outline-none focus:border-accent resize-y"
        />
      </section>

      {/* format + duration */}
      <section className="flex flex-wrap items-end gap-5">
        <div>
          <label className="block text-xs font-medium text-novaArc-elements-textSecondary mb-1.5">Format</label>
          <div className="flex gap-1.5">
            {FORMAT_CHOICES.map((f) => (
              <button
                key={f.value}
                type="button"
                onClick={() => setFormat(f.value)}
                className={classNames(
                  'px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors',
                  format === f.value
                    ? 'border-accent text-novaArc-elements-textPrimary bg-accent/5'
                    : 'border-novaArc-elements-borderColor text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary',
                )}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>
        {isMotion && (
          <div>
            <label className="block text-xs font-medium text-novaArc-elements-textSecondary mb-1.5">
              Length: <span className="text-novaArc-elements-textPrimary font-semibold">{duration}s</span>
            </label>
            <input
              type="range"
              min={MOTION_DURATION_MIN}
              max={MOTION_DURATION_MAX}
              value={duration}
              onChange={(e) => setDuration(Number(e.target.value))}
              className="w-48 accent-accent"
            />
          </div>
        )}
      </section>

      {genFetcher.data && !genFetcher.data.ok && <p className="text-xs text-red-500">{genFetcher.data.error}</p>}

      <div className="flex items-center justify-between border-t border-novaArc-elements-borderColor pt-4">
        <button
          type="button"
          onClick={() => onApproved(product.id)}
          className="text-xs font-medium text-novaArc-elements-textTertiary hover:text-novaArc-elements-textSecondary"
        >
          Skip this product
        </button>
        <button
          type="button"
          onClick={approve}
          disabled={!canApprove}
          className="px-4 py-2 rounded-lg bg-accent text-white text-sm font-medium disabled:opacity-50 disabled:cursor-not-allowed hover:opacity-90 transition-opacity"
        >
          {submitting ? 'Sending…' : stepIndex + 1 < stepTotal ? 'Approve & generate — next' : 'Approve & generate'}
        </button>
      </div>
    </div>
  );
}

// ── Done panel ────────────────────────────────────────────────────────────────

function DonePanel({
  projectId,
  done,
  onRestart,
}: {
  projectId: string;
  done: { productId: string; title: string }[];
  onRestart: () => void;
}) {
  return (
    <div className="rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 p-6 text-center">
      <div className="i-ph:check-circle-fill w-10 h-10 text-accent mx-auto mb-3" />
      <h3 className="text-base font-semibold text-novaArc-elements-textPrimary mb-1">
        {done.length} generation{done.length > 1 ? 's' : ''} started
      </h3>
      <p className="text-sm text-novaArc-elements-textSecondary mb-4">
        Your content is generating and will appear in the Vault when ready — you can leave this page.
      </p>
      <div className="flex items-center justify-center gap-3">
        <Link
          to={`/marketing/${projectId}/vault`}
          className="px-4 py-2 rounded-lg bg-accent text-white text-sm font-medium hover:opacity-90 transition-opacity"
        >
          Open Vault
        </Link>
        <button
          type="button"
          onClick={onRestart}
          className="px-4 py-2 rounded-lg border border-novaArc-elements-borderColor text-sm font-medium text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary transition-colors"
        >
          Create more
        </button>
      </div>
    </div>
  );
}
