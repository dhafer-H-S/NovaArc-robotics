import { fail, ok, type Result } from '~/lib/result';

export async function safeLLMCall(params: {
  apiKey?: string | null;
  systemPrompt: string;
  userMessage: string;
  model?: string;
  temperature?: number;
  maxTokens?: number;
  httpReferer?: string | null;
  title?: string | null;
}): Promise<Result<string>> {
  const apiKey = params.apiKey?.trim();
  if (!apiKey) {
    return fail('ENV_VAR_MISSING', 'OPENROUTER_API_KEY is not set');
  }
  if (!params.systemPrompt.trim()) {
    return fail('LLM_CALL_FAILED', 'System prompt is empty');
  }
  if (!params.userMessage.trim()) {
    return fail('LLM_CALL_FAILED', 'User message is empty');
  }

  try {
    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        ...(params.httpReferer ? { 'HTTP-Referer': params.httpReferer } : {}),
        ...(params.title ? { 'X-Title': params.title } : {}),
      },
      body: JSON.stringify({
        model: params.model ?? 'anthropic/claude-opus-4.8',
        messages: [
          { role: 'system', content: params.systemPrompt },
          { role: 'user', content: params.userMessage },
        ],
        temperature: params.temperature ?? 0.2,
        max_tokens: params.maxTokens ?? 8000,
      }),
      signal: AbortSignal.timeout(120_000),
    });

    const text = await response.text();
    console.log(`[LLM] status=${response.status}`);
    console.log(`[LLM] response=${text.slice(0, 500)}`);

    if (!response.ok) {
      return fail('LLM_CALL_FAILED', `OpenRouter returned ${response.status}`, {
        status: response.status,
        response: text.slice(0, 1000),
      });
    }

    let data: any = null;
    try {
      data = JSON.parse(text);
    } catch (cause) {
      return fail('LLM_CALL_FAILED', 'OpenRouter response is not valid JSON', { response: text.slice(0, 500) }, cause);
    }

    const content = data?.choices?.[0]?.message?.content;
    const normalized = typeof content === 'string'
      ? content
      : Array.isArray(content)
        ? content.map((p) => (typeof p?.text === 'string' ? p.text : '')).join('\n').trim()
        : '';

    if (!normalized.trim()) {
      return fail('LLM_EMPTY_RESPONSE', 'OpenRouter returned an empty response', { response: text.slice(0, 1000) });
    }

    return ok(normalized);
  } catch (cause: any) {
    if (cause?.name === 'AbortError' || cause?.name === 'TimeoutError') {
      return fail('NETWORK_TIMEOUT', 'OpenRouter request timed out', undefined, cause);
    }
    return fail('LLM_CALL_FAILED', cause?.message || 'OpenRouter request failed', undefined, cause);
  }
}

export async function safeCloudflareAI(params: {
  accountId?: string | null;
  apiToken?: string | null;
  gatewayId?: string | null;
  model: string;
  input: Record<string, unknown>;
}): Promise<Result<any>> {
  const accountId = params.accountId?.trim();
  const apiToken = params.apiToken?.trim();

  if (!accountId) return fail('ENV_VAR_MISSING', 'CLOUDFLARE_ACCOUNT_ID not set');
  if (!apiToken) return fail('ENV_VAR_MISSING', 'CLOUDFLARE_API_TOKEN not set');

  const endpoint = params.gatewayId?.trim()
    ? `https://gateway.ai.cloudflare.com/v1/${accountId}/${params.gatewayId.trim()}/workers-ai/${params.model}`
    : `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${params.model}`;

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ input: params.input }),
      signal: AbortSignal.timeout(300_000),
    });

    const text = await response.text();
    console.log(`[CF AI] ${params.model} status=${response.status}`);
    console.log(`[CF AI] ${params.model} response=${text.slice(0, 500)}`);

    if (!response.ok) {
      return fail('AUDIO_GENERATION_FAILED', `Cloudflare AI ${params.model} returned ${response.status}`, {
        model: params.model,
        status: response.status,
        response: text.slice(0, 1000),
      });
    }

    let data: any = null;
    try {
      data = JSON.parse(text);
    } catch (cause) {
      return fail('AUDIO_GENERATION_FAILED', 'Cloudflare AI response is not JSON', { model: params.model, response: text.slice(0, 500) }, cause);
    }

    if (!data?.result) {
      return fail('AUDIO_GENERATION_FAILED', 'No result in Cloudflare AI response', {
        model: params.model,
        data: JSON.stringify(data).slice(0, 500),
      });
    }

    return ok(data.result);
  } catch (cause: any) {
    if (cause?.name === 'AbortError' || cause?.name === 'TimeoutError') {
      return fail('NETWORK_TIMEOUT', `Cloudflare AI ${params.model} timed out`, { model: params.model }, cause);
    }
    return fail('AUDIO_GENERATION_FAILED', cause?.message || 'Cloudflare AI request failed', { model: params.model }, cause);
  }
}
