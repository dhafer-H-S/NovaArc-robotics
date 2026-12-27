/**
 * app/lib/middleware/csrf.ts
 *
 * CSRF token issuance and validation using HMAC-SHA256.
 *
 * - GET requests: call issueCsrfToken() and embed the token in the page
 *   (as a meta tag or in the loader data).
 * - Mutating requests (POST/PATCH/PUT/DELETE): validate via validateCsrf().
 *
 * Token format: `<timestamp>.<hmac>` — valid for 2 hours.
 */

const CSRF_HEADER = 'X-CSRF-Token';
const TOKEN_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours

function forbidden(requestId: string, message = 'CSRF token invalid or missing'): Response {
  return new Response(
    JSON.stringify({ error: { code: 'csrf_invalid', message, requestId } }),
    { status: 403, headers: { 'Content-Type': 'application/json' } },
  );
}

async function hmac(secret: string, message: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function verifyHmac(secret: string, message: string, expected: string): Promise<boolean> {
  const actual = await hmac(secret, message);
  // Constant-time comparison to prevent timing attacks
  if (actual.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < actual.length; i++) {
    diff |= actual.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Issue a new CSRF token for the current session.
 * Embed the returned string in the page response.
 */
export async function issueCsrfToken(secret: string, sessionId: string): Promise<string> {
  const timestamp = Date.now().toString();
  const message = `${sessionId}:${timestamp}`;
  const sig = await hmac(secret, message);
  return `${timestamp}.${sig}`;
}

/**
 * Validate the CSRF token from the request header.
 * Throws a 403 Response if validation fails.
 */
export async function validateCsrf(
  request: Request,
  secret: string,
  sessionId: string,
  requestId: string,
): Promise<void> {
  // Safe methods do not require CSRF
  const method = request.method.toUpperCase();
  if (['GET', 'HEAD', 'OPTIONS'].includes(method)) return;

  const token = request.headers.get(CSRF_HEADER);
  if (!token) throw forbidden(requestId, 'CSRF token missing');

  const parts = token.split('.');
  if (parts.length !== 2) throw forbidden(requestId);

  const [timestamp, sig] = parts;
  const ts = parseInt(timestamp, 10);
  if (isNaN(ts) || Date.now() - ts > TOKEN_TTL_MS) {
    throw forbidden(requestId, 'CSRF token expired');
  }

  const message = `${sessionId}:${timestamp}`;
  const valid = await verifyHmac(secret, message, sig);
  if (!valid) throw forbidden(requestId);
}
