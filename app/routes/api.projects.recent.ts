/**
 * GET    /api/projects/recent — list recently viewed projects
 * DELETE /api/projects/recent — clear all recent project history for the user
 */
import type { ActionFunctionArgs, LoaderFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { queryMany, execute, errorResponse } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';

export async function loader({ request, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  const url = new URL(request.url);
  const limit = Math.min(50, Math.max(1, Number(url.searchParams.get('limit') ?? 20)));

  const rows = await queryMany<{
    id: string;
    name: string;
    description: string | null;
    visibility: string;
    status: string;
    framework: string | null;
    preview_image_url: string | null;
    last_viewed_at: string;
    updated_at: string;
  }>(
    env.DB,
    `SELECT p.id, p.title as name, p.description, p.visibility, p.status, p.framework,
            p.preview_image_url, pi.last_viewed_at, p.updated_at
     FROM project_interactions pi
     JOIN projects p ON p.id = pi.project_id
     WHERE pi.user_id = ? AND pi.last_viewed_at IS NOT NULL
       AND p.status != 'deleted'
     ORDER BY pi.last_viewed_at DESC
     LIMIT ?`,
    user.id, limit,
  );

  return new Response(
    JSON.stringify({
      items: rows.map((r) => ({
        id: r.id,
        name: r.name,
        description: r.description,
        visibility: r.visibility,
        status: r.status,
        framework: r.framework,
        previewImageUrl: r.preview_image_url,
        lastViewedAt: r.last_viewed_at,
        updatedAt: r.updated_at,
      })),
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}

export async function action({ request, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  if (request.method.toUpperCase() !== 'DELETE') {
    return errorResponse('method_not_allowed', 'Use DELETE to clear history', 405, requestId);
  }

  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  await execute(
    env.DB,
    `UPDATE project_interactions SET last_viewed_at = NULL WHERE user_id = ?`,
    user.id,
  );

  return new Response(JSON.stringify({ cleared: true }), {
    status: 200, headers: { 'Content-Type': 'application/json' },
  });
}
