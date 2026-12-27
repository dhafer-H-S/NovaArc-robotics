/**
 * Central text-LLM provider resolution.
 *
 * STRICT OPUS-ONLY MODE. Every text/JSON task across NovaArc — chat coding,
 * marketing planning, robotics generation — runs on Claude Opus 4.8 via
 * OpenRouter and nothing else. There is NO Hyperfusion/Anthropic fallback and NO
 * runtime model override: if OpenRouter is unavailable the call fails and the
 * caller falls back to its own deterministic (non-LLM) logic, so a non-Opus
 * model can never silently serve a request.
 */

export const OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1';

/** The ONLY model the app is allowed to use for every text/JSON/vision task. */
export const OPUS_MODEL = 'anthropic/claude-opus-4.8';

/**
 * Task tier kept only for call-site compatibility; every tier now resolves to
 * the same single Claude Opus 4.8 provider.
 */
export type TextTaskTier = 'coding' | 'reasoning' | 'general' | 'fast';

export type ProviderName = 'openrouter';

export interface TextProvider {
  name: ProviderName;
  apiKey: string;

  /** Base URL including the `/v1` suffix. */
  baseURL: string;
  model: string;
  headers?: Record<string, string>;
}

function pick(...values: Array<string | undefined>): string | undefined {
  return values.find((value) => value && value.trim().length > 0)?.trim();
}

/**
 * Resolve the text provider: OpenRouter pinned to Claude Opus 4.8, or an empty
 * array when no OpenRouter key is configured. There is no fallback provider, and
 * `OPENROUTER_MODEL` is intentionally ignored so the model can never be swapped.
 */
export function resolveTextProviders(env: Env, _tier: TextTaskTier = 'general'): TextProvider[] {
  const openRouterKey = pick(env.OPENROUTER_API_KEY);

  if (!openRouterKey) {
    return [];
  }

  const headers: Record<string, string> = {};

  if (env.OPENROUTER_HTTP_REFERER) {
    headers['HTTP-Referer'] = env.OPENROUTER_HTTP_REFERER;
  }

  if (env.OPENROUTER_APP_TITLE) {
    headers['X-Title'] = env.OPENROUTER_APP_TITLE;
  }

  return [
    {
      name: 'openrouter',
      apiKey: openRouterKey,
      baseURL: OPENROUTER_BASE_URL,
      model: OPUS_MODEL,
      headers: Object.keys(headers).length > 0 ? headers : undefined,
    },
  ];
}

export interface ChatCompleteParams {
  tier?: TextTaskTier;
  system: string;
  user: string;
  temperature?: number;
  maxTokens?: number;
  jsonMode?: boolean;
  timeoutMs?: number;

  /** When set, a provider's non-empty content must pass this to be accepted; otherwise the loop tries the next model. */
  accept?: (content: string) => boolean;
}

export interface ChatCompleteResult {
  content: string;
  provider: ProviderName;
  model: string;
}

function normalizeContent(content: unknown): string {
  if (typeof content === 'string') {
    return content.trim();
  }

  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof (part as { text?: string })?.text === 'string' ? (part as { text: string }).text : ''))
      .join('\n')
      .trim();
  }

  return '';
}

/**
 * Run a non-streaming chat completion against the resolved provider order
 * (OpenRouter first, Hyperfusion fallback), returning the first successful,
 * non-empty response. Never throws — returns null when every provider fails or
 * none is configured.
 */
export async function chatComplete(env: Env, params: ChatCompleteParams): Promise<ChatCompleteResult | null> {
  const providers = resolveTextProviders(env, params.tier ?? 'general');
  const timeoutMs = params.timeoutMs ?? 60_000;

  // reasoning fallbacks spend hidden reasoning tokens against the same budget (measured up to ~5.7k output tokens), so floor JSON mode at 8192 or they truncate to finish_reason=length
  const maxTokens = params.jsonMode ? Math.max(params.maxTokens ?? 4000, 8192) : params.maxTokens ?? 4000;

  for (const provider of providers) {
    try {
      const res = await fetch(`${provider.baseURL}/chat/completions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${provider.apiKey}`,
          'Content-Type': 'application/json',
          ...(provider.headers ?? {}),
        },
        body: JSON.stringify({
          model: provider.model,
          messages: [
            { role: 'system', content: params.system },
            { role: 'user', content: params.user },
          ],
          temperature: params.temperature ?? 0.3,
          max_tokens: maxTokens,
          ...(params.jsonMode ? { response_format: { type: 'json_object' } } : {}),
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (!res.ok) {
        console.warn(`[LLM] ${provider.name} returned ${res.status}; trying next provider`);
        continue;
      }

      const payload = (await res.json().catch(() => null)) as {
        choices?: Array<{ message?: { content?: unknown } }>;
      } | null;
      const content = normalizeContent(payload?.choices?.[0]?.message?.content);

      if (content && (!params.accept || params.accept(content))) {
        return { content, provider: provider.name, model: provider.model };
      }

      console.warn(`[LLM] ${provider.name} returned unusable content; trying next provider`);
    } catch (cause) {
      const name = (cause as { name?: string })?.name ?? 'error';
      console.warn(`[LLM] ${provider.name} request failed (${name}); trying next provider`);
    }
  }

  return null;
}

/**
 * `chatComplete` with tolerant JSON extraction (parses the first balanced
 * `{ … }` block). Returns null on any failure so callers can use a deterministic
 * fallback.
 */
export async function chatCompleteJson<T = Record<string, unknown>>(
  env: Env,
  params: ChatCompleteParams,
): Promise<T | null> {
  // accept only content that yields a parseable JSON object, so the loop tries every model until one does
  const result = await chatComplete(env, {
    jsonMode: true,
    ...params,
    accept: (content) => extractJsonObject(content) !== null,
  });

  return result ? (extractJsonObject<T>(result.content) as T | null) : null;
}

/** Parse the first balanced `{ … }` block from text, or null if none/invalid. */
function extractJsonObject<T = Record<string, unknown>>(text: string): T | null {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');

  if (start < 0 || end <= start) {
    return null;
  }

  try {
    return JSON.parse(text.slice(start, end + 1)) as T;
  } catch {
    return null;
  }
}
