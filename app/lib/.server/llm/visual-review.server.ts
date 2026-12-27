/**
 * Automated post-build visual review.
 *
 * This replicates the manual pass a human (or the agent) does after a build:
 * open the result, look at every image, and flag the ones that are broken,
 * externally-hosted, or simply WRONG for their slot (e.g. a photo of a man with
 * a camera used for a product titled "zebra art"). It works purely from the
 * generated code + the project's asset manifest — no live screenshot — so it can
 * run server-side after every build.
 *
 * Findings are turned into a single, targeted fix instruction that the caller
 * feeds into the existing gated auto-fix loop (workbenchStore.#requestAutoFix),
 * so the actual repair uses the same reasoning-model path as every other fix.
 */
import { chatCompleteJson } from './providers';
import type { ProjectAssetRow } from '~/lib/media';
import { listProjectAssets } from '~/lib/media';

/** An image reference extracted from a generated source file. */
export interface VisualReviewImageRef {
  /** The URL / path the code points the image at. */
  src: string;

  /** The image's alt text, if any — the strongest signal of intended subject. */
  alt?: string;

  /** A short snippet of surrounding markup (nearby heading/label) for context. */
  context?: string;

  /** The file the reference lives in (so the fix can be scoped to it). */
  filePath?: string;
}

export type VisualReviewIssueKind = 'external_url' | 'off_theme' | 'broken_ref';

export interface VisualReviewIssue {
  kind: VisualReviewIssueKind;
  src: string;
  filePath?: string;
  detail: string;

  /** A better-matching existing project asset, when one is available. */
  suggestedAssetId?: string;
  suggestedAssetUrl?: string;

  /** When no existing asset fits, a prompt describing the image to generate. */
  generationPrompt?: string;
}

export interface VisualReviewResult {
  issues: VisualReviewIssue[];

  /** Ready-to-dispatch auto-fix instruction, or null when nothing is wrong. */
  fixMessage: string | null;
}

/** Well-known third-party stock hosts that must never appear in a built project. */
const EXTERNAL_STOCK_RE =
  /(unsplash\.com|images\.unsplash|source\.unsplash|pexels\.com|images\.pexels|picsum\.photos|placeholder\.com|via\.placeholder|placehold\.co|loremflickr|lorempixel|dummyimage|cdn\.shopify)/i;

const MAX_REFS = 40;
const MAX_ASSETS = 40;

/** True when a src points somewhere other than this app / a bundled data URI. */
function isExternalImageSrc(src: string, appOrigin: string): boolean {
  if (!src || /^(data:|blob:)/i.test(src)) {
    return false;
  }

  if (EXTERNAL_STOCK_RE.test(src)) {
    return true;
  }

  if (/^https?:\/\//i.test(src)) {
    try {
      return new URL(src).origin !== appOrigin;
    } catch {
      return false;
    }
  }

  // relative paths (e.g. /asset/…, ./img.png) are served from this app, so internal
  return false;
}

/** Resolve the project asset a reference points at, matching by URL or embedded id. */
function matchAsset(src: string, assets: ProjectAssetRow[]): ProjectAssetRow | null {
  if (!src) {
    return null;
  }

  const direct = assets.find((a) => a.url && (a.url === src || src.includes(a.url)));

  if (direct) {
    return direct;
  }

  // /asset/<id> style references
  const idMatch = src.match(/asset[/_-]([a-z0-9_-]{6,})/i);

  if (idMatch) {
    const byId = assets.find((a) => a.id === idMatch[1] || src.includes(a.id));

    if (byId) {
      return byId;
    }
  }

  return null;
}

/** Compact, human-readable description of what an asset actually depicts. */
function describeAsset(asset: ProjectAssetRow): string {
  const raw = asset.prompt_used || asset.ai_analysis || asset.original_name || asset.filename || '';
  return raw.replace(/\s+/g, ' ').trim().slice(0, 240);
}

/**
 * Run the review. Deterministic checks catch external URLs with certainty; a
 * reasoning model then judges whether the remaining (project-hosted) images
 * match their slot's intent, remapping to a better existing asset where possible.
 */
