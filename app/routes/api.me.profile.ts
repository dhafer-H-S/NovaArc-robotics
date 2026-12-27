/**
 * GET  /api/v1/me/profile   — return full profile + settings
 * PATCH /api/v1/me/profile  — update display name, username, bio
 */
import type { ActionFunctionArgs, LoaderFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { queryOne, execute, errorResponse } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';

interface UserProfile {
  id: string;
  email: string;
  username: string | null;
  display_name: string;
  bio: string | null;
  avatar_url: string | null;
  role: string;
  account_type: string;
  status: string;
  created_at: string;
}

interface UserSettings {
  general_json: string;
  add_ons_json: string;
  knowledge_text: string;
  knowledge_version: number;
}

export async function loader({ request, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  const [profile, settings] = await Promise.all([
    queryOne<UserProfile>(
      env.DB,
      `SELECT id, email, username, display_name, bio, avatar_url, role, account_type, status, created_at FROM users WHERE id = ?`,
      user.id,
    ),
    queryOne<UserSettings>(
      env.DB,
      `SELECT general_json, add_ons_json, knowledge_text, knowledge_version FROM user_settings WHERE user_id = ?`,
      user.id,
    ),
  ]);

  if (!profile) return errorResponse('not_found', 'User not found', 404, requestId);

  return new Response(
    JSON.stringify({
      profile: {
        id: profile.id,
        email: profile.email,
        username: profile.username,
        displayName: profile.display_name,
        bio: profile.bio,
        avatarUrl: profile.avatar_url,
        role: profile.role,
        accountType: profile.account_type,
        createdAt: profile.created_at,
      },
      settings: settings
        ? {
            general: JSON.parse(settings.general_json || '{}'),
            addOns: JSON.parse(settings.add_ons_json || '{}'),
            knowledge: { text: settings.knowledge_text, version: settings.knowledge_version },
          }
        : null,
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}

export async function action({ request, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  if (request.method !== 'PATCH') {
    return errorResponse('method_not_allowed', 'Use PATCH to update profile', 405, requestId);
  }

  let body: { displayName?: string; username?: string; bio?: string; general?: object; addOns?: object; knowledge?: { text: string } };
  try {
    body = await request.json();
  } catch {
    return errorResponse('invalid_payload', 'Request body must be JSON', 400, requestId);
  }

  const updates: string[] = [];
  const values: (string | null)[] = [];

  if (typeof body.displayName === 'string' && body.displayName.trim()) {
    updates.push('display_name = ?');
    values.push(body.displayName.trim().slice(0, 100));
  }
  if (typeof body.username === 'string') {
    if (!/^[a-zA-Z0-9_-]{3,30}$/.test(body.username)) {
      return errorResponse('invalid_username', 'Username must be 3-30 alphanumeric characters', 400, requestId);
    }
    updates.push('username = ?');
    values.push(body.username);
  }
  if (typeof body.bio === 'string') {
    updates.push('bio = ?');
    values.push(body.bio.slice(0, 500));
  }

  if (updates.length > 0) {
    updates.push(`updated_at = datetime('now')`);
    values.push(user.id);
    await execute(env.DB, `UPDATE users SET ${updates.join(', ')} WHERE id = ?`, ...values);
  }

  // Update settings if provided
  if (body.general !== undefined || body.addOns !== undefined || body.knowledge !== undefined) {
    const existing = await queryOne<UserSettings>(
      env.DB,
      `SELECT general_json, add_ons_json, knowledge_text, knowledge_version FROM user_settings WHERE user_id = ?`,
      user.id,
    );
    const currentGeneral = JSON.parse(existing?.general_json || '{}');
    const currentAddOns = JSON.parse(existing?.add_ons_json || '{}');

    await execute(
      env.DB,
      `INSERT INTO user_settings (user_id, general_json, add_ons_json, knowledge_text, knowledge_version, updated_at)
       VALUES (?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT(user_id) DO UPDATE SET
         general_json = excluded.general_json,
         add_ons_json = excluded.add_ons_json,
         knowledge_text = excluded.knowledge_text,
         knowledge_version = knowledge_version + 1,
         updated_at = excluded.updated_at`,
      user.id,
      JSON.stringify(body.general !== undefined ? { ...currentGeneral, ...body.general } : currentGeneral),
      JSON.stringify(body.addOns !== undefined ? { ...currentAddOns, ...body.addOns } : currentAddOns),
      body.knowledge?.text ?? existing?.knowledge_text ?? '',
    );
  }

  return new Response(JSON.stringify({ ok: true }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}
