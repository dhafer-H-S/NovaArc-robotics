import { execute, newId, queryMany, queryOne } from '~/lib/db/client';
import { emitProjectMediaEvent } from '~/lib/media-events';
import { getPlannerRichnessInstruction, getVisualPlanLimits } from '~/lib/visual-limits';

export type AssetSource = 'user_upload' | 'ai_generated' | 'pexels';
export type AssetType = 'image' | 'video' | 'audio' | '3d' | 'document' | 'other';
export type AssetSaveStatus = 'saved' | 'save_failed' | 'pending';

export interface ProjectAssetRow {
  id: string;
  project_id: string;
  user_id: string;
  source: AssetSource;
  asset_type: AssetType;
  purpose: string | null;
  assigned_role: string | null;
  assigned_instruction: string | null;
  filename: string;
  original_name: string | null;
  file_extension: string | null;
  file_size_bytes: number | null;
  mime_type: string | null;
  url: string;
  thumbnail_url: string | null;
  storage_key: string;
  thumbnail_key: string | null;
  prompt_used: string | null;
  model_used: string | null;
  pexels_id: string | null;
  pexels_photographer: string | null;
  pexels_photographer_url: string | null;
  pexels_page_url: string | null;
  width: number | null;
  height: number | null;
  duration_seconds: number | null;
  ai_analysis: string | null;
  ai_analysis_updated_at: string | null;
  audio_duration_seconds: number | null;
  audio_format: string | null;
  audio_is_instrumental: number | null;
  has_audio: number;
  slot_id: string | null;
  usage_status: string | null;
  save_status: AssetSaveStatus;
  is_deleted: number;
  created_at: string;
  updated_at: string;
}

export interface ProjectBrandRow {
  project_id: string;
  primary_color: string | null;
  secondary_color: string | null;
  accent_color: string | null;
  background_color: string | null;
  extracted_from_asset_id: string | null;
  set_at: string;
  updated_at: string;
}

export interface ProjectAssetRelationshipRow {
  project_id: string;
  visual_coherence: string | null;
  dominant_style: string | null;
  recommended_layout: string | null;
  color_palette_json: string;
  asset_relationships_json: string;
  missing_assets_json: string;
  updated_at: string;
}

export interface VisualIntentAssetPlan {
  id: string;
  type: 'image' | 'video' | '3d';
  purpose:
    | 'hero_banner'
    | 'background'
    | 'product_shot'
    | 'gallery'
    | 'avatar'
    | 'icon'
    | 'decoration'
    | 'demo_video'
    | 'explainer_video';
  description: string;
  style: 'photographic' | 'illustrated' | 'abstract' | '3d_render' | 'cinematic';
  source_preference: 'generate' | 'stock' | 'either';
  use_uploaded_asset: string | null;
  dimensions: { width: number; height: number };
  aspect_ratio: '16:9' | '9:16' | '1:1' | '4:3' | '3:2';
  placement: string;
}

export type AudioTrackType = 'background_music' | 'sound_effect' | 'song';

export interface AudioTrackPlan {
  id: string;
  type: AudioTrackType;
  purpose: string;
  prompt: string;
  is_instrumental: boolean;
  lyrics_optimizer: boolean;
  lyrics: string | null;
  duration_hint: number | null;
  placement: string;
  start_time_seconds?: number;
  end_time_seconds?: number;
  mute_source_video: boolean;
  format: 'mp3' | 'wav';
  bitrate: 32000 | 64000 | 128000 | 256000;
  sample_rate: 16000 | 24000 | 32000 | 44100;
}

export interface AudioPlan {
  needs_audio: boolean;
  reason: string;
  tracks: AudioTrackPlan[];

  /** Optional scripted narration → synthesised into per-scene voiceover clips. */
  narration?: NarrationPlan | null;
}

export interface VisualIntentResult {
  needs_visuals: boolean;
  context: 'website' | 'app' | 'mixed';
  assets: VisualIntentAssetPlan[];
  reasoning: string;
  audio_plan: AudioPlan;
}

interface StrictMediaRequirement {
  source: AssetSource;
  type: 'image' | 'video';
  purpose: VisualIntentAssetPlan['purpose'];
  aspectRatio: VisualIntentAssetPlan['aspect_ratio'];
  description: string;
}

type AssetAnalysisRecord = Record<string, unknown>;

export interface MediaUsageSummary {
  imagesUsed: number;
  imagesLimit: number | null;
  videosUsed: number;
  videosLimit: number | null;
  uploadBytesUsed: number;
  uploadBytesLimit: number | null;
}

export const MAX_UPLOAD_FILE_BYTES = 50 * 1024 * 1024;
export const MAX_FILES_PER_PROJECT = 100;

export const ACCEPTED_UPLOAD_MIME_TYPES = new Set<string>([
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
  'image/svg+xml',
  'video/mp4',
  'video/quicktime',
  'video/webm',
  'application/pdf',
]);

const IMAGE_MODEL_PRO = 'google/gemini-3-pro-image-preview';
const IMAGE_MODEL_BALANCED = 'google/gemini-3.1-flash-image-preview';
const IMAGE_MODEL_BUDGET = 'google/gemini-2.5-flash-image';
const IMAGE_MODEL_PORTRAIT = 'bytedance-seed/seedream-4.5';

const FAL_IMAGE_MODEL_PRO = 'fal-ai/flux/dev';
const FAL_IMAGE_MODEL_ILLUSTRATED = 'fal-ai/recraft-v3';
const FAL_IMAGE_MODEL_LOGO = 'fal-ai/ideogram/v3';
const FAL_IMAGE_MODEL_PORTRAIT = 'fal-ai/bytedance/seedream';
const FAL_IMAGE_MODEL_HERO = 'fal-ai/google/nano-banana-2';
const FAL_IMAGE_MODEL_FREE = 'fal-ai/flux/schnell';

/*
 * Image-editing / reference-guided model — accepts input image(s) via `image_urls`
 * so the REAL product photo is composed into the generated design rather than a
 * hallucinated lookalike. Used for product posters (image-to-image).
 */
const FAL_IMAGE_MODEL_EDIT = 'fal-ai/gemini-25-flash-image/edit';

/*
 * Background-removal model — returns the subject on a transparent PNG. Used by the
 * Marketing Org asset-prep pipeline so a real product can be composited cleanly.
 */
const FAL_BG_REMOVAL_MODEL = 'fal-ai/birefnet/v2';

const FAL_VIDEO_MODEL_FREE = 'fal-ai/wan/v2.2/t2v';
const FAL_VIDEO_MODEL_HERO = 'fal-ai/veo3/fast';
const FAL_VIDEO_MODEL_APP = 'fal-ai/kling-video/v3/pro/text-to-video';
const FAL_VIDEO_MODEL_EXPLAINER = 'fal-ai/seedance-1-5/pro/text-to-video';

const CLOUDFLARE_XAI_IMAGE_MODEL = 'xai/grok-imagine-image-quality';
const CLOUDFLARE_XAI_VIDEO_MODEL = 'xai/grok-imagine-video';
const CLOUDFLARE_AUDIO_MODEL = 'minimax/music-2.6';

/**
 * Pruna P-Image-Edit — composes 1-5 reference images with a text prompt into a
 * new image. Useful for marketing posters: pass the real product photo as a
 * reference and instruct the model to build a designed composition around it.
 * Third-party model routed via Cloudflare AI Gateway.
 */
export const CLOUDFLARE_PRUNA_IMAGE_EDIT = 'pruna/p-image-edit';

/*
 * minimax/music-2.6 accepts ONLY these input fields. Passing any other field is the
 * single most common cause of a failed audio generation — never add extras.
 */
const AUDIO_PROMPT_MAX = 2000;
const AUDIO_LYRICS_MAX = 3500;
const AUDIO_VALID_BITRATES = [32000, 64000, 128000, 256000] as const;
const AUDIO_VALID_SAMPLE_RATES = [16000, 24000, 32000, 44100] as const;

