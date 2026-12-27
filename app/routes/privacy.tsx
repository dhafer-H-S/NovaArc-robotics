/**
 * privacy.tsx — redirects /privacy → /legal/privacy
 */
import { redirect } from '@remix-run/cloudflare';
import type { LoaderFunctionArgs } from '@remix-run/cloudflare';

export function loader(_: LoaderFunctionArgs) {
  throw redirect('/legal/privacy', 301);
}

export default function PrivacyRedirect() {
  return null;
}
