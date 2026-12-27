/**
 * Marketing Org — shared types, enums, and small pure helpers used across the
 * Pages routes, service layer, and UI. Framework-free so it can be imported
 * anywhere (client or server).
 */

// ── Enums ─────────────────────────────────────────────────────────────────────

export const CONTENT_TYPES = ['poster', 'video', 'animated_post', 'story'] as const;
export type ContentType = (typeof CONTENT_TYPES)[number];

/**
 * Content types that produce a motion (MP4) asset via the external image-to-video
 * model. Posters are stills; stories/videos/animated posts are motion.
 */
export const MOTION_CONTENT_TYPES = ['video', 'animated_post', 'story'] as const;
export function isMotionContentType(v: ContentType): boolean {
  return (MOTION_CONTENT_TYPES as readonly string[]).includes(v);
}

export const FORMAT_SIZES = ['1:1', '9:16', '16:9', '4:5', 'a4'] as const;
export type FormatSize = (typeof FORMAT_SIZES)[number];

export const SCOPE_KINDS = ['all', 'category', 'single'] as const;
export type ScopeKind = (typeof SCOPE_KINDS)[number];

export const SCHEDULES = ['once', 'daily', 'weekly'] as const;
export type Schedule = (typeof SCHEDULES)[number];

export type IngestStatus = 'pending' | 'scraping' | 'ready' | 'failed';
export type CampaignStatus = 'active' | 'paused' | 'completed';
export type JobStatus = 'queued' | 'processing' | 'completed' | 'failed';

// ── Display labels ────────────────────────────────────────────────────────────

export const CONTENT_TYPE_LABELS: Record<ContentType, string> = {
  poster: 'Poster',
  video: 'Video',
  animated_post: 'Animated post',
  story: 'Story',
};

export const FORMAT_SIZE_LABELS: Record<FormatSize, string> = {
  '1:1': 'Square (1:1)',
  '9:16': 'Vertical (9:16)',
  '16:9': 'Landscape (16:9)',
  '4:5': 'Portrait (4:5)',
  a4: 'A4 Print',
};

export const SCHEDULE_LABELS: Record<Schedule, string> = {
  once: 'One-time',
  daily: 'Daily',
  weekly: 'Weekly',
};

// ── Row shapes (D1) ───────────────────────────────────────────────────────────

export interface MarketingOrgRow {
  project_id: string;
  user_id: string;
  store_url: string;
  store_domain: string | null;
  platform: string;
  store_name: string | null;
  currency: string | null;
  ingest_status: IngestStatus;
  ingest_error: string | null;
  products_count: number;
  categories_count: number;
  products_hash: string | null;
  last_scraped_at: string | null;
  created_at: string;
  updated_at: string;

  /** Joined from projects. */
  title?: string;
}

export interface StoreProductRow {
  id: string;
  project_id: string;
  external_id: string;
  handle: string | null;
  title: string;
  description: string | null;
  vendor: string | null;
  product_type: string | null;
  tags: string | null;
  price: number | null;
  currency: string | null;
  primary_image_url: string | null;
  images_json: string;
  product_url: string | null;
  status: 'active' | 'removed';
  first_seen_at: string;
  last_seen_at: string;

  // per-product visual analysis (migration 0029) -- populated on first generation
  visual_subject: string | null;
  visual_composition: string | null;
  visual_colors_json: string | null;
  visual_aspect: number | null;
  visual_prompt: string | null;
  visual_crop_safe: number | null;
  visual_analyzed_at: string | null;

  // asset-prep image intelligence (migration 0032)
  images_meta_json: string | null;
  hero_clean_asset_id: string | null;
  assets_prepared_at: string | null;
}

/** Parsed per-product visual analysis used by prompt + motion planning. */
export interface ProductVisual {
  subject: string | null;
  composition: string | null;
  colors: string[];
  aspect: number | null;
  prompt: string | null;
  cropSafe: boolean;
}

