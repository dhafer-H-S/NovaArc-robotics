/**
 * _app.marketing.$projectId.campaigns.tsx — retired.
 *
 * The autonomous "autopilot" campaigns flow has been replaced by the interactive
 * Studio at /marketing/:projectId/create, where the user picks media and writes
 * (or AI-drafts) a prompt per product. This route now redirects there, preserving
 * any ?product= selection so older links keep working.
 */
import { redirect } from '@remix-run/cloudflare';
import type { LoaderFunctionArgs } from '@remix-run/cloudflare';

export async function loader({ request, params }: LoaderFunctionArgs) {
  const projectId = params.projectId!;
  const product = new URL(request.url).searchParams.get('product');

  return redirect(`/marketing/${projectId}/create${product ? `?product=${encodeURIComponent(product)}` : ''}`);
}
