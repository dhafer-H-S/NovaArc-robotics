/**
 * app/lib/middleware/rateLimit.ts
 *
 * KV-backed sliding-window rate limiter.
 *
 * Usage:
 *   await rateLimit(env.SESSIONS, 'auth:login', clientIp, { max: 5, windowSecs: 60 });
 *   // throws a 429 Response if limit exceeded
 */

interface RateLimitOptions {
  /** Max requests allowed within the window */
  max: number;
  /** Window size in seconds */
  windowSecs: number;
}

function tooManyRequests(requestId: string, retryAfterSecs: number): Response {
  return new Response(
    JSON.stringify({
      error: { code: 'rate_limited', message: 'Too many requests', requestId },
    }),
    {
      status: 429,
      headers: {
        'Content-Type': 'application/json',
        'Retry-After': String(retryAfterSecs),
      },
    },
  );
}

/**
 * Check and increment the rate-limit counter for a given key.
 * Throws a 429 Response if the limit is exceeded.
 *
 * @param kv         - KV namespace binding (SESSIONS namespace used for simplicity)
 * @param endpoint   - short endpoint label, e.g. 'auth:login'
 * @param identifier - client IP or user ID
 * @param opts       - max and windowSecs
 * @param requestId  - for error tracing
 */
export async function rateLimit(
  kv: KVNamespace,
  endpoint: string,
  identifier: string,
  opts: RateLimitOptions,
  requestId: string,
): Promise<void> {
  const key = `rl:${endpoint}:${identifier}`;
  const now = Math.floor(Date.now() / 1000);
  const windowStart = now - opts.windowSecs;

  // KV value is a JSON array of timestamps (sliding window)
  const raw = await kv.get(key);
  let hits: number[] = raw ? (JSON.parse(raw) as number[]) : [];

  // Drop timestamps outside the window
  hits = hits.filter((t) => t > windowStart);

  if (hits.length >= opts.max) {
    const oldestHit = hits[0];
    const retryAfter = opts.windowSecs - (now - oldestHit);
    throw tooManyRequests(requestId, Math.max(retryAfter, 1));
  }

  hits.push(now);
  await kv.put(key, JSON.stringify(hits), { expirationTtl: opts.windowSecs + 10 });
}

/**
 * Get the client IP address from the request headers.
 * Cloudflare sets CF-Connecting-IP on all proxied requests.
 */
export function getClientIp(request: Request): string {
  return (
    request.headers.get('CF-Connecting-IP') ??
    request.headers.get('X-Forwarded-For')?.split(',')[0].trim() ??
    'unknown'
  );
}
