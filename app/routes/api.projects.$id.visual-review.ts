import { json, type ActionFunctionArgs } from '@remix-run/cloudflare';
import { requireAuth } from '~/lib/middleware/auth';
import { hasProjectAccess } from '~/lib/media';
import { reviewProjectImages, type VisualReviewImageRef } from '~/lib/.server/llm/visual-review.server';

/**
 * Post-build visual review: given the image references the client extracted from
 * the freshly-built project, flag any that are external, broken, or off-theme and
 * return a single targeted fix instruction for the client's auto-fix loop.
 */
export async function action({ request, params, context }: ActionFunctionArgs) {
  if (request.method.toUpperCase() !== 'POST') {
    return json({ error: 'method not allowed' }, { status: 405 });
  }

  const env = context.cloudflare.env;
  const projectId = params.id;

  if (!projectId) {
    return json({ error: 'missing projectId' }, { status: 400 });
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

  const body = (await request.json().catch(() => ({}))) as { imageRefs?: VisualReviewImageRef[] };
  const imageRefs = Array.isArray(body.imageRefs) ? body.imageRefs : [];

  if (imageRefs.length === 0) {
    return json({ issues: [], fixMessage: null });
  }

  const appOrigin = new URL(request.url).origin;

  const result = await reviewProjectImages({ env, projectId, appOrigin, imageRefs }).catch((err) => {
    console.error('[visual-review] failed:', err);
    return { issues: [], fixMessage: null };
  });

  return json(result);
}
