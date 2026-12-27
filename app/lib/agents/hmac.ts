/**
 * HMAC verification for internal run-status callbacks from the agents worker.
 * Mirrors the signing scheme in agents-worker/src/hmac.ts:
 *   signature = HMAC-SHA256(secret, `${timestamp}.${rawBody}`)  (hex, "sha256=" prefixed)
 */

const MAX_SKEW_MS = 5 * 60 * 1000; // 5 minutes

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.replace(/^sha256=/, '');
  const out = new Uint8Array(clean.length / 2);

  for (let i = 0; i < out.length; i += 1) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }

  return out;
}

function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) {
    return false;
  }

  let diff = 0;

  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i] ^ b[i];
  }

  return diff === 0;
}

export async function verifyAgentsSignature(params: {
  secret: string;
  rawBody: string;
  timestamp: string | null;
  signature: string | null;
}): Promise<boolean> {
  const { secret, rawBody, timestamp, signature } = params;

  if (!secret || !timestamp || !signature) {
    return false;
  }

  const ts = Number(timestamp);

  if (!Number.isFinite(ts) || Math.abs(Date.now() - ts) > MAX_SKEW_MS) {
    return false;
  }

  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const expected = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${timestamp}.${rawBody}`));
  const expectedBytes = new Uint8Array(expected);

  let providedBytes: Uint8Array;

  try {
    providedBytes = hexToBytes(signature);
  } catch {
    return false;
  }

  return timingSafeEqual(expectedBytes, providedBytes);
}

/** Sign a body for an outbound internal request to the agents worker. */
export async function signAgentsBody(
  secret: string,
  body: string,
): Promise<{ 'x-agents-timestamp': string; 'x-agents-signature': string }> {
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