const FALLBACK_GRADIENT_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900" viewBox="0 0 1600 900"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#0f172a"/><stop offset="1" stop-color="#1d4ed8"/></linearGradient></defs><rect width="1600" height="900" fill="url(#g)"/></svg>`;

export const MANDATORY_RESPONSIVITY_RULES = `
=== RESPONSIVITY RULES — MANDATORY — APPLY TO ALL GENERATED CODE ===
- Use mobile-first responsive layouts only (Grid/Flex, no fixed-width page containers).
- Breakpoints: base (mobile), 768px, 1024px, 1440px.
- Images: width:100%; height:auto; display:block; object-fit:cover in fixed-height wrappers.
- Website hero/background videos: wrapper position:relative; overflow:hidden; width:100%; height:100vh.
- Website hero/background video element: position:absolute; inset:0; width:100%; height:100%; object-fit:cover; z-index:0.
- App/mobile hero or onboarding videos MUST use portrait 9:16 containers and avoid landscape media.
- Overlay content above videos must be position:relative; z-index:1.
- ALL video tags MUST include autoplay muted loop playsinline.
- Use fluid typography with clamp(). Never set text smaller than 12px on mobile.
- Ensure mobile navigation collapses to a toggleable menu with no horizontal overflow.
- Define spacing scale via CSS variables and use it consistently.
`;

export function getMediaPlanLimits(planTier: string): {
  imagesPerMonth: number | null;
  videosPerMonth: number | null;
  uploadStorageBytes: number | null;
} {
  const limits = getVisualPlanLimits(planTier);
  return {
    imagesPerMonth: limits.imagesPerMonth,
    videosPerMonth: limits.videosPerMonth,
    uploadStorageBytes: limits.uploadStorageBytes,
  };
}

export function buildAssetPublicUrl(env: Env, assetId: string, variant: 'original' | 'thumb' = 'original'): string {
  const appUrl = (env.PUBLIC_APP_URL ?? 'https://novaarc.dev').replace(/\/$/, '');
  return `${appUrl}/asset/${assetId}${variant === 'thumb' ? '?variant=thumb' : ''}`;
}

export function sanitizeFilename(name: string): string {
  const cleaned = name
    .normalize('NFKD')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');

  return cleaned.length > 0 ? cleaned.slice(0, 180) : 'file';
}

export function inferExtensionFromMime(mimeType: string, fallback = 'bin'): string {
  const map: Record<string, string> = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/gif': 'gif',
    'image/webp': 'webp',
    'image/svg+xml': 'svg',
    'video/mp4': 'mp4',
    'video/quicktime': 'mov',
    'video/webm': 'webm',
    'application/pdf': 'pdf',
  };

  return map[mimeType] ?? fallback;
}

export function inferAssetType(mimeType: string, filename = ''): AssetType {
  if (mimeType.startsWith('image/')) {
    return 'image';
  }

  if (mimeType.startsWith('video/')) {
    return 'video';
  }

  if (mimeType.startsWith('audio/')) {
    return 'audio';
  }

  if (mimeType === 'application/pdf') {
    return 'document';
  }

  if (/\bthree\b/i.test(filename) || /-3d\.html$/i.test(filename)) {
    return '3d';
  }

  return 'other';
}

export async function verifyR2Upload(env: Env, key: string): Promise<boolean> {
  const first = await env.R2.head(key);

  if (first) {
    return true;
  }

  await new Promise<void>((resolve) => setTimeout(resolve, 150));

  const second = await env.R2.head(key);

  return !!second;
}

export async function hasProjectAccess(env: Env, projectId: string, userId: string, userRole: 'user' | 'superadmin') {
  if (userRole === 'superadmin') {
    const row = await queryOne<{ id: string }>(
      env.DB,
      `SELECT id FROM projects WHERE id = ? AND status != 'deleted'`,
      projectId,
    );
    return row !== null;
  }

  const row = await queryOne<{ id: string }>(
    env.DB,
    `SELECT p.id
     FROM projects p
     LEFT JOIN project_memberships pm
       ON pm.project_id = p.id AND pm.user_id = ? AND pm.invite_status = 'accepted'
     WHERE p.id = ?
       AND p.status != 'deleted'
       AND (p.owner_user_id = ? OR pm.user_id IS NOT NULL)
     LIMIT 1`,
    userId,
    projectId,
    userId,
  );

  return row !== null;
}

export async function listProjectAssets(env: Env, projectId: string): Promise<ProjectAssetRow[]> {
  return queryMany<ProjectAssetRow>(
    env.DB,
    `SELECT id, project_id, user_id, source, asset_type, purpose, assigned_role, assigned_instruction,
            filename, original_name, file_extension, file_size_bytes, mime_type, url, thumbnail_url,
            storage_key, thumbnail_key, prompt_used, model_used, pexels_id, pexels_photographer,
            pexels_photographer_url, pexels_page_url, width, height, duration_seconds,
            ai_analysis, ai_analysis_updated_at, audio_duration_seconds, audio_format,
            audio_is_instrumental, has_audio, slot_id, usage_status, save_status, is_deleted, created_at, updated_at
     FROM project_assets
     WHERE project_id = ? AND is_deleted = 0
     ORDER BY created_at DESC`,
    projectId,
  );
}

export async function getAssignedAssets(env: Env, projectId: string): Promise<ProjectAssetRow[]> {
  return queryMany<ProjectAssetRow>(
    env.DB,
    `SELECT id, project_id, user_id, source, asset_type, purpose, assigned_role, assigned_instruction,
            filename, original_name, file_extension, file_size_bytes, mime_type, url, thumbnail_url,
            storage_key, thumbnail_key, prompt_used, model_used, pexels_id, pexels_photographer,
            pexels_photographer_url, pexels_page_url, width, height, duration_seconds,
            ai_analysis, ai_analysis_updated_at, audio_duration_seconds, audio_format,
            audio_is_instrumental, has_audio, slot_id, usage_status, save_status, is_deleted, created_at, updated_at
     FROM project_assets
     WHERE project_id = ? AND is_deleted = 0 AND assigned_role IS NOT NULL
     ORDER BY created_at DESC`,
    projectId,
  );
}

export async function getAssetById(env: Env, assetId: string): Promise<ProjectAssetRow | null> {
  const row = await queryOne<ProjectAssetRow>(
    env.DB,
    `SELECT id, project_id, user_id, source, asset_type, purpose, assigned_role, assigned_instruction,
            filename, original_name, file_extension, file_size_bytes, mime_type, url, thumbnail_url,
            storage_key, thumbnail_key, prompt_used, model_used, pexels_id, pexels_photographer,
            pexels_photographer_url, pexels_page_url, width, height, duration_seconds,
            ai_analysis, ai_analysis_updated_at, audio_duration_seconds, audio_format,
            audio_is_instrumental, has_audio, slot_id, usage_status, save_status, is_deleted, created_at, updated_at
     FROM project_assets
     WHERE id = ? AND is_deleted = 0
     LIMIT 1`,
    assetId,
  );

  if (!row) {
    console.warn(`[media] getAssetById: asset not found id=${assetId}`);
  }

  return row;
}

export async function getProjectBrand(env: Env, projectId: string): Promise<ProjectBrandRow | null> {
  const row = await queryOne<ProjectBrandRow>(
    env.DB,
    `SELECT project_id, primary_color, secondary_color, accent_color, background_color,
            extracted_from_asset_id, set_at, updated_at
     FROM project_brand
     WHERE project_id = ?
     LIMIT 1`,
    projectId,
  );

  // Null is expected for projects without brand data — not an error.
  return row;
}

export async function getProjectAssetRelationships(
  env: Env,
  projectId: string,
): Promise<ProjectAssetRelationshipRow | null> {
  return queryOne<ProjectAssetRelationshipRow>(
    env.DB,
    `SELECT project_id, visual_coherence, dominant_style, recommended_layout,
            color_palette_json, asset_relationships_json, missing_assets_json, updated_at
     FROM project_asset_relationships
     WHERE project_id = ?
     LIMIT 1`,
    projectId,
  );
}

export async function getMediaUsageSummary(env: Env, userId: string, planTier: string): Promise<MediaUsageSummary> {
  const month = new Date().toISOString().slice(0, 7);

  const [images, videos, uploadSize] = await Promise.all([
    queryOne<{ n: number }>(
      env.DB,
      `SELECT COUNT(*) AS n
       FROM asset_usage
       WHERE user_id = ? AND asset_type = 'image' AND strftime('%Y-%m', created_at) = ?`,
      userId,
      month,
    ),
    queryOne<{ n: number }>(
      env.DB,
      `SELECT COUNT(*) AS n
       FROM asset_usage
       WHERE user_id = ? AND asset_type = 'video' AND strftime('%Y-%m', created_at) = ?`,
      userId,
      month,
    ),
    queryOne<{ bytes: number | null }>(
      env.DB,
      `SELECT COALESCE(SUM(file_size_bytes), 0) AS bytes
       FROM project_assets
       WHERE user_id = ? AND source = 'user_upload' AND is_deleted = 0`,
      userId,
    ),
  ]);

  const limits = getMediaPlanLimits(planTier);

  return {
    imagesUsed: images?.n ?? 0,
    imagesLimit: limits.imagesPerMonth,
    videosUsed: videos?.n ?? 0,
    videosLimit: limits.videosPerMonth,
    uploadBytesUsed: uploadSize?.bytes ?? 0,
    uploadBytesLimit: limits.uploadStorageBytes,
  };
}

export async function enforceMediaLimits(
  env: Env,
  userId: string,
  planTier: string,
  nextAssetType: 'image' | 'video',
): Promise<void> {
  const usage = await getMediaUsageSummary(env, userId, planTier);

  if (nextAssetType === 'image' && usage.imagesLimit !== null && usage.imagesUsed >= usage.imagesLimit) {
    throw new Error(`LIMIT_REACHED: image quota ${usage.imagesUsed}/${usage.imagesLimit} reached for this month.`);
  }

  if (nextAssetType === 'video' && usage.videosLimit !== null && usage.videosUsed >= usage.videosLimit) {
    throw new Error(`LIMIT_REACHED: video quota ${usage.videosUsed}/${usage.videosLimit} reached for this month.`);
  }
}

export async function enforceUploadLimits(
  env: Env,
  projectId: string,
  userId: string,
  planTier: string,
  nextFileSizeBytes: number,
): Promise<void> {
  if (nextFileSizeBytes > MAX_UPLOAD_FILE_BYTES) {
    throw new Error(`Upload exceeds ${Math.round(MAX_UPLOAD_FILE_BYTES / (1024 * 1024))}MB per-file limit.`);
  }

  const fileCount = await queryOne<{ n: number }>(
    env.DB,
    `SELECT COUNT(*) AS n FROM project_assets WHERE project_id = ? AND is_deleted = 0`,
    projectId,
  );

  if ((fileCount?.n ?? 0) >= MAX_FILES_PER_PROJECT) {
    throw new Error(`Project already has ${MAX_FILES_PER_PROJECT} files. Delete unused files first.`);
  }

  const usage = await getMediaUsageSummary(env, userId, planTier);

  if (usage.uploadBytesLimit !== null && usage.uploadBytesUsed + nextFileSizeBytes > usage.uploadBytesLimit) {
    throw new Error('Upload storage limit reached for your plan. Upgrade to continue uploading assets.');
  }
}

function toArrayBufferFromDataUri(dataUri: string): ArrayBuffer {
  const comma = dataUri.indexOf(',');
  const b64 = comma >= 0 ? dataUri.slice(comma + 1) : dataUri;
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);

  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }

  return bytes.buffer;
}

function gradientFallbackBuffer(): ArrayBuffer {
  return new TextEncoder().encode(FALLBACK_GRADIENT_SVG).buffer;
}

export async function createOrUpdateAssetRecord(
  env: Env,
  payload: {
    id?: string;
    projectId: string;
    userId: string;
    source: AssetSource;
    assetType: AssetType;
    purpose?: string | null;
    assignedRole?: string | null;
    assignedInstruction?: string | null;
    filename: string;
    originalName?: string | null;
    extension?: string | null;
    fileSizeBytes?: number | null;
    mimeType?: string | null;
    url: string;
    thumbnailUrl?: string | null;
    storageKey: string;
    thumbnailKey?: string | null;
    promptUsed?: string | null;
    modelUsed?: string | null;
    pexelsId?: string | null;
    pexelsPhotographer?: string | null;
    pexelsPhotographerUrl?: string | null;
    pexelsPageUrl?: string | null;
    width?: number | null;
    height?: number | null;
    durationSeconds?: number | null;
    aiAnalysis?: AssetAnalysisRecord | string | null;
    audioDurationSeconds?: number | null;
    audioFormat?: string | null;
    audioIsInstrumental?: boolean | null;
    hasAudio?: boolean | null;
    slotId?: string | null;
    saveStatus?: AssetSaveStatus;
  },
): Promise<ProjectAssetRow> {
  const id = payload.id ?? newId('ast');

  await execute(
    env.DB,
    `INSERT INTO project_assets (
      id, project_id, user_id, source, asset_type, purpose, assigned_role, assigned_instruction,
      filename, original_name, file_extension, file_size_bytes, mime_type, url, thumbnail_url,
      storage_key, thumbnail_key, prompt_used, model_used,
      pexels_id, pexels_photographer, pexels_photographer_url, pexels_page_url,
      width, height, duration_seconds, ai_analysis, ai_analysis_updated_at,
      audio_duration_seconds, audio_format, audio_is_instrumental, has_audio,
      slot_id, save_status, is_deleted, created_at, updated_at
     ) VALUES (
      ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
      CASE WHEN ? IS NOT NULL THEN datetime('now') ELSE NULL END,
      ?, ?, ?, ?,
      ?, ?, 0, datetime('now'), datetime('now'))
     ON CONFLICT(id) DO UPDATE SET
      source = excluded.source,
      asset_type = excluded.asset_type,
      purpose = excluded.purpose,
      assigned_role = excluded.assigned_role,
      assigned_instruction = excluded.assigned_instruction,
      filename = excluded.filename,
      original_name = excluded.original_name,
      file_extension = excluded.file_extension,
      file_size_bytes = excluded.file_size_bytes,
      mime_type = excluded.mime_type,
      url = excluded.url,
      thumbnail_url = excluded.thumbnail_url,
      storage_key = excluded.storage_key,
      thumbnail_key = excluded.thumbnail_key,
      prompt_used = excluded.prompt_used,
      model_used = excluded.model_used,
      pexels_id = excluded.pexels_id,
      pexels_photographer = excluded.pexels_photographer,
      pexels_photographer_url = excluded.pexels_photographer_url,
      pexels_page_url = excluded.pexels_page_url,
      width = excluded.width,
      height = excluded.height,
      duration_seconds = excluded.duration_seconds,
      ai_analysis = COALESCE(excluded.ai_analysis, project_assets.ai_analysis),
      ai_analysis_updated_at = CASE
        WHEN excluded.ai_analysis IS NOT NULL THEN datetime('now')
        ELSE project_assets.ai_analysis_updated_at
      END,
      audio_duration_seconds = COALESCE(excluded.audio_duration_seconds, project_assets.audio_duration_seconds),
      audio_format = COALESCE(excluded.audio_format, project_assets.audio_format),
      audio_is_instrumental = COALESCE(excluded.audio_is_instrumental, project_assets.audio_is_instrumental),
      has_audio = COALESCE(excluded.has_audio, project_assets.has_audio),
      slot_id = COALESCE(excluded.slot_id, project_assets.slot_id),
      save_status = excluded.save_status,
      is_deleted = 0,
      updated_at = datetime('now')`,
    id,
    payload.projectId,
    payload.userId,
    payload.source,
    payload.assetType,
    payload.purpose ?? null,
    payload.assignedRole ?? null,
    payload.assignedInstruction ?? null,
    payload.filename,
    payload.originalName ?? null,
    payload.extension ?? null,
    payload.fileSizeBytes ?? null,
    payload.mimeType ?? null,
    payload.url,
    payload.thumbnailUrl ?? null,
    payload.storageKey,
    payload.thumbnailKey ?? null,
    payload.promptUsed ?? null,
    payload.modelUsed ?? null,
    payload.pexelsId ?? null,
    payload.pexelsPhotographer ?? null,
    payload.pexelsPhotographerUrl ?? null,
    payload.pexelsPageUrl ?? null,
    payload.width ?? null,
    payload.height ?? null,
    payload.durationSeconds ?? null,
    payload.aiAnalysis
      ? typeof payload.aiAnalysis === 'string'
        ? payload.aiAnalysis
        : JSON.stringify(payload.aiAnalysis)
      : null,
    payload.aiAnalysis
      ? typeof payload.aiAnalysis === 'string'
        ? payload.aiAnalysis
        : JSON.stringify(payload.aiAnalysis)
      : null,
    payload.audioDurationSeconds ?? null,
    payload.audioFormat ?? null,
    payload.audioIsInstrumental === null || payload.audioIsInstrumental === undefined
      ? null
      : payload.audioIsInstrumental
        ? 1
        : 0,
    payload.hasAudio ? 1 : 0,
    payload.slotId ?? null,
    payload.saveStatus ?? 'saved',
  );

  const row = await getAssetById(env, id);

  if (!row) {
    throw new Error('Failed to read-back project asset after save.');
  }

  emitProjectMediaEvent(payload.projectId, {
    event: 'asset_created',
    asset: row,
  });

  return row;
}

export async function uploadUserAsset(params: {
  env: Env;
  projectId: string;
  userId: string;
  planTier: string;
  file: File;
  thumbnailFile?: File | null;
  assignedRole?: string | null;
  assignedInstruction?: string | null;
  purpose?: string | null;
  replaceAssetId?: string | null;
}): Promise<ProjectAssetRow> {
  const {
    env,
    projectId,
    userId,
    planTier,
    file,
    thumbnailFile,
    assignedRole,
    assignedInstruction,
    purpose,
    replaceAssetId,
  } = params;

  if (!ACCEPTED_UPLOAD_MIME_TYPES.has(file.type)) {
    throw new Error('Unsupported file type. Allowed: JPG, PNG, GIF, WebP, SVG, MP4, MOV, WebM, PDF.');
  }

  await enforceUploadLimits(env, projectId, userId, planTier, file.size);

  const assetId = newId('ast');
  const sanitized = sanitizeFilename(file.name);
  const ext = sanitized.includes('.') ? sanitized.split('.').pop()!.toLowerCase() : inferExtensionFromMime(file.type);
  const baseName = sanitized.replace(/\.[a-zA-Z0-9]+$/, '') || 'upload';
  const stamp = Date.now();

  const storageKey = `projects/${projectId}/uploads/${stamp}-${baseName}.${ext}`;
  let thumbnailKey: string | null = null;

  const fileBytes = await file.arrayBuffer();
  await env.R2.put(storageKey, fileBytes, {
    httpMetadata: { contentType: file.type || 'application/octet-stream' },
    customMetadata: { projectId, userId, source: 'user_upload' },
  });

  if (thumbnailFile) {
    const thumbExt = inferExtensionFromMime(thumbnailFile.type || 'image/jpeg', 'jpg');
    thumbnailKey = `projects/${projectId}/uploads/thumb-${stamp}-${baseName}.${thumbExt}`;

    const thumbBytes = await thumbnailFile.arrayBuffer();
    await env.R2.put(thumbnailKey, thumbBytes, {
      httpMetadata: { contentType: thumbnailFile.type || 'image/jpeg' },
      customMetadata: { projectId, userId, source: 'user_upload_thumb' },
    });
  }

  const verified = await verifyR2Upload(env, storageKey);

  if (!verified) {
    await createOrUpdateAssetRecord(env, {
      id: assetId,
      projectId,
      userId,
      source: 'user_upload',
      assetType: inferAssetType(file.type, file.name),
      purpose,
      assignedRole,
      assignedInstruction,
      filename: sanitized,
      originalName: file.name,
      extension: ext,
      fileSizeBytes: file.size,
      mimeType: file.type,
      url: '',
      thumbnailUrl: null,
      storageKey,
      thumbnailKey,
      saveStatus: 'save_failed',
    });

    throw new Error('Upload saved to R2 but failed post-upload verification. Please retry.');
  }

  let inheritedRole = assignedRole ?? null;
  let inheritedInstruction = assignedInstruction ?? null;

  if (replaceAssetId) {
    const replaced = await getAssetById(env, replaceAssetId);

    if (replaced) {
      inheritedRole = inheritedRole ?? replaced.assigned_role;
      inheritedInstruction = inheritedInstruction ?? replaced.assigned_instruction;
      await execute(
        env.DB,
        `UPDATE project_assets SET is_deleted = 1, updated_at = datetime('now') WHERE id = ? AND project_id = ?`,
        replaceAssetId,
        projectId,
      );
    }
  }

  return createOrUpdateAssetRecord(env, {
    id: assetId,
    projectId,
    userId,
    source: 'user_upload',
    assetType: inferAssetType(file.type, file.name),
    purpose,
    assignedRole: inheritedRole,
    assignedInstruction: inheritedInstruction,
    filename: sanitized,
    originalName: file.name,
    extension: ext,
    fileSizeBytes: file.size,
    mimeType: file.type,
    url: buildAssetPublicUrl(env, assetId),
    thumbnailUrl: thumbnailKey ? buildAssetPublicUrl(env, assetId, 'thumb') : null,
    storageKey,
    thumbnailKey,
    saveStatus: 'saved',
  });
}

export async function assignAsset(
  env: Env,
  projectId: string,
  assetId: string,
  assignedRole: string | null,
  assignedInstruction: string | null,
): Promise<ProjectAssetRow> {
  await execute(
    env.DB,
    `UPDATE project_assets
     SET assigned_role = ?, assigned_instruction = ?, updated_at = datetime('now')
     WHERE id = ? AND project_id = ? AND is_deleted = 0`,
    assignedRole,
    assignedInstruction,
    assetId,
    projectId,
  );

  const row = await getAssetById(env, assetId);

  if (!row || row.project_id !== projectId) {
    throw new Error('Asset not found.');
  }

  emitProjectMediaEvent(projectId, {
    event: 'asset_updated',
    asset: row,
  });

  return row;
}

export async function isAssetReferencedInProjectFiles(env: Env, projectId: string, assetUrl: string): Promise<boolean> {
  const row = await queryOne<{ files_r2_key: string | null; files_json: string | null }>(
    env.DB,
    `SELECT files_r2_key, files_json FROM projects WHERE id = ?`,
    projectId,
  );

  let files: Record<string, string> | null = null;

  if (row?.files_r2_key) {
    const obj = await env.R2.get(row.files_r2_key);

    if (obj) {
      files = await obj.json<Record<string, string>>();
    }
  } else if (row?.files_json) {
    files = JSON.parse(row.files_json);
  }

  if (!files) {
    return false;
  }

  return Object.values(files).some((content) => typeof content === 'string' && content.includes(assetUrl));
}

export async function loadProjectFilesSnapshot(env: Env, projectId: string): Promise<Record<string, string> | null> {
  const row = await queryOne<{ files_r2_key: string | null; files_json: string | null }>(
    env.DB,
    `SELECT files_r2_key, files_json FROM projects WHERE id = ?`,
    projectId,
  );

  if (!row) {
    console.warn(`[media] loadProjectFilesSnapshot: project not found project=${projectId}`);
    return null;
  }

  if (row.files_r2_key) {
    const obj = await env.R2.get(row.files_r2_key);

    if (!obj) {
      console.warn(`[media] loadProjectFilesSnapshot: R2 key missing project=${projectId} key=${row.files_r2_key}`);
      return null;
    }

    return obj.json<Record<string, string>>();
  }

  if (row.files_json) {
    try {
      const parsed = JSON.parse(row.files_json);
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : null;
    } catch (err) {
      console.error(`[media] loadProjectFilesSnapshot: files_json parse failed project=${projectId}`, err);
      return null;
    }
  }

  console.warn(`[media] loadProjectFilesSnapshot: no file snapshot found project=${projectId}`);

  return null;
}

export async function persistProjectFilesSnapshot(
  env: Env,
  projectId: string,
  files: Record<string, string>,
): Promise<void> {
  const r2Key = `projects/${projectId}/files.json`;

  await env.R2.put(r2Key, JSON.stringify(files), {
    httpMetadata: { contentType: 'application/json' },
    customMetadata: { projectId, updatedBy: 'media-pipeline' },
  });

  await execute(
    env.DB,
    `UPDATE projects
     SET files_r2_key = ?, files_json = NULL, updated_at = datetime('now')
     WHERE id = ?`,
    r2Key,
    projectId,
  );
}

export async function replaceAssetUrlInProjectFiles(
  env: Env,
  projectId: string,
  oldUrl: string,
  newUrl: string,
): Promise<boolean> {
  if (!oldUrl || !newUrl || oldUrl === newUrl) {
    return false;
  }

  const files = await loadProjectFilesSnapshot(env, projectId);

  if (!files) {
    return false;
  }

  let changed = false;
  const updatedFiles: Record<string, string> = {};

  for (const [path, content] of Object.entries(files)) {
    if (!content.includes(oldUrl)) {
      updatedFiles[path] = content;
      continue;
    }

    changed = true;
    updatedFiles[path] = content.split(oldUrl).join(newUrl);
  }

  if (!changed) {
    return false;
  }

  await persistProjectFilesSnapshot(env, projectId, updatedFiles);

  return true;
}

export async function softDeleteAsset(env: Env, projectId: string, assetId: string): Promise<void> {
  await execute(
    env.DB,
    `UPDATE project_assets
     SET is_deleted = 1, updated_at = datetime('now')
     WHERE id = ? AND project_id = ?`,
    assetId,
    projectId,
  );

  emitProjectMediaEvent(projectId, {
    event: 'asset_deleted',
    assetId,
  });
}

export async function recordAssetUsage(
  env: Env,
  payload: {
    userId: string;
    projectId: string;
    assetType: 'image' | 'video' | 'audio' | '3d' | 'document' | 'other';
    source: AssetSource;
    modelUsed?: string | null;
    costTokens?: number;
    costCredits?: number;
  },
): Promise<void> {
  await execute(
    env.DB,
    `INSERT INTO asset_usage (id, user_id, project_id, asset_type, source, model_used, cost_tokens, cost_credits, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`,
    newId('aus'),
    payload.userId,
    payload.projectId,
    payload.assetType,
    payload.source,
    payload.modelUsed ?? null,
    Math.max(0, Math.trunc(payload.costTokens ?? 0)),
    payload.costCredits ?? 0,
  );
}

/**
 * Post-build asset-usage verification (zero-waste loop).
 *
 * Called after a project's built files are saved. Scans the saved file contents
 * for each generated/stock asset and records whether it was actually embedded:
 *   - usage_status = 'used'   → the asset url/id appears in the output.
 *   - usage_status = 'unused' → it was generated but the build ignored it (waste).
 * A per-build row is written to build_metrics so waste is measurable over time.
 *
 * Matching is by the asset's unique id (every asset url embeds its `ast_...` id),
 * which is robust across absolute/relative URLs and multi-file framework builds.
 * Returns the usage summary. Best-effort: never throws into the save path.
 */
export async function verifyAssetUsageInProjectFiles(
  env: Env,
  projectId: string,
  files: Record<string, string>,
): Promise<{ planned: number; used: number; unused: number; usageRate: number } | null> {
  try {
    const assets = await queryMany<ProjectAssetRow>(
      env.DB,
      `SELECT id, url, slot_id, save_status FROM project_assets
       WHERE project_id = ? AND is_deleted = 0 AND source IN ('ai_generated', 'pexels')
         AND save_status != 'save_failed'`,
      projectId,
    );

    if (assets.length === 0) {
      return { planned: 0, used: 0, unused: 0, usageRate: 100 };
    }

    // Concatenate only the textual source files (skip obvious binaries/maps).
    const haystack = Object.entries(files)
      .filter(([path]) => !/\.(png|jpe?g|webp|gif|mp4|mov|webm|mp3|wav|woff2?|ttf|map)$/i.test(path))
      .map(([, content]) => (typeof content === 'string' ? content : ''))
      .join('\n');

    const usedIds: string[] = [];
    const unusedIds: string[] = [];

    for (const asset of assets) {
      const isUsed = haystack.includes(asset.id) || (asset.url ? haystack.includes(asset.url) : false);
      (isUsed ? usedIds : unusedIds).push(asset.id);
    }

    // Persist per-asset usage_status in two bulk-ish updates.
    const stamp = "datetime('now')";

    if (usedIds.length > 0) {
      await execute(
        env.DB,
        `UPDATE project_assets SET usage_status = 'used', updated_at = ${stamp}
         WHERE project_id = ? AND id IN (${usedIds.map(() => '?').join(',')})`,
        projectId,
        ...usedIds,
      );
    }

    if (unusedIds.length > 0) {
      await execute(
        env.DB,
        `UPDATE project_assets SET usage_status = 'unused', updated_at = ${stamp}
         WHERE project_id = ? AND id IN (${unusedIds.map(() => '?').join(',')})`,
        projectId,
        ...unusedIds,
      );
    }

    const planned = assets.length;
    const used = usedIds.length;
    const unused = unusedIds.length;
    const usageRate = planned > 0 ? Math.round((used / planned) * 100) : 100;

    await execute(
      env.DB,
      `INSERT INTO build_metrics (id, project_id, assets_planned, assets_used, assets_injected, assets_unused, usage_rate, created_at)
       VALUES (?, ?, ?, ?, 0, ?, ?, datetime('now'))`,
      newId('bm'),
      projectId,
      planned,
      used,
      unused,
      usageRate,
    );

    console.log(`[VERIFY] project=${projectId} usage=${usageRate}% (${used}/${planned} used, ${unused} wasted)`);

    return { planned, used, unused, usageRate };
  } catch (err) {
    console.error(`[VERIFY] asset usage verification failed for ${projectId}:`, err);
    return null;
  }
}

function mapAspectRatioToOrientation(ratio: string): 'landscape' | 'portrait' | 'square' {
  if (ratio === '9:16') {
    return 'portrait';
  }

  if (ratio === '1:1') {
    return 'square';
  }

  return 'landscape';
}

function cleanPexelsQuery(text: string): string {
  const stop = new Set([
    'a',
    'an',
    'the',
    'for',
    'with',
    'and',
    'or',
    'to',
    'of',
    'in',
    'on',
    'at',
    'by',
    'from',
    'this',
    'that',
    'these',
    'those',
  ]);

  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w && !stop.has(w));

  return words.slice(0, 5).join(' ') || 'professional photo';
}

function extractMainSubject(text: string): string {
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean);

  return words.slice(0, 2).join(' ') || 'business';
}

async function downloadArrayBuffer(url: string): Promise<ArrayBuffer> {
  const res = await fetch(url);

  if (!res.ok) {
    console.error(`[media] downloadArrayBuffer: HTTP ${res.status} for url=${url}`);
    throw new Error(`Download failed: ${res.status} url=${url}`);
  }

  const buf = await res.arrayBuffer();

  if (buf.byteLength === 0) {
    console.warn(`[media] downloadArrayBuffer: empty body url=${url}`);
  }

  return buf;
}

function parsePexelsPhotoUrl(photo: any): string | null {
  if (photo?.src?.large2x) {
    return photo.src.large2x;
  }

  if (photo?.src?.large) {
    return photo.src.large;
  }

  if (photo?.src?.original) {
    return photo.src.original;
  }

  return null;
}

function chooseBestPexelsVideoFile(video: any, targetAspect: string) {
  const files: Array<any> = Array.isArray(video?.video_files) ? video.video_files : [];

  if (files.length === 0) {
    return null;
  }

  const [tw, th] = targetAspect.split(':').map((n) => Number(n));
  const target = tw > 0 && th > 0 ? tw / th : 16 / 9;

  let best: any = null;
  let bestScore = Number.NEGATIVE_INFINITY;

  for (const f of files) {
    if (!f?.link || !f?.width || !f?.height) {
      continue;
    }

    const ratio = f.width / f.height;
    const diff = Math.abs(ratio - target) / target;
    let score = 100 - diff * 100;

    if (f.width >= 1280) {
      score += 20;
    }

    if (String(f.file_type ?? '').includes('mp4')) {
      score += 10;
    }

    if (score > bestScore) {
      bestScore = score;
      best = f;
    }
  }

  return best;
}

function getFalApiKey(env: Env): string | null {
  return env.FAL_KEY?.trim() || env.FALAI_API_KEY?.trim() || env.FAL_API_KEY?.trim() || null;
}

function getCloudflareAiAccountId(env: Env): string | null {
  return env.CLOUDFLARE_ACCOUNT_ID?.trim() || env.CF_ACCOUNT_ID?.trim() || null;
}

function getCloudflareAiImageToken(env: Env): string | null {
  return (
    env.CLOUDFLARE_AI_IMAGE_TOKEN?.trim() ||
    env.CF_AI_IMAGE_TOKEN?.trim() ||
    env.CLOUDFLARE_AI_TOKEN?.trim() ||
    env.CF_AI_TOKEN?.trim() ||
    env.CLOUDFLARE_API_TOKEN?.trim() ||
    null
  );
}

function getCloudflareAiVideoToken(env: Env): string | null {
  return env.CLOUDFLARE_AI_VIDEO_TOKEN?.trim() || env.CF_AI_VIDEO_TOKEN?.trim() || getCloudflareAiImageToken(env);
}

/**
 * The AI Gateway to route third-party model requests through. Defaults to
 * "default" — every Cloudflare account has a default gateway. Override with
 * CLOUDFLARE_AI_GATEWAY_ID if the credits/BYOK live on a named gateway.
 */
function getCloudflareAiGatewayId(env: Env): string {
  return env.CLOUDFLARE_AI_GATEWAY_ID?.trim() || env.CF_AI_GATEWAY_ID?.trim() || 'default';
}

/**
 * xai/grok-imagine-video only accepts "480p" or "720p". Any other value (notably
 * "1080p") is rejected with HTTP 400, so map everything else down to "720p".
 */
function toCloudflareVideoResolution(resolution: string | undefined): '480p' | '720p' {
  return /480/.test(String(resolution ?? '')) ? '480p' : '720p';
}

/** grok-imagine-video takes an integer duration in seconds; keep it in a safe 1–15s window. */
function clampVideoDuration(seconds: number): number {
  if (!Number.isFinite(seconds)) {
    return 5;
  }

  return Math.max(1, Math.min(15, Math.round(seconds)));
}

/** grok-imagine-image-quality accepts quality "low" | "medium" | "high". */
function toCloudflareImageQuality(planTier: string): 'low' | 'medium' | 'high' {
  return planTier === 'pro' || planTier === 'teams' || planTier === 'enterprise' ? 'high' : 'medium';
}

/*
 * ── Signed R2 upload sink (for Zero Data Retention models) ───────────────────
 * grok-imagine-video on a ZDR team won't store the result; it requires the caller
 * to pass output.upload_url that it PUTs the mp4 to. We mint a short-lived,
 * HMAC-signed URL to our own ingest path (handled in functions/[[path]].ts) that
 * can only ever write to the one R2 key it was minted for. The token format MUST
 * stay in sync with the verifier in functions/[[path]].ts.
 */
const AI_SINK_KEY_PATTERN = /^projects\/[A-Za-z0-9_-]+\/ai-sink\/[A-Za-z0-9_-]+\.(mp4|png|webp|jpg)$/;

function aiSinkBytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';

  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }

  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function aiSinkHmacBase64Url(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));

  return aiSinkBytesToBase64Url(new Uint8Array(sig));
}

/*
 * ── AWS SigV4 presigner for R2 (S3-compatible) ───────────────────────────────
 * xAI's video service expects output.upload_url to be a real presigned S3 PUT URL
 * (SigV4 query-string auth). A bespoke Worker endpoint is rejected with a generic
 * internal error, so we presign a genuine R2 S3 URL when R2 creds are available.
 */

function hex(bytes: Uint8Array): string {
  let out = '';

  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }

  return out;
}

async function sha256Hex(message: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(message));
  return hex(new Uint8Array(digest));
}

async function hmacRaw(key: ArrayBuffer | Uint8Array, message: string): Promise<ArrayBuffer> {
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    key as BufferSource,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  return crypto.subtle.sign('HMAC', cryptoKey, new TextEncoder().encode(message));
}

/** RFC 3986 encoding for SigV4 (encodeURIComponent + unreserved fixups, keep "/"). */
function sigv4Encode(value: string, encodeSlash = true): string {
  let out = encodeURIComponent(value).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());

  if (!encodeSlash) {
    out = out.replace(/%2F/g, '/');
  }

  return out;
}

/**
 * Presigns an R2 S3 PUT URL valid for `expiresSeconds`. Returns null when any R2
 * credential is missing. The signed URL allows an UNSIGNED-PAYLOAD PUT to the key.
 */
async function presignR2PutUrl(env: Env, key: string, expiresSeconds: number): Promise<string | null> {
  const accountId = env.R2_ACCOUNT_ID?.trim();
  const accessKeyId = env.R2_ACCESS_KEY_ID?.trim();
  const secretAccessKey = env.R2_SECRET_ACCESS_KEY?.trim();
  const bucket = env.R2_BUCKET_NAME?.trim();

  if (!accountId || !accessKeyId || !secretAccessKey || !bucket) {
    return null;
  }

  const host = `${accountId}.r2.cloudflarestorage.com`;
  const region = 'auto';
  const service = 's3';
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, ''); // YYYYMMDDTHHMMSSZ
  const dateStamp = amzDate.slice(0, 8);
  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;

  // Canonical URI: "/<bucket>/<key>" with each path segment encoded (slashes kept).
  const canonicalUri = `/${bucket}/${sigv4Encode(key, false)}`;

  const query: Record<string, string> = {
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${accessKeyId}/${credentialScope}`,
    'X-Amz-Date': amzDate,
    'X-Amz-Expires': String(expiresSeconds),
    'X-Amz-SignedHeaders': 'host',
  };

  const canonicalQuery = Object.keys(query)
    .sort()
    .map((k) => `${sigv4Encode(k)}=${sigv4Encode(query[k])}`)
    .join('&');

  const canonicalHeaders = `host:${host}\n`;
  const signedHeaders = 'host';
  const payloadHash = 'UNSIGNED-PAYLOAD';

  const canonicalRequest = ['PUT', canonicalUri, canonicalQuery, canonicalHeaders, signedHeaders, payloadHash].join(
    '\n',
  );

  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, credentialScope, await sha256Hex(canonicalRequest)].join('\n');

  // Derive the signing key.
  const kDate = await hmacRaw(new TextEncoder().encode(`AWS4${secretAccessKey}`), dateStamp);
  const kRegion = await hmacRaw(kDate, region);
  const kService = await hmacRaw(kRegion, service);
  const kSigning = await hmacRaw(kService, 'aws4_request');
  const signature = hex(new Uint8Array(await hmacRaw(kSigning, stringToSign)));

  return `https://${host}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

/**
 * Mints an upload URL + the R2 key it writes to for a project asset.
 *
 * Prefers a REAL R2 S3 presigned PUT URL (what external model uploaders like xAI
 * require). Falls back to our HMAC-signed Worker sink (functions/[[path]].ts) when
 * R2 S3 credentials are not configured. Returns null when neither is possible.
 */
async function buildSinkUploadUrl(
  env: Env,
  projectId: string,
  kind: 'video' | 'image',
): Promise<{ uploadUrl: string; sinkKey: string } | null> {
  const ext = kind === 'video' ? 'mp4' : 'png';
  const sinkKey = `projects/${projectId}/ai-sink/${crypto.randomUUID().replace(/-/g, '')}.${ext}`;

  if (!AI_SINK_KEY_PATTERN.test(sinkKey)) {
    return null;
  }

  // Preferred: genuine R2 S3 presigned PUT URL (30 min TTL — covers slow video jobs).
  const presigned = await presignR2PutUrl(env, sinkKey, 30 * 60).catch(() => null);

  if (presigned) {
    return { uploadUrl: presigned, sinkKey };
  }

  // Fallback: HMAC-signed Worker sink endpoint.
  const appUrl = (env.PUBLIC_APP_URL ?? '').replace(/\/$/, '');

  if (!appUrl || !env.SESSION_SECRET) {
    return null;
  }

  const exp = Math.floor(Date.now() / 1000) + 30 * 60;
  const keyB64 = aiSinkBytesToBase64Url(new TextEncoder().encode(sinkKey));
  const sig = await aiSinkHmacBase64Url(env.SESSION_SECRET, `${exp}.${keyB64}`);
  const token = `${exp}.${keyB64}.${sig}`;

  return { uploadUrl: `${appUrl}/api/ai/video-sink?token=${encodeURIComponent(token)}`, sinkKey };
}

/**
 * Reads an R2 object that an async job uploads slightly after it reports done.
 * Polls a few times before giving up. Returns the bytes or null.
 */
async function readR2WithRetry(env: Env, key: string, attempts = 12, intervalMs = 2_500): Promise<ArrayBuffer | null> {
  for (let i = 0; i < attempts; i++) {
    const obj = await env.R2.get(key).catch(() => null);

    if (obj) {
      return obj.arrayBuffer();
    }

    if (i < attempts - 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, intervalMs));
    }
  }

  return null;
}

/**
 * Universal AI Gateway run endpoint. Third-party models (e.g. xai/grok-imagine-*)
 * are invoked here with a `{ model, input }` envelope in the BODY — the model is
 * NOT part of the path. Routing goes through the account's default AI Gateway via
 * the `cf-aig-gateway-id: default` header.
 */
function buildCloudflareAiRunUrl(accountId: string): string {
  const encodedAccount = encodeURIComponent(accountId);
  return `https://api.cloudflare.com/client/v4/accounts/${encodedAccount}/ai/run`;
}

/**
 * Detects the AI Gateway "insufficient balance" billing error (code 2021 / HTTP 402).
 * These third-party models bill through Cloudflare Unified Billing; the account must
 * load credits or configure BYOK before generation can succeed.
 */
function isCloudflareBillingError(status: number, payload: any): boolean {
  if (status === 402) {
    return true;
  }

  const errors = Array.isArray(payload?.errors) ? payload.errors : [];

  return errors.some(
    (e: any) => e?.code === 2021 || /insufficient balance|add money|BYOK/i.test(String(e?.message ?? '')),
  );
}

function unwrapCloudflareApiResult(payload: any): any {
  return payload?.result ?? payload?.data ?? payload;
}

function extractCloudflareApiError(payload: any): string | null {
  const errors = Array.isArray(payload?.errors) ? payload.errors : [];
  const firstError = errors[0];

  if (typeof firstError?.message === 'string' && firstError.message.trim()) {
    return firstError.message.trim();
  }

  if (typeof payload?.error?.message === 'string' && payload.error.message.trim()) {
    return payload.error.message.trim();
  }

  if (typeof payload?.error === 'string' && payload.error.trim()) {
    return payload.error.trim();
  }

  if (typeof payload?.messages?.[0] === 'string' && payload.messages[0].trim()) {
    return payload.messages[0].trim();
  }

  return null;
}

function getCloudflareRequestId(payload: any): string | null {
  const result = unwrapCloudflareApiResult(payload);
  const id =
    result?.request_id ??
    result?.job_id ??
    result?.task_id ??
    result?.id ??
    payload?.request_id ??
    payload?.job_id ??
    payload?.task_id ??
    payload?.id ??
    null;

  if (typeof id !== 'string') {
    return null;
  }

  const trimmed = id.trim();

  return trimmed.length > 0 ? trimmed : null;
}

async function runCloudflareAiRequest(params: {
  env: Env;
  model: string;
  input: Record<string, unknown>;
  tokenType: 'image' | 'video';
  timeoutMs?: number;
  pollIntervalMs?: number;
  onQueueUpdate?: (status: string, payload: any) => void;
  hasOutput?: (payload: any) => boolean;
}): Promise<any | null> {
  const {
    env,
    model,
    input,
    tokenType,
    timeoutMs = 180_000,
    pollIntervalMs = 2_500,
    onQueueUpdate,
    hasOutput,
  } = params;
  const accountId = getCloudflareAiAccountId(env);
  const token = tokenType === 'image' ? getCloudflareAiImageToken(env) : getCloudflareAiVideoToken(env);

  if (!accountId || !token) {
    return null;
  }

  const runUrl = buildCloudflareAiRunUrl(accountId);
  const gatewayId = getCloudflareAiGatewayId(env);
  const headers: HeadersInit = {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',

    // Third-party models route through the account's default AI Gateway.
    'cf-aig-gateway-id': gatewayId,
  };

  // AI Gateway universal endpoint expects a { model, input } envelope in the body.
  const requestBody = JSON.stringify({ model, input });

  const startRes = await fetch(runUrl, {
    method: 'POST',
    headers,
    body: requestBody,
  });

  const started = await startRes.json<any>().catch(() => ({}));

  if (isCloudflareBillingError(startRes.status, started)) {
    throw new Error(
      `Cloudflare AI Gateway has no credits for third-party model "${model}". ` +
        'Load credits in the Cloudflare dashboard (AI Gateway → Unified Billing) or configure BYOK with an xAI key.',
    );
  }

  if (!startRes.ok || started?.success === false) {
    const detail = extractCloudflareApiError(started) ?? `status ${startRes.status}`;
    throw new Error(`Cloudflare AI request failed (${startRes.status}): ${detail}`);
  }

  if (hasOutput?.(started)) {
    return started;
  }

  const result = unwrapCloudflareApiResult(started);
  const startStatus = normalizeFalStatus(result?.status ?? result?.state ?? started?.status ?? started?.state);
  const requestId = getCloudflareRequestId(started);

  if (!requestId || (!isFalPendingStatus(startStatus) && !startStatus)) {
    return started;
  }

  const pollHeaders: HeadersInit = {
    Authorization: `Bearer ${token}`,
    'cf-aig-gateway-id': gatewayId,
  };

  const pollUrls = [
    `${runUrl}/requests/${encodeURIComponent(requestId)}`,
    `${runUrl}/requests/${encodeURIComponent(requestId)}/status`,
    `${runUrl}?request_id=${encodeURIComponent(requestId)}`,
    `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/tasks/${encodeURIComponent(requestId)}`,
  ];

  const startedAt = Date.now();

  while (Date.now() - startedAt < timeoutMs) {
    for (const pollUrl of pollUrls) {
      const pollRes = await fetch(pollUrl, { headers: pollHeaders }).catch(() => null);

      if (!pollRes?.ok) {
        continue;
      }

      const polled = await pollRes.json<any>().catch(() => ({}));
      const polledResult = unwrapCloudflareApiResult(polled);
      const status = normalizeFalStatus(polledResult?.status ?? polledResult?.state ?? polled?.status ?? polled?.state);

      if (status) {
        onQueueUpdate?.(status, polled);
      }

      if (hasOutput?.(polled)) {
        return polled;
      }

      if (!status || isFalCompletedStatus(status)) {
        return polled;
      }

      if (isFalFailedStatus(status)) {
        const detail = extractCloudflareApiError(polled) ?? `Cloudflare AI job failed with status: ${status}`;
        throw new Error(detail);
      }
    }

    await new Promise<void>((resolve) => setTimeout(resolve, pollIntervalMs));
  }

  throw new Error(`Cloudflare AI request timed out after ${Math.round(timeoutMs / 1000)}s`);
}

function normalizeFalStatus(value: unknown): string {
  return String(value ?? '')
    .trim()
    .toLowerCase();
}

function isFalPendingStatus(status: string): boolean {
  return ['queued', 'in_queue', 'pending', 'running', 'processing'].some((token) => status.includes(token));
}

function isFalFailedStatus(status: string): boolean {
  return ['failed', 'error', 'cancelled', 'canceled'].some((token) => status.includes(token));
}

function isFalCompletedStatus(status: string): boolean {
  return ['completed', 'succeeded', 'success', 'done'].some((token) => status.includes(token));
}

function getFalRequestId(payload: any): string | null {
  const id = payload?.request_id ?? payload?.id ?? payload?.data?.request_id ?? payload?.data?.id;

  if (typeof id !== 'string') {
    return null;
  }

  const trimmed = id.trim();

  return trimmed.length > 0 ? trimmed : null;
}

