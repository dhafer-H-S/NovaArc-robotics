/**
 * PlanQuestionCard — inline clickable clarifying-questions card shown in Plan mode.
 *
 * The assistant emits a <plan_questions> block; the parser routes it to
 * `planQuestionsStore`, and Chat.client renders this card above the composer. The
 * user answers one question at a time (clickable options, an optional free-text
 * "Something else", or Skip), with pagination across questions. When every question
 * has been addressed, `onSubmit` is called with the collected answers so the caller
 * can send them back to the assistant.
 */
import { useMemo, useState } from 'react';
import type { PlanQuestion } from '~/lib/stores/plan';
import { classNames } from '~/utils/classNames';

export interface PlanAnswer {
  question: string;
  answer: string | null; // null = skipped
}

interface Props {
  questions: PlanQuestion[];
  onSubmit: (answers: PlanAnswer[]) => void;
  onDismiss: () => void;
}

export function PlanQuestionCard({ questions, onSubmit, onDismiss }: Props) {
  const [index, setIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string | null>>({});
  const [otherOpen, setOtherOpen] = useState(false);
  const [otherText, setOtherText] = useState('');

  const total = questions.length;
  const current = questions[index];

  const finalize = useMemo(
    () => (final: Record<string, string | null>) => {
      onSubmit(questions.map((q) => ({ question: q.question, answer: q.id in final ? final[q.id] : null })));
    },
    [onSubmit, questions],
  );

  const record = (value: string | null) => {
    const next = { ...answers, [current.id]: value };
    setAnswers(next);
    setOtherOpen(false);
    setOtherText('');

    if (index < total - 1) {
      setIndex(index + 1);
    } else {
      finalize(next);
    }
  };

  const goTo = (next: number) => {
    if (next < 0 || next > total - 1) return;
    setOtherOpen(false);
    setOtherText('');
    setIndex(next);
  };

  const submitOther = () => {
    const trimmed = otherText.trim();
    if (!trimmed) return;
    record(trimmed);
  };

  return (
    <div className="mx-4 mb-4 overflow-hidden">
      {/* Header: question + pagination */}
      <div className="flex items-center gap-3 px-1 py-2">
        <p className="flex-1 text-sm font-semibold text-novaArc-elements-textPrimary">{current.question}</p>
        {total > 1 && (
          <div className="flex items-center gap-1.5 text-xs text-novaArc-elements-textTertiary shrink-0">
            <button
              type="button"
              onClick={() => goTo(index - 1)}
              disabled={index === 0}
              className="i-ph:caret-left w-4 h-4 disabled:opacity-30 hover:text-novaArc-elements-textPrimary transition-colors"
              aria-label="Previous question"
            />
            <span className="tabular-nums">{index + 1} of {total}</span>
            <button
              type="button"
              onClick={() => goTo(index + 1)}
              disabled={index === total - 1}
              className="i-ph:caret-right w-4 h-4 disabled:opacity-30 hover:text-novaArc-elements-textPrimary transition-colors"
              aria-label="Next question"
            />
          </div>
        )}
        <button
          type="button"
          onClick={onDismiss}
          className="i-ph:x w-4 h-4 text-novaArc-elements-textTertiary hover:text-novaArc-elements-textPrimary transition-colors shrink-0"
          aria-label="Dismiss"
        />
      </div>

      {/* Options */}
      <div className="flex flex-col gap-1.5 py-1">
        {current.options.map((option, i) => {
          const selected = answers[current.id] === option;
          return (
            <button
              key={option}
              type="button"
              onClick={() => record(option)}
              className={classNames(
                'group flex items-center gap-3 w-full px-3 py-2.5 rounded-lg text-left border transition-colors',
                selected
                  ? 'border-transparent bg-novaArc-elements-item-backgroundAccent text-novaArc-elements-item-contentAccent'
                  : 'border-novaArc-elements-borderColor/70 hover:border-novaArc-elements-borderColor hover:bg-novaArc-elements-background-depth-2 text-novaArc-elements-textPrimary',
              )}
            >
              <span
                className={classNames(
                  'flex items-center justify-center w-6 h-6 rounded-md text-xs font-semibold shrink-0',
                  selected
                    ? 'bg-novaArc-elements-item-contentAccent/20'
                    : 'bg-novaArc-elements-background-depth-2 text-novaArc-elements-textSecondary',
                )}
              >
                {i + 1}
              </span>
              <span className="flex-1 text-sm">{option}</span>
              <div className="i-ph:arrow-right w-4 h-4 opacity-0 group-hover:opacity-60 transition-opacity shrink-0" />
            </button>
          );
        })}
      </div>

      {/* Footer: Something else + Skip */}
      <div className="flex items-center gap-2 pt-2">
        {current.allowOther && otherOpen ? (
          <div className="flex-1 flex items-center gap-2">
            <input
              autoFocus
              value={otherText}
              onChange={(e) => setOtherText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') { e.preventDefault(); submitOther(); }
                if (e.key === 'Escape') { setOtherOpen(false); setOtherText(''); }
              }}
              placeholder="Type your answer…"
              className="flex-1 bg-novaArc-elements-background-depth-1 border border-novaArc-elements-borderColor rounded-lg px-3 py-2 text-sm text-novaArc-elements-textPrimary placeholder:text-novaArc-elements-textTertiary focus:outline-none focus:border-accent/50"
            />
            <button
              type="button"
              onClick={submitOther}
              disabled={!otherText.trim()}
              className="px-3 py-2 rounded-lg text-xs font-medium bg-accent text-white disabled:opacity-40 transition-opacity"
            >
              Add
            </button>
          </div>
        ) : (
          <>
            {current.allowOther && (
              <button
                type="button"
                onClick={() => setOtherOpen(true)}
                className="flex items-center gap-2 flex-1 px-3 py-2 rounded-lg text-sm text-novaArc-elements-textTertiary hover:text-novaArc-elements-textSecondary hover:bg-novaArc-elements-background-depth-2 transition-colors text-left"
              >
                <div className="i-ph:pencil-simple w-4 h-4 shrink-0" />
                Something else
              </button>
            )}
            <button
              type="button"
              onClick={() => record(null)}
              className="ml-auto px-3 py-1.5 rounded-lg text-xs font-medium text-novaArc-elements-textSecondary bg-novaArc-elements-background-depth-2 hover:bg-novaArc-elements-background-depth-3 transition-colors"
            >
              Skip
            </button>
          </>
        )}
      </div>
    </div>
  );
}
