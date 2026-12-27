/**
 * GET /marketing/:projectId/logo — serve the persisted brand logo from R2.
 *
 * The logo is scraped during store ingest and stored at
 * projects/{projectId}/brand/logo.* (see marketing-worker brand-dna). Serving it
 * from R2 gives a stable URL even if the original store logo URL changes or 404s.
 * Access is gated by marketing-org membership.
 */
import { type LoaderFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { requireAuth } from '~/lib/middleware/auth';
import { queryOne } from '~/lib/db/client';
import { getMarketingOrg } from '~/lib/marketing/service';

export async function loader({ params, request, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const projectId = params.projectId;

  if (!projectId) {
    return new Response('missing project id', { status: 400 });
  }

  let user;

  try {
    user = await requireAuth(request, env, context.requestId ?? nanoid(12));
  } catch {
    return new Response('unauthorized', { status: 401 });
  }

  const org = await getMarketingOrg(env, projectId, user.id);

  if (!org) {
    return new Response('not found', { status: 404 });
  }

  const brand = await queryOne<{ logo_storage_key: string | null }>(
    env.DB,
    `SELECT logo_storage_key FROM project_brand WHERE project_id = ?`,
    projectId,
  );

  if (!brand?.logo_storage_key) {
    return new Response('no logo', { status: 404 });
  }

  const obj = await env.R2.get(brand.logo_storage_key);

  if (!obj) {
    return new Response('logo unavailable', { status: 404 });
  }

  const contentType = obj.httpMetadata?.contentType ?? 'image/png';

  return new Response(obj.body, {
    status: 200,
    headers: {
      'content-type': contentType,
      'cache-control': 'private, max-age=300',
    },
  });
}