export async function reviewProjectImages(params: {
  env: Env;
  projectId: string;
  appOrigin: string;
  imageRefs: VisualReviewImageRef[];
}): Promise<VisualReviewResult> {
  const { env, projectId, appOrigin } = params;
  const imageRefs = (params.imageRefs ?? [])
    .filter((r) => r && typeof r.src === 'string' && r.src.trim())
    .slice(0, MAX_REFS);

  if (imageRefs.length === 0) {
    return { issues: [], fixMessage: null };
  }

  const allAssets = await listProjectAssets(env, projectId).catch(() => [] as ProjectAssetRow[]);
  const imageAssets = allAssets
    .filter((a) => a.asset_type === 'image' && a.save_status === 'saved' && !!a.url)
    .slice(0, MAX_ASSETS);

  const issues: VisualReviewIssue[] = [];
  const seen = new Set<string>();
  const pushIssue = (issue: VisualReviewIssue) => {
    const key = `${issue.filePath ?? ''}|${issue.src}`;

    if (seen.has(key)) {
      return;
    }

    seen.add(key);
    issues.push(issue);
  };

  // ── Deterministic pass: external / stock URLs are always wrong ──────────────
  for (const ref of imageRefs) {
    if (isExternalImageSrc(ref.src, appOrigin)) {
      pushIssue({
        kind: 'external_url',
        src: ref.src,
        filePath: ref.filePath,
        detail:
          'External / third-party stock URL — must be replaced with a project-hosted asset (served under /asset/…).',
      });
    }
  }

  /**
   * ── Semantic pass: does each image actually match its slot? ─────────────────
   * Only worth a model call when the project has assets to reason about.
   */
  if (imageAssets.length > 0) {
    const slots = imageRefs.map((ref, index) => {
      const asset = matchAsset(ref.src, imageAssets);
      return {
        index,
        wants: (ref.alt || ref.context || '').replace(/\s+/g, ' ').trim().slice(0, 200),
        currentAssetId: asset?.id ?? null,
        currentDepicts: asset ? describeAsset(asset) : null,
        isExternal: isExternalImageSrc(ref.src, appOrigin),
      };
    });

    const availableAssets = imageAssets.map((a) => ({ id: a.id, depicts: describeAsset(a) }));

    const parsed = await chatCompleteJson<{
      issues?: Array<{
        slotIndex?: number;
        reason?: string;
        assetId?: string | null;
        generationPrompt?: string | null;
      }>;
    }>(env, {
      tier: 'reasoning',
      temperature: 0.1,
      maxTokens: 1200,
      system:
        'You are a strict visual QA reviewer for a freshly generated web build. For each image SLOT you are given ' +
        'what the slot is supposed to depict ("wants") and what the currently-referenced image actually depicts ' +
        '("currentDepicts"). Flag ONLY clear subject mismatches — an image whose subject is unrelated to the slot ' +
        '(e.g. a man holding a camera used for a product titled "zebra art", or a coastline used for a "mountain" ' +
        'card). Do NOT flag stylistic nuance, cropping, or color. When you flag a slot, pick the best-matching ' +
        'asset from availableAssets by id; only if none fits, supply a concise generationPrompt describing the ' +
        'correct image. Respond with strict JSON only.',
      user:
        'Return JSON of the form {"issues":[{"slotIndex":number,"reason":string,"assetId":string|null,' +
        '"generationPrompt":string|null}]}. Include only slots that are genuinely wrong; return an empty array if ' +
        'everything matches.\n\nSLOTS:\n' +
        JSON.stringify(slots) +
        '\n\nAVAILABLE ASSETS:\n' +
        JSON.stringify(availableAssets),
    }).catch(() => null);

    for (const item of parsed?.issues ?? []) {
      const idx = typeof item.slotIndex === 'number' ? item.slotIndex : -1;
      const ref = imageRefs[idx];

      if (!ref) {
        continue;
      }

      const suggested = item.assetId ? imageAssets.find((a) => a.id === item.assetId) : undefined;
      pushIssue({
        kind: 'off_theme',
        src: ref.src,
        filePath: ref.filePath,
        detail: (item.reason || 'Image subject does not match its slot.').slice(0, 240),
        suggestedAssetId: suggested?.id,
        suggestedAssetUrl: suggested?.url,
        generationPrompt: !suggested && item.generationPrompt ? item.generationPrompt.slice(0, 240) : undefined,
      });
    }
  }

  if (issues.length === 0) {
    return { issues: [], fixMessage: null };
  }

  return { issues, fixMessage: buildFixMessage(issues) };
}

/** Turn issues into the same terse, strict fix instruction the runtime detectors use. */
function buildFixMessage(issues: VisualReviewIssue[]): string {
  const files = Array.from(new Set(issues.map((i) => i.filePath).filter(Boolean))) as string[];

  const lines = issues.map((issue) => {
    const where = issue.filePath ? `\`${issue.filePath}\` — ` : '';
    let fix: string;

    if (issue.suggestedAssetUrl) {
      fix = `use the project asset \`${issue.suggestedAssetUrl}\` (id ${issue.suggestedAssetId})`;
    } else if (issue.generationPrompt) {
      fix = `replace it with a project-hosted image that depicts: ${issue.generationPrompt}`;
    } else {
      fix = 'replace it with the correct project-hosted asset (served under /asset/…)';
    }

    return `- ${where}\`${issue.src}\`: ${issue.detail} Fix: ${fix}.`;
  });

  const filesLine = files.length ? `\n\nEdit ONLY these file(s):\n${files.map((f) => `- ${f}`).join('\n')}` : '';

  return (
    'The automated visual review found image(s) that are external, broken, or off-theme for their slot. ' +
    'Apply the SMALLEST possible fix.\n\n' +
    'Every <img>/background-image MUST point at a project-hosted asset (served under /asset/…). ' +
    'NEVER use external stock URLs (unsplash, pexels, picsum, placeholder, shopify). Prefer an existing project ' +
    'asset id when one is given; only generate a new image when no existing asset fits.\n\n' +
    'Issues:\n' +
    lines.join('\n') +
    filesLine +
    '\n\nSTRICT RULES:\n' +
    '1. DO NOT regenerate the whole project. Touch only the file(s) responsible for these images.\n' +
    '2. DO NOT modify `package.json`, lockfiles, configs, or unrelated files.\n' +
    '3. DO NOT re-run the dev server. It is already running and will hot-reload your edits.\n' +
    '4. Preserve all existing imports, exports, and unrelated logic — re-emit the FULL file but change as little as possible.\n' +
    '5. Respond with a single `<novaArcArtifact>` containing only the `<novaArcAction type="file">` actions for the file(s) you change. No shell actions. No explanation.'
  );
}
