/**
 * DELETE /api/me/prompt-library/:id — delete a saved prompt
 */
import type { ActionFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { execute, queryOne } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';

export async function action({ request, context, params }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  if (request.method !== 'DELETE') {
    return new Response('Method Not Allowed', { status: 405 });
  }

  const { id } = params;
  if (!id) {
    return new Response('Not Found', { status: 404 });
  }

  const row = await queryOne<{ id: string }>(
    env.DB,
    `SELECT id FROM prompt_library WHERE id = ? AND user_id = ?`,
    id, user.id,
  );

  if (!row) {
    return new Response('Not Found', { status: 404 });
  }

  await execute(env.DB, `DELETE FROM prompt_library WHERE id = ? AND user_id = ?`, id, user.id);

  return new Response(null, { status: 204 });
}
