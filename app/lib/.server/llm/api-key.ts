import { env } from 'node:process';
import { OPUS_MODEL } from './providers';

type LLMProvider = 'anthropic' | 'openrouter' | 'hyperfusion';

export interface LLMConfig {
  provider: LLMProvider;
  apiKey: string;
  model: string;

  /** Base URL for OpenAI-compatible providers (Hyperfusion / OpenRouter). */
  baseURL?: string;
  headers?: Record<string, string>;
}

/** Per-call hints for model selection. */
export interface LLMConfigOptions {
  /**
   * Legacy hint for reasoning-heavy turns (e.g. auto-fix). Retained for
   * call-site compatibility but no longer switches models — Claude Opus 4.8
   * (adaptive thinking) is the only model, so it handles reasoning turns itself.
   */
  reasoning?: boolean;
}

function pickEnv(...values: Array<string | undefined>) {
  return values.find((value) => value && value.length > 0);
}

export function getLLMConfig(cloudflareEnv: Env, _opts?: LLMConfigOptions): LLMConfig {
  /**
   * STRICT OPUS-ONLY MODE. Claude Opus 4.8 via OpenRouter is the ONLY allowed
   * model. There is no Hyperfusion/Anthropic fallback and `OPENROUTER_MODEL` is
   * intentionally ignored, so a non-Opus model can never serve a request. When
   * the OpenRouter key is missing we fail hard rather than quietly downgrade.
   *
   * `cloudflareEnv` is used when deployed / previewing locally; in development
   * the variables are also available through `env`.
   */
  const openRouterKey = pickEnv(env.OPENROUTER_API_KEY, cloudflareEnv.OPENROUTER_API_KEY);

  if (!openRouterKey) {
    throw new Error('Missing OPENROUTER_API_KEY — Claude Opus 4.8 requires OpenRouter (strict opus-only mode).');
  }

  const referer = pickEnv(env.OPENROUTER_HTTP_REFERER, cloudflareEnv.OPENROUTER_HTTP_REFERER);
  const appTitle = pickEnv(env.OPENROUTER_APP_TITLE, cloudflareEnv.OPENROUTER_APP_TITLE);
  const headers: Record<string, string> = {};

  if (referer) {
    headers['HTTP-Referer'] = referer;
  }

  if (appTitle) {
    headers['X-Title'] = appTitle;
  }

  return {
    provider: 'openrouter',
    apiKey: openRouterKey,
    model: OPUS_MODEL,
    headers: Object.keys(headers).length > 0 ? headers : undefined,
  };
}
