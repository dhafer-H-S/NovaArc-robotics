/**
 * GET  /api/me/settings/add-ons  — read add-on feature settings
 * PATCH /api/me/settings/add-ons — update add-on settings
 */
import type { ActionFunctionArgs, LoaderFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { queryOne, execute, errorResponse, parseJson, stringifyJson } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';

interface AddOnsSettings {
  dynamicReasoning: boolean;
  imageGeneration: boolean;
}

const DEFAULTS: AddOnsSettings = {
  dynamicReasoning: false,
  imageGeneration: false,
};

export async function loader({ request, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  const row = await queryOne<{ add_ons_json: string }>(
    env.DB,
    `SELECT add_ons_json FROM user_settings WHERE user_id = ?`,
    user.id,
  );

  const settings: AddOnsSettings = {
    ...DEFAULTS,
    ...parseJson<Partial<AddOnsSettings>>(row?.add_ons_json ?? null, {}),
  };

  return new Response(JSON.stringify({ settings }), {
    status: 200, headers: { 'Content-Type': 'application/json' },
  });
}

export async function action({ request, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  if (request.method.toUpperCase() !== 'PATCH') {
    return errorResponse('method_not_allowed', 'Use PATCH', 405, requestId);
  }

  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  const body = await request.json<Partial<AddOnsSettings>>().catch(() => null);
  if (!body || typeof body !== 'object') {
    return errorResponse('invalid_payload', 'Invalid JSON body', 400, requestId);
  }

  const row = await queryOne<{ add_ons_json: string }>(
    env.DB,
    `SELECT add_ons_json FROM user_settings WHERE user_id = ?`,
    user.id,
  );

  const current = parseJson<AddOnsSettings>(row?.add_ons_json ?? null, { ...DEFAULTS });
  const merged: AddOnsSettings = {
    dynamicReasoning: typeof body.dynamicReasoning === 'boolean' ? body.dynamicReasoning : current.dynamicReasoning,
    imageGeneration: typeof body.imageGeneration === 'boolean' ? body.imageGeneration : current.imageGeneration,
  };

  await execute(
    env.DB,
    `INSERT INTO user_settings (user_id, add_ons_json, updated_at)
     VALUES (?, ?, datetime('now'))
     ON CONFLICT(user_id) DO UPDATE SET add_ons_json = excluded.add_ons_json, updated_at = datetime('now')`,
    user.id, stringifyJson(merged),
  );

  return new Response(JSON.stringify({ updated: true, settings: merged }), {
    status: 200, headers: { 'Content-Type': 'application/json' },
  });
}
