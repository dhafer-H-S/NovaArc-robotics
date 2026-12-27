/**
 * DELETE /api/agents/sessions/:domain — revoke (delete) a saved website session.
 */
import { type ActionFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { requireAuth } from '~/lib/middleware/auth';
import { deleteUserSession } from '~/lib/agents/service';

export async function action({ request, params, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = nanoid(12);

  if (request.method !== 'DELETE' && request.method !== 'POST') {
    return new Response('Method not allowed', { status: 405 });
  }

  let user: { id: string };
  try {
    user = await requireAuth(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  const domain = params.domain;
  if (!domain) return new Response('missing domain', { status: 400 });

  await deleteUserSession(env, user.id, domain);
  return Response.json({ ok: true, domain });
}