// ── Autonomous input-preparation agents (migration 0032) ────────────────────

/** One scraped product image scored + typed by the asset-prep vision pass. */
export interface ImageAssetMeta {
  url: string;
  type: 'hero' | 'detail' | 'lifestyle' | 'variant';
  qualityScore: number;
  hasCleanBackground: boolean;
  width: number | null;
  height: number | null;
}

/** The packaged real-product assets the generation engine consumes (Input 1). */
export interface AssetPackage {
  /** Best image for the hero subject (background-removed when available). */
  heroImageUrl: string;

  /** Whether heroImageUrl is a background-removed transparent PNG. */
  heroIsClean: boolean;

  /** Additional supporting angles (already reachable URLs). */
  supportingUrls: string[];

  /** Dominant product colours (hex), most prominent first. */
  colors: string[];
  dims: { width: number | null; height: number | null };
}

export const PROMPT_STYLE_PRESETS = ['photorealistic', 'cinematic', 'editorial'] as const;
export type PromptStylePreset = (typeof PROMPT_STYLE_PRESETS)[number];

/** The structured prompt the prompt-writer agent produces (Input 2). */
export interface PromptPackage {
  mainPrompt: string;
  negativePrompt: string;

  /** How strongly to preserve the real product (0.3-0.5 for img2img). */
  referenceStrength: number;
  stylePreset: PromptStylePreset;

  /** Motion direction (video only); empty for stills. */
  motionPrompt: string;
}

/** A single timed sound-design cue in a video. */
export interface SoundDesignMoment {
  timecode: string;
  event: string;
}

/** The audio direction the audio agent decides from brand DNA (Input 3). */
export interface AudioConfig {
  musicStyle: string;
  bpm: number;
  voiceover: boolean;
  voiceoverScript: string | null;
  soundDesignMoments: SoundDesignMoment[];
}

export interface StoreCategoryRow {
  id: string;
  project_id: string;
  external_id: string | null;
  handle: string | null;
  title: string;
  description: string | null;
  image_url: string | null;
  products_count: number;
}

