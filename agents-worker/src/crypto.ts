/**
 * AES-GCM encryption for website session cookies stored at rest.
 *
 * Only the agents worker holds AGENT_SESSION_KEY, so only it can read the
 * cookie blobs. Pages may list/delete (revoke) session rows but never decrypts.
 * Format: base64( iv(12 bytes) || ciphertext ).
 */
const IV_LENGTH = 12;

async function getKey(secret: string): Promise<CryptoKey> {
  // Derive a stable 256-bit key from the secret via SHA-256.
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret));
  return crypto.subtle.importKey('raw', hash, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

function fromBase64(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export async function encryptJson(secret: string, value: unknown): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(IV_LENGTH));
  const key = await getKey(secret);
  const plaintext = new TextEncoder().encode(JSON.stringify(value));
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext));

  const bundle = new Uint8Array(IV_LENGTH + ciphertext.byteLength);
  bundle.set(iv, 0);
  bundle.set(ciphertext, IV_LENGTH);
  return toBase64(bundle);
}

export async function decryptJson<T>(secret: string, payload: string): Promise<T> {
  const bundle = fromBase64(payload);
  const iv = bundle.slice(0, IV_LENGTH);
  const ciphertext = bundle.slice(IV_LENGTH);
  const key = await getKey(secret);
  const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
  return JSON.parse(new TextDecoder().decode(plaintext)) as T;
}
