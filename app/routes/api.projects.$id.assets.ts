import { json, type ActionFunctionArgs, type LoaderFunctionArgs } from '@remix-run/cloudflare';
import { requireAuth } from '~/lib/middleware/auth';
import {
  analyzeUploadedAssetContext,
  getMediaUsageSummary,
  getProjectAssetRelationships,
  getProjectBrand,
  hasProjectAccess,
  listProjectAssets,
  processPendingVideoJobs,
  replaceProjectVideoAsset,
  uploadUserAsset,
} from '~/lib/media';

function groupAssetsBySource(assets: Awaited<ReturnType<typeof listProjectAssets>>) {
  return {
    user_upload: assets.filter((a) => a.source === 'user_upload'),
    ai_generated: assets.filter((a) => a.source === 'ai_generated'),
    pexels: assets.filter((a) => a.source === 'pexels'),
  };
}

export async function loader({ request, params, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const projectId = params.id;

  if (!projectId) {
    return json({ error: 'missing project id' }, { status: 400 });
  }

  let user;
  try {
    user = await requireAuth(request, env);
  } catch (r) {
    return r as Response;
  }

  const allowed = await hasProjectAccess(env, projectId, user.id, user.role);
  if (!allowed) {
    return json({ error: 'not found' }, { status: 404 });
  }

  // Fallback strategy requested by spec: poll pending video jobs while panel is active.
  await processPendingVideoJobs(env, projectId).catch(() => undefined);

  const [assets, usage, brand, relationships] = await Promise.all([
    listProjectAssets(env, projectId),
    getMediaUsageSummary(env, user.id, user.planTier),
    getProjectBrand(env, projectId).catch(() => null),
    getProjectAssetRelationships(env, projectId).catch(() => null),
  ]);

  const availabilityPairs = await Promise.all(
    assets.map(async (asset) => {
      if (!asset.storage_key) return [asset.id, false] as const;
      const head = await env.R2.head(asset.storage_key).catch(() => null);
      return [asset.id, !!head] as const;
    }),
  );

  const availability = new Map<string, boolean>(availabilityPairs);
  const enrichedAssets = assets.map((asset) => ({
    ...asset,
    available: availability.get(asset.id) ?? false,
  }));

  return json({
    usage,
    brand,
    relationships,
    assets: enrichedAssets,
    uploaded: enrichedAssets.filter((a) => a.source === 'user_upload'),
    generated: enrichedAssets.filter((a) => a.source === 'ai_generated' && a.asset_type !== 'audio'),
    stock: enrichedAssets.filter((a) => a.source === 'pexels'),
    audio: enrichedAssets.filter((a) => a.asset_type === 'audio'),
    sections: {
      user_upload: enrichedAssets.filter((a) => a.source === 'user_upload'),
      ai_generated: enrichedAssets.filter((a) => a.source === 'ai_generated' && a.asset_type !== 'audio'),
      pexels: enrichedAssets.filter((a) => a.source === 'pexels'),
      audio: enrichedAssets.filter((a) => a.asset_type === 'audio'),
    },
  });
}

export async function action({ request, params, context }: ActionFunctionArgs) {
  if (request.method !== 'POST') {
    return json({ error: 'method not allowed' }, { status: 405 });
  }

  const env = context.cloudflare.env;
  const projectId = params.id;

  if (!projectId) {
    return json({ error: 'missing project id' }, { status: 400 });
  }

  let user;
  try {
    user = await requireAuth(request, env);
  } catch (r) {
    return r as Response;
  }

  const allowed = await hasProjectAccess(env, projectId, user.id, user.role);
  if (!allowed) {
    return json({ error: 'not found' }, { status: 404 });
  }

  let fd: FormData;
  try {
    fd = await request.formData();
  } catch {
    return json({ error: 'invalid multipart payload' }, { status: 400 });
  }

  const intent = String(fd.get('intent') ?? 'upload');

  if (intent === 'replace_video_generate' || intent === 'replace_video_pexels') {
    const targetAssetId = String(fd.get('assetId') ?? '').trim();
    const prompt = String(fd.get('prompt') ?? '').trim();

    if (!targetAssetId) {
      return json({ error: 'assetId is required for video replacement.' }, { status: 400 });
    }

    const sourcePreference = intent === 'replace_video_pexels' ? 'stock' : 'generate';
    const lowered = prompt.toLowerCase();
    const contextType = /\bapp\b|\bmobile\b|\bportrait\b|\bonboarding\b/.test(lowered) ? 'app' : 'website';

    const replacement = await replaceProjectVideoAsset({
      env,
      projectId,
      userId: user.id,
      planTier: user.planTier,
      targetAssetId,
      description: prompt || (sourcePreference === 'stock' ? 'cinematic stock background video' : 'cinematic replacement video'),
      sourcePreference,
      contextType,
    }).catch((err) => {
      console.error(`[MediaAPI] replace video failed for ${projectId}/${targetAssetId}:`, err);
      return null;
    });

    if (!replacement) {
      return json({ error: 'Video replacement failed. Try a different prompt or source.' }, { status: 400 });
    }

    const [assets, usage, brand, relationships] = await Promise.all([
      listProjectAssets(env, projectId),
      getMediaUsageSummary(env, user.id, user.planTier),
      getProjectBrand(env, projectId).catch(() => null),
      getProjectAssetRelationships(env, projectId).catch(() => null),
    ]);

    return json({
      ok: true,
      replacement,
      usage,
      brand,
      relationships,
      assets,
      uploaded: assets.filter((a) => a.source === 'user_upload'),
      generated: assets.filter((a) => a.source === 'ai_generated'),
      stock: assets.filter((a) => a.source === 'pexels'),
      sections: groupAssetsBySource(assets),
      confirmation: replacement.pending
        ? 'Generating replacement video. We will update the panel when it is ready.'
        : replacement.filesUpdated
          ? 'Video replaced and project files were updated to the new URL.'
          : 'Video replaced. Assign it in the builder if you want to use it in a different section.',
    });
  }

  if (intent !== 'upload') {
    return json({ error: `unknown intent: ${intent}` }, { status: 400 });
  }

  const single = fd.get('file');
  const multi = fd.getAll('files');
  const files: File[] = [];

  if (single instanceof File) files.push(single);
  for (const item of multi) {
    if (item instanceof File) files.push(item);
  }

  if (files.length === 0) {
    return json({ error: 'no files provided' }, { status: 400 });
  }

  const assignedRole = String(fd.get('assignedRole') ?? '').trim() || null;
  const assignedInstruction = String(fd.get('assignedInstruction') ?? '').trim() || null;
  const purpose = String(fd.get('purpose') ?? '').trim() || null;
  const replaceAssetId = String(fd.get('replaceAssetId') ?? '').trim() || null;

  const thumbnail = fd.get('thumbnail');
  const thumbnailFile = thumbnail instanceof File ? thumbnail : null;

  const savedAssets = [];

  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    const thumbForCurrent = i === 0 ? thumbnailFile : null;

    try {
      const saved = await uploadUserAsset({
        env,
        projectId,
        userId: user.id,
        planTier: user.planTier,
        file,
        thumbnailFile: thumbForCurrent,
        assignedRole,
        assignedInstruction,
        purpose,
        replaceAssetId,
      });

      savedAssets.push(saved);

      // Async, non-blocking enrichment: AI vision analysis and relationship synthesis.
      // Upload completes immediately; analysis updates arrive via websocket shortly after.
      void analyzeUploadedAssetContext({
        env,
        projectId,
        assetId: saved.id,
      }).catch((err) => {
        console.error(`[MediaUpload] async asset analysis failed for ${saved.id}:`, err);
      });
    } catch (err) {
      return json(
        {
          error: err instanceof Error ? err.message : 'upload failed',
          failedFile: file.name,
        },
        { status: 400 },
      );
    }
  }

  const [assets, usage, brand, relationships] = await Promise.all([
    listProjectAssets(env, projectId),
    getMediaUsageSummary(env, user.id, user.planTier),
    getProjectBrand(env, projectId).catch(() => null),
    getProjectAssetRelationships(env, projectId).catch(() => null),
  ]);

  return json({
    ok: true,
    uploaded: savedAssets,
    usage,
    brand,
    relationships,
    assets,
    generated: assets.filter((a) => a.source === 'ai_generated'),
    stock: assets.filter((a) => a.source === 'pexels'),
    sections: groupAssetsBySource(assets),
  });
}
