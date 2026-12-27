/**
 * Plan-mode signal store.
 *
 * The streaming message parser fires `onPlanQuestions` / `onPlanSummary` when the
 * assistant (in Plan mode) emits a <plan_questions> or <plan_summary> block. Those
 * callbacks route the payload here; Chat.client subscribes and renders the matching
 * clickable card (PlanQuestionCard / PlanSummaryCard) above the composer.
 *
 * A monotonic `nonce` lets the UI treat each new block as a fresh card even if the
 * content is identical, and lets us clear a card once the user has acted on it.
 */
import { atom } from 'nanostores';

export interface PlanQuestion {
  id: string;
  question: string;
  options: string[];
  allowOther: boolean;
}

export interface PlanQuestionsPayload {
  questions: PlanQuestion[];
  nonce: number;
}

export interface PlanSummaryPayload {
  markdown: string;
  nonce: number;
}

export const planQuestionsStore = atom<PlanQuestionsPayload | null>(null);
export const planSummaryStore = atom<PlanSummaryPayload | null>(null);

let _nonce = 0;

/** Parse a raw <plan_questions> JSON body and publish it, ignoring malformed input. */
export function setPlanQuestionsFromJson(rawJson: string): void {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson.trim());
  } catch {
    return;
  }
  if (!Array.isArray(parsed)) return;

  const questions: PlanQuestion[] = parsed
    .filter((q): q is Record<string, unknown> => !!q && typeof q === 'object')
    .filter((q) => typeof q.question === 'string' && Array.isArray(q.options))
    .map((q, idx) => ({
      id: typeof q.id === 'string' && q.id.trim() ? q.id : `q${idx}`,
      question: q.question as string,
      options: (q.options as unknown[]).filter((o): o is string => typeof o === 'string' && o.trim().length > 0),
      allowOther: q.allowOther !== false,
    }))
    .filter((q) => q.options.length > 0);

  if (questions.length === 0) return;

  // A new question set supersedes any pending summary.
  planSummaryStore.set(null);
  planQuestionsStore.set({ questions, nonce: ++_nonce });
}

/** Publish a <plan_summary> markdown body. */
export function setPlanSummary(markdown: string): void {
  const text = markdown.trim();
  if (!text) return;
  planQuestionsStore.set(null);
  planSummaryStore.set({ markdown: text, nonce: ++_nonce });
}

export function clearPlanQuestions(): void {
  planQuestionsStore.set(null);
}

export function clearPlanSummary(): void {
  planSummaryStore.set(null);
}
