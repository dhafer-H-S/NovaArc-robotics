/**
 * POST /api/projects/:id/viewed — record that the user viewed this project
 * Upserts project_interactions.last_viewed_at to now.
 */
import type { ActionFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { execute, errorResponse } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';
import { rateLimit } from '~/lib/middleware/rateLimit';

export async function action({ request, params, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  if (request.method.toUpperCase() !== 'POST') {
    return errorResponse('method_not_allowed', 'Use POST', 405, requestId);
  }

  let user;
  try {
    user = await requireAuth(request, env, requestId);
    // Throttle to 1 per user-project-minute to avoid spamming on rapid navigation
    await rateLimit(
      env.SESSIONS,
      `viewed:${params.id}`,
      user.id,
      { max: 1, windowSecs: 60 },
      requestId,
    );
  } catch (r) {
    return r as Response;
  }

  const { id } = params;
  if (!id) return errorResponse('not_found', 'Not found', 404, requestId);

  await execute(
    env.DB,
    `INSERT INTO project_interactions (project_id, user_id, last_viewed_at, created_at, updated_at)
     VALUES (?, ?, datetime('now'), datetime('now'), datetime('now'))
     ON CONFLICT(project_id, user_id) DO UPDATE SET last_viewed_at = datetime('now')`,
    id, user.id,
  );

  return new Response(JSON.stringify({ recorded: true }), {
    status: 200, headers: { 'Content-Type': 'application/json' },
  });
}
