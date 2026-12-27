/**
 * /projects/templates — Template gallery, redirects to /projects/new
 * This route exists so the quick-start "Team template" pill works.
 */
import { redirect } from '@remix-run/cloudflare';
import type { LoaderFunctionArgs } from '@remix-run/cloudflare';

export async function loader(_: LoaderFunctionArgs) {
  // Redirect to the new project page which already has the full template gallery
  throw redirect('/projects/new');
}

export default function ProjectsTemplates() {
  return null;
}
