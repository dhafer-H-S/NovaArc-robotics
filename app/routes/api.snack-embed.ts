import { type LoaderFunctionArgs } from '@remix-run/cloudflare';

/**
 * Deprecated: replaced by `<iframe credentialless>` direct embedding of
 * snack.expo.dev. The proxy approach could not reliably rewrite Snack runtime
 * URL construction (window.location.origin, dynamic chunks, service worker,
 * WebSocket). A 410 keeps stale clients from silently rendering a broken proxy.
 */
export async function loader(_args: LoaderFunctionArgs) {
  return new Response('Replaced by <iframe credentialless> direct embedding.', { status: 410 });
}
