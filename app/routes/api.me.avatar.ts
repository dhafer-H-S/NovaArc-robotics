/**
 * POST /api/v1/me/avatar
 *
 * Accepts a multipart/form-data upload with a field named "avatar".
 * Validates file type (JPEG/PNG/WebP) and size (max 2MB).
 * Uploads to R2 under `avatars/<userId>.<ext>`.
 * Updates users.avatar_url with the public URL.
 */
import type { ActionFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { execute, errorResponse } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';

const MAX_SIZE = 2 * 1024 * 1024; // 2 MB
const ALLOWED_TYPES: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

export async function action({ request, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  if (request.method !== 'POST') {
    return errorResponse('method_not_allowed', 'Use POST to upload avatar', 405, requestId);
  }

  const contentType = request.headers.get('Content-Type') ?? '';
  if (!contentType.includes('multipart/form-data')) {
    return errorResponse('invalid_content_type', 'Must be multipart/form-data', 415, requestId);
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return errorResponse('invalid_payload', 'Failed to parse multipart body', 400, requestId);
  }

  const file = formData.get('avatar');
  if (!(file instanceof File)) {
    return errorResponse('missing_field', 'Field "avatar" is required', 400, requestId);
  }

  if (file.size > MAX_SIZE) {
    return errorResponse('file_too_large', 'Avatar must be under 2MB', 413, requestId);
  }

  const ext = ALLOWED_TYPES[file.type];
  if (!ext) {
    return errorResponse('invalid_file_type', 'Only JPEG, PNG, and WebP are allowed', 415, requestId);
  }

  const key = `avatars/${user.id}.${ext}`;
  const arrayBuffer = await file.arrayBuffer();

  await env.R2.put(key, arrayBuffer, {
    httpMetadata: { contentType: file.type },
    customMetadata: { uploadedBy: user.id },
  });

  // Public URL — assumes R2 bucket has a custom domain or is served via a Worker
  const publicUrl = `${env.PUBLIC_APP_URL}/r2/${key}`;

  await execute(
    env.DB,
    `UPDATE users SET avatar_url = ?, updated_at = datetime('now') WHERE id = ?`,
    publicUrl,
    user.id,
  );

  return new Response(JSON.stringify({ avatarUrl: publicUrl }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}
