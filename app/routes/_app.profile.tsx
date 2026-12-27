/**
 * _app.profile.tsx — User profile page (route: /profile)
 *
 * Spec: 01-user-profile.md
 * - Avatar card with upload/remove
 * - Editable form: displayName, bio, locale, timezone
 * - Read-only: email, planTier, createdAt, lastActiveAt
 * - Recent account activity timeline
 */
import { json, redirect } from '@remix-run/cloudflare';
import type { ActionFunctionArgs, LoaderFunctionArgs } from '@remix-run/cloudflare';
import { Form, useActionData, useLoaderData, useNavigation } from '@remix-run/react';
import { useRef, useState } from 'react';
import { nanoid } from 'nanoid';
import { requireAuth } from '~/lib/middleware/auth';
import { queryOne, queryMany, execute } from '~/lib/db/client';
import { classNames } from '~/utils/classNames';

// ── Types ─────────────────────────────────────────────────────────────────────

interface ActivityItem {
  id: string;
  type: string;
  description: string;
  createdAt: string;
  ip: string | null;
}

interface ActionResult {
  ok: boolean;
  error?: string;
  fieldErrors?: Record<string, string>;
}

// ── Loader ────────────────────────────────────────────────────────────────────

export async function loader({ request, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch {
    throw redirect('/login?next=/profile');
  }

  const [profile, sub, activity] = await Promise.all([
    queryOne<{
      bio: string | null;
      locale: string | null;
      timezone: string | null;
      created_at: string;
      last_active_at: string | null;
      username: string | null;
    }>(
      env.DB,
      `SELECT bio, locale, timezone, created_at, last_active_at, username FROM users WHERE id = ?`,
      user.id,
    ),
    queryOne<{ tier: string }>(
      env.DB,
      `SELECT tier FROM subscriptions WHERE user_id = ?`,
      user.id,
    ),
    queryMany<{ id: string; event_type: string; description: string; created_at: string; ip_address: string | null }>(
      env.DB,
      `SELECT id, action as event_type, metadata_json as description, created_at, ip as ip_address
       FROM audit_events WHERE actor_user_id = ? ORDER BY created_at DESC LIMIT 20`,
      user.id,
    ),
  ]);

  return json({
    id: user.id,
    email: user.email,
    displayName: user.displayName,
    avatarUrl: user.avatarUrl,
    username: profile?.username ?? null,
    bio: profile?.bio ?? '',
    locale: profile?.locale ?? 'en-US',
    timezone: profile?.timezone ?? 'UTC',
    planTier: sub?.tier ?? 'free',
    createdAt: profile?.created_at ?? '',
    lastActiveAt: profile?.last_active_at ?? null,
    activity: activity.map((a) => {
      let description = a.event_type;
      try {
        const meta = JSON.parse(a.description ?? '{}');
        if (meta.description) description = meta.description;
        else if (Object.keys(meta).length > 0) description = a.event_type;
      } catch { /* ignore */ }
      return {
        id: a.id,
        type: a.event_type,
        description,
        createdAt: a.created_at,
        ip: a.ip_address,
      };
    }),
  });
}

// ── Action ────────────────────────────────────────────────────────────────────

export async function action({ request, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch {
    throw redirect('/login?next=/profile');
  }

  const formData = await request.formData();
  const intent = formData.get('intent') as string;

  // ── Avatar upload ──────────────────────────────────────────────────────────
  if (intent === 'avatar') {
    const file = formData.get('file') as File | null;
    if (!file || file.size === 0) {
      return json<ActionResult>({ ok: false, error: 'No file selected.' }, { status: 400 });
    }
    const allowed = ['image/png', 'image/jpeg', 'image/webp'];
    if (!allowed.includes(file.type)) {
      return json<ActionResult>({ ok: false, error: 'Only PNG, JPG and WebP are supported.' }, { status: 400 });
    }
    if (file.size > 5 * 1024 * 1024) {
      return json<ActionResult>({ ok: false, error: 'File must be under 5 MB.' }, { status: 413 });
    }

    const ext = file.type.split('/')[1];
    const key = `avatars/${user.id}.${ext}`;
    await env.R2.put(key, await file.arrayBuffer(), { httpMetadata: { contentType: file.type } });
    const avatarUrl = `https://cdn.novaarc.app/${key}`;
    await execute(env.DB, `UPDATE users SET avatar_url = ? WHERE id = ?`, avatarUrl, user.id);
    return json<ActionResult>({ ok: true });
  }

  // ── Profile update ─────────────────────────────────────────────────────────
  const displayName = (formData.get('displayName') as string | null)?.trim() ?? '';
  const bio         = (formData.get('bio')         as string | null)?.trim() ?? '';
  const locale      = (formData.get('locale')      as string | null)?.trim() ?? 'en-US';
  const timezone    = (formData.get('timezone')    as string | null)?.trim() ?? 'UTC';

  const fieldErrors: Record<string, string> = {};
  if (!displayName) fieldErrors.displayName = 'Display name is required.';
  if (displayName.length > 80) fieldErrors.displayName = 'Display name must be 80 characters or fewer.';
  if (bio.length > 300) fieldErrors.bio = 'Bio must be 300 characters or fewer.';

  if (Object.keys(fieldErrors).length > 0) {
    return json<ActionResult>({ ok: false, fieldErrors }, { status: 422 });
  }

  await execute(
    env.DB,
    `UPDATE users SET display_name = ?, bio = ?, locale = ?, timezone = ?, updated_at = datetime('now') WHERE id = ?`,
    displayName, bio, locale, timezone, user.id,
  );

  return json<ActionResult>({ ok: true });
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
}

function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

const ACTIVITY_ICONS: Record<string, string> = {
  login:           'i-ph:sign-in-bold',
  logout:          'i-ph:sign-out-bold',
  profile_updated: 'i-ph:pencil-bold',
  avatar_updated:  'i-ph:image-bold',
  password_changed:'i-ph:lock-bold',
  default:         'i-ph:info-bold',
};

// ── Page ──────────────────────────────────────────────────────────────────────

export default function ProfilePage() {
  const data = useLoaderData<typeof loader>();
  const actionData = useActionData<typeof action>();
  const navigation = useNavigation();
  const isUpdating = navigation.state === 'submitting' && navigation.formData?.get('intent') === 'profile';
  const isUploading = navigation.state === 'submitting' && navigation.formData?.get('intent') === 'avatar';

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [avatarPreview, setAvatarPreview] = useState<string | null>(null);

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (file) {
      setAvatarPreview(URL.createObjectURL(file));
      // Auto-submit avatar form
      e.target.form?.requestSubmit();
    }
  }

  const showSuccess = actionData?.ok === true && navigation.state === 'idle';
  const fieldErrors = actionData?.fieldErrors ?? {};

  return (
    <div className="max-w-3xl mx-auto px-6 py-10">
      {/* Header */}
      <div className="mb-8">
        <h1 className="text-2xl font-bold text-novaArc-elements-textPrimary">Profile</h1>
        {data.lastActiveAt && (
          <p className="text-xs text-novaArc-elements-textSecondary mt-1" suppressHydrationWarning>
            Last active {timeAgo(data.lastActiveAt)}
          </p>
        )}
      </div>

      {showSuccess && (
        <div className="mb-6 flex items-center gap-2 px-4 py-3 rounded-lg bg-green-500/10 border border-green-500/30 text-green-400 text-sm">
          <div className="i-ph:check-circle-bold w-4 h-4" />
          Profile updated successfully.
        </div>
      )}

      {actionData?.ok === false && actionData.error && (
        <div className="mb-6 flex items-center gap-2 px-4 py-3 rounded-lg bg-red-500/10 border border-red-500/30 text-red-400 text-sm">
          <div className="i-ph:warning-bold w-4 h-4" />
          {actionData.error}
        </div>
      )}

      <div className="flex gap-6 mb-10">
        {/* ── Avatar card ─────────────────────────────────────────────── */}
        <div className="flex flex-col items-center gap-3 w-36 flex-shrink-0">
          <div className="relative">
            <div className="w-24 h-24 rounded-full overflow-hidden bg-novaArc-elements-background-depth-3 border-2 border-novaArc-elements-borderColor">
              {(avatarPreview ?? data.avatarUrl) ? (
                <img
                  src={avatarPreview ?? data.avatarUrl!}
                  alt={data.displayName}
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center">
                  <span className="text-3xl font-semibold text-novaArc-elements-textSecondary">
                    {data.displayName.charAt(0).toUpperCase()}
                  </span>
                </div>
              )}
            </div>
            {isUploading && (
              <div className="absolute inset-0 rounded-full bg-black/50 flex items-center justify-center">
                <div className="i-ph:circle-notch-bold w-6 h-6 text-white animate-spin" />
              </div>
            )}
          </div>

          {/* Avatar upload form */}
          <Form method="post" encType="multipart/form-data">
            <input type="hidden" name="intent" value="avatar" />
            <input
              ref={fileInputRef}
              type="file"
              name="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={handleFileChange}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="text-xs text-accent hover:underline"
            >
              Change avatar
            </button>
          </Form>

          <div className="text-center">
            <p className="text-[11px] text-novaArc-elements-textSecondary">PNG, JPG, WebP</p>
            <p className="text-[11px] text-novaArc-elements-textSecondary">Max 5 MB</p>
          </div>
        </div>

        {/* ── Profile form ─────────────────────────────────────────────── */}
        <Form method="post" className="flex-1 flex flex-col gap-4">
          <input type="hidden" name="intent" value="profile" />

          {/* Read-only: email */}
          <div>
            <label className="block text-xs font-medium text-novaArc-elements-textSecondary mb-1">Email</label>
            <div className="px-3 py-2 rounded-lg border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-3 text-sm text-novaArc-elements-textSecondary">
              {data.email}
            </div>
          </div>

          {/* Display name */}
          <div>
            <label className="block text-xs font-medium text-novaArc-elements-textSecondary mb-1">
              Display name <span className="text-red-400">*</span>
            </label>
            <input
              name="displayName"
              type="text"
              defaultValue={data.displayName}
              maxLength={80}
              required
              className={classNames(
                'w-full px-3 py-2 rounded-lg border bg-novaArc-elements-background-depth-2 text-sm text-novaArc-elements-textPrimary focus:outline-none focus:border-accent/60 transition-colors',
                fieldErrors.displayName ? 'border-red-500' : 'border-novaArc-elements-borderColor',
              )}
            />
            {fieldErrors.displayName && (
              <p className="text-xs text-red-400 mt-1">{fieldErrors.displayName}</p>
            )}
          </div>

          {/* Bio */}
          <div>
            <label className="block text-xs font-medium text-novaArc-elements-textSecondary mb-1">Bio</label>
            <textarea
              name="bio"
              defaultValue={data.bio}
              maxLength={300}
              rows={3}
              className={classNames(
                'w-full px-3 py-2 rounded-lg border bg-novaArc-elements-background-depth-2 text-sm text-novaArc-elements-textPrimary resize-none focus:outline-none focus:border-accent/60 transition-colors',
                fieldErrors.bio ? 'border-red-500' : 'border-novaArc-elements-borderColor',
              )}
            />
            {fieldErrors.bio && (
              <p className="text-xs text-red-400 mt-1">{fieldErrors.bio}</p>
            )}
          </div>

          {/* Locale + Timezone (side by side) */}
          <div className="flex gap-3">
            <div className="flex-1">
              <label className="block text-xs font-medium text-novaArc-elements-textSecondary mb-1">Locale</label>
              <input
                name="locale"
                type="text"
                defaultValue={data.locale}
                placeholder="en-US"
                className="w-full px-3 py-2 rounded-lg border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 text-sm text-novaArc-elements-textPrimary focus:outline-none focus:border-accent/60 transition-colors"
              />
            </div>
            <div className="flex-1">
              <label className="block text-xs font-medium text-novaArc-elements-textSecondary mb-1">Timezone</label>
              <input
                name="timezone"
                type="text"
                defaultValue={data.timezone}
                placeholder="UTC"
                className="w-full px-3 py-2 rounded-lg border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 text-sm text-novaArc-elements-textPrimary focus:outline-none focus:border-accent/60 transition-colors"
              />
            </div>
          </div>

          {/* Read-only: plan + member since */}
          <div className="flex gap-3 pt-1">
            <div className="flex-1">
              <p className="text-[11px] text-novaArc-elements-textSecondary">Plan</p>
              <p className="text-sm font-medium text-novaArc-elements-textPrimary capitalize">{data.planTier}</p>
            </div>
            {data.createdAt && (
              <div className="flex-1">
                <p className="text-[11px] text-novaArc-elements-textSecondary">Member since</p>
                <p className="text-sm font-medium text-novaArc-elements-textPrimary">{formatDate(data.createdAt)}</p>
              </div>
            )}
          </div>

          <div className="flex justify-end pt-1">
            <button
              type="submit"
              disabled={isUpdating}
              className="px-5 py-2 rounded-lg bg-accent text-white text-sm font-medium hover:bg-accent/90 disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex items-center gap-2"
            >
              {isUpdating && <div className="i-ph:circle-notch-bold w-4 h-4 animate-spin" />}
              Save changes
            </button>
          </div>
        </Form>
      </div>

      {/* ── Activity timeline ─────────────────────────────────────────── */}
      {data.activity.length > 0 && (
        <section>
          <h2 className="text-sm font-semibold text-novaArc-elements-textPrimary mb-4">Recent activity</h2>
          <div className="flex flex-col gap-1">
            {data.activity.map((item) => (
              <div
                key={item.id}
                className="flex items-start gap-3 px-4 py-3 rounded-lg hover:bg-novaArc-elements-background-depth-2 transition-colors"
              >
                <div
                  className={classNames(
                    ACTIVITY_ICONS[item.type] ?? ACTIVITY_ICONS.default,
                    'w-4 h-4 mt-0.5 flex-shrink-0 text-novaArc-elements-textSecondary',
                  )}
                />
                <div className="flex-1 min-w-0">
                  <p className="text-sm text-novaArc-elements-textPrimary">{item.description}</p>
                  <div className="flex items-center gap-2 mt-0.5">
                    <span className="text-xs text-novaArc-elements-textSecondary" suppressHydrationWarning>{timeAgo(item.createdAt)}</span>
                    {item.ip && (
                      <>
                        <span className="text-novaArc-elements-textSecondary opacity-40">·</span>
                        <span className="text-xs text-novaArc-elements-textSecondary font-mono">{item.ip}</span>
                      </>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
