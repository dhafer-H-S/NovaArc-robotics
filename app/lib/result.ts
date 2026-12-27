export type Result<T, E = AppError> =
  | { ok: true; value: T }
  | { ok: false; error: E };

export type ErrorCode =
  | 'AUDIO_GENERATION_FAILED'
  | 'VIDEO_GENERATION_FAILED'
  | 'IMAGE_GENERATION_FAILED'
  | 'R2_UPLOAD_FAILED'
  | 'R2_DOWNLOAD_FAILED'
  | 'LLM_CALL_FAILED'
  | 'LLM_EMPTY_RESPONSE'
  | 'SCENE_PLAN_FAILED'
  | 'ASSET_MANIFEST_EMPTY'
  | 'BUILD_OUTPUT_EMPTY'
  | 'BUILD_OUTPUT_BLANK'
  | 'PREVIEW_RENDER_FAILED'
  | 'PUBLISH_FAILED'
  | 'DB_WRITE_FAILED'
  | 'DB_READ_FAILED'
  | 'ENV_VAR_MISSING'
  | 'API_KEY_INVALID'
  | 'NETWORK_TIMEOUT'
  | 'UNKNOWN';

export interface AppError {
  code: ErrorCode;
  message: string;
  context?: Record<string, unknown>;
  cause?: unknown;
  timestamp: string;
  traceId: string;
}

export function ok<T>(value: T): Result<T> {
  return { ok: true, value };
}

export function fail(
  code: ErrorCode,
  message: string,
  context?: Record<string, unknown>,
  cause?: unknown,
): Result<never> {
  const error: AppError = {
    code,
    message,
    context,
    cause,
    timestamp: new Date().toISOString(),
    traceId: crypto.randomUUID(),
  };

  console.error(`[ERROR] ${code}: ${message}`, context || '');
  if (cause) console.error('[ERROR] Caused by:', cause);

  return { ok: false, error };
}

export function unwrap<T>(result: Result<T>): T {
  if (result.ok) return result.value;
  throw new Error(`${result.error.code}: ${result.error.message}`);
}

export async function chain<T, U>(
  result: Result<T>,
  fn: (value: T) => Promise<Result<U>>,
): Promise<Result<U> | Result<T>> {
  if (!result.ok) return result;
  return fn(result.value);
}

export async function collectResults<T>(operations: Promise<Result<T>>[]): Promise<{
  successes: T[];
  failures: AppError[];
}> {
  const results = await Promise.allSettled(operations);
  const successes: T[] = [];
  const failures: AppError[] = [];

  for (const result of results) {
    if (result.status === 'rejected') {
      failures.push({
        code: 'UNKNOWN',
        message: String(result.reason),
        timestamp: new Date().toISOString(),
        traceId: crypto.randomUUID(),
      });
      continue;
    }

    if (result.value.ok) {
      successes.push(result.value.value);
    } else {
      failures.push(result.value.error);
    }
  }

  return { successes, failures };
}