function buildFalPollUrls(baseUrl: string, payload: any): string[] {
  const requestId = getFalRequestId(payload);
  const candidates = [
    payload?.status_url,
    payload?.response_url,
    payload?.result_url,
    payload?.data?.status_url,
    payload?.data?.response_url,
    payload?.data?.result_url,
    requestId ? `${baseUrl}/requests/${encodeURIComponent(requestId)}` : null,
    requestId ? `${baseUrl}/requests/${encodeURIComponent(requestId)}/status` : null,
  ].filter((item): item is string => typeof item === 'string' && /^https?:\/\//i.test(item));

  return [...new Set(candidates)];
}

async function runFalRequest(params: {
  env: Env;
  model: string;
  input: Record<string, unknown>;
  timeoutMs?: number;
  pollIntervalMs?: number;
  onQueueUpdate?: (status: string, payload: any) => void;
}): Promise<any | null> {
  const { env, model, input, timeoutMs = 120_000, pollIntervalMs = 2_500, onQueueUpdate } = params;
  const key = getFalApiKey(env);

  if (!key) {
    return null;
  }

  const baseUrl = `https://fal.run/${model}`;

  const startRes = await fetch(baseUrl, {
    method: 'POST',
    headers: {
      Authorization: `Key ${key}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(input),
  });

  if (!startRes.ok) {
    const detail = await startRes.text().catch(() => '');
    throw new Error(`fal request failed (${startRes.status}): ${detail}`);
  }

  const started = await startRes.json<any>().catch(() => ({}));
  const startStatus = normalizeFalStatus(
    started?.status ?? started?.request_status ?? started?.state ?? started?.data?.status,
  );

  if (
    !startStatus ||
    isFalCompletedStatus(startStatus) ||
    (!isFalPendingStatus(startStatus) && !buildFalPollUrls(baseUrl, started).length)
  ) {
    return started;
  }

  const pollUrls = buildFalPollUrls(baseUrl, started);

  if (pollUrls.length === 0) {
    return started;
  }

  const startedAt = Date.now();

  while (Date.now() - startedAt < timeoutMs) {
    for (const pollUrl of pollUrls) {
      const pollRes = await fetch(pollUrl, {
        headers: {
          Authorization: `Key ${key}`,
        },
      }).catch(() => null);

      if (!pollRes?.ok) {
        continue;
      }

      const polled = await pollRes.json<any>().catch(() => ({}));
      const status = normalizeFalStatus(
        polled?.status ?? polled?.request_status ?? polled?.state ?? polled?.data?.status,
      );

      if (status) {
        onQueueUpdate?.(status, polled);
      }

      if (!status || isFalCompletedStatus(status)) {
        return polled;
      }

      if (isFalFailedStatus(status)) {
        const detail =
          typeof polled?.error?.message === 'string'
            ? polled.error.message
            : typeof polled?.error === 'string'
              ? polled.error
              : `fal job failed with status: ${status}`;
        throw new Error(detail);
      }
    }

    await new Promise<void>((resolve) => setTimeout(resolve, pollIntervalMs));
  }

  throw new Error(`fal request timed out after ${Math.round(timeoutMs / 1000)}s`);
}

function aspectRatioToDimensions(aspectRatio: VisualIntentAssetPlan['aspect_ratio']): {
  width: number;
  height: number;
} {
  switch (aspectRatio) {
    case '9:16':
      return { width: 768, height: 1344 };
    case '1:1':
      return { width: 1024, height: 1024 };
    case '4:3':
      return { width: 1200, height: 900 };
    case '3:2':
      return { width: 1440, height: 960 };
    case '16:9':
    default:
      return { width: 1344, height: 768 };
  }
}

function selectFalImageModel(asset: VisualIntentAssetPlan, userPlan: string): string {
  const paidPlan = userPlan === 'pro' || userPlan === 'teams' || userPlan === 'enterprise';
  const lowerDesc = asset.description.toLowerCase();

  if (!paidPlan) {
    return FAL_IMAGE_MODEL_FREE;
  }

  if (asset.purpose === 'avatar' || /person|portrait|headshot|face/.test(lowerDesc)) {
    return FAL_IMAGE_MODEL_PORTRAIT;
  }

  if (asset.purpose === 'hero_banner' || asset.purpose === 'background') {
    return FAL_IMAGE_MODEL_HERO;
  }

  if (asset.style === 'illustrated') {
    return FAL_IMAGE_MODEL_ILLUSTRATED;
  }

  if (asset.purpose === 'icon' || /logo|text/.test(lowerDesc)) {
    return FAL_IMAGE_MODEL_LOGO;
  }

  return FAL_IMAGE_MODEL_PRO;
}

/**
 * Purpose-aware professional shoot direction — agency-grade composition,
 * lighting and lens craft per asset purpose (distilled from professional
 * product-photoshoot / marketing playbooks). Runs on our own image providers;
 * makes every asset come out polished without any external API.
 */
function purposeDirection(purpose: VisualIntentAssetPlan['purpose']): string {
  const map: Record<VisualIntentAssetPlan['purpose'], string> = {
    hero_banner:
      'wide cinematic hero composition, strong focal subject with generous negative space for overlaid text, dramatic directional lighting, premium brand-campaign feel, shallow depth of field',
    background:
      'clean atmospheric background, soft gradient depth, subtle texture, unobtrusive so foreground text stays legible, balanced exposure',
    product_shot:
      'professional product photography on a clean studio/seamless background, tack-sharp focus on the product, soft three-point studio lighting with gentle reflections and a believable contact shadow, accurate materials, catalog-grade centered hero framing',
    gallery:
      'polished lifestyle/editorial frame, consistent color story, real environment and natural light, authentic styling, magazine-quality composition',
    avatar:
      'flattering portrait headshot, soft key light with subtle fill, pleasing natural skin tones, shallow depth of field, neutral professional background, eye-level framing',
    icon: 'simple iconic subject, centered, minimal, high contrast against a plain background, clean silhouette',
    decoration: 'tasteful minimal decorative accent that complements the layout without competing for attention',
    demo_video: 'clear product-in-use framing, smooth controlled motion, well-lit interaction, crisp realistic detail',
    explainer_video:
      'clean well-composed explanatory scene with clear focal hierarchy, calm controlled motion, bright even lighting',
  };
  return map[purpose] ?? map.background;
}

function buildFalImagePrompt(asset: VisualIntentAssetPlan): string {
  const styleSuffixes: Record<VisualIntentAssetPlan['style'], string> = {
    photographic:
      'professional photography, sharp focus, high resolution, natural lighting, no text, no watermarks, no logos',
    illustrated: 'digital illustration, clean lines, modern design, vector style, no text, no watermarks',
    abstract: 'abstract art, modern geometric composition, professional, no text, no watermarks',
    '3d_render': '3d render, studio lighting, polished and realistic, no text, no watermarks',
    cinematic: 'cinematic photography, dramatic atmospheric lighting, film quality, no text, no watermarks',
  };

  // description + purpose-specific shoot direction + style finishing
  return `${asset.description}, ${purposeDirection(asset.purpose)}, ${styleSuffixes[asset.style]}`;
}

function extractFalImageResult(payload: any): {
  url?: string;
  base64?: string;
  width?: number;
  height?: number;
} | null {
  const imageCandidate =
    payload?.data?.images?.[0] ??
    payload?.images?.[0] ??
    payload?.output?.images?.[0] ??
    payload?.data?.image ??
    payload?.image ??
    payload?.output?.image ??
    payload?.result?.image ??
    null;

  const url =
    imageCandidate?.url ??
    imageCandidate?.image_url ??
    payload?.data?.url ??
    payload?.url ??
    payload?.output?.url ??
    payload?.result?.url ??
    null;

  const base64 =
    imageCandidate?.base64 ??
    imageCandidate?.b64_json ??
    payload?.data?.base64 ??
    payload?.base64 ??
    payload?.data?.b64_json ??
    payload?.b64_json ??
    null;

  if (typeof url !== 'string' && typeof base64 !== 'string') {
    return null;
  }

  return {
    url: typeof url === 'string' ? url : undefined,
    base64: typeof base64 === 'string' ? base64 : undefined,
    width: Number(imageCandidate?.width ?? payload?.data?.width ?? payload?.width ?? 0) || undefined,
    height: Number(imageCandidate?.height ?? payload?.data?.height ?? payload?.height ?? 0) || undefined,
  };
}

function selectFalVideoModel(params: {
  asset: VisualIntentAssetPlan;
  contextType: 'website' | 'app' | 'mixed';
  planTier: string;
}): {
  model: string;
  options: { duration: string; aspect_ratio: string; resolution: string; prompt_suffix?: string };
} {
  const { asset, contextType, planTier } = params;

  if (planTier === 'demo' || planTier === 'free') {
    return {
      model: FAL_VIDEO_MODEL_FREE,
      options: {
        duration: '4s',
        aspect_ratio: '16:9',
        resolution: '720p',
      },
    };
  }

  if (contextType === 'website' && (asset.purpose === 'hero_banner' || asset.purpose === 'background')) {
    return {
      model: FAL_VIDEO_MODEL_HERO,
      options: {
        duration: '8s',
        aspect_ratio: '16:9',
        resolution: '1080p',
        prompt_suffix: 'seamless loop, slow cinematic movement, ambient motion, no text, no fast cuts, atmospheric',
      },
    };
  }

  if (contextType === 'app' || asset.aspect_ratio === '9:16') {
    return {
      model: FAL_VIDEO_MODEL_APP,
      options: {
        duration: '5s',
        aspect_ratio: '9:16',
        resolution: '1080p',
      },
    };
  }

  if (asset.purpose === 'demo_video' || asset.purpose === 'explainer_video') {
    return {
      model: FAL_VIDEO_MODEL_EXPLAINER,
      options: {
        duration: '8s',
        aspect_ratio: '16:9',
        resolution: '1080p',
      },
    };
  }

  return {
    model: FAL_VIDEO_MODEL_HERO,
    options: {
      duration: '6s',
      aspect_ratio: '16:9',
      resolution: '1080p',
    },
  };
}

function extractFalVideoResult(payload: any): {
  url?: string;
  base64?: string;
  thumbnailUrl?: string;
  width?: number;
  height?: number;
} | null {
  const videoCandidate =
    payload?.data?.video ??
    payload?.video ??
    payload?.output?.video ??
    payload?.result?.video ??
    payload?.data?.videos?.[0] ??
    payload?.videos?.[0] ??
    payload?.output?.videos?.[0] ??
    null;

  const url =
    videoCandidate?.url ??
    videoCandidate?.video_url ??
    payload?.data?.url ??
    payload?.data?.video_url ??
    payload?.url ??
    payload?.video_url ??
    payload?.output?.url ??
    payload?.result?.url ??
    null;

  const base64 =
    videoCandidate?.base64 ??
    videoCandidate?.b64_json ??
    payload?.data?.base64 ??
    payload?.base64 ??
    payload?.data?.b64_json ??
    payload?.b64_json ??
    null;

  if (typeof url !== 'string' && typeof base64 !== 'string') {
    return null;
  }

  const thumb =
    videoCandidate?.thumbnail_url ??
    payload?.data?.thumbnail_url ??
    payload?.thumbnail_url ??
    payload?.result?.thumbnail_url ??
    null;

  return {
    url: typeof url === 'string' ? url : undefined,
    base64: typeof base64 === 'string' ? base64 : undefined,
    thumbnailUrl: typeof thumb === 'string' ? thumb : undefined,
    width: Number(videoCandidate?.width ?? payload?.data?.width ?? payload?.width ?? 0) || undefined,
    height: Number(videoCandidate?.height ?? payload?.data?.height ?? payload?.height ?? 0) || undefined,
  };
}

export async function fetchAndStorePexelsAsset(params: {
  env: Env;
  projectId: string;
  userId: string;
  assetType: 'image' | 'video';
  purpose: string;
  description: string;
  aspectRatio: '16:9' | '9:16' | '1:1' | '4:3' | '3:2';
  dimensions: { width: number; height: number };

  /** When provided, update this pre-created pending row instead of inserting a new one. */
  existingAssetId?: string;
}): Promise<ProjectAssetRow | null> {
  const { env, projectId, userId, assetType, purpose, description, aspectRatio, dimensions, existingAssetId } = params;

  if (!env.PEXELS_API_KEY) {
    console.warn('[PEXELS] Skipping stock fetch: PEXELS_API_KEY is not configured.');
    return null;
  }

  const query = cleanPexelsQuery(description);
  const orientation = mapAspectRatioToOrientation(aspectRatio);
  const endpoint =
    assetType === 'image'
      ? `https://api.pexels.com/v1/search?query=${encodeURIComponent(query)}&per_page=5&orientation=${orientation}`
      : `https://api.pexels.com/videos/search?query=${encodeURIComponent(query)}&per_page=5&orientation=${orientation}`;

  const pexRes = await fetch(endpoint, {
    headers: { Authorization: env.PEXELS_API_KEY },
  });

  let payload: any = null;

  if (pexRes.ok) {
    payload = await pexRes.json<any>().catch(() => null);
  }

  if (!payload || (!Array.isArray(payload.photos) && !Array.isArray(payload.videos))) {
    const retryQuery = extractMainSubject(description);
    const retryEndpoint =
      assetType === 'image'
        ? `https://api.pexels.com/v1/search?query=${encodeURIComponent(retryQuery)}&per_page=5&orientation=${orientation}`
        : `https://api.pexels.com/videos/search?query=${encodeURIComponent(retryQuery)}&per_page=5&orientation=${orientation}`;

    const retryRes = await fetch(retryEndpoint, { headers: { Authorization: env.PEXELS_API_KEY } });

    if (!retryRes.ok) {
      return null;
    }

    payload = await retryRes.json<any>().catch(() => null);
  }

  if (!payload) {
    return null;
  }

  if (assetType === 'image') {
    const photos: any[] = Array.isArray(payload.photos) ? payload.photos : [];

    if (photos.length === 0) {
      return null;
    }

    const targetRatio = dimensions.width / dimensions.height;
    let best = photos[0];
    let bestScore = Number.NEGATIVE_INFINITY;

    for (const photo of photos) {
      const ratio = Number(photo.width ?? 0) / Math.max(1, Number(photo.height ?? 1));
      const diff = Math.abs(ratio - targetRatio) / targetRatio;
      let score = 100 - diff * 100;

      if (Number(photo.width ?? 0) >= 1600) {
        score += 20;
      }

      if (Number(photo.height ?? 0) >= 900) {
        score += 10;
      }

      if (score > bestScore) {
        bestScore = score;
        best = photo;
      }
    }

    const remoteUrl = parsePexelsPhotoUrl(best);

    if (!remoteUrl) {
      return null;
    }

    const assetId = existingAssetId ?? newId('ast');
    const ext = inferExtensionFromMime('image/jpeg', 'jpg');
    const storageKey = `projects/${projectId}/pexels/${best.id}.${ext}`;
    const thumbKey = `projects/${projectId}/pexels/thumb-${best.id}.${ext}`;

    const [originalBytes, thumbBytes] = await Promise.all([
      downloadArrayBuffer(remoteUrl),
      downloadArrayBuffer(best?.src?.medium ?? remoteUrl),
    ]);

    await Promise.all([
      env.R2.put(storageKey, originalBytes, { httpMetadata: { contentType: 'image/jpeg' } }),
      env.R2.put(thumbKey, thumbBytes, { httpMetadata: { contentType: 'image/jpeg' } }),
    ]);

    const verified = await verifyR2Upload(env, storageKey);

    if (!verified) {
      await createOrUpdateAssetRecord(env, {
        id: assetId,
        projectId,
        userId,
        source: 'pexels',
        assetType: 'image',
        purpose,
        filename: `${best.id}.${ext}`,
        originalName: `${best.id}.${ext}`,
        extension: ext,
        fileSizeBytes: originalBytes.byteLength,
        mimeType: 'image/jpeg',
        url: '',
        thumbnailUrl: null,
        storageKey,
        thumbnailKey: thumbKey,
        pexelsId: String(best.id),
        pexelsPhotographer: best?.photographer ?? null,
        pexelsPhotographerUrl: best?.photographer_url ?? null,
        pexelsPageUrl: best?.url ?? null,
        width: Number(best.width ?? 0) || null,
        height: Number(best.height ?? 0) || null,
        saveStatus: 'save_failed',
      });
      return null;
    }

    const saved = await createOrUpdateAssetRecord(env, {
      id: assetId,
      projectId,
      userId,
      source: 'pexels',
      assetType: 'image',
      purpose,
      filename: `${best.id}.${ext}`,
      originalName: `${best.id}.${ext}`,
      extension: ext,
      fileSizeBytes: originalBytes.byteLength,
      mimeType: 'image/jpeg',
      url: buildAssetPublicUrl(env, assetId),
      thumbnailUrl: buildAssetPublicUrl(env, assetId, 'thumb'),
      storageKey,
      thumbnailKey: thumbKey,
      pexelsId: String(best.id),
      pexelsPhotographer: best?.photographer ?? null,
      pexelsPhotographerUrl: best?.photographer_url ?? null,
      pexelsPageUrl: best?.url ?? null,
      width: Number(best.width ?? 0) || null,
      height: Number(best.height ?? 0) || null,
      saveStatus: 'saved',
    });

    await recordAssetUsage(env, {
      userId,
      projectId,
      assetType: 'image',
      source: 'pexels',
      modelUsed: null,
      costTokens: 0,
      costCredits: 0,
    });

    console.log(`[PEXELS] Stored image asset ${saved.id} for project ${projectId} -> ${saved.url}`);

    return saved;
  }

  const videos: any[] = Array.isArray(payload.videos) ? payload.videos : [];

  if (videos.length === 0) {
    return null;
  }

  const chosen = videos[0];
  const file = chooseBestPexelsVideoFile(chosen, aspectRatio);

  if (!file?.link) {
    return null;
  }

  const assetId = existingAssetId ?? newId('ast');
  const ext = 'mp4';
  const storageKey = `projects/${projectId}/pexels/${chosen.id}.${ext}`;
  const thumbKey = `projects/${projectId}/pexels/thumb-${chosen.id}.jpg`;

  const [videoBytes, thumbBytes] = await Promise.all([
    downloadArrayBuffer(file.link),
    chosen?.image
      ? downloadArrayBuffer(chosen.image).catch(() => gradientFallbackBuffer())
      : Promise.resolve(gradientFallbackBuffer()),
  ]);

  await Promise.all([
    env.R2.put(storageKey, videoBytes, { httpMetadata: { contentType: 'video/mp4' } }),
    env.R2.put(thumbKey, thumbBytes, { httpMetadata: { contentType: 'image/jpeg' } }),
  ]);

  const verified = await verifyR2Upload(env, storageKey);

  if (!verified) {
    await createOrUpdateAssetRecord(env, {
      id: assetId,
      projectId,
      userId,
      source: 'pexels',
      assetType: 'video',
      purpose,
      filename: `${chosen.id}.${ext}`,
      originalName: `${chosen.id}.${ext}`,
      extension: ext,
      fileSizeBytes: videoBytes.byteLength,
      mimeType: 'video/mp4',
      url: '',
      thumbnailUrl: null,
      storageKey,
      thumbnailKey: thumbKey,
      pexelsId: String(chosen.id),
      pexelsPhotographer: chosen?.user?.name ?? null,
      pexelsPhotographerUrl: chosen?.user?.url ?? null,
      pexelsPageUrl: chosen?.url ?? null,
      width: Number(file.width ?? 0) || null,
      height: Number(file.height ?? 0) || null,
      durationSeconds: Number(chosen?.duration ?? 0) || null,
      saveStatus: 'save_failed',
    });
    return null;
  }

  const saved = await createOrUpdateAssetRecord(env, {
    id: assetId,
    projectId,
    userId,
    source: 'pexels',
    assetType: 'video',
    purpose,
    filename: `${chosen.id}.${ext}`,
    originalName: `${chosen.id}.${ext}`,
    extension: ext,
    fileSizeBytes: videoBytes.byteLength,
    mimeType: 'video/mp4',
    url: buildAssetPublicUrl(env, assetId),
    thumbnailUrl: buildAssetPublicUrl(env, assetId, 'thumb'),
    storageKey,
    thumbnailKey: thumbKey,
    pexelsId: String(chosen.id),
    pexelsPhotographer: chosen?.user?.name ?? null,
    pexelsPhotographerUrl: chosen?.user?.url ?? null,
    pexelsPageUrl: chosen?.url ?? null,
    width: Number(file.width ?? 0) || null,
    height: Number(file.height ?? 0) || null,
    durationSeconds: Number(chosen?.duration ?? 0) || null,
    saveStatus: 'saved',
  });

  await recordAssetUsage(env, {
    userId,
    projectId,
    assetType: 'video',
    source: 'pexels',
    modelUsed: null,
    costTokens: 0,
    costCredits: 0,
  });

  console.log(`[PEXELS] Stored video asset ${saved.id} for project ${projectId} -> ${saved.url}`);

  return saved;
}

function selectImageModel(asset: VisualIntentAssetPlan, userPlan: string): string {
  const proLike = userPlan === 'pro' || userPlan === 'teams' || userPlan === 'enterprise';
  const portraitHint = asset.purpose === 'avatar' || /portrait|face|person|headshot/i.test(asset.description);

  if (proLike) {
    if (asset.purpose === 'hero_banner' || asset.purpose === 'product_shot' || asset.style === 'photographic') {
      return IMAGE_MODEL_PRO;
    }

    if (portraitHint) {
      return IMAGE_MODEL_PORTRAIT;
    }

    return IMAGE_MODEL_BALANCED;
  }

  if (portraitHint) {
    return IMAGE_MODEL_PORTRAIT;
  }

  return IMAGE_MODEL_BUDGET;
}

function buildImagePrompt(asset: VisualIntentAssetPlan): { prompt: string; negativePrompt: string } {
  const styleSuffixes: Record<VisualIntentAssetPlan['style'], string> = {
    photographic: 'professional photography, sharp focus, high resolution, natural lighting, no text, no watermarks',
    illustrated: 'digital illustration, clean lines, modern design, no text, no watermarks',
    abstract: 'abstract art, modern geometric composition, no text, no watermarks',
    '3d_render': '3D render, studio lighting, photoreal quality, no text, no watermarks',
    cinematic: 'cinematic photography, atmospheric lighting, no text, no watermarks',
  };

  return {
    prompt: `${asset.description}, ${purposeDirection(asset.purpose)}, ${styleSuffixes[asset.style]}`,
    negativePrompt:
      'text, words, letters, watermark, logo, signature, ui elements, blurry, low quality, low resolution, distorted, deformed, extra limbs, bad anatomy, pixelated, oversaturated, jpeg artifacts, duplicate, cropped subject',
  };
}

function extractImageFromOpenRouterResponse(payload: any): { base64?: string; url?: string } | null {
  const choices = payload?.choices;
  const first = Array.isArray(choices) ? choices[0] : null;
  const message = first?.message;

  const directB64 = message?.b64_json ?? payload?.data?.[0]?.b64_json;

  if (typeof directB64 === 'string' && directB64.length > 20) {
    return { base64: directB64 };
  }

  const images = Array.isArray(message?.images) ? message.images : [];

  for (const img of images) {
    const maybeUrl = img?.image_url?.url ?? img?.image_url ?? img?.url ?? img?.image ?? null;

    if (typeof maybeUrl !== 'string') {
      continue;
    }

    const dataUriMatch = maybeUrl.match(/^data:image\/[a-zA-Z0-9.+-]+;base64,([A-Za-z0-9+/=]+)/);

    if (dataUriMatch?.[1]) {
      return { base64: dataUriMatch[1] };
    }

    if (/^https?:\/\//i.test(maybeUrl)) {
      return { url: maybeUrl };
    }
  }

  const content = message?.content;

  if (typeof content === 'string') {
    const dataUriMatch = content.match(/data:image\/[a-zA-Z0-9.+-]+;base64,([A-Za-z0-9+/=]+)/);

    if (dataUriMatch?.[1]) {
      return { base64: dataUriMatch[1] };
    }

    const urlMatch = content.match(/https?:\/\/[^\s"'<>]+/);

    if (urlMatch?.[0]) {
      return { url: urlMatch[0] };
    }
  }

  if (Array.isArray(content)) {
    for (const part of content) {
      if (typeof part?.b64_json === 'string' && part.b64_json.length > 20) {
        return { base64: part.b64_json };
      }

      const maybeUrl =
        part?.image_url?.url ??
        (typeof part?.image_url === 'string' ? part.image_url : null) ??
        part?.url ??
        (typeof part?.image === 'string' ? part.image : null);

      if (typeof maybeUrl === 'string' && /^https?:\/\//i.test(maybeUrl)) {
        return { url: maybeUrl };
      }

      if (typeof maybeUrl === 'string') {
        const dataUriMatch = maybeUrl.match(/^data:image\/[a-zA-Z0-9.+-]+;base64,([A-Za-z0-9+/=]+)/);

        if (dataUriMatch?.[1]) {
          return { base64: dataUriMatch[1] };
        }
      }
    }
  }

  return null;
}

function looksLikeRawBase64(value: string): boolean {
  return /^[A-Za-z0-9+/=]+$/.test(value) && value.length > 100;
}

function extractImageFromCloudflareResponse(payload: any): { base64?: string; url?: string } | null {
  const root = unwrapCloudflareApiResult(payload);

  const directCandidates: unknown[] = [
    /*
     * Real grok-imagine shape: { result: { state, result: { image: "https://..." } } }
     * unwrapCloudflareApiResult() peels one .result, leaving root.result.image here.
     */
    root?.result?.image,
    root?.result?.url,
    root?.result?.images?.[0]?.url,
    root?.result?.images?.[0]?.image,
    root?.image,
    root?.b64_json,
    root?.base64,
    root?.output_image,
    root?.data?.[0]?.b64_json,
    root?.data?.[0]?.base64,
    root?.data?.[0]?.url,
    root?.images?.[0]?.url,
    root?.images?.[0]?.image_url?.url,
    root?.images?.[0]?.image_url,
    root?.images?.[0]?.image,
    root?.images?.[0]?.base64,
    root?.output?.images?.[0]?.url,
    root?.output?.images?.[0]?.image_url,
    root?.output?.images?.[0]?.image,
    root?.output?.images?.[0]?.base64,
    root?.url,
  ];

  for (const candidate of directCandidates) {
    if (typeof candidate !== 'string') {
      continue;
    }

    const trimmed = candidate.trim();

    if (!trimmed) {
      continue;
    }

    const dataUriMatch = trimmed.match(/^data:image\/[a-zA-Z0-9.+-]+;base64,([A-Za-z0-9+/=]+)/);

    if (dataUriMatch?.[1]) {
      return { base64: dataUriMatch[1] };
    }

    if (/^https?:\/\//i.test(trimmed)) {
      return { url: trimmed };
    }

    if (looksLikeRawBase64(trimmed)) {
      return { base64: trimmed };
    }
  }

  return null;
}

function extractVideoFromCloudflareResponse(payload: any): {
  url?: string;
  base64?: string;
  thumbnailUrl?: string;
  width?: number;
  height?: number;
} | null {
  const root = unwrapCloudflareApiResult(payload);

  const candidate =

    // Real grok-imagine shape: { result: { state, result: { video: "https://..." } } }
    root?.result?.video ??
    root?.video ??
    root?.videos?.[0] ??
    root?.output?.video ??
    root?.output?.videos?.[0] ??
    root?.data?.video ??
    root?.data?.videos?.[0] ??
    root;

  const urlCandidate =
    (typeof candidate === 'string' ? candidate : null) ??
    candidate?.url ??
    candidate?.video_url ??
    (typeof root?.result?.video === 'string' ? root.result.video : null) ??
    root?.url ??
    root?.video_url ??
    (Array.isArray(root?.unsigned_urls) ? root.unsigned_urls[0] : null) ??
    (Array.isArray(root?.signed_urls) ? root.signed_urls[0] : null) ??
    null;

  const base64Candidate =
    candidate?.base64 ?? candidate?.b64_json ?? root?.base64 ?? root?.b64_json ?? root?.video_base64 ?? null;

  const thumbCandidate = candidate?.thumbnail_url ?? root?.thumbnail_url ?? root?.poster_url ?? null;

  let url: string | undefined;
  let base64: string | undefined;

  if (typeof urlCandidate === 'string' && /^https?:\/\//i.test(urlCandidate)) {
    url = urlCandidate;
  }

  if (typeof base64Candidate === 'string') {
    const trimmed = base64Candidate.trim();

    if (trimmed) {
      const dataUriMatch = trimmed.match(/^data:video\/[a-zA-Z0-9.+-]+;base64,([A-Za-z0-9+/=]+)/);
      base64 = dataUriMatch?.[1] ?? (looksLikeRawBase64(trimmed) ? trimmed : undefined);
    }
  }

  if (!url && !base64) {
    return null;
  }

  return {
    url,
    base64,
    thumbnailUrl: typeof thumbCandidate === 'string' ? thumbCandidate : undefined,
    width: Number(candidate?.width ?? root?.width ?? 0) || undefined,
    height: Number(candidate?.height ?? root?.height ?? 0) || undefined,
  };
}

async function downloadOpenRouterVideoArrayBuffer(env: Env, url: string): Promise<ArrayBuffer> {
  const needsAuth = /openrouter\.ai\/api\/v1\/videos\//i.test(url);

  if (!needsAuth) {
    return downloadArrayBuffer(url);
  }

  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${env.OPENROUTER_API_KEY}`,
      ...(env.OPENROUTER_HTTP_REFERER ? { 'HTTP-Referer': env.OPENROUTER_HTTP_REFERER } : {}),
      ...(env.OPENROUTER_APP_TITLE ? { 'X-Title': env.OPENROUTER_APP_TITLE } : {}),
    },
  });

  if (!res.ok) {
    throw new Error(`OpenRouter video download failed (${res.status})`);
  }

  return res.arrayBuffer();
}

/**
 * Generate an image via OpenRouter's Gemini image models (chat/completions with
 * modalities:['image','text']). Returns raw PNG/JPEG bytes or null. This is the
 * one image provider that only needs OPENROUTER_API_KEY (FAL/Cloudflare need their
 * own keys), so it's tried first and is what makes generation work in local dev.
 */
async function generateImageViaOpenRouter(env: Env, prompt: string, model: string): Promise<ArrayBuffer | null> {
  if (!env.OPENROUTER_API_KEY) {
    return null;
  }

  try {
    const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.OPENROUTER_API_KEY}`,
        'Content-Type': 'application/json',
        ...(env.OPENROUTER_HTTP_REFERER ? { 'HTTP-Referer': env.OPENROUTER_HTTP_REFERER } : {}),
        ...(env.OPENROUTER_APP_TITLE ? { 'X-Title': env.OPENROUTER_APP_TITLE } : {}),
      },
      body: JSON.stringify({
        model,
        modalities: ['image', 'text'],
        messages: [{ role: 'user', content: prompt }],
        max_tokens: 1200,
      }),
    });

    if (!res.ok) {
      console.warn(`[OpenRouter] image request failed (${res.status}) model=${model}`);
      return null;
    }

    const data = (await res.json()) as {
      choices?: Array<{ message?: { images?: Array<{ image_url?: { url?: string }; b64_json?: string }> } }>;
    };
    const image = data?.choices?.[0]?.message?.images?.[0];
    const dataUri = image?.image_url?.url;
    const b64 = image?.b64_json;

    if (typeof dataUri === 'string' && dataUri.startsWith('data:')) {
      return toArrayBufferFromDataUri(dataUri);
    }
    if (typeof dataUri === 'string' && /^https?:\/\//i.test(dataUri)) {
      return downloadArrayBuffer(dataUri);
    }
    if (typeof b64 === 'string' && b64.trim()) {
      return toArrayBufferFromDataUri(`data:image/png;base64,${b64}`);
    }

    console.warn(`[OpenRouter] image response had no image payload model=${model}`);
    return null;
  } catch (err) {
    console.error('[OpenRouter] image generation error:', err);
    return null;
  }
}

export async function generateAndStoreImageAsset(params: {
  env: Env;
  projectId: string;
  userId: string;
  planTier: string;
  contextType: 'website' | 'app' | 'mixed';
  asset: VisualIntentAssetPlan;

  /** When provided, update this pre-created pending row instead of inserting a new one. */
  existingAssetId?: string;

  /**
   * When provided, the generated image is composed AROUND this real reference image
   * (image-to-image) instead of being invented from text alone. Used for product
   * posters so the user's ACTUAL product appears in the design, not a lookalike.
   */
  referenceImageUrl?: string | null;

  /**
   * Additional reference images (e.g. supporting product angles). The edit model
   * receives the whole set via `image_urls`; the primary reference leads.
   */
  referenceImageUrls?: string[] | null;
}): Promise<ProjectAssetRow | null> {
  const { env, projectId, userId, planTier, asset, existingAssetId } = params;

  // assemble the ordered, de-duplicated set of real reference images (primary first)
  const referenceImageUrls = [
    params.referenceImageUrl?.trim() || null,
    ...(params.referenceImageUrls ?? []).map((u) => u?.trim() || null),
  ].filter((u): u is string => Boolean(u));
  const uniqueReferenceUrls = [...new Set(referenceImageUrls)];
  const referenceImageUrl = uniqueReferenceUrls[0] ?? null;

  await enforceMediaLimits(env, userId, planTier, 'image');

  const { prompt } = buildImagePrompt(asset);
  const openRouterModel = selectImageModel(asset, planTier);
  const falModel = selectFalImageModel(asset, planTier);
  const cloudflareModel = CLOUDFLARE_XAI_IMAGE_MODEL;
  const falPrompt = buildFalImagePrompt(asset);
  const falSize = aspectRatioToDimensions(asset.aspect_ratio);

  let bytes: ArrayBuffer | null = null;
  let promptUsed = prompt;
  let modelUsed = openRouterModel;
  const tokenUsage = 0;

  /*
   * ── Reference-guided (image-to-image) path ──────────────────────────────────
   * When a real reference image is supplied (e.g. the product photo), use an
   * edit-capable model so the ACTUAL product is incorporated into the design.
   * Text-only providers (flux/Cloudflare xAI) cannot do this, so this path runs
   * first and falls through to the text paths only if it fails.
   */
  if (referenceImageUrl && getFalApiKey(env)) {
    console.log(`[FAL] Reference-guided image: model=${FAL_IMAGE_MODEL_EDIT} project=${projectId}`);

    try {
      const editPayload = await runFalRequest({
        env,
        model: FAL_IMAGE_MODEL_EDIT,
        input: {
          prompt: falPrompt,
          image_urls: uniqueReferenceUrls,
          aspect_ratio: asset.aspect_ratio,
          num_images: 1,
        },
      });

      const extractedEdit = editPayload ? extractFalImageResult(editPayload) : null;

      if (extractedEdit?.base64) {
        bytes = toArrayBufferFromDataUri(`data:image/png;base64,${extractedEdit.base64}`);
        promptUsed = falPrompt;
        modelUsed = FAL_IMAGE_MODEL_EDIT;
      } else if (extractedEdit?.url) {
        bytes = await downloadArrayBuffer(extractedEdit.url);
        promptUsed = falPrompt;
        modelUsed = FAL_IMAGE_MODEL_EDIT;
      }

      if (bytes) {
        console.log(`[FAL] Reference-guided image generated via ${FAL_IMAGE_MODEL_EDIT} project=${projectId}`);
      }
    } catch (err) {
      console.error(`[MediaPipeline] reference-guided image failed for ${projectId}/${asset.id}:`, err);
    }
  }

  // OpenRouter Gemini image model — the only provider that needs just
  // OPENROUTER_API_KEY, so it's tried first (and makes generation work in local dev).
  if (!bytes) {
    const orModel = selectImageModel(asset, planTier);
    const orBytes = await generateImageViaOpenRouter(env, prompt, orModel);
    if (orBytes) {
      bytes = orBytes;
      promptUsed = prompt;
      modelUsed = orModel;
      console.log(`[OpenRouter] Image generated via ${orModel} project=${projectId}`);
    }
  }

  const hasCloudflareImage = !bytes && Boolean(getCloudflareAiAccountId(env) && getCloudflareAiImageToken(env));

  if (hasCloudflareImage) {
    console.log(`[CF-AI] Image request: plan=${planTier} purpose=${asset.purpose} model=${cloudflareModel}`);

    try {
      /*
       * xai/grok-imagine-image-quality valid fields ONLY: prompt, n, aspect_ratio,
       * quality (low|medium|high), response_format, resolution, user, image_url,
       * image_type, images, mask_url. Sending negative_prompt/width/height/
       * image_size/num_images returns HTTP 400.
       */
      const cloudflarePayload = await runCloudflareAiRequest({
        env,
        model: cloudflareModel,
        tokenType: 'image',
        input: {
          prompt: falPrompt,
          n: 1,
          aspect_ratio: asset.aspect_ratio,
          quality: toCloudflareImageQuality(planTier),

          /*
           * Zero Data Retention teams cannot use 'url' (that requires xAI to store
           * the image); 'b64_json' returns the image inline, which works for any team.
           */
          response_format: 'b64_json',
        },
        hasOutput: (payload) => Boolean(extractImageFromCloudflareResponse(payload)),
      });

      const extractedCloudflare = cloudflarePayload ? extractImageFromCloudflareResponse(cloudflarePayload) : null;

      if (extractedCloudflare?.base64) {
        bytes = toArrayBufferFromDataUri(`data:image/png;base64,${extractedCloudflare.base64}`);
        promptUsed = falPrompt;
        modelUsed = cloudflareModel;
      } else if (extractedCloudflare?.url) {
        bytes = await downloadArrayBuffer(extractedCloudflare.url);
        promptUsed = falPrompt;
        modelUsed = cloudflareModel;
      }

      if (bytes) {
        console.log(`[CF-AI] Image generated via model=${cloudflareModel} project=${projectId}`);
      }
    } catch (err) {
      console.error(`[MediaPipeline] Cloudflare image generation failed for ${projectId}/${asset.id}:`, err);
    }
  }

  if (!bytes) {
    console.log(`[FAL] Image request: plan=${planTier} purpose=${asset.purpose} model=${falModel}`);
  }

  if (!bytes && getFalApiKey(env)) {
    try {
      const falPayload = await runFalRequest({
        env,
        model: falModel,
        input: {
          prompt: falPrompt,
          aspect_ratio: asset.aspect_ratio,
          image_size: falSize,
          width: falSize.width,
          height: falSize.height,
          num_inference_steps: planTier === 'pro' || planTier === 'teams' || planTier === 'enterprise' ? 28 : 4,
        },
      });

      const extractedFal = falPayload ? extractFalImageResult(falPayload) : null;

      if (extractedFal?.base64) {
        bytes = toArrayBufferFromDataUri(`data:image/png;base64,${extractedFal.base64}`);
        promptUsed = falPrompt;
        modelUsed = falModel;
      } else if (extractedFal?.url) {
        bytes = await downloadArrayBuffer(extractedFal.url);
        promptUsed = falPrompt;
        modelUsed = falModel;
      }

      if (bytes) {
        console.log(`[FAL] Image generated via fal model=${falModel} project=${projectId}`);
      }
    } catch (err) {
      console.error(`[MediaPipeline] fal image generation failed for ${projectId}/${asset.id}:`, err);
    }
  } else if (!bytes) {
    console.warn('[FAL] Image generation fallback active: FAL_KEY/FALAI_API_KEY missing.');
  }

  if (!bytes) {
    console.warn(`[MediaPipeline] Image generation failed for ${projectId}/${asset.id}: all providers exhausted.`);
    return null;
  }

  const assetId = existingAssetId ?? newId('ast');
  const storageKey = `projects/${projectId}/generated/${assetId}.png`;
  const thumbKey = `projects/${projectId}/generated/thumb-${assetId}.png`;

  await Promise.all([
    env.R2.put(storageKey, bytes, { httpMetadata: { contentType: 'image/png' } }),
    env.R2.put(thumbKey, bytes, { httpMetadata: { contentType: 'image/png' } }),
  ]);

  const verified = await verifyR2Upload(env, storageKey);

  if (!verified) {
    await createOrUpdateAssetRecord(env, {
      id: assetId,
      projectId,
      userId,
      source: 'ai_generated',
      assetType: 'image',
      purpose: asset.purpose,
      filename: `${assetId}.png`,
      originalName: `${asset.id}.png`,
      extension: 'png',
      fileSizeBytes: bytes.byteLength,
      mimeType: 'image/png',
      url: '',
      thumbnailUrl: null,
      storageKey,
      thumbnailKey: thumbKey,
      promptUsed,
      modelUsed,
      width: asset.dimensions.width,
      height: asset.dimensions.height,
      saveStatus: 'save_failed',
    });
    return null;
  }

  const saved = await createOrUpdateAssetRecord(env, {
    id: assetId,
    projectId,
    userId,
    source: 'ai_generated',
    assetType: 'image',
    purpose: asset.purpose,
    filename: `${assetId}.png`,
    originalName: `${asset.id}.png`,
    extension: 'png',
    fileSizeBytes: bytes.byteLength,
    mimeType: 'image/png',
    url: buildAssetPublicUrl(env, assetId),
    thumbnailUrl: buildAssetPublicUrl(env, assetId, 'thumb'),
    storageKey,
    thumbnailKey: thumbKey,
    promptUsed,
    modelUsed,
    width: asset.dimensions.width,
    height: asset.dimensions.height,
    saveStatus: 'saved',
  });

  await recordAssetUsage(env, {
    userId,
    projectId,
    assetType: 'image',
    source: 'ai_generated',
    modelUsed,
    costTokens: tokenUsage,
    costCredits: 0,
  });

  console.log(`[R2] Image stored for project ${projectId}: ${saved.url}`);

  return saved;
}

/**
 * Remove the background from a product image and store the result as a SAVED
 * transparent PNG project asset, returning its public URL. Used by the Marketing
 * Org asset-prep pipeline so a real product can be composited onto a designed
 * background cleanly. Returns null when FAL is unavailable or the call fails — the
 * caller falls back to the original image (never blocks on background removal).
 */
export async function removeImageBackground(params: {
  env: Env;
  projectId: string;
  userId: string;
  imageUrl: string;
  purpose?: string;
}): Promise<{ assetId: string; url: string } | null> {
  const { env, projectId, userId, imageUrl, purpose = 'marketing_clean_source' } = params;

  if (!getFalApiKey(env) || !/^https?:\/\//i.test(imageUrl)) {
    return null;
  }

  let bytes: ArrayBuffer | null = null;

  try {
    const payload = await runFalRequest({
      env,
      model: FAL_BG_REMOVAL_MODEL,
      input: { image_url: imageUrl },
    });
    const extracted = payload ? extractFalImageResult(payload) : null;

    if (extracted?.base64) {
      bytes = toArrayBufferFromDataUri(`data:image/png;base64,${extracted.base64}`);
    } else if (extracted?.url) {
      bytes = await downloadArrayBuffer(extracted.url);
    }
  } catch (err) {
    console.error(`[Marketing] background removal failed for ${projectId}:`, err);

    return null;
  }

  if (!bytes || !bytes.byteLength) {
    return null;
  }

  const assetId = newId('ast');
  const storageKey = `projects/${projectId}/marketing/clean/${assetId}.png`;
  await env.R2.put(storageKey, bytes, { httpMetadata: { contentType: 'image/png' } });

  const verified = await verifyR2Upload(env, storageKey);

  if (!verified) {
    return null;
  }

  await createOrUpdateAssetRecord(env, {
    id: assetId,
    projectId,
    userId,
    source: 'ai_generated',
    assetType: 'image',
    purpose,
    filename: `${assetId}.png`,
    originalName: 'clean-product.png',
    extension: 'png',
    fileSizeBytes: bytes.byteLength,
    mimeType: 'image/png',
    url: buildAssetPublicUrl(env, assetId),
    storageKey,
    modelUsed: FAL_BG_REMOVAL_MODEL,
    saveStatus: 'saved',
  });

  return { assetId, url: buildAssetPublicUrl(env, assetId) };
}

/**
 * Generate a short AI video clip via FAL's cheapest model (wan/v2.2, ~$0.02) for
 * the hero scene of a marketing video. The clip is 4s max. Returns the saved asset
 * id + public URL, or null when FAL is unavailable. The caller composites this
 * clip into the Remotion video as an OffthreadVideo element for the hero scene.
 */
export async function generateHeroVideoClip(params: {
  env: Env;
  projectId: string;
  userId: string;
  prompt: string;
  aspectRatio?: string;
}): Promise<{ assetId: string; url: string } | null> {
  const { env, projectId, userId, prompt, aspectRatio = '9:16' } = params;

  if (!getFalApiKey(env)) {
    return null;
  }

  try {
    const payload = await runFalRequest({
      env,
      model: FAL_VIDEO_MODEL_FREE,
      input: {
        prompt: prompt.slice(0, 500),
        duration: '4s',
        aspect_ratio: aspectRatio,
        resolution: '720p',
      },
      timeoutMs: 180_000,
    });

    const extracted = payload ? extractVideoFromCloudflareResponse(payload) : null;
    let bytes: ArrayBuffer | null = null;

    if (extracted?.base64) {
      bytes = toArrayBufferFromDataUri(`data:video/mp4;base64,${extracted.base64}`);
    } else if (extracted?.url) {
      bytes = await downloadArrayBuffer(extracted.url);
    }

    if (!bytes || bytes.byteLength < 1000) {
      return null;
    }

    const assetId = newId('ast');
    const storageKey = `projects/${projectId}/marketing/clips/${assetId}.mp4`;
    await env.R2.put(storageKey, bytes, { httpMetadata: { contentType: 'video/mp4' } });

    await createOrUpdateAssetRecord(env, {
      id: assetId,
      projectId,
      userId,
      source: 'ai_generated',
      assetType: 'video',
      purpose: 'marketing_hero_clip',
      filename: `${assetId}.mp4`,
      mimeType: 'video/mp4',
      fileSizeBytes: bytes.byteLength,
      url: buildAssetPublicUrl(env, assetId),
      storageKey,
      promptUsed: prompt,
      modelUsed: FAL_VIDEO_MODEL_FREE,
      saveStatus: 'saved',
    });

    return { assetId, url: buildAssetPublicUrl(env, assetId) };
  } catch (err) {
    console.error('[Marketing] hero clip generation failed:', err);

    return null;
  }
}

/**
 * Generate a marketing poster using Pruna P-Image-Edit via Cloudflare AI Gateway.
 * Takes a real product image URL + a text prompt and composites them into a designed
 * poster. Returns the raw image bytes, or null if the model is unavailable.
 */
export async function generatePosterWithPrunaEdit(params: {
  env: Env;
  productImageUrl: string;
  prompt: string;
  aspectRatio?: string;
}): Promise<ArrayBuffer | null> {
  const { env, productImageUrl, prompt, aspectRatio = '1:1' } = params;

  try {
    const payload = await runCloudflareAiRequest({
      env,
      model: CLOUDFLARE_PRUNA_IMAGE_EDIT,
      input: {
        images: [productImageUrl],
        prompt,
        aspect_ratio: aspectRatio,
        turbo: true,
      },
      tokenType: 'image',
      timeoutMs: 60_000,
    });

    if (!payload) {
      return null;
    }

    // the model returns an image directly (binary) or a JSON with a base64/url
    const result = unwrapCloudflareApiResult(payload);
    const imageField = result?.image ?? result?.images?.[0] ?? result;

    if (imageField instanceof ArrayBuffer) {
      return imageField;
    }

    if (typeof imageField === 'string') {
      if (imageField.startsWith('data:')) {
        return toArrayBufferFromDataUri(imageField);
      }

      if (/^https?:\/\//.test(imageField)) {
        return downloadArrayBuffer(imageField);
      }

      // might be raw base64
      try {
        return toArrayBufferFromDataUri(`data:image/jpeg;base64,${imageField}`);
      } catch {
        return null;
      }
    }

    if (imageField?.url && typeof imageField.url === 'string') {
      return downloadArrayBuffer(imageField.url);
    }

    if (imageField?.base64 || imageField?.b64_json) {
      const b64 = imageField.base64 ?? imageField.b64_json;

      return toArrayBufferFromDataUri(`data:image/jpeg;base64,${b64}`);
    }

    return null;
  } catch (err) {
    console.error('[Pruna] p-image-edit failed:', err);

    return null;
  }
}

function selectVideoModel(
  asset: VisualIntentAssetPlan,
  contextType: 'website' | 'app' | 'mixed',
  planTier: string,
): {
  model: string;
  params: { aspect_ratio: string; resolution: string; duration: number; prompt_suffix?: string };
} {
  if (planTier === 'demo' || planTier === 'free') {
    return {
      model: 'google/veo-3.1-lite',
      params: {
        aspect_ratio: contextType === 'app' ? '9:16' : '16:9',
        resolution: '720p',
        duration: 4,
      },
    };
  }

  if (
    contextType === 'website' &&
    (asset.purpose === 'hero_banner' || asset.purpose === 'background' || asset.purpose === 'decoration')
  ) {
    return {
      model: 'google/veo-3.1-fast',
      params: {
        aspect_ratio: '16:9',
        resolution: '1080p',
        duration: 8,
        prompt_suffix:
          'seamless loop, slow cinematic movement, ambient motion, no text, no fast cuts, atmospheric, professional grade',
      },
    };
  }

  if (contextType === 'website' && (asset.purpose === 'demo_video' || asset.purpose === 'explainer_video')) {
    return {
      model: 'bytedance/seedance-2.0',
      params: {
        aspect_ratio: '16:9',
        resolution: '1080p',
        duration: 10,
        prompt_suffix: 'professional, cinematic, clear subject, no text overlays, steady camera',
      },
    };
  }

  if (contextType === 'app' && asset.aspect_ratio === '9:16') {
    return {
      model: 'kwaivgi/kling-v3.0-pro',
      params: {
        aspect_ratio: '9:16',
        resolution: '1080p',
        duration: 5,
        prompt_suffix: 'mobile-optimized, portrait orientation, dynamic, engaging',
      },
    };
  }

  if (contextType === 'app' && asset.aspect_ratio === '1:1') {
    return {
      model: 'kwaivgi/kling-v3.0-std',
      params: {
        aspect_ratio: '1:1',
        resolution: '720p',
        duration: 5,
      },
    };
  }

  if (asset.style === 'cinematic' || asset.purpose === 'avatar') {
    return {
      model: 'minimax/hailuo-2.3',
      params: {
        aspect_ratio: asset.aspect_ratio,
        resolution: '1080p',
        duration: 6,
      },
    };
  }

  return {
    model: 'google/veo-3.1-fast',
    params: {
      aspect_ratio: contextType === 'app' ? asset.aspect_ratio : '16:9',
      resolution: '1080p',
      duration: 6,
    },
  };
}

export async function createPendingGeneratedVideoAsset(params: {
  env: Env;
  projectId: string;
  userId: string;
  planTier: string;
  contextType: 'website' | 'app' | 'mixed';
  asset: VisualIntentAssetPlan;

  /** When provided, update this pre-created pending row instead of inserting a new one. */
  existingAssetId?: string;
}): Promise<ProjectAssetRow | null> {
  const { env, projectId, userId, planTier, contextType, asset, existingAssetId } = params;
  await enforceMediaLimits(env, userId, planTier, 'video');

  const falPicked = selectFalVideoModel({ asset, contextType, planTier });
  const falPrompt = `${asset.description}${falPicked.options.prompt_suffix ? `, ${falPicked.options.prompt_suffix}` : ''}`;
  const durationSecondsHint = Number(falPicked.options.duration.replace(/[^0-9.]/g, '')) || null;

  const persistGeneratedVideo = async (params: {
    video: {
      bytes?: ArrayBuffer;
      base64?: string;
      url?: string;
      thumbnailUrl?: string;
      width?: number;
      height?: number;
    };
    promptUsed: string;
    modelUsed: string;
    durationSeconds: number | null;
  }): Promise<ProjectAssetRow | null> => {
    const { video, promptUsed, modelUsed, durationSeconds } = params;

    if (!video.base64 && !video.url && !video.bytes) {
      return null;
    }

    const assetId = existingAssetId ?? newId('ast');
    const storageKey = `projects/${projectId}/generated/${assetId}.mp4`;

    const videoBytes = video.bytes
      ? video.bytes
      : video.base64
        ? toArrayBufferFromDataUri(`data:video/mp4;base64,${video.base64}`)
        : await downloadArrayBuffer(video.url!);

    let thumbBytes: ArrayBuffer = gradientFallbackBuffer();
    let thumbMimeType = 'image/svg+xml';

    if (video.thumbnailUrl) {
      try {
        const thumbRes = await fetch(video.thumbnailUrl);

        if (thumbRes.ok) {
          thumbBytes = await thumbRes.arrayBuffer();
          thumbMimeType = thumbRes.headers.get('content-type') ?? 'image/jpeg';
        }
      } catch {
        // keep gradient fallback thumbnail
      }
    }

    const thumbExt = inferExtensionFromMime(thumbMimeType, thumbMimeType.includes('svg') ? 'svg' : 'jpg');
    const thumbKey = `projects/${projectId}/generated/thumb-${assetId}.${thumbExt}`;

    await Promise.all([
      env.R2.put(storageKey, videoBytes, { httpMetadata: { contentType: 'video/mp4' } }),
      env.R2.put(thumbKey, thumbBytes, { httpMetadata: { contentType: thumbMimeType } }),
    ]);

    const verified = await verifyR2Upload(env, storageKey);

    if (!verified) {
      await createOrUpdateAssetRecord(env, {
        id: assetId,
        projectId,
        userId,
        source: 'ai_generated',
        assetType: 'video',
        purpose: asset.purpose,
        filename: `${assetId}.mp4`,
        originalName: `${asset.id}.mp4`,
        extension: 'mp4',
        fileSizeBytes: videoBytes.byteLength,
        mimeType: 'video/mp4',
        url: '',
        thumbnailUrl: null,
        storageKey,
        thumbnailKey: thumbKey,
        promptUsed,
        modelUsed,
        width: video.width ?? asset.dimensions.width,
        height: video.height ?? asset.dimensions.height,
        durationSeconds,
        saveStatus: 'save_failed',
      });
      return null;
    }

    const saved = await createOrUpdateAssetRecord(env, {
      id: assetId,
      projectId,
      userId,
      source: 'ai_generated',
      assetType: 'video',
      purpose: asset.purpose,
      filename: `${assetId}.mp4`,
      originalName: `${asset.id}.mp4`,
      extension: 'mp4',
      fileSizeBytes: videoBytes.byteLength,
      mimeType: 'video/mp4',
      url: buildAssetPublicUrl(env, assetId),
      thumbnailUrl: buildAssetPublicUrl(env, assetId, 'thumb'),
      storageKey,
      thumbnailKey: thumbKey,
      promptUsed,
      modelUsed,
      width: video.width ?? asset.dimensions.width,
      height: video.height ?? asset.dimensions.height,
      durationSeconds,
      saveStatus: 'saved',
    });

    await recordAssetUsage(env, {
      userId,
      projectId,
      assetType: 'video',
      source: 'ai_generated',
      modelUsed,
      costTokens: 0,
      costCredits: 0,
    });

    console.log(`[R2] Video stored for project ${projectId}: ${saved.url}`);

    return saved;
  };

  const hasCloudflareVideo = Boolean(getCloudflareAiAccountId(env) && getCloudflareAiVideoToken(env));

  if (hasCloudflareVideo) {
    const cloudflarePrompt = falPrompt;
    console.log(`[CF-AI] Video request: plan=${planTier} purpose=${asset.purpose} model=${CLOUDFLARE_XAI_VIDEO_MODEL}`);

    try {
      /*
       * grok-imagine-video on a Zero Data Retention team will NOT store the result;
       * it requires output.upload_url to PUT the mp4 to. Mint a signed sink URL into
       * our own R2 and let the model upload there; we then read it back. Non-ZDR
       * teams also accept this (they just upload to the same place), so it's safe
       * for everyone. When no sink can be built (no app URL/secret), we still try
       * the legacy inline path and fall back to fal.ai.
       */
      const sink = await buildSinkUploadUrl(env, projectId, 'video').catch(() => null);

      /*
       * xai/grok-imagine-video valid fields ONLY: _operation, prompt, duration,
       * aspect_ratio, resolution, size, image.url, video.url, reference_images,
       * output.upload_url, user. "format" is invalid and resolution must be
       * "480p" or "720p" (never "1080p") — both return HTTP 400 otherwise.
       */
      const videoInput: Record<string, unknown> = {
        prompt: cloudflarePrompt,
        duration: clampVideoDuration(durationSecondsHint ?? 5),
        aspect_ratio: falPicked.options.aspect_ratio,
        resolution: toCloudflareVideoResolution(falPicked.options.resolution),
      };

      if (sink) {
        videoInput.output = { upload_url: sink.uploadUrl };
      }

      const cloudflarePayload = await runCloudflareAiRequest({
        env,
        model: CLOUDFLARE_XAI_VIDEO_MODEL,
        tokenType: 'video',
        input: videoInput,
        timeoutMs: 240_000,

        /*
         * When uploading to our sink, the response carries no inline video, so don't
         * short-circuit on it — let the job run to completion, then read R2.
         */
        hasOutput: sink ? undefined : (payload) => Boolean(extractVideoFromCloudflareResponse(payload)),
      });

      /*
       * Preferred path: the model uploaded the mp4 to our signed sink. Read it back
       * (it may land a moment after the job reports done), then clean up the sink.
       */
      if (sink) {
        /*
         * Allow a generous window — the async video job can upload to the sink a
         * while after the /run response returns. 40 × 3s = 120s.
         */
        const sinkBytes = await readR2WithRetry(env, sink.sinkKey, 40, 3_000);

        console.log(
          `[CF-AI] Video sink readback project=${projectId} key=${sink.sinkKey} bytes=${sinkBytes?.byteLength ?? 0}`,
        );

        if (sinkBytes && sinkBytes.byteLength > 0) {
          const saved = await persistGeneratedVideo({
            video: { bytes: sinkBytes },
            promptUsed: cloudflarePrompt,
            modelUsed: CLOUDFLARE_XAI_VIDEO_MODEL,
            durationSeconds: durationSecondsHint,
          });

          await env.R2.delete(sink.sinkKey).catch(() => undefined);

          if (saved) {
            console.log(`[CF-AI] Video generated via sink model=${CLOUDFLARE_XAI_VIDEO_MODEL} project=${projectId}`);
            return saved;
          }
        } else {
          await env.R2.delete(sink.sinkKey).catch(() => undefined);
        }
      }

      // Fallback: some responses still return an inline/base64 video URL.
      const cloudflareVideo = cloudflarePayload ? extractVideoFromCloudflareResponse(cloudflarePayload) : null;

      if (cloudflareVideo?.base64 || cloudflareVideo?.url) {
        const saved = await persistGeneratedVideo({
          video: cloudflareVideo,
          promptUsed: cloudflarePrompt,
          modelUsed: CLOUDFLARE_XAI_VIDEO_MODEL,
          durationSeconds: durationSecondsHint,
        });

        if (saved) {
          console.log(`[CF-AI] Video generated via model=${CLOUDFLARE_XAI_VIDEO_MODEL} project=${projectId}`);
          return saved;
        }
      }
    } catch (err) {
      console.error(`[MediaPipeline] Cloudflare video generation failed for ${projectId}/${asset.id}:`, err);
    }
  }

  console.log(`[FAL] Video request: plan=${planTier} purpose=${asset.purpose} model=${falPicked.model}`);

  if (getFalApiKey(env)) {
    try {
      const falPayload = await runFalRequest({
        env,
        model: falPicked.model,
        input: {
          prompt: falPrompt,
          duration: falPicked.options.duration,
          aspect_ratio: falPicked.options.aspect_ratio,
          resolution: falPicked.options.resolution,
        },
        timeoutMs: 180_000,
      });

      const falVideo = falPayload ? extractFalVideoResult(falPayload) : null;

      if (falVideo?.base64 || falVideo?.url) {
        const saved = await persistGeneratedVideo({
          video: falVideo,
          promptUsed: falPrompt,
          modelUsed: falPicked.model,
          durationSeconds: durationSecondsHint,
        });

        if (saved) {
          console.log(`[FAL] Video generated via fal model=${falPicked.model} project=${projectId}`);
          return saved;
        }
      }
    } catch (err) {
      console.error(`[MediaPipeline] fal video generation failed for ${projectId}/${asset.id}:`, err);
    }
  } else {
    console.warn('[FAL] Video generation fallback active: FAL_KEY/FALAI_API_KEY missing.');
  }

  console.error(
    `[media] Video generation failed for project=${projectId} asset=${asset.id}: all providers exhausted. User will see no video in this slot.`,
  );

  return null;
}

/*
 * ===========================================================================
 * AUDIO INTELLIGENCE SYSTEM — minimax/music-2.6 via Cloudflare AI Gateway
 * ===========================================================================
 *
 * minimax/music-2.6 blocks synchronously for 90-101s, which exceeds the Pages
 * Functions waitUntil budget (~30s). Generation is therefore offloaded to the
 * collab worker's AudioJobRoom Durable Object (see enqueueAudioJob below); this
 * module only PLANS the audio and assembles the model input.
 */

/**
 * Builds the model input for minimax/music-2.6 using ONLY the fields the model
 * accepts. Passing any other field is the single most common cause of a failed
 * audio generation, so this is the one place allowed to assemble that object.
 *
 * Allowed: prompt (<=2000), lyrics_optimizer, is_instrumental (required),
 * lyrics (<=3500), format ("mp3"|"wav"), bitrate, sample_rate.
 */
function buildAudioModelInput(track: AudioTrackPlan): Record<string, unknown> {
  const prompt = String(track.prompt ?? '').slice(0, AUDIO_PROMPT_MAX);
  const isInstrumental = track.is_instrumental !== false;

  const input: Record<string, unknown> = {
    prompt,
    is_instrumental: isInstrumental,
    lyrics_optimizer: Boolean(track.lyrics_optimizer),
    format: track.format === 'wav' ? 'wav' : 'mp3',
    bitrate: (AUDIO_VALID_BITRATES as readonly number[]).includes(track.bitrate) ? track.bitrate : 128000,
    sample_rate: (AUDIO_VALID_SAMPLE_RATES as readonly number[]).includes(track.sample_rate)
      ? track.sample_rate
      : 44100,
  };

  // Only include lyrics for vocal tracks that actually supply them.
  if (!isInstrumental && typeof track.lyrics === 'string' && track.lyrics.trim()) {
    input.lyrics = track.lyrics.trim().slice(0, AUDIO_LYRICS_MAX);
  }

  return input;
}

/**
 * Inserts a lightweight pending audio row (mirrors createPendingPlannedAssetRow)
 * so the track shows up in the asset manifest and Media Panel immediately while
 * the bytes are generated in the background.
 */
async function createPendingAudioRow(params: {
  env: Env;
  projectId: string;
  userId: string;
  track: AudioTrackPlan;
}): Promise<ProjectAssetRow> {
  const { env, projectId, userId, track } = params;
  const assetId = newId('ast');
  const format = track.format === 'wav' ? 'wav' : 'mp3';
  const mimeType = format === 'wav' ? 'audio/wav' : 'audio/mpeg';
  const durationSeconds =
    typeof track.duration_hint === 'number' && track.duration_hint > 0 ? track.duration_hint : null;

  // Deterministic key — the collab-worker DO writes the generated bytes here.
  const storageKey = `projects/${projectId}/audio/${assetId}.${format}`;
  const timingNote =
    typeof track.start_time_seconds === 'number' && typeof track.end_time_seconds === 'number'
      ? `${track.placement || 'audio'} [${track.start_time_seconds}s-${track.end_time_seconds}s]`
      : track.placement || null;

  return createOrUpdateAssetRecord(env, {
    id: assetId,
    projectId,
    userId,
    source: 'ai_generated',
    assetType: 'audio',
    purpose: track.type,
    assignedInstruction: timingNote,
    filename: `${assetId}.${format}`,
    originalName: `${track.id}.${format}`,
    extension: format,
    mimeType,
    url: buildAssetPublicUrl(env, assetId),
    thumbnailUrl: null,
    storageKey,
    thumbnailKey: null,
    promptUsed: track.prompt,
    modelUsed: CLOUDFLARE_AUDIO_MODEL,
    durationSeconds,
    audioDurationSeconds: durationSeconds,
    audioFormat: format,
    audioIsInstrumental: track.is_instrumental,
    hasAudio: true,
    slotId: track.id,
    saveStatus: 'pending',
  });
}

/**
 * Enqueues an audio generation job on the collab worker's AudioJobRoom Durable
 * Object (via the COLLAB service binding).
 *
 * The DO generates audio with minimax/music-2.6.
 *
 * Returns true if the job was accepted by the collab worker.
 */
export async function enqueueAudioJob(params: {
  env: Env;
  projectId: string;
  userId: string;
  asset: ProjectAssetRow;
  track: AudioTrackPlan;
}): Promise<boolean> {
  const { env, projectId, userId, asset, track } = params;

  const collab = (env as any).COLLAB as
    | { fetch: (input: RequestInfo, init?: RequestInit) => Promise<Response> }
    | undefined;

  if (!collab?.fetch) {
    console.warn('[AudioJob] COLLAB service binding unavailable — cannot enqueue audio job.');
    return false;
  }

  const format = asset.audio_format === 'wav' ? 'wav' : 'mp3';
  const job = {
    projectId,
    userId,
    assetId: asset.id,
    storageKey: asset.storage_key,
    mimeType: asset.mime_type ?? (format === 'wav' ? 'audio/wav' : 'audio/mpeg'),
    durationSeconds: asset.audio_duration_seconds ?? null,
    trackType: track.type,

    // music-model-safe input (also useful as a fallback context for TTS jobs).
    input: buildAudioModelInput(track),
  };

  try {
    const res = await collab.fetch(
      `https://collab.internal/audio-job/${encodeURIComponent(projectId)}/${encodeURIComponent(asset.id)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(job),
      },
    );

    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      console.error(`[AudioJob] enqueue failed (${res.status}) for ${asset.id}: ${detail.slice(0, 200)}`);

      return false;
    }

    console.log(`[AudioJob] enqueued ${asset.id} on collab worker project=${projectId}`);

    return true;
  } catch (err) {
    console.error(`[AudioJob] enqueue error for ${asset.id}:`, err);
    return false;
  }
}

/**
 * Generate a marketing background-music track: creates a pending audio asset and
 * enqueues it on the durable AudioJobRoom (minimax). Returns the asset id, or null
 * when the collab binding is unavailable. The track is reusable across a project's
 * videos (cache by purpose='marketing_music').
 */
export async function enqueueMarketingMusic(params: {
  env: Env;
  projectId: string;
  userId: string;
  prompt: string;
}): Promise<string | null> {
  const { env, projectId, userId, prompt } = params;

  const track: AudioTrackPlan = {
    id: `mktmusic_${newId('trk')}`,
    type: 'background_music',
    purpose: 'marketing_music',
    prompt: prompt.slice(0, 600),
    is_instrumental: true,
    lyrics_optimizer: false,
    lyrics: null,
    duration_hint: null,
    placement: 'background',
    mute_source_video: true,
    format: 'mp3',
    bitrate: 128000,
    sample_rate: 44100,
  };

  const asset = await createPendingAudioRow({ env, projectId, userId, track });

  // mark with the stable marketing purpose so videos can find/reuse the track
  await execute(env.DB, `UPDATE project_assets SET purpose = 'marketing_music' WHERE id = ?`, asset.id).catch(
    () => undefined,
  );

  const ok = await enqueueAudioJob({ env, projectId, userId, asset, track });

  if (!ok) {
    await execute(env.DB, `UPDATE project_assets SET save_status = 'save_failed' WHERE id = ?`, asset.id).catch(
      () => undefined,
    );

    return null;
  }

  return asset.id;
}

// ===========================================================================
// VOICEOVER NARRATION (TTS) — @cf/myshell-ai/melotts via Workers AI
// ===========================================================================
//
// Synchronised voiceover is built from PER-SCENE narration clips: each scene's
// spoken line becomes its own short MP3, and the Remotion composition sizes each
// scene to its clip's measured duration (see the manifest SYNC block + the
// ANIMATION/VIDEO build contract). melotts is a fast first-party Workers AI model
// (~seconds per line), so — unlike the 90s minimax music model — clips are
// synthesised inline in the pipeline's background tasks with no Durable Object.

const TTS_MODEL = '@cf/myshell-ai/melotts';
const TTS_LANGS = new Set(['en', 'es', 'fr', 'zh', 'jp', 'kr']);
const NARRATION_WORDS_PER_SECOND = 2.6; // ~156 wpm — a natural explainer pace
const MAX_NARRATION_SCENES = 12;
const NARRATION_LINE_MAX = 400;

export interface NarrationScenePlan {
  text: string;
}

export interface NarrationPlan {
  lang: string;
  scenes: NarrationScenePlan[];
}

function normalizeNarrationLang(lang: unknown): string {
  const l = String(lang ?? 'en').toLowerCase().slice(0, 2);
  return TTS_LANGS.has(l) ? l : 'en';
}

/** Clamp the planner's narration object to the exact shape we synthesise from. */
function normalizeNarrationPlan(raw: any): NarrationPlan | null {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.scenes)) {
    return null;
  }

  const scenes = raw.scenes
    .map((s: any) => ({
      text: String(s?.text ?? (typeof s === 'string' ? s : '')).trim().slice(0, NARRATION_LINE_MAX),
    }))
    .filter((s: NarrationScenePlan) => s.text.length > 0)
    .slice(0, MAX_NARRATION_SCENES);

  return scenes.length > 0 ? { lang: normalizeNarrationLang(raw.lang), scenes } : null;
}

/** Rough spoken-duration estimate (seconds) from a line's word count. */
function estimateNarrationSeconds(text: string): number {
  const words = (text.trim().match(/\S+/g) || []).length;
  return Math.max(1.2, Math.round((words / NARRATION_WORDS_PER_SECOND) * 10) / 10);
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);

  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }

  return bytes;
}

/**
 * Synthesise one narration line to MP3 bytes via melotts (first-party Workers AI
 * REST run endpoint, same shape as the Whisper transcription call). Returns null
 * on any failure so a single bad line never aborts the whole narration.
 */
async function synthesizeSpeechClip(env: Env, text: string, lang: string): Promise<Uint8Array | null> {
  const accountId = getCloudflareAiAccountId(env);
  const token = getCloudflareAiImageToken(env);

  if (!accountId || !token) {
    console.warn('[TTS] Cloudflare AI account/token not configured — skipping voiceover.');
    return null;
  }

  const runUrl = `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${TTS_MODEL}`;

  try {
    const res = await fetch(runUrl, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: text.slice(0, 1200), lang }),
    });

    const payload = await res
      .json<{ success?: boolean; result?: { audio?: string }; errors?: Array<{ message?: string }> }>()
      .catch(() => null);

    if (!res.ok || !payload || payload.success === false || !payload.result?.audio) {
      const detail = payload?.errors?.[0]?.message ?? `status ${res.status}`;
      console.warn(`[TTS] melotts failed: ${detail}`);
      return null;
    }

    // melotts returns a base64-encoded MP3 in result.audio.
    return base64ToBytes(payload.result.audio);
  } catch (err) {
    console.warn('[TTS] melotts request error:', err);
    return null;
  }
}

/**
 * Create ordered PENDING per-scene voiceover rows (one 'voiceover' audio asset
 * per narration line: slots vo_scene_1, vo_scene_2 …). Each row carries its
 * script (assigned_instruction) and an estimated duration so it appears in the
 * manifest immediately; bytes are filled later by fulfillVoiceoverScenes. Mirrors
 * the pending-then-fulfill pattern used for images and music.
 */
export async function createPendingVoiceoverScenes(params: {
  env: Env;
  projectId: string;
  userId: string;
  narration: NarrationPlan;
}): Promise<{ rows: ProjectAssetRow[]; lang: string }> {
  const { env, projectId, userId, narration } = params;
  const lang = normalizeNarrationLang(narration.lang);
  const scenes = narration.scenes.slice(0, MAX_NARRATION_SCENES).filter((s) => s.text.trim().length > 0);
  const rows: ProjectAssetRow[] = [];

  for (let index = 0; index < scenes.length; index++) {
    const text = scenes[index].text.trim().slice(0, NARRATION_LINE_MAX);
    const assetId = newId('ast');
    const storageKey = `projects/${projectId}/audio/${assetId}.mp3`;
    const durationSeconds = estimateNarrationSeconds(text);

    try {
      const row = await createOrUpdateAssetRecord(env, {
        id: assetId,
        projectId,
        userId,
        source: 'ai_generated',
        assetType: 'audio',
        purpose: 'voiceover',
        assignedRole: `voiceover_scene_${index + 1}`,
        assignedInstruction: text,
        filename: `${assetId}.mp3`,
        originalName: `voiceover_scene_${index + 1}.mp3`,
        extension: 'mp3',
        mimeType: 'audio/mpeg',
        url: buildAssetPublicUrl(env, assetId),
        thumbnailUrl: null,
        storageKey,
        thumbnailKey: null,
        promptUsed: text,
        modelUsed: TTS_MODEL,
        durationSeconds,
        audioDurationSeconds: durationSeconds,
        audioFormat: 'mp3',
        audioIsInstrumental: false,
        hasAudio: true,
        slotId: `vo_scene_${index + 1}`,
        saveStatus: 'pending',
      });
      rows.push(row);
    } catch (err) {
      console.error('[TTS] pending voiceover row failed:', err);
    }
  }

  return { rows, lang };
}

/**
 * Fill pending voiceover rows: synthesise each line, store the MP3 at the row's
 * deterministic storage key, and flip save_status. Runs in the pipeline's
 * background tasks (melotts is fast enough to do all scenes in parallel).
 */
export async function fulfillVoiceoverScenes(env: Env, assets: ProjectAssetRow[], lang: string): Promise<void> {
  await Promise.all(
    assets.map(async (asset) => {
      const text = (asset.assigned_instruction || asset.prompt_used || '').trim();

      const fail = () =>
        execute(env.DB, `UPDATE project_assets SET save_status = 'save_failed' WHERE id = ?`, asset.id).catch(
          () => undefined,
        );

      if (!text) {
        await fail();
        return;
      }

      const bytes = await synthesizeSpeechClip(env, text, lang);

      if (!bytes) {
        await fail();
        return;
      }

      try {
        await env.R2.put(asset.storage_key, bytes, { httpMetadata: { contentType: 'audio/mpeg' } });
        await execute(
          env.DB,
          `UPDATE project_assets SET save_status = 'saved', updated_at = datetime('now') WHERE id = ?`,
          asset.id,
        );

        const latest = await getAssetById(env, asset.id);
        if (latest) {
          emitProjectMediaEvent(asset.project_id, { event: 'asset_updated', asset: latest });
        }
      } catch (err) {
        console.error(`[TTS] fulfill failed for ${asset.id}:`, err);
        await fail();
      }
    }),
  );
}

function extractVideoCompletionFromOpenRouter(payload: any): {
  status: string;
  url?: string;
  base64?: string;
  error?: string;
} {
  const status = String(payload?.status ?? payload?.data?.status ?? payload?.state ?? 'pending').toLowerCase();

  const outUrl =
    payload?.url ??
    payload?.video_url ??
    payload?.data?.url ??
    payload?.data?.video_url ??
    payload?.result?.url ??
    payload?.output?.url ??
    null;

  const outB64 =
    payload?.b64_json ?? payload?.video_base64 ?? payload?.data?.b64_json ?? payload?.data?.video_base64 ?? null;

  const listUrlCandidate =
    (Array.isArray(payload?.unsigned_urls) ? payload.unsigned_urls[0] : null) ??
    (Array.isArray(payload?.signed_urls) ? payload.signed_urls[0] : null) ??
    (Array.isArray(payload?.data?.unsigned_urls) ? payload.data.unsigned_urls[0] : null) ??
    (Array.isArray(payload?.data?.signed_urls) ? payload.data.signed_urls[0] : null) ??
    null;

  return {
    status,
    url: typeof outUrl === 'string' ? outUrl : typeof listUrlCandidate === 'string' ? listUrlCandidate : undefined,
    base64: typeof outB64 === 'string' ? outB64 : undefined,
    error:
      typeof payload?.error?.message === 'string'
        ? payload.error.message
        : typeof payload?.error === 'string'
          ? payload.error
          : undefined,
  };
}

export async function processPendingVideoJobs(env: Env, projectId: string): Promise<void> {
  if (!env.OPENROUTER_API_KEY) {
    return;
  }

  const jobs = await queryMany<{
    id: string;
    asset_id: string;
    job_id: string;
    user_id: string;
    created_at: string;
    prompt_used: string | null;
  }>(
    env.DB,
    `SELECT j.id, j.asset_id, j.job_id, j.user_id, j.created_at, a.prompt_used
     FROM asset_generation_jobs j
     JOIN project_assets a ON a.id = j.asset_id
     WHERE j.project_id = ? AND j.status = 'pending'
     ORDER BY j.created_at ASC
     LIMIT 5`,
    projectId,
  );

  const emitAssetUpdate = async (assetId: string) => {
    const latest = await getAssetById(env, assetId);

    if (!latest) {
      return;
    }

    emitProjectMediaEvent(projectId, {
      event: 'asset_updated',
      asset: latest,
    });
  };

  for (const job of jobs) {
    const statusRes = await fetch(`https://openrouter.ai/api/v1/videos/${encodeURIComponent(job.job_id)}`, {
      headers: {
        Authorization: `Bearer ${env.OPENROUTER_API_KEY}`,
        ...(env.OPENROUTER_HTTP_REFERER ? { 'HTTP-Referer': env.OPENROUTER_HTTP_REFERER } : {}),
        ...(env.OPENROUTER_APP_TITLE ? { 'X-Title': env.OPENROUTER_APP_TITLE } : {}),
      },
    });

    if (!statusRes.ok) {
      await execute(
        env.DB,
        `UPDATE asset_generation_jobs
         SET attempts = attempts + 1, updated_at = datetime('now'), last_error = ?
         WHERE id = ?`,
        `status poll failed (${statusRes.status})`,
        job.id,
      );
      continue;
    }

    const payload = await statusRes.json<any>().catch(() => ({}));
    const parsed = extractVideoCompletionFromOpenRouter(payload);

    if (parsed.status === 'completed' && (parsed.url || parsed.base64)) {
      const storageKey = `projects/${projectId}/generated/${job.asset_id}.mp4`;
      let bytes: ArrayBuffer;

      if (parsed.base64) {
        bytes = toArrayBufferFromDataUri(`data:video/mp4;base64,${parsed.base64}`);
      } else {
        bytes = await downloadOpenRouterVideoArrayBuffer(env, parsed.url!);
      }

      await env.R2.put(storageKey, bytes, { httpMetadata: { contentType: 'video/mp4' } });

      const verified = await verifyR2Upload(env, storageKey);

      if (!verified) {
        await execute(
          env.DB,
          `UPDATE project_assets
           SET save_status = 'save_failed', updated_at = datetime('now')
           WHERE id = ?`,
          job.asset_id,
        );
        await execute(
          env.DB,
          `UPDATE asset_generation_jobs
           SET status = 'failed', last_error = 'R2 verification failed', updated_at = datetime('now')
           WHERE id = ?`,
          job.id,
        );

        await emitAssetUpdate(job.asset_id);
        continue;
      }

      await execute(
        env.DB,
        `UPDATE project_assets
         SET storage_key = ?, url = ?, mime_type = 'video/mp4', file_extension = 'mp4',
             file_size_bytes = ?, save_status = 'saved', updated_at = datetime('now')
         WHERE id = ?`,
        storageKey,
        buildAssetPublicUrl(env, job.asset_id),
        bytes.byteLength,
        job.asset_id,
      );

      await execute(
        env.DB,
        `UPDATE asset_generation_jobs
         SET status = 'completed', attempts = attempts + 1, updated_at = datetime('now')
         WHERE id = ?`,
        job.id,
      );

      await recordAssetUsage(env, {
        userId: job.user_id,
        projectId,
        assetType: 'video',
        source: 'ai_generated',
        modelUsed: 'openrouter/video',
        costTokens: 0,
        costCredits: 0,
      });

      console.log(`[R2] Video finalized from OpenRouter job project=${projectId} asset=${job.asset_id}`);

      await emitAssetUpdate(job.asset_id);

      continue;
    }

    if (parsed.status === 'failed' || parsed.status === 'error' || parsed.status === 'cancelled') {
      await execute(
        env.DB,
        `UPDATE project_assets
         SET save_status = 'save_failed', updated_at = datetime('now')
         WHERE id = ?`,
        job.asset_id,
      );

      await execute(
        env.DB,
        `UPDATE asset_generation_jobs
         SET status = 'failed', attempts = attempts + 1, last_error = ?, updated_at = datetime('now')
         WHERE id = ?`,
        parsed.error ?? 'Video generation failed',
        job.id,
      );

      await emitAssetUpdate(job.asset_id);
      continue;
    }

    const createdAtMs = Date.parse(job.created_at);
    const ageMs = Number.isFinite(createdAtMs) ? Date.now() - createdAtMs : 0;

    // timeout after 5 minutes: mark failed and let fallback happen on next build pass
    if (ageMs > 5 * 60 * 1000) {
      await execute(
        env.DB,
        `UPDATE project_assets
         SET save_status = 'save_failed', updated_at = datetime('now')
         WHERE id = ?`,
        job.asset_id,
      );

      await execute(
        env.DB,
        `UPDATE asset_generation_jobs
         SET status = 'failed', attempts = attempts + 1, last_error = 'Timeout after 5 minutes', updated_at = datetime('now')
         WHERE id = ?`,
        job.id,
      );

      await emitAssetUpdate(job.asset_id);
      continue;
    }

    await execute(
      env.DB,
      `UPDATE asset_generation_jobs
       SET attempts = attempts + 1, updated_at = datetime('now')
       WHERE id = ?`,
      job.id,
    );
  }
}

function inferAssetAspectRatio(asset: ProjectAssetRow): VisualIntentAssetPlan['aspect_ratio'] {
  const width = Number(asset.width ?? 0);
  const height = Number(asset.height ?? 0);

  if (width > 0 && height > 0) {
    const ratio = width / height;

    if (Math.abs(ratio - 16 / 9) < 0.12) {
      return '16:9';
    }

    if (Math.abs(ratio - 9 / 16) < 0.12) {
      return '9:16';
    }

    if (Math.abs(ratio - 1) < 0.08) {
      return '1:1';
    }

    if (Math.abs(ratio - 4 / 3) < 0.12) {
      return '4:3';
    }

    if (Math.abs(ratio - 3 / 2) < 0.12) {
      return '3:2';
    }
  }

  return '16:9';
}

export async function replaceProjectVideoAsset(params: {
  env: Env;
  projectId: string;
  userId: string;
  planTier: string;
  targetAssetId: string;
  description: string;
  sourcePreference: 'generate' | 'stock' | 'either';
  contextType?: 'website' | 'app' | 'mixed';
}): Promise<{
  asset: ProjectAssetRow;
  pending: boolean;
  filesUpdated: boolean;
} | null> {
  const {
    env,
    projectId,
    userId,
    planTier,
    targetAssetId,
    description,
    sourcePreference,
    contextType = 'website',
  } = params;

  const target = await getAssetById(env, targetAssetId);

  if (!target || target.project_id !== projectId || target.asset_type !== 'video') {
    return null;
  }

  const aspectRatio = inferAssetAspectRatio(target);
  const dimensions = aspectRatioToDimensions(aspectRatio);
  const purpose = (target.purpose as VisualIntentAssetPlan['purpose']) || 'background';

  const planAsset: VisualIntentAssetPlan = {
    id: `replace_video_${target.id}`,
    type: 'video',
    purpose,
    description: description.trim() || target.prompt_used || target.original_name || target.filename,
    style: 'cinematic',
    source_preference: sourcePreference,
    use_uploaded_asset: null,
    dimensions,
    aspect_ratio: aspectRatio,
    placement: target.assigned_instruction || 'Replace the existing project video in-place.',
  };

  const saved = await materializePlannedAsset({
    env,
    projectId,
    user: { id: userId, planTier },
    plannerContext: contextType,
    planAsset,
  }).catch(() => null);

  if (!saved) {
    return null;
  }

  let assignedSaved = saved;

  if (target.assigned_role || target.assigned_instruction) {
    assignedSaved = await assignAsset(
      env,
      projectId,
      saved.id,
      target.assigned_role,
      target.assigned_instruction,
    ).catch(() => saved);
  }

  let filesUpdated = false;

  if (target.url && assignedSaved.url && assignedSaved.save_status === 'saved') {
    filesUpdated = await replaceAssetUrlInProjectFiles(env, projectId, target.url, assignedSaved.url).catch(
      () => false,
    );

    if (filesUpdated) {
      await softDeleteAsset(env, projectId, target.id).catch(() => undefined);
    }
  }

  return {
    asset: assignedSaved,
    pending: assignedSaved.save_status === 'pending' || !assignedSaved.url,
    filesUpdated,
  };
}

function defaultVisualIntentForPrompt(promptText: string, planTier = 'free'): VisualIntentResult {
  const lower = promptText.toLowerCase();
  const appLike = /mobile app|ios|android|onboarding|screen/i.test(lower);
  const websiteLike = /landing page|website|portfolio|hero|homepage|marketing|e-commerce|shop/i.test(lower);
  const context: 'website' | 'app' | 'mixed' = appLike && websiteLike ? 'mixed' : appLike ? 'app' : 'website';
  const limits = getVisualPlanLimits(planTier);

  const needsVisuals = !/calculator|plain form|internal tool|crud dashboard/i.test(lower);

  const heroDescription = websiteLike
    ? `Professional hero image for a website about: ${promptText}. Clean modern composition, balanced lighting, high quality, photographic, suitable as a full-width banner.`
    : `Hero visual for a mobile app about: ${promptText}. Vibrant, modern, illustrated style, clear focal subject, suitable for a full-screen onboarding background.`;

  const assets: VisualIntentAssetPlan[] =
    needsVisuals && limits.maxImagesPerBuild > 0
      ? [
          {
            id: 'hero_image',
            type: 'image',
            purpose: 'hero_banner',
            description: heroDescription,
            style: websiteLike ? 'photographic' : 'illustrated',
            source_preference: 'either',
            use_uploaded_asset: null,
            dimensions: context === 'app' ? { width: 1080, height: 1920 } : { width: 1920, height: 1080 },
            aspect_ratio: context === 'app' ? '9:16' : '16:9',
            placement: context === 'app' ? 'Top hero section of main mobile screen' : 'Top hero section of homepage',
          },
        ]
      : [];

  return {
    needs_visuals: needsVisuals,
    context,
    assets,
    reasoning: needsVisuals
      ? 'Project needs primary visual branding assets.'
      : 'Utility style request with no mandatory visuals.',
    audio_plan: emptyAudioPlan(),
  };
}

/** Maximum number of audio tracks a plan tier may actually generate. -1 = unlimited. */
export function getAudioTrackLimit(planTier: string): number {
  switch (planTier) {
    case 'demo':
      return 0;
    case 'pro':
      return 3;
    case 'teams':
      return 5;
    case 'enterprise':
      return -1;
    case 'free':
    default:
      return 1;
  }
}

function emptyAudioPlan(reason = 'No audio planned.'): AudioPlan {
  return { needs_audio: false, reason, tracks: [] };
}

const AUDIO_EXEMPT_BUILD_MODES = new Set([
  'website',
  'mobile',
  'design',
  'slides',
  'dataviz',
  'spreadsheet',
  'document',
]);

function isAudioDisabledBuildMode(buildMode?: string | null): boolean {
  return !!buildMode && AUDIO_EXEMPT_BUILD_MODES.has(buildMode);
}

/*
 * Build modes where generated sound is intrinsic to the deliverable (motion-graphics,
 * promo video, games). Only these auto-generate audio without the user asking. Every
 * other mode — including 'auto', the default for the home composer — must NOT get
 * surprise background music, otherwise "Generating background music…" shows on ordinary
 * websites/portfolios the user never wanted sound on.
 */
const AUDIO_FIRST_BUILD_MODES = new Set(['animation', 'video', 'game3d']);

function isAudioFirstBuildMode(buildMode?: string | null): boolean {
  return !!buildMode && AUDIO_FIRST_BUILD_MODES.has(buildMode);
}

/** True when the user prompt explicitly asks for music / sound / audio. */
const EXPLICIT_AUDIO_REQUEST_RE =
  /\b(background\s*music|bgm|music|soundtrack|theme\s*song|jingle|sound\s*effects?|sfx|sound\s*design|audio\s*track|voice[-\s]?over|narration|ambient\s*(?:music|sound|audio))\b/i;

function detectExplicitAudioRequest(promptText: string): boolean {
  return EXPLICIT_AUDIO_REQUEST_RE.test(promptText || '');
}

const AUDIO_TRACK_TYPES: AudioTrackType[] = ['background_music', 'sound_effect', 'song'];

/** Defensive normalizer — clamps the planner output to the exact shape we generate from. */
function normalizeAudioPlan(raw: any, planTier: string): AudioPlan {
  const limit = getAudioTrackLimit(planTier);

  if (limit === 0 || !raw || typeof raw !== 'object' || raw.needs_audio !== true || !Array.isArray(raw.tracks)) {
    return emptyAudioPlan(
      limit === 0
        ? 'Audio generation is not available on this plan.'
        : String(raw?.reason ?? 'No audio needed.').slice(0, 300),
    );
  }

  // Planner hard ceiling is 3 tracks; the plan tier may further restrict.
  const maxTracks = limit < 0 ? 3 : Math.min(3, limit);

  const tracks: AudioTrackPlan[] = raw.tracks
    .slice(0, maxTracks)
    .map((t: any, i: number): AudioTrackPlan => {
      const type: AudioTrackType = AUDIO_TRACK_TYPES.includes(t?.type) ? t.type : 'background_music';

      // Sensible per-type default for the REQUIRED is_instrumental field.
      const defaultInstrumental = type !== 'song';
      const isInstrumental = typeof t?.is_instrumental === 'boolean' ? t.is_instrumental : defaultInstrumental;

      return {
        id: String(t?.id ?? `audio_${i + 1}`).replace(/[^a-zA-Z0-9_]/g, '_'),
        type,
        purpose: String(t?.purpose ?? type).slice(0, 200),
        prompt: String(t?.prompt ?? '').slice(0, AUDIO_PROMPT_MAX),
        is_instrumental: isInstrumental,
        lyrics_optimizer: Boolean(t?.lyrics_optimizer),
        lyrics:
          !isInstrumental && typeof t?.lyrics === 'string' && t.lyrics.trim()
            ? t.lyrics.trim().slice(0, AUDIO_LYRICS_MAX)
            : null,
        duration_hint: Number.isFinite(Number(t?.duration_hint)) ? Number(t.duration_hint) : null,
        placement: String(t?.placement ?? 'global background').slice(0, 280),
        start_time_seconds: Number.isFinite(Number(t?.start_time_seconds))
          ? Math.max(0, Number(t.start_time_seconds))
          : undefined,
        end_time_seconds: Number.isFinite(Number(t?.end_time_seconds))
          ? Math.max(0, Number(t.end_time_seconds))
          : undefined,
        mute_source_video: t?.mute_source_video !== false,
        format: t?.format === 'wav' ? 'wav' : 'mp3',
        bitrate: (AUDIO_VALID_BITRATES as readonly number[]).includes(Number(t?.bitrate))
          ? (Number(t.bitrate) as AudioTrackPlan['bitrate'])
          : 128000,
        sample_rate: (AUDIO_VALID_SAMPLE_RATES as readonly number[]).includes(Number(t?.sample_rate))
          ? (Number(t.sample_rate) as AudioTrackPlan['sample_rate'])
          : 44100,
      };
    })
    .filter((t: AudioTrackPlan) => t.prompt.length > 0);

  const narration = normalizeNarrationPlan(raw.narration);

  if (tracks.length === 0 && !narration) {
    return emptyAudioPlan('Planner requested audio but supplied no usable prompt.');
  }

  return {
    needs_audio: true,
    reason: String(raw.reason ?? 'Audio enhances the experience.').slice(0, 300),
    tracks,
    narration,
  };
}

function parseFirstJsonObject(raw: string): any | null {
  const trimmed = raw.trim();

  try {
    return JSON.parse(trimmed);
  } catch {
    // try to extract between first { and last }
  }

  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');

  if (start >= 0 && end > start) {
    const slice = trimmed.slice(start, end + 1);

    try {
      return JSON.parse(slice);
    } catch {
      return null;
    }
  }

  return null;
}

function ensurePortraitDimensions(
  dimensions: { width: number; height: number },
  fallback: { width: number; height: number },
): { width: number; height: number } {
  const width = Number(dimensions.width || 0);
  const height = Number(dimensions.height || 0);

  if (width > 0 && height > 0 && height > width) {
    return { width, height };
  }

  return { width: fallback.width, height: fallback.height };
}

function enforcePlannerContextConstraints(
  context: VisualIntentResult['context'],
  assets: VisualIntentAssetPlan[],
): VisualIntentAssetPlan[] {
  if (context !== 'app') {
    return assets;
  }

  return assets.map((asset) => {
    if (asset.type === 'video') {
      return {
        ...asset,
        aspect_ratio: '9:16',
        dimensions: ensurePortraitDimensions(asset.dimensions, { width: 1080, height: 1920 }),
      };
    }

    if (asset.type === 'image' && (asset.purpose === 'hero_banner' || asset.purpose === 'background')) {
      return {
        ...asset,
        aspect_ratio: '9:16',
        dimensions: ensurePortraitDimensions(asset.dimensions, { width: 1080, height: 1920 }),
      };
    }

    return asset;
  });
}

function detectStrictMediaRequirements(promptText: string): StrictMediaRequirement[] {
  const normalized = promptText.toLowerCase();
  const strictHint =
    /\bexactly\b|\bmissing\b.*\basset\b|\brequired\b.*\basset\b|\bmust\b.*\basset\b|\bcreate\b.*\bnow\b/.test(
      normalized,
    );

  if (!strictHint) {
    return [];
  }

  const segments = promptText
    .split(/\n+/)
    .flatMap((line) => line.split(/[.;]+/))
    .map((s) => s.trim())
    .filter(Boolean);

  const requirements: StrictMediaRequirement[] = [];

  for (const segment of segments) {
    const lower = segment.toLowerCase();
    const source: AssetSource | null = lower.includes('pexels')
      ? 'pexels'
      : lower.includes('ai generated') || lower.includes('ai-generated') || lower.includes('ai generated')
        ? 'ai_generated'
        : null;

    if (!source) {
      continue;
    }

    const type: 'image' | 'video' | null = lower.includes('video') ? 'video' : lower.includes('image') ? 'image' : null;

    if (!type) {
      continue;
    }

    let purpose: VisualIntentAssetPlan['purpose'] = 'hero_banner';

    if (/(demo|walkthrough|screen\s*record)/i.test(lower)) {
      purpose = 'demo_video';
    } else if (/(explainer|promo|onboarding)/i.test(lower)) {
      purpose = 'explainer_video';
    } else if (/(background|backdrop)/i.test(lower)) {
      purpose = 'background';
    } else if (/(logo|favicon|icon)/i.test(lower)) {
      purpose = 'icon';
    }

    const aspectRatio: VisualIntentAssetPlan['aspect_ratio'] = lower.includes('9:16')
      ? '9:16'
      : lower.includes('1:1')
        ? '1:1'
        : lower.includes('4:3')
          ? '4:3'
          : lower.includes('3:2')
            ? '3:2'
            : '16:9';

    requirements.push({
      source,
      type,
      purpose,
      aspectRatio,
      description: segment,
    });
  }

  const deduped = new Map<string, StrictMediaRequirement>();

  for (const req of requirements) {
    deduped.set(`${req.source}:${req.type}:${req.purpose}`, req);
  }

  return [...deduped.values()].slice(0, 8);
}

function parseVideoReplacementTarget(promptText: string): { targetAssetId: string | null; cleanedPrompt: string } {
  const match = promptText.match(/<video_replacement_target\s+asset_id=["']([^"']+)["']\s*\/?\s*>/i);
  const targetAssetId = match?.[1]?.trim() || null;

  const cleanedPrompt = promptText
    .replace(/<video_replacement_target\s+asset_id=["'][^"']+["']\s*\/?\s*>/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return { targetAssetId, cleanedPrompt };
}

function detectVideoReplacementRequest(promptText: string): {
  requested: boolean;
  sourcePreference: 'generate' | 'stock' | 'either';
  description: string;
  targetAssetId: string | null;
  cleanedPrompt: string;
} {
  const { targetAssetId, cleanedPrompt } = parseVideoReplacementTarget(promptText);
  const normalized = cleanedPrompt.toLowerCase();
  const requested =
    Boolean(targetAssetId) ||
    /(different|another|new|replace|change).{0,30}\bvideo\b/.test(normalized) ||
    /\bvideo\b.{0,30}(different|another|new|replace|change)/.test(normalized) ||
    /generate\s+(a\s+)?(new\s+)?video/.test(normalized);

  if (!requested) {
    return { requested: false, sourcePreference: 'either', description: '', targetAssetId, cleanedPrompt };
  }

  const sourcePreference: 'generate' | 'stock' | 'either' = /\bpexels\b|\bstock\b/.test(normalized)
    ? 'stock'
    : /\bgenerate\b|\bai\b/.test(normalized)
      ? 'generate'
      : 'either';

  const explicitMatch =
    cleanedPrompt.match(/video\s+(?:with|for|showing|to\s+something\s+with)\s+(.+)$/i) ||
    cleanedPrompt.match(/(?:replace|change)\s+(?:the\s+)?(?:background\s+)?video\s+(?:to|with)\s+(.+)$/i);

  const description =
    explicitMatch?.[1]?.trim() ||
    cleanedPrompt
      .replace(/^(please|can you|could you|i want|i need)\s+/i, '')
      .replace(/^(use|set|make|create)\s+/i, '')
      .trim();

  return {
    requested: true,
    sourcePreference,
    description: description.length > 0 ? description : 'cinematic background video',
    targetAssetId,
    cleanedPrompt,
  };
}

function matchesStrictRequirement(asset: ProjectAssetRow, req: StrictMediaRequirement): boolean {
  if (asset.save_status === 'save_failed') {
    return false;
  }

  if (asset.source !== req.source || asset.asset_type !== req.type) {
    return false;
  }

  const purpose = normalizeRole(asset.purpose);

  return purpose === normalizeRole(req.purpose);
}

function strictRequirementToPlanAsset(req: StrictMediaRequirement): VisualIntentAssetPlan {
  const dimensions =
    req.aspectRatio === '9:16'
      ? { width: 1080, height: 1920 }
      : req.aspectRatio === '1:1'
        ? { width: 1080, height: 1080 }
        : req.aspectRatio === '4:3'
          ? { width: 1600, height: 1200 }
          : req.aspectRatio === '3:2'
            ? { width: 1800, height: 1200 }
            : { width: 1920, height: 1080 };

  return {
    id: `${req.source}_${req.type}_${req.purpose}`,
    type: req.type,
    purpose: req.purpose,
    description: req.description,
    style: req.type === 'video' ? 'cinematic' : 'photographic',
    source_preference: req.source === 'pexels' ? 'stock' : 'generate',
    use_uploaded_asset: null,
    dimensions,
    aspect_ratio: req.aspectRatio,
    placement: 'Strict requirement from user request.',
  };
}

async function materializeStrictRequirement(params: {
  env: Env;
  projectId: string;
  user: { id: string; planTier: string };
  plannerContext: 'website' | 'app' | 'mixed';
  requirement: StrictMediaRequirement;
}): Promise<ProjectAssetRow> {
  const { env, projectId, user, plannerContext, requirement } = params;
  const planAsset = strictRequirementToPlanAsset(requirement);

  let saved: ProjectAssetRow | null = null;

  if (requirement.source === 'pexels') {
    saved = await fetchAndStorePexelsAsset({
      env,
      projectId,
      userId: user.id,
      assetType: requirement.type,
      purpose: requirement.purpose,
      description: requirement.description,
      aspectRatio: requirement.aspectRatio,
      dimensions: planAsset.dimensions,
    }).catch(() => null);
  } else if (requirement.type === 'video') {
    saved = await createPendingGeneratedVideoAsset({
      env,
      projectId,
      userId: user.id,
      planTier: user.planTier,
      contextType: plannerContext,
      asset: planAsset,
    }).catch(() => null);
  } else {
    saved = await generateAndStoreImageAsset({
      env,
      projectId,
      userId: user.id,
      planTier: user.planTier,
      contextType: plannerContext,
      asset: planAsset,
    }).catch(() => null);
  }

  if (!saved) {
    saved = await createGradientFallbackAsset({
      env,
      projectId,
      userId: user.id,
      purpose: requirement.purpose,
      description: requirement.description,
      assetType: requirement.type,
    });
  }

  return saved;
}

export async function runVisualIntentDetection(params: {
  env: Env;
  promptText: string;
  assignedAssets: ProjectAssetRow[];
  planTier: string;
}): Promise<VisualIntentResult> {
  const { env, promptText, assignedAssets, planTier } = params;
  const limits = getVisualPlanLimits(planTier);
  const maxImagesPerBuild = limits.maxImagesPerBuild;
  const maxVideosPerBuild = limits.maxVideosPerBuild;
  const maxAssets = Math.max(1, maxImagesPerBuild + maxVideosPerBuild);
  const richnessInstruction = getPlannerRichnessInstruction(planTier);

  if (!env.OPENROUTER_API_KEY) {
    return defaultVisualIntentForPrompt(promptText, planTier);
  }

  const assignedContext = assignedAssets.length
    ? assignedAssets
        .map(
          (a) =>
            `- ${a.original_name ?? a.filename} -> ${a.assigned_role ?? 'assigned'} (id:${a.id}) URL:${a.url}${a.assigned_instruction ? ` (${a.assigned_instruction})` : ''}`,
        )
        .join('\n')
    : '- none';

  const systemPrompt = `You are a visual asset planner for an AI website and app builder.
Your output drives real AI image and video generation via Cloudflare AI (xai/grok-imagine-image-quality for images, xai/grok-imagine-video for videos).
The "description" field you write becomes the EXACT generation prompt sent to the AI model — make it detailed, specific, and optimized for photorealistic or stylistic AI generation.
Return ONLY valid JSON. No markdown, no prose outside JSON.

{
  "needs_visuals": boolean,
  "context": "website" | "app" | "mixed",
  "assets": [
    {
      "id": "unique_snake_case_id",
      "type": "image" | "video",
      "purpose": "hero_banner" | "background" | "product_shot" | "gallery" | "avatar" | "icon" | "demo_video" | "explainer_video",
      "description": "DETAILED AI generation prompt: describe the subject, composition, lighting, mood, colors, style. Be specific. Example: 'Cinematic hero shot of a futuristic magic stage with purple and gold spotlights, fog rolling across dark stage floor, dramatic high contrast lighting, photorealistic, 8K'",
      "style": "photographic" | "illustrated" | "abstract" | "cinematic",
      "source_preference": "generate" | "stock" | "either",
      "aspect_ratio": "16:9" | "9:16" | "1:1" | "4:3" | "3:2",
      "placement": "where this appears in layout"
    }
  ],
  "reasoning": "short rationale",
  "audio_plan": {
    "needs_audio": boolean,
    "reason": "why audio is or isn't needed",
    "tracks": [
      {
        "id": "unique_snake_case_id",
        "type": "background_music" | "sound_effect" | "song",
        "purpose": "what this track is for",
        "prompt": "DETAILED audio generation prompt for minimax/music-2.6: describe genre, mood, instruments, tempo, energy. Example: 'Uplifting cinematic corporate background music, soft piano and warm strings, gentle build, hopeful and premium, 90 BPM, seamless loop'",
        "is_instrumental": boolean,
        "lyrics_optimizer": boolean,
        "lyrics": "song lyrics (only when is_instrumental is false) or null",
        "duration_hint": number,
        "placement": "where/how it plays (e.g. 'global background loop', 'hero soundtrack')",
        "start_time_seconds": 0,
        "end_time_seconds": 8,
        "mute_source_video": boolean,
        "format": "mp3",
        "bitrate": 128000,
        "sample_rate": 44100
      }
    ]
  }
}

Rules:
- Max ${maxAssets} assets.
- Never return more than ${maxImagesPerBuild} image assets.
- Never return more than ${maxVideosPerBuild} video assets.
- ${maxVideosPerBuild === 0 ? 'Do NOT plan any videos for this plan tier.' : `Videos are allowed up to ${maxVideosPerBuild} per build.`}
- needs_visuals=false ONLY for pure text/utility flows (plain calculators/forms).
- Prefer stock for real-world scenes (people, places, lifestyle, food, business).
- Prefer generate for abstract, branded, conceptual, or custom visuals.
- Avoid duplicates when assigned assets already cover a purpose.
- The "description" for generate/either assets MUST be a fully self-contained AI image/video generation prompt (50-150 words), not just a category name.
- Aspect ratios: websites use 16:9 (hero/background) or 4:3/3:2 (gallery/product); apps use 9:16 (full screen) or 1:1 (cards/avatars). Match the context.

ZERO-WASTE SLOT POLICY — every asset you plan WILL be generated (it costs real money) and the
builder is REQUIRED to place every one. So ONLY create an asset for a section that will DEFINITELY
show that exact visual in the final layout. Each asset's "id" is its permanent SLOT id and "placement"
MUST name the exact section it fills (e.g. "hero", "feature_card_1", "about_section").
- Plan the MINIMUM assets that make the page look complete — fewer, well-placed visuals beat many unused ones.
- hero: at most ONE visual (image OR video, never both).
- feature/service grids: at most ONE image per card, and only if cards are genuinely image-led (max 3 cards).
- testimonials / reviews: NO image slot (use CSS avatars / initials).
- CTA / newsletter / pricing / FAQ / contact: NO image slot (use gradients/solid colors).
- footer: NO image slot (logo is handled by uploaded assets, not generated).
- dashboards / admin / data tools: NO hero image (use charts/CSS).
- Decorative blobs, dividers, patterns, icons: NO slot — do these in CSS/SVG.
- Never plan an asset "just in case" or for visual richness alone — if you are unsure a section needs it, omit it.

needs_visuals DECISION RUBRIC:
- TRUE when the project has any landing page, marketing site, portfolio, product/e-commerce, blog, restaurant, event, agency, hero section, or any page that benefits from imagery.
- FALSE ONLY for pure-utility flows with no visual surface: a bare calculator, a plain data form, an internal CRUD table, a JSON/admin tool, or a pure-logic utility.
- When unsure, lean TRUE with a single hero image — a blank hero is worse than a relevant one.
- Richness policy: ${richnessInstruction}

PROFESSIONAL SHOOT DIRECTION — write each "description" the way a professional product/marketing
photographer or creative director would brief a shoot. Bake the right CRAFT into the prompt for the purpose:
- product_shot: studio/seamless background, tack-sharp product, soft three-point lighting with gentle reflections and a believable contact shadow, accurate materials, catalog-grade, centered hero framing. (Choose the angle that flatters the product: hero 3/4, top-down flat-lay, or macro detail.) For lifestyle product shots, place it in a real, aspirational environment with natural light and authentic styling.
- hero_banner: wide cinematic composition, one strong focal subject, GENEROUS negative space on one side for overlaid headline text, dramatic directional lighting, premium brand-campaign mood, shallow depth of field.
- avatar / portrait: flattering headshot, soft key + subtle fill, pleasing natural skin tones, shallow depth of field, neutral professional background, eye-level framing.
- gallery: editorial/lifestyle frames that share ONE consistent color story and lighting so the grid looks cohesive.
- background: atmospheric, low-contrast, unobtrusive so foreground UI/text stays legible.
- CONSISTENT IDENTITY: if the same person, mascot, character, or product recurs across multiple assets, describe their fixed identifying features (hair, build, outfit, colorway, distinctive shapes) IDENTICALLY in every description so they stay the same subject across shots.
- demo_video / explainer_video: direct it like a short ad — open on a hook moment, show the product/feature in use with smooth controlled motion and clean lighting, end on the payoff. Keep it punchy and retention-focused.

AUDIO_PLAN — decide whether this project should have generated sound (model: minimax/music-2.6):
- DEFAULT is needs_audio=FALSE. Most websites, landing pages, portfolios, marketing sites and apps should be SILENT. Do NOT add background music just because a site is "premium", "immersive" or "cinematic" — surprise audio on an ordinary site is intrusive and unprofessional.
- needs_audio=TRUE ONLY when: (a) the user EXPLICITLY asks for music/sound/audio/soundtrack/jingle/sound effects, OR (b) the project is an inherently audio-first experience — a game, an interactive musical/audio toy, or a media player whose whole point is sound.
- If in doubt, choose needs_audio=FALSE with an empty tracks array.
- needs_audio=FALSE for: all pure utilities (calculators, forms, dashboards, admin/CRUD tools, data tables, settings pages) AND all ordinary content/marketing/portfolio/e-commerce sites where the user did not ask for sound.
- TRACK TYPE selection: "background_music" for ambiance/loops (default, is_instrumental=true); "song" for branded jingles with sung lyrics (is_instrumental=false, provide lyrics); "sound_effect" for short UI/interaction sounds (is_instrumental=true).
- mute_source_video=TRUE whenever generated audio should be the primary sound and the page has any video (prevents the video soundtrack from clashing). Only FALSE if the track is a tiny one-shot sound_effect that should coexist with video audio.
- The "prompt" MUST be a self-contained audio generation prompt (genre, mood, instruments, tempo, energy), NOT a category name.
- Maximum 3 tracks. Prefer ONE background_music track for most sites. Keep duration_hint between 8 and 60 seconds. Always use format "mp3", bitrate 128000, sample_rate 44100 unless there is a strong reason otherwise.
- NARRATION / VOICEOVER (for explainer or ad-style videos): when the build is a motion-graphics ANIMATION or promo VIDEO that should be NARRATED (the user asks for a voiceover/narration/explainer, or the video's whole purpose is to explain something), set needs_audio=true and add a "narration" object: {"lang":"en","scenes":[{"text":"<one spoken line for scene 1>"},{"text":"<scene 2 line>"}, …]}. Write a REAL, specific spoken SCRIPT — one short sentence per scene (≤ ~30 words), in reading order, telling a clear story (problem → solution → how it works → payoff/CTA). Narration may be used WITH or WITHOUT background music; if you also add a background_music track alongside narration it will be ducked under the voice. Omit "narration" entirely for non-narrated builds.
- 🚨 NARRATION COVERAGE (critical): if the user's prompt already lists numbered scenes and/or quoted narration lines, you MUST output ONE narration scene for EVERY user scene, in the SAME order, reusing the user's exact quoted line where given (lightly cleaned). NEVER truncate the script to the first couple of scenes — a 9-scene story needs 9 narration scenes. Otherwise choose 5–10 scenes that cover the whole story end to end. This narration array is the single most important field for a narrated video — always complete it fully.`;

  const userPrompt = `User project prompt:\n${promptText}\n\nAlready assigned assets:\n${assignedContext}\n\nReturn JSON now.`;

  for (let attempt = 1; attempt <= 2; attempt++) {
    const body = {
      model: 'anthropic/claude-opus-4.8',
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt + (attempt === 2 ? '\nSTRICT: return ONLY parsable JSON object.' : '') },
      ],
      temperature: 0.2,
      max_tokens: 2400,
    };

    const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.OPENROUTER_API_KEY}`,
        'Content-Type': 'application/json',
        ...(env.OPENROUTER_HTTP_REFERER ? { 'HTTP-Referer': env.OPENROUTER_HTTP_REFERER } : {}),
        ...(env.OPENROUTER_APP_TITLE ? { 'X-Title': env.OPENROUTER_APP_TITLE } : {}),
      },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      continue;
    }

    const payload = await res.json<any>().catch(() => null);
    const content = payload?.choices?.[0]?.message?.content;
    const text =
      typeof content === 'string'
        ? content
        : Array.isArray(content)
          ? content.map((p) => (typeof p?.text === 'string' ? p.text : '')).join('\n')
          : '';

    const parsed = parseFirstJsonObject(text);

    if (!parsed || typeof parsed !== 'object') {
      continue;
    }

    const normalizedContext: VisualIntentResult['context'] =
      parsed.context === 'app' || parsed.context === 'mixed' ? parsed.context : 'website';

    const normalizedAssets: VisualIntentAssetPlan[] = Array.isArray(parsed.assets)
      ? parsed.assets.slice(0, Math.max(4, maxAssets * 2)).map((a: any, i: number) => ({
          id: String(a?.id ?? `asset_${i + 1}`).replace(/[^a-zA-Z0-9_]/g, '_'),
          type: a?.type === 'video' || a?.type === '3d' ? a.type : 'image',
          purpose: [
            'hero_banner',
            'background',
            'product_shot',
            'gallery',
            'avatar',
            'icon',
            'decoration',
            'demo_video',
            'explainer_video',
          ].includes(a?.purpose)
            ? a.purpose
            : 'hero_banner',
          description: String(a?.description ?? promptText).slice(0, 600),
          style: ['photographic', 'illustrated', 'abstract', '3d_render', 'cinematic'].includes(a?.style)
            ? a.style
            : 'photographic',
          source_preference: ['generate', 'stock', 'either'].includes(a?.source_preference)
            ? a.source_preference
            : 'either',
          use_uploaded_asset: typeof a?.use_uploaded_asset === 'string' ? a.use_uploaded_asset : null,
          dimensions: {
            width: Number(a?.dimensions?.width ?? (a?.aspect_ratio === '9:16' ? 1080 : 1920)) || 1920,
            height: Number(a?.dimensions?.height ?? (a?.aspect_ratio === '9:16' ? 1920 : 1080)) || 1080,
          },
          aspect_ratio: ['16:9', '9:16', '1:1', '4:3', '3:2'].includes(a?.aspect_ratio) ? a.aspect_ratio : '16:9',
          placement: String(a?.placement ?? 'Primary hero section').slice(0, 280),
        }))
      : [];

    const contextConstrainedAssets = enforcePlannerContextConstraints(normalizedContext, normalizedAssets);

    let imageCount = 0;
    let videoCount = 0;
    const cappedAssets: VisualIntentAssetPlan[] = [];

    for (const asset of contextConstrainedAssets) {
      if (asset.type === 'video') {
        if (videoCount >= maxVideosPerBuild) {
          continue;
        }

        videoCount += 1;
      } else {
        if (imageCount >= maxImagesPerBuild) {
          continue;
        }

        imageCount += 1;
      }

      cappedAssets.push(asset);

      if (cappedAssets.length >= maxAssets) {
        break;
      }
    }

    const normalized: VisualIntentResult = {
      needs_visuals: Boolean(parsed.needs_visuals),
      context: normalizedContext,
      assets: cappedAssets,
      reasoning: String(parsed.reasoning ?? 'Visual assets selected to match requested context.').slice(0, 500),
      audio_plan: normalizeAudioPlan(parsed.audio_plan, planTier),
    };

    return normalized;
  }

  return defaultVisualIntentForPrompt(promptText, planTier);
}

export async function createThreeJsAsset(params: {
  env: Env;
  projectId: string;
  userId: string;
  asset: VisualIntentAssetPlan;

  /** When provided, update this pre-created pending row instead of inserting a new one. */
  existingAssetId?: string;
}): Promise<ProjectAssetRow> {
  const { env, projectId, userId, asset, existingAssetId } = params;
  const assetId = existingAssetId ?? newId('ast');

  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<style>
html, body { margin: 0; width: 100%; height: 100%; background: transparent; overflow: hidden; }
#app { width: 100%; height: 100%; }
.fallback { display:none; width:100%; height:100%; background: linear-gradient(135deg,#0f172a,#1d4ed8); }
</style>
</head>
<body>
<div id="app"></div>
<div id="fallback" class="fallback"></div>
<script src="https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js"></script>
<script>
(function () {
  const container = document.getElementById('app');
  const fallback = document.getElementById('fallback');
  if (!window.WebGLRenderingContext) {
    container.style.display = 'none';
    fallback.style.display = 'block';
    return;
  }

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(55, 1, 0.1, 1000);
  camera.position.z = 5;

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  container.appendChild(renderer.domElement);

  const light = new THREE.DirectionalLight(0xffffff, 1.1);
  light.position.set(2, 2, 4);
  scene.add(light);
  scene.add(new THREE.AmbientLight(0xffffff, 0.35));

  const geometry = new THREE.TorusKnotGeometry(1.2, 0.35, 180, 32);
  const material = new THREE.MeshStandardMaterial({ color: 0x3b82f6, metalness: 0.3, roughness: 0.45 });
  const mesh = new THREE.Mesh(geometry, material);
  scene.add(mesh);

  function resize() {
    const w = container.clientWidth || window.innerWidth;
    const h = container.clientHeight || window.innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / Math.max(1, h);
    camera.updateProjectionMatrix();
  }

  const ro = new ResizeObserver(resize);
  ro.observe(container);
  resize();

  let raf = 0;
  function tick(t) {
    const s = t * 0.001;
    mesh.rotation.x = s * 0.45;
    mesh.rotation.y = s * 0.55;
    renderer.render(scene, camera);
    raf = requestAnimationFrame(tick);
  }
  raf = requestAnimationFrame(tick);

  window.addEventListener('beforeunload', function () {
    cancelAnimationFrame(raf);
    ro.disconnect();
    renderer.dispose();
    geometry.dispose();
    material.dispose();
  }, { once: true });
})();
</script>
</body>
</html>`;

  const storageKey = `projects/${projectId}/generated/${assetId}-3d.html`;
  const thumbKey = `projects/${projectId}/generated/thumb-${assetId}.svg`;

  await Promise.all([
    env.R2.put(storageKey, new TextEncoder().encode(html), {
      httpMetadata: { contentType: 'text/html; charset=utf-8' },
    }),
    env.R2.put(thumbKey, gradientFallbackBuffer(), { httpMetadata: { contentType: 'image/svg+xml' } }),
  ]);

  const saved = await createOrUpdateAssetRecord(env, {
    id: assetId,
    projectId,
    userId,
    source: 'ai_generated',
    assetType: '3d',
    purpose: asset.purpose,
    filename: `${assetId}-3d.html`,
    originalName: `${asset.id}-3d.html`,
    extension: 'html',
    fileSizeBytes: html.length,
    mimeType: 'text/html; charset=utf-8',
    url: buildAssetPublicUrl(env, assetId),
    thumbnailUrl: buildAssetPublicUrl(env, assetId, 'thumb'),
    storageKey,
    thumbnailKey: thumbKey,
    promptUsed: asset.description,
    modelUsed: 'threejs-template',
    width: asset.dimensions.width,
    height: asset.dimensions.height,
    saveStatus: 'saved',
  });

  await recordAssetUsage(env, {
    userId,
    projectId,
    assetType: '3d',
    source: 'ai_generated',
    modelUsed: 'threejs-template',
    costTokens: 0,
    costCredits: 0,
  });

  return saved;
}

