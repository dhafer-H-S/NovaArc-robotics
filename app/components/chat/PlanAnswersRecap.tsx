/**
 * PlanAnswersRecap — renders the user's picked clarifying-question answers as a
 * clean bordered block (bold question, muted answer beneath), instead of a raw
 * bullet list. Used by UserMessage when a message is a plan-answers recap.
 *
 * The message content is authored by handlePlanAnswers so it reads cleanly for the
 * LLM AND can be parsed back into pairs here for display.
 */

export const PLAN_ANSWERS_PREFIX = 'Here are my answers:';

export interface PlanAnswerPair {
  question: string;
  answer: string;
}

/** Serialize answer pairs into the dual-purpose message content (LLM-readable + parseable). */
export function buildPlanAnswersContent(pairs: PlanAnswerPair[]): string {
  const blocks = pairs.map((p) => `**${p.question}**\n${p.answer}`);
  return `${PLAN_ANSWERS_PREFIX}\n\n${blocks.join('\n\n')}`;
}

/** Parse a recap message back into pairs, or null if it isn't a recap. */
export function parsePlanAnswers(content: string): PlanAnswerPair[] | null {
  const trimmed = content.trim();
  if (!trimmed.startsWith(PLAN_ANSWERS_PREFIX)) return null;

  const body = trimmed.slice(PLAN_ANSWERS_PREFIX.length).trim();
  const pairs: PlanAnswerPair[] = [];

  for (const block of body.split(/\n\s*\n/)) {
    const lines = block.split('\n');
    const first = lines[0]?.trim() ?? '';
    const match = first.match(/^\*\*(.+)\*\*$/);
    if (!match) continue;
    const question = match[1].trim();
    const answer = lines.slice(1).join('\n').trim();
    pairs.push({ question, answer });
  }

  return pairs.length > 0 ? pairs : null;
}

interface Props {
  pairs: PlanAnswerPair[];
}

export function PlanAnswersRecap({ pairs }: Props) {
  return (
    <div className="rounded-xl border border-novaArc-elements-borderColor px-5 py-4">
      <div className="flex flex-col gap-4">
        {pairs.map((pair, i) => (
          <div key={i} className="flex flex-col gap-1">
            <p className="text-sm font-semibold text-novaArc-elements-textPrimary">{pair.question}</p>
            <p className="text-sm text-novaArc-elements-textTertiary">{pair.answer || '(no preference)'}</p>
          </div>
        ))}
      </div>
    </div>
  );
}
