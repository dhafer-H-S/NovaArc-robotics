import { createScopedLogger } from './logger';

const logger = createScopedLogger('fetchWithRetry');

export interface FetchRetryOptions {
  /** Number of retries AFTER the first attempt. Default 3 (so up to 4 attempts). */
  retries?: number;
  /** Base backoff in ms; grows exponentially with jitter. Default 500. */
  baseDelayMs?: number;
  /** Short label used in log lines so failures are traceable. */
  label?: string;
}

/**
 * fetch() wrapper that retries transient failures (network errors, HTTP 5xx,
 * and 429) with exponential backoff + jitter. Client (4xx) responses are
 * returned immediately without retry since retrying won't help.
 *
 * Returns the final Response (which may be non-ok after retries are exhausted
 * on a 5xx) or throws the last network error after retries are exhausted.
 * Every failed attempt is logged with its full cause so a "Save failed" is
 * always diagnosable from the console, not just the UI badge.
 */
export async function fetchWithRetry(
  input: RequestInfo | URL,
  init?: RequestInit,
  options: FetchRetryOptions = {},
): Promise<Response> {
  const { retries = 3, baseDelayMs = 500, label = 'fetch' } = options;

  let lastError: unknown;

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(input, init);

      // Success, or a non-retryable client error — hand it back to the caller.
      if (res.ok || (res.status < 500 && res.status !== 429)) {
        return res;
      }

      lastError = new Error(`HTTP ${res.status}`);
      logger.warn(`[${label}] attempt ${attempt + 1}/${retries + 1} returned ${res.status}`);

      // Out of retries — return the non-ok response so the caller can react.
      if (attempt === retries) {
        return res;
      }
    } catch (err) {
      lastError = err;
      logger.warn(
        `[${label}] attempt ${attempt + 1}/${retries + 1} threw:`,
        err instanceof Error ? err.message : String(err),
      );

      // Out of retries — propagate the network error to the caller.
      if (attempt === retries) {
        throw err;
      }
    }

    const delay = baseDelayMs * 2 ** attempt + Math.random() * baseDelayMs;
    await new Promise((resolve) => setTimeout(resolve, delay));
  }

  // Unreachable in practice; keeps the type checker satisfied.
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}