export async function createGradientFallbackAsset(params: {
  env: Env;
  projectId: string;
  userId: string;
  purpose: string;
  description: string;
  assetType: 'image' | 'video';

  /** When provided, update this pre-created pending row instead of inserting a new one. */
  existingAssetId?: string;
}): Promise<ProjectAssetRow> {
  const { env, projectId, userId, purpose, description, assetType, existingAssetId } = params;
  const assetId = existingAssetId ?? newId('ast');
  const ext = assetType === 'video' ? 'jpg' : 'svg';
  const mime = assetType === 'video' ? 'image/jpeg' : 'image/svg+xml';
  const storageKey = `projects/${projectId}/generated/${assetId}.${ext}`;

  let body: ArrayBuffer;

  if (assetType === 'video') {
    body = gradientFallbackBuffer();
  } else {
    body = gradientFallbackBuffer();
  }

  await env.R2.put(storageKey, body, {
    httpMetadata: { contentType: mime },
    customMetadata: { projectId, source: 'gradient_fallback' },
  });

  return createOrUpdateAssetRecord(env, {
    id: assetId,
    projectId,
    userId,
    source: 'ai_generated',
    assetType,
    purpose,
    filename: `${assetId}.${ext}`,
    originalName: `${assetId}.${ext}`,
    extension: ext,
    fileSizeBytes: body.byteLength,
    mimeType: mime,
    url: buildAssetPublicUrl(env, assetId),
    thumbnailUrl: buildAssetPublicUrl(env, assetId),
    storageKey,
    thumbnailKey: null,
    promptUsed: description,
    modelUsed: 'gradient-fallback',
    saveStatus: assetType === 'video' ? 'save_failed' : 'saved',
  });
}

