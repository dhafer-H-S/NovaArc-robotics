import { createAnthropic } from '@ai-sdk/anthropic';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import type { LLMConfig } from './api-key';

export function getModel(config: LLMConfig) {
  if (config.provider === 'hyperfusion' || config.provider === 'openrouter') {
    // openai-compatible (not the OpenAI provider) so reasoning models expose reasoning_content as reasoning parts
    const provider = createOpenAICompatible({
      name: config.provider,
      apiKey: config.apiKey,
      baseURL: config.baseURL ?? 'https://openrouter.ai/api/v1',
      headers: config.headers,
      includeUsage: true,
    });

    return provider(config.model);
  }

  const anthropic = createAnthropic({
    apiKey: config.apiKey,
  });

  return anthropic(config.model);
}
