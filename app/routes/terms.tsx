/**
 * terms.tsx — redirects /terms → /legal/terms
 */
import { redirect } from '@remix-run/cloudflare';
import type { LoaderFunctionArgs } from '@remix-run/cloudflare';

export function loader(_: LoaderFunctionArgs) {
  throw redirect('/legal/terms', 301);
}

export default function TermsRedirect() {
  return null;
}