function parseAssetAnalysis(aiAnalysis: string | null | undefined): AssetAnalysisRecord | null {
  if (!aiAnalysis) {
    return null;
  }

  try {
    const parsed = JSON.parse(aiAnalysis) as AssetAnalysisRecord;

    if (!parsed || typeof parsed !== 'object') {
      return null;
    }

    return parsed;
  } catch {
    return null;
  }
}

function firstStringArrayItem(value: unknown): string | null {
  if (!Array.isArray(value)) {
    return null;
  }

  const first = value.find((item) => typeof item === 'string' && item.trim().length > 0);

  return typeof first === 'string' ? first.trim() : null;
}

function sanitizeHexColor(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }

  const trimmed = value.trim();

  return /^#[0-9a-fA-F]{6}$/.test(trimmed) ? trimmed.toLowerCase() : null;
}

function mapSuggestedRoleToAssignment(value: string | null, assetType: AssetType): string | null {
  if (!value) {
    return null;
  }

  const role = value.toLowerCase();

  if (/logo|favicon/.test(role)) {
    return role.includes('favicon') ? 'favicon' : 'project_logo';
  }

  if (/hero/.test(role)) {
    return assetType === 'video' ? 'background' : 'hero_image';
  }

  if (/background/.test(role)) {
    return 'background';
  }

  if (/product/.test(role)) {
    return 'product_image';
  }

  if (/team|person|avatar/.test(role)) {
    return 'team_avatar';
  }

  if (/brand/.test(role)) {
    return 'brand_reference';
  }

  return null;
}

