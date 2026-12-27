/**
 * Lightweight, client-side heuristic to decide whether a build prompt is
 * "low content" — i.e. too vague/short for the builder to produce a great
 * result without guessing. When a prompt is low content we offer to enhance it
 * first (via the Enhance Prompt logic) before building.
 *
 * Intentionally simple and deterministic (no network call): it runs instantly
 * on every Build click. The goal is to catch obviously thin prompts like
 * "a coffee shop website", "todo app", "make me a game" — not to police
 * already-detailed prompts.
 */

export interface PromptQuality {
  isLowContent: boolean;
  /** A short human reason, useful for the confirmation copy. */
  reason: string;
  wordCount: number;
}

/** Words that carry little build-specific signal on their own. */
const FILLER = new Set([
  'a',
  'an',
  'the',
  'me',
  'my',
  'please',
  'build',
  'make',
  'create',
  'want',
  'need',
  'app',
  'application',
  'website',
  'site',
  'web',
  'page',
  'mobile',
  'simple',
  'basic',
  'nice',
  'cool',
  'good',
  'for',
  'with',
  'and',
  'that',
  'this',
  'it',
  'to',
  'of',
  'some',
  'thing',
  'something',
]);

/**
 * Detect whether the user's prompt is too thin to build well as-is.
 *
 * Heuristics (any strong signal trips it):
 *  - Very few words overall (≤ 6 meaningful words).
 *  - Almost all words are filler/generic (little concrete detail).
 *  - No sign of structure/features (no sentence, no "with …", no list, no
 *    nouns beyond the generic ones).
 *
 * If the user already wrote a detailed brief (lots of specifics, multiple
 * sentences, feature words), we return isLowContent:false and build directly.
 */
export function assessPromptQuality(raw: string): PromptQuality {
  const text = (raw || '').trim();
  const wordCount = text ? text.split(/\s+/).length : 0;

  // Empty / trivial.
  if (wordCount === 0) {
    return { isLowContent: false, reason: '', wordCount };
  }

  // Long, clearly-detailed prompts are never treated as low content.
  // ~30+ words almost always carries enough specifics to build well.
  if (wordCount >= 30 || text.length >= 220) {
    return { isLowContent: false, reason: '', wordCount };
  }

  const tokens = text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);

  const meaningful = tokens.filter((t) => !FILLER.has(t) && t.length > 2);
  const meaningfulCount = meaningful.length;

  // Count DISTINCT concrete feature/section words (real build signal). A single
  // generic word like "page" or "with" is NOT enough to call a prompt detailed.
  const FEATURE_WORDS =
    /\b(login|sign ?up|signin|auth|dashboard|cart|checkout|filter|search|chat|messaging|map|profile|gallery|booking|calendar|payment|stripe|animation|animated|dark mode|leaderboard|quiz|lesson|timeline|testimonial|pricing|blog|portfolio|catalog|inventory|admin|upload|notification|onboarding|kanban|analytics|chart|graph)\b/gi;
  const featureMatches = new Set((text.toLowerCase().match(FEATURE_WORDS) || []).map((m) => m.replace(/\s+/g, ' ')));
  const distinctFeatures = featureMatches.size;

  // Signals that the prompt DOES carry real detail (don't prompt to enhance):
  //  - multiple sentences, OR
  //  - a genuine multi-item list with several meaningful words, OR
  //  - at least TWO distinct concrete feature words alongside enough substance.
  const hasMultipleSentences = (text.match(/[.!?](\s|$)/g) || []).length >= 2;
  // A genuine multi-item list ("X and Y and Z" / comma-separated) with several
  // meaningful words signals real intent — count it as detailed.
  const listConnectors = (text.toLowerCase().match(/[,;]|\band\b/g) || []).length;
  const hasRealList = listConnectors >= 2 && meaningfulCount >= 6;
  const hasRichFeatures = distinctFeatures >= 2 && meaningfulCount >= 6;
  const isDetailed = hasMultipleSentences || hasRealList || hasRichFeatures;

  // Low-content signals — a prompt is thin unless it shows real detail above.
  const tooShort = meaningfulCount <= 4;
  const mostlyFiller = meaningfulCount / Math.max(1, tokens.length) < 0.45 && wordCount < 25;
  const thinMidLength = meaningfulCount <= 8 && distinctFeatures < 2;

  const isLowContent = !isDetailed && (tooShort || mostlyFiller || thinMidLength);

  let reason = '';
  if (isLowContent) {
    if (tooShort) {
      reason = 'Your prompt is very short, so the result may not match what you have in mind.';
    } else {
      reason = 'Your prompt is a bit light on detail, so the result may miss things you want.';
    }
  }

  return { isLowContent, reason, wordCount };
}
