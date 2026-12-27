/**
 * HMAC-SHA256 request signing for internal generation callbacks to the Pages app.
 * The Pages endpoint verifies the same scheme (timestamp + body) in
 * app/lib/marketing/hmac.ts.
 */

export interface SignedHeaders {
  'x-marketing-timestamp': string;
  'x-marketing-signature': string;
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
  return { 'x-marketing-timestamp': timestamp, 'x-marketing-signature': `sha256=${hex}` };
}