async function runVisionAnalysisForAsset(params: {
  env: Env;
  asset: ProjectAssetRow;
}): Promise<AssetAnalysisRecord | null> {
  const { env, asset } = params;

  if (!env.OPENROUTER_API_KEY) {
    return null;
  }

  const analysisUrl = asset.thumbnail_url || asset.url;

  if (!analysisUrl) {
    return null;
  }

  const imagePrompt = `Analyze this image and return ONLY a JSON object with keys:\n{
"dominant_colors": ["#hex1", "#hex2", "#hex3"],
"color_mood": "warm|cool|neutral|vibrant|muted|dark|light",
"content_type": "logo|photo|illustration|screenshot|product|person|place|abstract|text_heavy|icon|other",
"has_transparency": boolean,
"has_text": boolean,
"detected_text": "text or null",
"subject": "one sentence",
"style": "photographic|illustrated|flat_design|3d_render|hand_drawn|abstract",
"suggested_roles": ["logo","hero_image","background","product_shot","team_photo","icon","favicon","gallery_item"],
"placement_suggestions": ["ideal use case 1", "ideal use case 2"],
"dimensions_advice": "advice",
"brand_colors_detected": boolean,
"background": "transparent|white|dark|colored|photographic"
}`;

  const videoPrompt = `Analyze this video frame and return ONLY a JSON object:\n{
"content_type": "product_demo|lifestyle|background_loop|explainer|testimonial|animation|other",
"orientation": "landscape|portrait|square",
"subject": "one sentence",
"suggested_use": "hero_background|demo_section|testimonial|gallery|product_showcase",
"has_audio": boolean,
"style": "cinematic|casual|corporate|animated|documentary"
}`;

  const prompt = asset.asset_type === 'video' ? videoPrompt : imagePrompt;

  const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.OPENROUTER_API_KEY}`,
      'Content-Type': 'application/json',
      ...(env.OPENROUTER_HTTP_REFERER ? { 'HTTP-Referer': env.OPENROUTER_HTTP_REFERER } : {}),
      ...(env.OPENROUTER_APP_TITLE ? { 'X-Title': env.OPENROUTER_APP_TITLE } : {}),
    },
    body: JSON.stringify({
      model: 'anthropic/claude-opus-4.8',
      response_format: { type: 'json_object' },
      temperature: 0.1,
      max_tokens: 900,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: prompt },
            { type: 'image_url', image_url: { url: analysisUrl } },
          ],
        },
      ],
    }),
  });

  if (!response.ok) {
    return null;
  }

  const payload = await response.json<any>().catch(() => null);
  const content = payload?.choices?.[0]?.message?.content;
  const text =
    typeof content === 'string'
      ? content
      : Array.isArray(content)
        ? content.map((part: any) => (typeof part?.text === 'string' ? part.text : '')).join('\n')
        : '';

  const parsed = parseFirstJsonObject(text);

  return parsed && typeof parsed === 'object' ? (parsed as AssetAnalysisRecord) : null;
}

async function upsertBrandFromAnalysis(params: {
  env: Env;
  projectId: string;
  assetId: string;
  analysis: AssetAnalysisRecord;
}): Promise<void> {
  const { env, projectId, assetId, analysis } = params;

  const dominantColors = Array.isArray(analysis.dominant_colors)
    ? (analysis.dominant_colors.map(sanitizeHexColor).filter(Boolean) as string[])
    : [];

  if (dominantColors.length === 0) {
    return;
  }

  const brandDetected =
    Boolean(analysis.brand_colors_detected) || String(analysis.content_type ?? '').toLowerCase() === 'logo';

  if (!brandDetected) {
    return;
  }

  const primary = dominantColors[0] ?? null;
  const secondary = dominantColors[1] ?? dominantColors[0] ?? null;
  const accent = dominantColors[2] ?? dominantColors[1] ?? dominantColors[0] ?? null;

  await execute(
    env.DB,
    `INSERT INTO project_brand (
      project_id, primary_color, secondary_color, accent_color, background_color,
      extracted_from_asset_id, set_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))
     ON CONFLICT(project_id) DO UPDATE SET
      primary_color = excluded.primary_color,
      secondary_color = excluded.secondary_color,
      accent_color = excluded.accent_color,
      background_color = excluded.background_color,
      extracted_from_asset_id = excluded.extracted_from_asset_id,
      updated_at = datetime('now')`,
    projectId,
    primary,
    secondary,
    accent,
    null,
    assetId,
  ).catch(() => undefined);
}

async function recomputeProjectAssetRelationships(env: Env, projectId: string): Promise<void> {
  if (!env.OPENROUTER_API_KEY) {
    return;
  }

  const assets = await listProjectAssets(env, projectId);
  const withAnalysis = assets
    .map((asset) => ({
      id: asset.id,
      source: asset.source,
      type: asset.asset_type,
      role: asset.assigned_role,
      analysis: parseAssetAnalysis(asset.ai_analysis),
    }))
    .filter((asset) => asset.analysis);

  if (withAnalysis.length === 0) {
    return;
  }

  const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.OPENROUTER_API_KEY}`,
      'Content-Type': 'application/json',
      ...(env.OPENROUTER_HTTP_REFERER ? { 'HTTP-Referer': env.OPENROUTER_HTTP_REFERER } : {}),
      ...(env.OPENROUTER_APP_TITLE ? { 'X-Title': env.OPENROUTER_APP_TITLE } : {}),
    },
    body: JSON.stringify({
      model: 'anthropic/claude-opus-4.8',
      response_format: { type: 'json_object' },
      temperature: 0.15,
      max_tokens: 900,
      messages: [
        {
          role: 'system',
          content: 'You analyze uploaded project assets and return only JSON.',
        },
        {
          role: 'user',
          content: `Given these assets and their analyses, return ONLY JSON:\n{\n"visual_coherence":"high|medium|low",\n"dominant_style":"string",\n"recommended_layout":"string",\n"color_palette":["#hex1","#hex2","#hex3","#hex4"],\n"asset_relationships":[{"asset_ids":["id1","id2"],"relationship":"string","suggestion":"string"}],\n"missing_assets":["string"]\n}\n\nAssets:\n${JSON.stringify(withAnalysis)}`,
        },
      ],
    }),
  });

  if (!response.ok) {
    return;
  }

  const payload = await response.json<any>().catch(() => null);
  const content = payload?.choices?.[0]?.message?.content;
  const text =
    typeof content === 'string'
      ? content
      : Array.isArray(content)
        ? content.map((part: any) => (typeof part?.text === 'string' ? part.text : '')).join('\n')
        : '';

  const parsed = parseFirstJsonObject(text);

  if (!parsed || typeof parsed !== 'object') {
    return;
  }

  const colorPalette = Array.isArray((parsed as any).color_palette)
    ? (parsed as any).color_palette.map(sanitizeHexColor).filter(Boolean)
    : [];

  await execute(
    env.DB,
    `INSERT INTO project_asset_relationships (
      project_id, visual_coherence, dominant_style, recommended_layout,
      color_palette_json, asset_relationships_json, missing_assets_json, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(project_id) DO UPDATE SET
      visual_coherence = excluded.visual_coherence,
      dominant_style = excluded.dominant_style,
      recommended_layout = excluded.recommended_layout,
      color_palette_json = excluded.color_palette_json,
      asset_relationships_json = excluded.asset_relationships_json,
      missing_assets_json = excluded.missing_assets_json,
      updated_at = datetime('now')`,
    projectId,
    typeof (parsed as any).visual_coherence === 'string' ? (parsed as any).visual_coherence : null,
    typeof (parsed as any).dominant_style === 'string' ? (parsed as any).dominant_style : null,
    typeof (parsed as any).recommended_layout === 'string' ? (parsed as any).recommended_layout : null,
    JSON.stringify(colorPalette),
    JSON.stringify(Array.isArray((parsed as any).asset_relationships) ? (parsed as any).asset_relationships : []),
    JSON.stringify(Array.isArray((parsed as any).missing_assets) ? (parsed as any).missing_assets : []),
  ).catch(() => undefined);
}