export interface MarketingCampaignRow {
  id: string;
  project_id: string;
  user_id: string;
  name: string;
  content_type: ContentType;
  format_size: FormatSize;
  scope_kind: ScopeKind;
  scope_ref: string | null;
  schedule: Schedule;
  language: string;
  video_min_seconds: number | null;
  video_max_seconds: number | null;
  status: CampaignStatus;
  last_run_at: string | null;
  next_run_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface MarketingJobRow {
  id: string;
  project_id: string;
  campaign_id: string;
  product_id: string | null;
  user_id: string;
  content_type: ContentType;
  format_size: FormatSize;
  status: JobStatus;
  asset_id: string | null;
  brief_json: string | null;
  attempt_count: number;
  error_message: string | null;
  created_at: string;
  completed_at: string | null;

  // product-authenticity QA (migration 0031)
  qa_score: number | null;
  qa_verdict: string | null;
  qa_reason: string | null;
  qa_approach: string | null;

  // autonomous input-preparation agent outputs (migration 0032)
  asset_package_json: string | null;
  prompt_package_json: string | null;
  audio_config_json: string | null;
  audio_asset_id: string | null;

  // interactive per-product studio (migration 0033)
  selected_media_json: string | null;
  user_prompt: string | null;
  prompt_source: string | null;
  target_duration_seconds: number | null;
  motion_model: string | null;
}

// ── Interactive per-product studio ──────────────────────────────────────────

/** How a selected product image is used by the image-to-video model. */
export const MEDIA_ROLES = ['first_frame', 'last_frame', 'reference'] as const;
export type MediaRole = (typeof MEDIA_ROLES)[number];

/** One product image the user picked to animate, with its role in the render. */
export interface SelectedMedia {
  url: string;
  role: MediaRole;
}

/** Where the approved generation prompt came from. */
export type PromptSource = 'user' | 'ai_generated' | 'ai_edited';

/** External image-to-video model driving interactive video / animated posts. */
export const MOTION_MODEL = 'alibaba/happyhorse-1.1';

/** The model's supported clip-length bounds (seconds). */
export const MOTION_DURATION_MIN = 3;
export const MOTION_DURATION_MAX = 15;

/** Default clip length per motion content type (seconds). */
export const MOTION_DEFAULT_DURATION: Record<'video' | 'animated_post' | 'story', number> = {
  animated_post: 5,
  story: 8,
  video: 10,
};

/** Clamp a user-chosen motion duration to the model's supported range. */
export function clampMotionDuration(seconds: number | null | undefined): number {
  const n = Number.isFinite(seconds as number) ? Math.round(seconds as number) : MOTION_DEFAULT_DURATION.video;

  return Math.max(MOTION_DURATION_MIN, Math.min(MOTION_DURATION_MAX, n));
}

/** Aspect ratios the motion model accepts (others are mapped to the nearest). */
export function motionAspectRatio(size: FormatSize): '16:9' | '9:16' | '1:1' {
  const ar = formatSizeToAspectRatio(size);

  if (ar === '16:9' || ar === '9:16' || ar === '1:1') {
    return ar;
  }

  // 4:3 / 3:2 print-ish sizes -> nearest social ratio
  return '16:9';
}

/** Parse the persisted selected-media JSON into a validated list. */
export function parseSelectedMedia(json: string | null | undefined): SelectedMedia[] {
  if (!json) {
    return [];
  }

  try {
    const raw = JSON.parse(json);

    if (!Array.isArray(raw)) {
      return [];
    }

    return raw
      .filter((m): m is SelectedMedia => {
        return (
          m &&
          typeof m.url === 'string' &&
          /^https?:\/\//i.test(m.url) &&
          (MEDIA_ROLES as readonly string[]).includes(m.role)
        );
      })
      .slice(0, 8);
  } catch {
    return [];
  }
}

export interface BrandRow {
  project_id: string;
  primary_color: string | null;
  secondary_color: string | null;
  accent_color: string | null;
  background_color: string | null;
  logo_url: string | null;
  tone: string | null;
  typography_style: string | null;
  visual_style: string | null;
  target_demographic: string | null;
  brand_dna_json: string | null;
  logo_storage_key: string | null;
  logo_colors_json: string | null;
  logo_type: string | null;
  logo_description: string | null;
  logo_has_transparency: number | null;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

export function isContentType(v: unknown): v is ContentType {
  return typeof v === 'string' && (CONTENT_TYPES as readonly string[]).includes(v);
}
export function isFormatSize(v: unknown): v is FormatSize {
  return typeof v === 'string' && (FORMAT_SIZES as readonly string[]).includes(v);
}
export function isScopeKind(v: unknown): v is ScopeKind {
  return typeof v === 'string' && (SCOPE_KINDS as readonly string[]).includes(v);
}
export function isSchedule(v: unknown): v is Schedule {
  return typeof v === 'string' && (SCHEDULES as readonly string[]).includes(v);
}

/** Map a campaign format size to the nearest aspect ratio our image/video models accept. */
const ASPECT_BY_SIZE: Record<FormatSize, '1:1' | '9:16' | '16:9' | '4:3' | '3:2'> = {
  '1:1': '1:1',
  '9:16': '9:16',
  '16:9': '16:9',
  '4:5': '9:16', // closest portrait the models support
  a4: '3:2', // print posters; Remotion composites the exact A4 page
};

export function formatSizeToAspectRatio(size: FormatSize): '1:1' | '9:16' | '16:9' | '4:3' | '3:2' {
  return ASPECT_BY_SIZE[size] ?? '1:1';
}

/** Exact output pixel dimensions for Remotion compositing per format size. */
const PIXELS_BY_SIZE: Record<FormatSize, { width: number; height: number }> = {
  '1:1': { width: 1080, height: 1080 },
  '9:16': { width: 1080, height: 1920 },
  '16:9': { width: 1920, height: 1080 },
  '4:5': { width: 1080, height: 1350 },
  a4: { width: 1240, height: 1754 }, // A4 @ 150dpi portrait
};

export function formatSizeToPixels(size: FormatSize): { width: number; height: number } {
  return PIXELS_BY_SIZE[size] ?? { width: 1080, height: 1080 };
}

/**
 * Downscale a product image at the CDN so the renderer decodes a smaller source
 * on every frame. Shopify's image CDN honors a `width` query param (e.g.
 * `?width=1280`); for other hosts the URL is returned unchanged (safe no-op).
 *
 * This is the main lever that keeps LONGER videos within the container's render
 * budget: a marketing video re-decodes (and blur-fills) the product image on
 * every frame, so a long clip renders thousands of frames. Feeding a 1280px
 * source instead of a full 2048px+ original cuts per-frame decode + blur cost
 * several-fold, which is what was pushing long renders past the time/memory cap.
 */
export function cdnDownscaleUrl(url: string, maxWidth: number): string {
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase();
    const isShopify = host.includes('shopify.com') || u.pathname.includes('/cdn/shop/');

    if (!isShopify) {
      return url;
    }

    const w = Math.max(64, Math.round(maxWidth));
    u.searchParams.set('width', String(w));
    u.searchParams.delete('height');

    return u.toString();
  } catch {
    return url;
  }
}

/** Max source-image width fed to the video renderer (per-frame decode + blur cost). */
export const VIDEO_SOURCE_MAX_WIDTH = 1280;

/**
 * Video render frame rate. Lower than a poster still — fewer frames per second
 * means fewer total frames to rasterize, which keeps LONG (many-second) clips
 * inside the container's CPU render budget. 24fps is the cinematic/social
 * standard and stays perfectly smooth. Exact duration is preserved because
 * durationInFrames = seconds × fps.
 */
export const VIDEO_RENDER_FPS = 24;

/**
 * Max long-edge (px) for a rendered video. The renderer rasterizes EVERY frame
 * in CPU-only software (no GPU), so output resolution is a per-frame multiplier
 * on render time. Capping video to a 1280 long-edge (720p-class) is crisp on
 * phones/social yet roughly halves the per-frame pixel cost vs full 1080p —
 * the other half of keeping long videos inside the render cap. Posters are
 * unaffected (they render once, at full resolution).
 */
export const VIDEO_OUTPUT_MAX_LONG_EDGE = 1280;

/** Round to the nearest even integer (h264 requires even width/height). */
function toEven(n: number): number {
  const r = Math.max(2, Math.round(n));

  return r % 2 === 0 ? r : r + 1;
}

/**
 * Scale a width/height down so its long edge is at most `maxLongEdge`, preserving
 * aspect ratio and keeping both sides even (h264 requirement). Already-small
 * dimensions are returned unchanged (but still evened). Pure + deterministic.
 */
export function capLongEdge(width: number, height: number, maxLongEdge: number): { width: number; height: number } {
  const w = Math.max(2, Math.round(width));
  const h = Math.max(2, Math.round(height));
  const longEdge = Math.max(w, h);

  if (longEdge <= maxLongEdge) {
    return { width: toEven(w), height: toEven(h) };
  }

  const scale = maxLongEdge / longEdge;

  return { width: toEven(w * scale), height: toEven(h * scale) };
}

/**
 * Video duration guardrails (seconds). The user sets the exact range they want;
 * these are only sanity bounds so a render can't run unbounded. Marketing videos
 * are composited with Remotion, so any length within these bounds is honored exactly
 * (not limited to a short AI-clip ceiling).
 */
export const VIDEO_DURATION_MIN = 2;
export const VIDEO_DURATION_MAX = 180;
export const VIDEO_DURATION_DEFAULT_MIN = 8;
export const VIDEO_DURATION_DEFAULT_MAX = 20;

/** Clamp + order a user-supplied video duration range. */
export function normalizeDurationRange(
  min: number | null | undefined,
  max: number | null | undefined,
): { min: number; max: number } {
  let lo = Number.isFinite(min as number) ? Math.round(min as number) : VIDEO_DURATION_DEFAULT_MIN;
  let hi = Number.isFinite(max as number) ? Math.round(max as number) : VIDEO_DURATION_DEFAULT_MAX;
  lo = Math.max(VIDEO_DURATION_MIN, Math.min(VIDEO_DURATION_MAX, lo));
  hi = Math.max(VIDEO_DURATION_MIN, Math.min(VIDEO_DURATION_MAX, hi));

  if (lo > hi) {
    [lo, hi] = [hi, lo];
  }

  return { min: lo, max: hi };
}

/**
 * Pick the exact target length (seconds) for a video from the user's range.
 * Targets the high end so the user gets the full length they asked for; when
 * min === max this returns that exact value. Honored precisely by Remotion
 * compositing (durationInFrames = seconds × fps) — no AI-clip ceiling applies.
 */
export function pickExactDurationSeconds(min: number | null | undefined, max: number | null | undefined): number {
  const { max: hi } = normalizeDurationRange(min, max);
  return hi;
}

/**
 * Content language / dialect. Free-form so any language or regional dialect is
 * supported (e.g. "French", "Parisian French", "Tunisian Arabic"). The list
 * below only powers the quick-pick suggestions in the campaign builder.
 */
export const DEFAULT_LANGUAGE = 'English';

export const COMMON_LANGUAGES: readonly string[] = [
  'English',
  'French',
  'Spanish',
  'German',
  'Italian',
  'Portuguese',
  'Dutch',
  'Arabic',
  'Tunisian Arabic',
  'Moroccan Darija',
  'Turkish',
  'Russian',
  'Hindi',
  'Japanese',
  'Korean',
  'Mandarin Chinese',
];

/** Normalize a free-form language input, defaulting to English. */
export function normalizeLanguage(value: string | null | undefined): string {
  const v = (value ?? '').trim();

  if (!v) {
    return DEFAULT_LANGUAGE;
  }

  return v.slice(0, 60);
}

// ── Execution engine (runs) ─────────────────────────────────────────────────

/**
 * Lifecycle of an autonomous run:
 *   queued -> interpreting -> executing -> supervising -> completed | partial
 * Terminal: completed (all tasks done), partial (some flagged after retries),
 * timed_out (hard deadline hit), failed (could not start).
 */
export const RUN_STATUSES = [
  'queued',
  'interpreting',
  'executing',
  'supervising',
  'completed',
  'partial',
  'timed_out',
  'failed',
] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];

export const RUN_STATUS_LABELS: Record<RunStatus, string> = {
  queued: 'Queued',
  interpreting: 'Planning',
  executing: 'Generating',
  supervising: 'Reviewing',
  completed: 'Completed',
  partial: 'Partially completed',
  timed_out: 'Timed out',
  failed: 'Failed',
};

/** A run is terminal once it reaches one of these states. */
export function isTerminalRunStatus(status: RunStatus): boolean {
  return status === 'completed' || status === 'partial' || status === 'timed_out' || status === 'failed';
}

export interface MarketingRunRow {
  id: string;
  project_id: string;
  user_id: string;
  raw_request: string;
  goal: string | null;
  plan_json: string | null;
  priority: 'sequential' | 'parallel';
  max_retries: number;
  estimated_assets: number;
  status: RunStatus;
  stop_condition: string | null;
  supervisor_json: string | null;
  error_message: string | null;
  campaign_id: string | null;
  deadline_at: string | null;
  created_at: string;
  started_at: string | null;
  completed_at: string | null;
  updated_at: string;
}
