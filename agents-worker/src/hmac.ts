/**
 * HMAC-SHA256 signing for internal run-status callbacks to the Pages app.
 * Verified by app/lib/agents/hmac.ts with the same scheme:
 *   signature = HMAC-SHA256(secret, `${timestamp}.${rawBody}`)  (hex, "sha256=" prefixed)
 */
export interface SignedHeaders {
  'x-agents-timestamp': string;
  'x-agents-signature': string;
}

export async function signBody(secret: string, body: string): Promise<SignedHeaders> {
  const timestamp = Date.now().toString();
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${timestamp}.${body}`));
  const hex = [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return { 'x-agents-timestamp': timestamp, 'x-agents-signature': `sha256=${hex}` };
}

const MAX_SKEW_MS = 5 * 60 * 1000;

/** Verify an inbound signed request (e.g. Pages → worker session import). */
export async function verifyBody(
  secret: string,
  body: string,
  timestamp: string | null,
  signature: string | null,
): Promise<boolean> {
  if (!timestamp || !signature) return false;
  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || Math.abs(Date.now() - ts) > MAX_SKEW_MS) return false;

  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${timestamp}.${body}`));
  const hex = [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
  const expected = `sha256=${hex}`;

  // Constant-time-ish compare.
  if (expected.length !== signature.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ signature.charCodeAt(i);
  return diff === 0;
}