export async function analyzeUploadedAssetContext(params: {
  env: Env;
  projectId: string;
  assetId: string;
}): Promise<void> {
  const { env, projectId, assetId } = params;
  const asset = await getAssetById(env, assetId);

  if (!asset || asset.project_id !== projectId) {
    return;
  }

  if (asset.asset_type !== 'image' && asset.asset_type !== 'video') {
    return;
  }

  const analysis = await runVisionAnalysisForAsset({ env, asset });

  if (!analysis) {
    return;
  }

  const suggestedRole = mapSuggestedRoleToAssignment(
    firstStringArrayItem((analysis as any).suggested_roles) ??
      (typeof (analysis as any).suggested_use === 'string' ? (analysis as any).suggested_use : null),
    asset.asset_type,
  );

  const nextRole = asset.assigned_role || suggestedRole;
  const nextInstruction =
    asset.assigned_instruction || (asset.assigned_role ? null : 'Role auto-detected from image analysis.');

  await execute(
    env.DB,
    `UPDATE project_assets
     SET ai_analysis = ?,
         ai_analysis_updated_at = datetime('now'),
         assigned_role = COALESCE(?, assigned_role),
         assigned_instruction = COALESCE(?, assigned_instruction),
         updated_at = datetime('now')
     WHERE id = ? AND project_id = ?`,
    JSON.stringify(analysis),
    nextRole,
    nextInstruction,
    assetId,
    projectId,
  );

  await upsertBrandFromAnalysis({ env, projectId, assetId, analysis });
  await recomputeProjectAssetRelationships(env, projectId);

  const latest = await getAssetById(env, assetId);

  if (latest) {
    emitProjectMediaEvent(projectId, {
      event: 'asset_updated',
      asset: latest,
    });
  }
}

/**
 * Returns true when the turn does not need new media planning/generation:
 * - empty or pure-continuation turns (handled by existing-asset manifest path)
 * - autofix turns (internal, no user-visible media request)
 *
 * Returns false — i.e. RUNS the full planner — whenever the user explicitly
 * requests any media type mid-conversation (audio, music, images,
 * video, Pexels stock). This is the fix for the LLM saying "I can't generate
 * audio" — the pipeline must run so the audio_plan planner picks it up.
 */
function shouldSkipVisualPipeline(promptText: string): boolean {
  const trimmed = promptText.trim().toLowerCase();

  if (!trimmed) {
    return true;
  }

  if (trimmed.startsWith('[novaarc:autofix]')) {
    return true;
  }

  /*
   * Explicit mid-chat media requests must always trigger the full pipeline so
   * the planner can schedule new image/video/audio generation. Without this,
   * a user asking "add music" on an existing project gets silently ignored.
   */
  const EXPLICIT_MEDIA_PATTERN =
    /\b(audio|music|sound|image|photo|video|generate|create.+(image|video|audio|sound|music)|add.+(image|video|audio|sound|music)|pexels|stock.+(image|video|photo))\b/i;

  if (EXPLICIT_MEDIA_PATTERN.test(promptText)) {
    return false;
  }

  if (trimmed === 'continue' || trimmed === 'continue.') {
    return true;
  }

  return false;
}

export function buildAssignedAssetsPromptBlock(assignedAssets: ProjectAssetRow[]): string | null {
  if (assignedAssets.length === 0) {
    return null;
  }

  const lines = [
    'The user has provided the following assets for this project.',
    'You MUST use them exactly as instructed. Do not generate alternatives for these roles.',
  ];

  for (const asset of assignedAssets) {
    lines.push(
      `- ${asset.original_name ?? asset.filename} (URL: ${asset.url}): Use as ${asset.assigned_role ?? 'provided asset'}${asset.assigned_instruction ? `. ${asset.assigned_instruction}` : ''}`,
    );
  }

  lines.push('When building or modifying this project, embed these assets using their exact URLs.');

  return `<project_assigned_assets>\n${lines.join('\n')}\n</project_assigned_assets>`;
}

/**
 * Builds a concrete, copy-pasteable implementation snippet for a generated audio
 * track, tailored to its track type. The LLM uses this as the template to wire
 * the audio into the page. Every .play() is wrapped in .catch(() => {}).
 */
function buildAudioEmbedSnippet(asset: ProjectAssetRow, isRemotion = false): string {
  const url = asset.url;
  const type = String(asset.purpose ?? 'background_music');
  const id = `aud_${asset.id.replace(/[^a-zA-Z0-9_]/g, '')}`;

  /*
   * Remotion builds: audio is a React component placed INSIDE the composition,
   * synced to the timeline. No HTML <audio>, no autoplay/toggle DOM hacks.
   */
  if (isRemotion) {
    return (
      `<Audio src='${url}' volume={0.6} /> — import { Audio } from 'remotion'. Place this ONCE at the root of the ` +
      `composition so the ${type} plays across the whole video. Add loop ONLY when explicitly requested. Keep every ` +
      `<OffthreadVideo> muted so only this track is heard.`
    );
  }

  if (type === 'sound_effect') {
    return (
      `<audio id='${id}' preload='auto' src='${url}'></audio> ` +
      `<script>(()=>{const a=document.getElementById('${id}');` +
      `document.querySelectorAll('[data-sfx],button,a.btn').forEach(el=>el.addEventListener('click',()=>{try{a.currentTime=0;}catch(_){}a.play().catch(()=>{});}));})();</script>`
    );
  }

  // background_music + song: hidden looping audio + fixed mute/unmute toggle (starts muted).
  return (
    `<audio id='${id}' loop preload='auto' src='${url}'></audio> ` +
    `<button id='${id}_btn' aria-label='Toggle sound' ` +
    `style='position:fixed;right:16px;bottom:16px;z-index:9999;width:48px;height:48px;border-radius:9999px;border:none;` +
    `background:rgba(15,23,42,0.85);color:#fff;font-size:20px;cursor:pointer;box-shadow:0 4px 12px rgba(0,0,0,0.3)'>🔇</button> ` +
    `<script>(()=>{const a=document.getElementById('${id}'),b=document.getElementById('${id}_btn');a.muted=true;a.play().catch(()=>{});` +
    `b.addEventListener('click',()=>{a.muted=!a.muted;if(!a.muted){a.play().catch(()=>{});}b.textContent=a.muted?'🔇':'🔊';});})();</script>`
  );
}

