import { json, type ActionFunctionArgs } from '@remix-run/cloudflare';
import { requireAuth } from '~/lib/middleware/auth';
import {
  assignAsset,
  getAssetById,
  hasProjectAccess,
  isAssetReferencedInProjectFiles,
  softDeleteAsset,
} from '~/lib/media';

export async function action({ request, params, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const projectId = params.id;
  const assetId = params.assetId;

  if (!projectId || !assetId) {
    return json({ error: 'missing projectId or assetId' }, { status: 400 });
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

  const asset = await getAssetById(env, assetId);
  if (!asset || asset.project_id !== projectId) {
    return json({ error: 'asset not found' }, { status: 404 });
  }

  if (request.method === 'PATCH') {
    let body: { intent?: string; assignedRole?: string | null; assignedInstruction?: string | null };

    try {
      body = await request.json();
    } catch {
      return json({ error: 'invalid JSON payload' }, { status: 400 });
    }

    const intent = String(body.intent ?? 'assign');
    if (intent !== 'assign') {
      return json({ error: `unknown intent: ${intent}` }, { status: 400 });
    }

    const assignedRole = (body.assignedRole ?? '').toString().trim() || null;
    const assignedInstruction = (body.assignedInstruction ?? '').toString().trim() || null;

    const updated = await assignAsset(env, projectId, assetId, assignedRole, assignedInstruction);

    const confirmation = assignedRole
      ? `✓ ${updated.original_name ?? updated.filename} assigned as ${assignedRole}. The AI will use this in all future builds.`
      : `✓ Assignment cleared for ${updated.original_name ?? updated.filename}.`;

    return json({ ok: true, asset: updated, confirmation });
  }

  if (request.method === 'DELETE') {
    const url = new URL(request.url);
    const force = url.searchParams.get('force') === '1';

    const inUse = asset.url ? await isAssetReferencedInProjectFiles(env, projectId, asset.url) : false;

    if (inUse && !force) {
      return json(
        {
          error: 'asset_in_use',
          message: 'This asset is used in your project. Removing it will break that reference. Continue?',
        },
        { status: 409 },
      );
    }

    await softDeleteAsset(env, projectId, assetId);

    return json({ ok: true, deleted: assetId, inUse });
  }

  return json({ error: 'method not allowed' }, { status: 405 });
}
