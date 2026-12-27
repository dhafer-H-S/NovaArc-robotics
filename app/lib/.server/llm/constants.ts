// see https://platform.claude.com/docs/en/models/opus-4-8/overview
// claude-opus-4.8 supports up to 128K output tokens per call (synchronous Messages API)
export const MAX_TOKENS = 128_000;

// limits the number of model responses that can be returned in a single request
export const MAX_RESPONSE_SEGMENTS = 20;

/**
 * Used ONLY by the server-side auto-continuation path (switchSource).
 * The streaming parser's state is preserved across the segment boundary, so the
 * AI must NOT re-open <novaArcArtifact> or <novaArcAction> tags — it should
 * output only the raw continuation content from exactly where it stopped.
 */
export const SERVER_CONTINUE_PROMPT =
  'Continue from exactly where your last response was cut off. ' +
  'Output ONLY the continuation content — no preamble, no explanation, no re-opening tags. ' +
  'The streaming context is preserved; just resume the content mid-stream.';