export function buildAssetManifestPromptBlock(
  assets: ProjectAssetRow[],
  context: VisualIntentResult['context'] | null = null,
  brand: ProjectBrandRow | null = null,
  relationships: ProjectAssetRelationshipRow | null = null,
  buildMode?: string,
): string | null {
  /*
   * Never surface failed assets to the LLM — embedding a save_failed asset bakes a
   * broken/empty URL into the build (e.g. a <video>/<Audio> that 404s). Drop them so
   * the model styles that slot with CSS / omits it instead of referencing dead media.
   */
  assets = assets.filter((a) => a.save_status !== 'save_failed');

  if (assets.length === 0) {
    console.warn(
      '[media] buildAssetManifestPromptBlock: no non-failed assets — manifest will be empty. LLM will receive no media URLs.',
    );
    return null;
  }

  // Remotion (video/animation) builds wire media via React components, not HTML tags.
  const isRemotion = buildMode === 'video' || buildMode === 'animation';
  const audioDisabled = isAudioDisabledBuildMode(buildMode);

  const parseJsonArray = (raw: string | null | undefined): unknown[] => {
    if (!raw) {
      return [];
    }

    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  };

  const lines: string[] = ['=== PROJECT VISUAL CONTEXT ==='];

  if (brand?.primary_color) {
    lines.push(
      `Brand colors (from uploaded logo): Primary ${brand.primary_color} · Secondary ${brand.secondary_color ?? brand.primary_color} · Accent ${brand.accent_color ?? brand.secondary_color ?? brand.primary_color}`,
      'Apply these colors consistently to buttons, links, section accents, hover states, and borders.',
    );
  }

  const visualAssetsForContract = assets.filter(
    (a) => (a.asset_type === 'image' || a.asset_type === 'video' || a.asset_type === '3d') && a.url,
  );

  lines.push('=== VISUAL ASSET MANIFEST ===');
  lines.push(
    `!!! MANDATORY USAGE CONTRACT — READ BEFORE WRITING ANY CODE: This project has EXACTLY ` +
      `${visualAssetsForContract.length} visual asset(s). Each is pre-assigned to a NAMED SLOT/section below. ` +
      `You MUST embed EVERY listed asset url EXACTLY where its slot/placement says — using the provided EMBED_AS ` +
      `HTML. A build that leaves any listed asset unused is INCOMPLETE and will be auto-rejected. Do NOT generate ` +
      `extra image/video sections beyond these slots, do NOT invent URLs, and do NOT drop any listed asset. If a ` +
      `section has no asset assigned, style it with CSS (gradients/solid colors) — never with a placeholder image.`,
  );

  const embeddingInstructionFor = (asset: ProjectAssetRow, analysis: AssetAnalysisRecord | null): string => {
    const contentType = String((analysis as any)?.content_type ?? '').toLowerCase();
    const assignedRole = normalizeRole(asset.assigned_role ?? '');

    if (asset.asset_type === 'video' && assignedRole === 'hero_background') {
      return '<video autoplay muted loop playsinline> in a position:relative overflow:hidden hero wrapper; set video to absolute inset:0 width/height:100% object-fit:cover and overlay content above it.';
    }

    if (contentType === 'logo' || assignedRole === 'project_logo') {
      return 'Place in header/navbar. Use <img> with max-height 48px desktop and 32px mobile while preserving aspect ratio.';
    }

    if ((contentType === 'photo' || assignedRole === 'hero_image') && assignedRole === 'hero_image') {
      return 'Use as full-width hero media with object-fit:cover and ensure text overlays have contrast.';
    }

    if (contentType === 'product' || assignedRole === 'product_image') {
      return 'Use in a product showcase card on light background with subtle shadow and minimum width 400px on desktop.';
    }

    if (contentType === 'person' || assignedRole === 'team_avatar') {
      return 'Use in team/testimonial section with optional circular crop and card metadata.';
    }

    return 'Embed this asset using the exact URL and match placement intent from assigned role/instruction.';
  };

  for (const asset of assets) {
    const analysis = parseAssetAnalysis(asset.ai_analysis);
    const dominantColors = Array.isArray((analysis as any)?.dominant_colors)
      ? (analysis as any).dominant_colors.filter((c: unknown) => typeof c === 'string').slice(0, 4)
      : [];

    const meta = [
      `id=${asset.id}`,
      asset.slot_id ? `slot=${asset.slot_id}` : null,
      `source=${asset.source}`,
      `type=${asset.asset_type}`,
      `purpose=${asset.purpose ?? 'unspecified'}`,
      asset.assigned_instruction ? `section=${asset.assigned_instruction}` : null,
      `url=${asset.url || '[pending]'}`,
      asset.thumbnail_url ? `thumbnail_url=${asset.thumbnail_url}` : null,
      asset.assigned_role ? `assigned_role=${asset.assigned_role}` : null,
      asset.assigned_instruction ? `assigned_instruction=${asset.assigned_instruction}` : null,
      analysis ? `analysis_subject=${String((analysis as any).subject ?? '').slice(0, 160)}` : null,
      analysis ? `analysis_style=${String((analysis as any).style ?? '').slice(0, 80)}` : null,
      dominantColors.length ? `analysis_colors=${dominantColors.join(',')}` : null,
      analysis ? `analysis_background=${String((analysis as any).background ?? '')}` : null,
      asset.source === 'pexels' ? 'attribution_source=pexels' : null,
      `save_status=${asset.save_status}`,
    ].filter(Boolean);

    lines.push(`- ${meta.join(' | ')}`);
    lines.push(`  EMBEDDING_INSTRUCTION: ${embeddingInstructionFor(asset, analysis)}`);

    if (asset.asset_type === 'video' && asset.url) {
      lines.push(
        isRemotion
          ? `  EMBED_AS: <OffthreadVideo src='${asset.url}' muted style={{width:'100%',height:'100%',objectFit:'cover'}} /> (import OffthreadVideo from 'remotion'; wrap in <AbsoluteFill>; keep it muted — the generated audio track is the only sound).`
          : `  EMBED_AS: <div style='position:relative;overflow:hidden;width:100%;height:100vh'><video autoplay muted loop playsinline style='position:absolute;top:0;left:0;width:100%;height:100%;object-fit:cover;z-index:0' src='${asset.url}'></video><div style='position:relative;z-index:1'>[overlay content]</div></div>`,
      );
    }

    if (asset.asset_type === 'image' && asset.url) {
      lines.push(
        isRemotion
          ? `  EMBED_AS: <Img src='${asset.url}' style={{width:'100%',height:'100%',objectFit:'cover'}} /> (import Img from 'remotion').`
          : `  EMBED_AS: <img src='${asset.url}' alt='descriptive visual' style='width:100%;height:100%;object-fit:cover' loading='lazy' />`,
      );
    }

    if (asset.asset_type === 'audio' && asset.url) {
      lines.push(`  AUDIO_TRACK_TYPE: ${asset.purpose ?? 'background_music'}`);
      lines.push(`  AUDIO_DURATION_SECONDS: ${asset.audio_duration_seconds ?? asset.duration_seconds ?? 'unknown'}`);

      if (asset.assigned_instruction) {
        lines.push(`  AUDIO_PLACEMENT: ${asset.assigned_instruction}`);
      }

      lines.push(`  EMBED_AS: ${buildAudioEmbedSnippet(asset, isRemotion)}`);
    }
  }

  const audioAssets = assets.filter((a) => a.asset_type === 'audio' && a.url);
  const videoAssets = assets.filter((a) => a.asset_type === 'video');

  if (!audioDisabled && audioAssets.length > 0) {
    lines.push('=== AUDIO MANIFEST (generated with minimax/music-2.6) ===');
    lines.push(
      `This project has ${audioAssets.length} generated audio track(s). You MUST wire each one into the ${
        isRemotion ? 'composition' : 'page'
      } using its EMBED_AS snippet above. Audio files are real and final — embed the listed url directly.`,
    );

    if (videoAssets.length > 0) {
      lines.push(
        isRemotion
          ? '!!! MANDATORY AUDIO/VIDEO RULE: Because this project has a generated audio track, EVERY <OffthreadVideo> ' +
              '(or <Video>) in the composition MUST be muted (add the `muted` prop or `volume={0}`). The generated ' +
              '<Audio> track is the ONLY sound source — never let a clip soundtrack play.'
          : '!!! MANDATORY AUDIO/VIDEO RULE: Because this project has generated audio, EVERY single <video> element in the ' +
              'output MUST include the `muted` attribute (e.g. `<video autoplay muted loop playsinline>`). NEVER emit an ' +
              'unmuted <video>. The generated audio is the ONLY sound source — clashing video soundtracks are forbidden.',
      );
    }

    lines.push(
      isRemotion
        ? "AUDIO IMPLEMENTATION RULES (Remotion): (1) import { Audio } from 'remotion' and render the track as a React " +
            'component INSIDE the composition — never an HTML <audio> tag, no DOM autoplay/toggle hacks. (2) Place one ' +
            'background_music/song <Audio /> at the composition root so it spans the whole video; use volume={0.4..0.7} ' +
            'so visuals stay clear. (3) Keep every <OffthreadVideo> muted. (4) The audio url is final and stable even while it finishes ' +
            'generating — embed it directly, never substitute a different url.'
        : 'AUDIO IMPLEMENTATION RULES: (1) Every audio.play() call MUST be wrapped in `.catch(() => {})` to respect browser ' +
            'autoplay policies. (2) background_music/song: insert a hidden <audio loop> plus a fixed 🔊/🔇 toggle button at ' +
            'bottom-right (z-index high) that starts muted and unmutes on first user click. (3) sound_effect: attach to the ' +
            'relevant interactive element via addEventListener, cloning the node or resetting currentTime for rapid replays. ' +
            '(4) Never autoplay audible sound on load without a user gesture or muted-start pattern.',
    );

    // Synchronised per-scene voiceover: ordered narration clips the composition must time scenes to.
    const voiceoverClips = audioAssets
      .filter((a) => String(a.purpose ?? '').toLowerCase() === 'voiceover')
      .sort((a, b) => String(a.slot_id ?? '').localeCompare(String(b.slot_id ?? ''), undefined, { numeric: true }));

    if (isRemotion && voiceoverClips.length > 0) {
      lines.push('=== SYNCHRONISED VOICEOVER (per-scene narration) ===');
      lines.push(
        `This project has ${voiceoverClips.length} ORDERED voiceover clip(s) — one spoken line per scene. The audio is ` +
          'scripted NARRATION, not a music bed. Build the video so each scene lasts EXACTLY as long as its narration ' +
          'clip, giving perfect voice↔visual sync:',
      );
      voiceoverClips.forEach((clip, i) => {
        lines.push(
          `  SCENE ${i + 1}: url=${clip.url} | est_seconds=${
            clip.audio_duration_seconds ?? clip.duration_seconds ?? '?'
          } | script="${(clip.assigned_instruction ?? '').slice(0, 200)}"`,
        );
      });
      lines.push(
        `🚨 THESE ${voiceoverClips.length} CLIP(S) ARE THE ONLY VOICEOVER THAT EXISTS. There is NO way to request more, and ` +
          'NO tag or tool generates voiceover on demand. NEVER emit <generate_voiceover>, <detect_voiceover_need>, ' +
          '<generate_narration>, <request_voiceover> or any similar tag — no such tag exists, it does NOTHING, and writing ' +
          'one is a hallucination. Build EXACTLY ONE scene per clip listed above, in order, using ONLY these exact url ' +
          'values. If the story you planned has MORE beats than there are clips, MERGE beats so the scene count equals the ' +
          'clip count. NEVER add a scene that plays an audio url not listed here, and NEVER leave a scene silent expecting a ' +
          'clip to arrive later.',
      );
      lines.push(
        "SYNC IMPLEMENTATION (mandatory): (1) add \"@remotion/media-utils\" to package.json (same version family as remotion). " +
          '(2) On the <Composition>, use an async calculateMetadata that measures every clip with ' +
          'getAudioDurationInSeconds(url), stores the per-scene seconds, and sets durationInFrames = Math.round(sum * fps). ' +
          "(3) Render scenes with <Series>: each <Series.Sequence durationInFrames={Math.round(sceneSeconds * fps)}> holds " +
          "that scene's visuals AND its narration <Audio src={sceneUrl} />, so scene N's voice plays exactly while scene N " +
          'is on screen. (4) Pass the measured per-scene durations through inputProps. (5) Optionally add on-screen captions ' +
          'of each script line, timed to its scene. (6) If a background_music track is ALSO present, keep it at volume={0.15} ' +
          'so the narration stays clear. Never drop or reorder the voiceover clips.',
      );
    }
  } else if (audioDisabled) {
    lines.push('Audio is disabled for this build mode. Do not generate, embed, or reference audio tracks.');
  }

  lines.push('Never use placeholder, Unsplash, Picsum, or external temporary URLs.');
  lines.push(
    'Some assets may show save_status=pending — their url is FINAL and stable. ALWAYS embed the listed url directly ' +
      '(the asset briefly shows a loading placeholder, then the real media appears automatically). Never skip a pending ' +
      'asset, never leave a section empty, and never substitute a different URL.',
  );

  if (context === 'app') {
    lines.push(
      'App context: prefer portrait 9:16 video URLs in app screens (onboarding/hero) and avoid landscape-only substitutions.',
    );
  } else if (context === 'website') {
    lines.push('Website context: prefer landscape 16:9 video URLs for hero/background sections.');
  }

  lines.push('Use ONLY URLs listed in this manifest. Never invent new external image or video URLs.');

  if (relationships) {
    const rel = parseJsonArray(relationships.asset_relationships_json)
      .map((item) => JSON.stringify(item))
      .slice(0, 10);
    const missing = parseJsonArray(relationships.missing_assets_json)
      .map((item) => String(item))
      .slice(0, 8);
    const palette = parseJsonArray(relationships.color_palette_json)
      .map((item) => String(item))
      .filter(Boolean)
      .slice(0, 6);

    lines.push('=== ASSET RELATIONSHIPS ===');

    if (rel.length > 0) {
      lines.push(...rel.map((r) => `- ${r}`));
    }

    if (missing.length > 0) {
      lines.push(`Missing assets to close visual gaps: ${missing.join(', ')}`);
    }

    if (palette.length > 0) {
      lines.push(`Suggested palette coherence set: ${palette.join(', ')}`);
    }

    if (relationships.dominant_style) {
      lines.push(`Overall visual style to match: ${relationships.dominant_style}`);
    }

    if (relationships.recommended_layout) {
      lines.push(`Suggested layout: ${relationships.recommended_layout}`);
    }
  }

  // Final usage checklist — forces the model to account for every visual asset.
  if (visualAssetsForContract.length > 0) {
    lines.push('=== USAGE CHECKLIST (every line MUST be satisfied in your output) ===');

    for (const a of visualAssetsForContract) {
      lines.push(`[ ] slot "${a.slot_id ?? a.purpose ?? a.id}" → embed url ${a.url}`);
    }
    lines.push(
      `Total: ${visualAssetsForContract.length} asset(s) that MUST each appear exactly once in the final code.`,
    );
  }

  return `<asset_manifest>\n${lines.join('\n')}\n</asset_manifest>`;
}

function normalizeRole(value: string | null | undefined): string {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function isRoleCovered(assignedRole: string | null | undefined, purpose: VisualIntentAssetPlan['purpose']): boolean {
  const role = normalizeRole(assignedRole);

  if (!role) {
    return false;
  }

  const roleMap: Record<VisualIntentAssetPlan['purpose'], string[]> = {
    hero_banner: ['hero_banner', 'hero_image', 'hero', 'banner'],
    background: ['background', 'bg', 'background_image', 'background_video'],
    product_shot: ['product_shot', 'product_image', 'product'],
    gallery: ['gallery', 'gallery_image'],
    avatar: ['avatar', 'team_avatar', 'profile_photo', 'team_photo'],
    icon: ['icon', 'favicon', 'app_icon', 'project_logo', 'logo'],
    decoration: ['decoration', 'brand_reference', 'brand_style', 'ornament'],
    demo_video: ['demo_video', 'product_demo', 'video_demo'],
    explainer_video: ['explainer_video', 'explainer', 'promo_video'],
  };

  return roleMap[purpose].includes(role);
}

function capPlannedAssetsForPlanTier(planTier: string, assets: VisualIntentAssetPlan[]): VisualIntentAssetPlan[] {
  const limits = getVisualPlanLimits(planTier);
  const maxImages = Math.max(0, limits.maxImagesPerBuild);
  const maxVideos = Math.max(0, limits.maxVideosPerBuild);

  let imageCount = 0;
  let videoCount = 0;

  const selected: VisualIntentAssetPlan[] = [];

  for (const asset of assets) {
    if (asset.type === 'video') {
      if (videoCount >= maxVideos) {
        continue;
      }

      videoCount += 1;
    } else {
      if (imageCount >= maxImages) {
        continue;
      }

      imageCount += 1;
    }

    selected.push(asset);

    if (imageCount >= maxImages && videoCount >= maxVideos) {
      break;
    }
  }

  return selected;
}

/**
 * Insert a pending asset row immediately with a stable /asset/:id URL but no bytes
 * yet. The manifest is built from these rows so the LLM embeds the final URL on the
 * first build; the actual bytes are generated in the background via
 * materializePlannedAsset(..., existingAssetId) and the /asset/:id route serves a
 * loading placeholder until they land.
 */
async function createPendingPlannedAssetRow(params: {
  env: Env;
  projectId: string;
  userId: string;
  planAsset: VisualIntentAssetPlan;
}): Promise<ProjectAssetRow> {
  const { env, projectId, userId, planAsset } = params;
  const assetId = newId('ast');
  const assetType: AssetType = planAsset.type === 'video' ? 'video' : planAsset.type === '3d' ? '3d' : 'image';
  const ext = assetType === 'video' ? 'mp4' : assetType === '3d' ? 'html' : 'png';
  const mimeType = assetType === 'video' ? 'video/mp4' : assetType === '3d' ? 'text/html; charset=utf-8' : 'image/png';

  return createOrUpdateAssetRecord(env, {
    id: assetId,
    projectId,
    userId,
    source: 'ai_generated',
    assetType,
    purpose: planAsset.purpose,
    assignedInstruction: planAsset.placement || null,
    filename: `${assetId}.${ext}`,
    originalName: `${planAsset.id}.${ext}`,
    extension: ext,
    mimeType,
    url: buildAssetPublicUrl(env, assetId),
    thumbnailUrl: buildAssetPublicUrl(env, assetId, 'thumb'),
    storageKey: '',
    thumbnailKey: null,
    promptUsed: planAsset.description,
    width: planAsset.dimensions.width,
    height: planAsset.dimensions.height,
    slotId: planAsset.id,
    saveStatus: 'pending',
  });
}

async function materializePlannedAsset(params: {
  env: Env;
  projectId: string;
  user: { id: string; planTier: string };
  plannerContext: 'website' | 'app' | 'mixed';
  planAsset: VisualIntentAssetPlan;
  existingAssetId?: string;
}): Promise<ProjectAssetRow> {
  const { env, projectId, user, plannerContext, planAsset, existingAssetId } = params;

  const tryPexels = async () =>
    fetchAndStorePexelsAsset({
      env,
      projectId,
      userId: user.id,
      assetType: planAsset.type === 'video' ? 'video' : 'image',
      purpose: planAsset.purpose,
      description: planAsset.description,
      aspectRatio: planAsset.aspect_ratio,
      dimensions: planAsset.dimensions,
      existingAssetId,
    });

  const tryGenerate = async () => {
    if (planAsset.type === 'video') {
      return createPendingGeneratedVideoAsset({
        env,
        projectId,
        userId: user.id,
        planTier: user.planTier,
        contextType: plannerContext,
        asset: planAsset,
        existingAssetId,
      });
    }

    if (planAsset.type === '3d') {
      return createThreeJsAsset({
        env,
        projectId,
        userId: user.id,
        asset: planAsset,
        existingAssetId,
      });
    }

    return generateAndStoreImageAsset({
      env,
      projectId,
      userId: user.id,
      planTier: user.planTier,
      contextType: plannerContext,
      asset: planAsset,
      existingAssetId,
    });
  };

  const fallbackGradient = async () =>
    createGradientFallbackAsset({
      env,
      projectId,
      userId: user.id,
      purpose: planAsset.purpose,
      description: planAsset.description,
      assetType: planAsset.type === 'video' ? 'video' : 'image',
      existingAssetId,
    });

  const executeStep = async (name: string, fn: () => Promise<ProjectAssetRow | null>) => {
    try {
      return await fn();
    } catch (err) {
      console.error(
        `[media] materializePlannedAsset: step=${name} project=${projectId} assetId=${planAsset.id} FAILED:`,
        err,
      );
      return null;
    }
  };

  let saved: ProjectAssetRow | null = null;

  if (planAsset.type === '3d') {
    saved = await executeStep('threejs-generate', tryGenerate);

    if (!saved) {
      saved = await executeStep('gradient-fallback', fallbackGradient);
    }

    if (!saved) {
      throw new Error('3D asset generation failed with no fallback available.');
    }

    return saved;
  }

  if (planAsset.source_preference === 'generate') {
    saved = await executeStep('generate-primary', tryGenerate);

    if (!saved) {
      saved = await executeStep('pexels-fallback', tryPexels);
    }
  } else if (planAsset.source_preference === 'stock') {
    saved = await executeStep('pexels-primary', tryPexels);

    if (!saved) {
      saved = await executeStep('generate-fallback', tryGenerate);
    }
  } else {
    saved = await executeStep('pexels-primary', tryPexels);

    if (!saved) {
      saved = await executeStep('generate-fallback', tryGenerate);
    }
  }

  if (!saved) {
    saved = await executeStep('gradient-fallback', fallbackGradient);
  }

  if (!saved) {
    throw new Error('All asset materialization paths failed.');
  }

  return saved;
}

export async function runVisualAssetPipeline(params: {
  env: Env;
  projectId: string | null | undefined;
  user: { id: string; planTier: string };
  promptText: string;

  /** Resolved build mode (e.g. 'video'/'animation' use Remotion-aware audio guidance). */
  buildMode?: string;
}): Promise<{
  assignedBlock: string | null;
  manifestBlock: string | null;
  createdAssets: ProjectAssetRow[];
  planner: VisualIntentResult | null;

  /** Generates the actual bytes for the pending asset rows. Run via ctx.waitUntil so the chat responds immediately. */
  fulfill: () => Promise<void>;
}> {
  const { env, projectId, user, promptText, buildMode } = params;
  const visualLimits = getVisualPlanLimits(user.planTier);

  const videoReplacement = detectVideoReplacementRequest(promptText);
  const normalizedPromptText = videoReplacement.cleanedPrompt || promptText;

  if (!projectId?.startsWith('p_')) {
    return { assignedBlock: null, manifestBlock: null, createdAssets: [], planner: null, fulfill: async () => {} };
  }

  /*
   * On continuation / autofix / empty turns we skip NEW asset planning + generation,
   * but we MUST still surface the project's EXISTING assets (images, videos, and
   * especially async-generated audio) so the LLM keeps the asset URLs in context.
   * Large builds (Remotion video/animation, slide decks) routinely auto-continue
   * across several segments; without this the continuation turns would drop the
   * asset manifest entirely and the model would finish the build with the
   * generated audio/video left unused ("the assets from the manifest are missing").
   */
  if (shouldSkipVisualPipeline(normalizedPromptText)) {
    try {
      const [assignedAssets, existingAssets] = await Promise.all([
        getAssignedAssets(env, projectId),
        listProjectAssets(env, projectId),
      ]);
      const [brand, relationships] = await Promise.all([
        getProjectBrand(env, projectId),
        getProjectAssetRelationships(env, projectId),
      ]);

      return {
        assignedBlock: buildAssignedAssetsPromptBlock(assignedAssets),
        manifestBlock: buildAssetManifestPromptBlock(existingAssets, null, brand, relationships, buildMode),
        createdAssets: [],
        planner: null,
        fulfill: async () => {},
      };
    } catch (err) {
      console.error(`[MediaPipeline] existing-asset manifest load failed for ${projectId}:`, err);
      return { assignedBlock: null, manifestBlock: null, createdAssets: [], planner: null, fulfill: async () => {} };
    }
  }

  console.log(
    `[MediaPipeline] start project=${projectId} plan=${user.planTier} caps(images=${visualLimits.maxImagesPerBuild},videos=${visualLimits.maxVideosPerBuild})`,
  );

  const [assignedAssets, existingAssets] = await Promise.all([
    getAssignedAssets(env, projectId),
    listProjectAssets(env, projectId),
  ]);
  const assignedBlock = buildAssignedAssetsPromptBlock(assignedAssets);
  const audioDisabled = isAudioDisabledBuildMode(buildMode);

  /*
   * Only auto-generate sound when it is intrinsic to the deliverable (video / animation /
   * game build modes) OR the user explicitly asked for music/sound. Ordinary websites,
   * portfolios and marketing pages must NOT get surprise background music — otherwise the
   * "Generating background music…" toast appears on builds the user never wanted audio on.
   */
  const audioContextAllowed = isAudioFirstBuildMode(buildMode) || detectExplicitAudioRequest(normalizedPromptText);

  const planner = await runVisualIntentDetection({
    env,
    promptText: normalizedPromptText,
    assignedAssets,
    planTier: user.planTier,
  });

  const plannedAssets = capPlannedAssetsForPlanTier(user.planTier, planner.assets);
  console.log(
    `[MediaPipeline] planner proposed=${planner.assets.length} selected=${plannedAssets.length} project=${projectId}`,
  );

  const createdAssets: ProjectAssetRow[] = [];

  /*
   * Byte generation for every planned asset is deferred to run AFTER the chat
   * response starts (via the returned fulfill() + ctx.waitUntil). The sync phase
   * only inserts lightweight "pending" rows with stable /asset/:id URLs so the
   * manifest is complete and the first build embeds the final URLs. This both
   * keeps the request fast (no Worker timeout) and guarantees assets appear in code.
   */
  const backgroundTasks: Array<() => Promise<void>> = [];

  const strictRequirements = detectStrictMediaRequirements(normalizedPromptText);

  if (strictRequirements.length > 0) {
    for (const requirement of strictRequirements) {
      const alreadyCovered = existingAssets.some((asset) => matchesStrictRequirement(asset, requirement));

      if (alreadyCovered) {
        continue;
      }

      try {
        const planAsset = strictRequirementToPlanAsset(requirement);
        const pending = await createPendingPlannedAssetRow({ env, projectId, userId: user.id, planAsset });
        createdAssets.push(pending);
        existingAssets.unshift(pending);
        backgroundTasks.push(() =>
          materializePlannedAsset({
            env,
            projectId,
            user,
            plannerContext: planner.context,
            planAsset,
            existingAssetId: pending.id,
          })
            .then(() => undefined)
            .catch((err) => {
              console.error(
                `[MediaPipeline] strict requirement fulfillment failed for ${projectId}/${pending.id}:`,
                err,
              );
            }),
        );
      } catch (err) {
        console.error(`[MediaPipeline] strict requirement materialization failed for ${projectId}:`, err);
      }
    }
  }

  if (videoReplacement.requested) {
    /*
     * Video replacement swaps an existing video URL in the project files. It is
     * deferred entirely to the background — the old video keeps working until the
     * new one is generated and the URL is swapped in place.
     */
    backgroundTasks.push(async () => {
      try {
        const candidateVideo =
          (videoReplacement.targetAssetId
            ? existingAssets.find(
                (asset) =>
                  asset.asset_type === 'video' && asset.is_deleted === 0 && asset.id === videoReplacement.targetAssetId,
              )
            : null) ?? existingAssets.find((asset) => asset.asset_type === 'video' && asset.is_deleted === 0);

        if (candidateVideo) {
          await replaceProjectVideoAsset({
            env,
            projectId,
            userId: user.id,
            planTier: user.planTier,
            targetAssetId: candidateVideo.id,
            description: videoReplacement.description,
            sourcePreference: videoReplacement.sourcePreference,
            contextType: planner.context,
          });
        } else {
          const replacementPlan: VisualIntentAssetPlan = {
            id: 'chat_requested_video',
            type: 'video',
            purpose: planner.context === 'app' ? 'demo_video' : 'background',
            description: videoReplacement.description,
            style: 'cinematic',
            source_preference: videoReplacement.sourcePreference,
            use_uploaded_asset: null,
            dimensions: planner.context === 'app' ? { width: 1080, height: 1920 } : { width: 1920, height: 1080 },
            aspect_ratio: planner.context === 'app' ? '9:16' : '16:9',
            placement:
              planner.context === 'app' ? 'Primary mobile hero/onboarding area.' : 'Primary hero background section.',
          };

          await materializePlannedAsset({
            env,
            projectId,
            user,
            plannerContext: planner.context,
            planAsset: replacementPlan,
          });
        }
      } catch (err) {
        console.error(`[MediaPipeline] video replacement failed for ${projectId}:`, err);
      }
    });
  }

  if (planner.needs_visuals) {
    for (const planAsset of plannedAssets) {
      if (planAsset.use_uploaded_asset) {
        continue;
      }

      const roleAlreadyCovered = assignedAssets.some((a) => isRoleCovered(a.assigned_role, planAsset.purpose));

      if (roleAlreadyCovered) {
        continue;
      }

      const purposeAlreadyCovered = existingAssets.some(
        (a) => a.save_status !== 'save_failed' && normalizeRole(a.purpose) === normalizeRole(planAsset.purpose),
      );

      if (purposeAlreadyCovered) {
        continue;
      }

      try {
        const pending = await createPendingPlannedAssetRow({ env, projectId, userId: user.id, planAsset });
        createdAssets.push(pending);
        existingAssets.unshift(pending);
        backgroundTasks.push(() =>
          materializePlannedAsset({
            env,
            projectId,
            user,
            plannerContext: planner.context,
            planAsset,
            existingAssetId: pending.id,
          })
            .then(() => undefined)
            .catch((err) => {
              console.error(`[MediaPipeline] asset fulfillment failed for ${projectId}/${pending.id}:`, err);
            }),
        );
      } catch (err) {
        console.error(`[MediaPipeline] asset materialization failed for ${projectId}:`, err);
      }
    }
  }

  /*
   * Audio Intelligence: generate planned audio tracks (background_music /
   * sound_effect / song). Pending rows are inserted synchronously so the tracks appear
   * in the asset manifest + Media Panel; bytes are generated in the background.
   */
  const audioLimit = getAudioTrackLimit(user.planTier);

  if (
    audioContextAllowed &&
    !audioDisabled &&
    planner.audio_plan?.needs_audio &&
    audioLimit !== 0 &&
    planner.audio_plan.tracks.length > 0
  ) {
    const tracksToGenerate =
      audioLimit < 0 ? planner.audio_plan.tracks : planner.audio_plan.tracks.slice(0, audioLimit);

    /*
     * Do not globally short-circuit when any audio exists; we still need to
     * generate missing planned track types (e.g. sound effect failed earlier while
     * background_music succeeded). Only skip when the same track type already
     * exists and is not failed.
     */
    const existingAudioKinds = new Set(
      existingAssets
        .filter((a) => a.asset_type === 'audio' && a.save_status !== 'save_failed')
        .map((a) => String(a.purpose || '').toLowerCase())
        .filter(Boolean),
    );

    const missingTracks = tracksToGenerate.filter((track) => !existingAudioKinds.has(String(track.type).toLowerCase()));

    console.log(
      `[MediaPipeline] audio planned=${planner.audio_plan.tracks.length} selected=${tracksToGenerate.length} missing=${missingTracks.length} project=${projectId}`,
    );

    for (const track of missingTracks) {
      try {
        const pending = await createPendingAudioRow({ env, projectId, userId: user.id, track });
        createdAssets.push(pending);
        existingAssets.unshift(pending);

        /*
         * minimax/music-2.6 blocks for 90-101s — far beyond the Pages waitUntil
         * budget — so generation is offloaded to the collab worker's AudioJobRoom
         * Durable Object, which runs the job on an alarm and writes the bytes to
         * R2 + flips save_status to 'saved' when done.
         */
        backgroundTasks.push(() =>
          enqueueAudioJob({ env, projectId, userId: user.id, asset: pending, track })
            .then(() => undefined)
            .catch((err) => {
              console.error(`[MediaPipeline] audio enqueue failed for ${projectId}/${pending.id}:`, err);
            }),
        );
      } catch (err) {
        console.error(`[MediaPipeline] audio materialization failed for ${projectId}:`, err);
      }
    }
  }

  // ── Synchronised voiceover narration (per-scene TTS) ──────────────────────
  // When the plan carries a narration script, create ordered pending voiceover
  // rows now (so they appear in the manifest this turn) and synthesise the bytes
  // in the background. Each scene becomes one clip the composition times to.
  if (audioContextAllowed && !audioDisabled && audioLimit !== 0 && planner.audio_plan?.narration?.scenes?.length) {
    const alreadyHasVoiceover = existingAssets.some(
      (a) =>
        a.asset_type === 'audio' &&
        String(a.purpose ?? '').toLowerCase() === 'voiceover' &&
        a.save_status !== 'save_failed',
    );

    if (!alreadyHasVoiceover) {
      try {
        const { rows, lang } = await createPendingVoiceoverScenes({
          env,
          projectId,
          userId: user.id,
          narration: planner.audio_plan.narration,
        });

        for (const row of rows) {
          createdAssets.push(row);
          existingAssets.unshift(row);
        }

        if (rows.length > 0) {
          backgroundTasks.push(() =>
            fulfillVoiceoverScenes(env, rows, lang).catch((err) =>
              console.error(`[MediaPipeline] voiceover fulfill failed for ${projectId}:`, err),
            ),
          );
        }
      } catch (err) {
        console.error(`[MediaPipeline] voiceover planning failed for ${projectId}:`, err);
      }
    }
  }

  const [allAssets, brand, relationships] = await Promise.all([
    listProjectAssets(env, projectId),
    getProjectBrand(env, projectId),
    getProjectAssetRelationships(env, projectId),
  ]);
  const manifestBlock = buildAssetManifestPromptBlock(allAssets, planner.context, brand, relationships, buildMode);

  const fulfill = async () => {
    await Promise.allSettled(backgroundTasks.map((task) => task()));

    // best-effort job processing for any pending video jobs
    await processPendingVideoJobs(env, projectId).catch(() => undefined);
  };

  return { assignedBlock, manifestBlock, createdAssets, planner, fulfill };
}
