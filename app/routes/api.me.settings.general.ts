/**
 * GET  /api/me/settings/general  — read general settings
 * PATCH /api/me/settings/general — update general settings
 */
import type { ActionFunctionArgs, LoaderFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { queryOne, execute, errorResponse, parseJson, stringifyJson } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';

interface GeneralSettings {
  theme: string;
  showTokenUsageInChat: boolean;
  soundNotification: boolean;
  defaultModel: string;
  editorLineWrapping: boolean;
  showOpenSourceDesignSystems: boolean;
  locale: string;
  timezone: string;
}

const DEFAULTS: GeneralSettings = {
  theme: 'dark',
  showTokenUsageInChat: false,
  soundNotification: false,
  defaultModel: 'claude-opus-4.8',
  editorLineWrapping: true,
  showOpenSourceDesignSystems: false,
  locale: 'en-US',
  timezone: 'UTC',
};

const ALLOWED_KEYS = [
  'theme', 'showTokenUsageInChat', 'soundNotification',
  'defaultModel', 'editorLineWrapping', 'showOpenSourceDesignSystems',
] as const;

export async function loader({ request, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  const row = await queryOne<{ general_json: string; locale: string; timezone: string }>(
    env.DB,
    `SELECT us.general_json, u.locale, u.timezone
     FROM user_settings us JOIN users u ON u.id = us.user_id
     WHERE us.user_id = ?`,
    user.id,
  );

  const stored = row ? parseJson<Partial<GeneralSettings>>(row.general_json, {}) : {};
  const settings: GeneralSettings = {
    ...DEFAULTS,
    ...stored,
    locale: row?.locale ?? DEFAULTS.locale,
    timezone: row?.timezone ?? DEFAULTS.timezone,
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

  const body = await request.json<Partial<GeneralSettings>>().catch(() => null);
  if (!body || typeof body !== 'object') {
    return errorResponse('invalid_payload', 'Invalid JSON body', 400, requestId);
  }

  const row = await queryOne<{ general_json: string }>(
    env.DB,
    `SELECT general_json FROM user_settings WHERE user_id = ?`,
    user.id,
  );
  const current = row ? parseJson<Record<string, unknown>>(row.general_json, {}) : {};
  const merged: Record<string, unknown> = { ...current };

  for (const key of ALLOWED_KEYS) {
    if (key in body) merged[key] = (body as Record<string, unknown>)[key];
  }

  const locale = (body as Record<string, unknown>).locale as string | undefined;
  const timezone = (body as Record<string, unknown>).timezone as string | undefined;

  await Promise.all([
    execute(
      env.DB,
      `INSERT INTO user_settings (user_id, general_json, updated_at)
       VALUES (?, ?, datetime('now'))
       ON CONFLICT(user_id) DO UPDATE SET general_json = excluded.general_json, updated_at = datetime('now')`,
      user.id, stringifyJson(merged),
    ),
    execute(
      env.DB,
      `UPDATE users SET
         locale   = CASE WHEN ? IS NOT NULL THEN ? ELSE locale END,
         timezone = CASE WHEN ? IS NOT NULL THEN ? ELSE timezone END,
         updated_at = datetime('now')
       WHERE id = ?`,
      locale ?? null, locale ?? null, timezone ?? null, timezone ?? null, user.id,
    ),
  ]);

  return new Response(JSON.stringify({ updated: true }), {
    status: 200, headers: { 'Content-Type': 'application/json' },
  });
}
