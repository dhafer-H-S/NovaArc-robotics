import { memo, useEffect, useRef, useState } from 'react';
import { MODIFICATIONS_TAG_NAME } from '~/utils/constants';
import { Markdown } from './Markdown';

interface AssistantMessageProps {
  content: string;
  reasoning?: string;
  isStreaming?: boolean;
}

// The internal <nova_arc_file_modifications> framing wrapper is meant for the
// model's context only. Occasionally the model echoes the block (or a stray
// open/close tag) into its reply — strip it so it never renders as visible text.
const MODIFICATIONS_BLOCK_RE = new RegExp(
  `<${MODIFICATIONS_TAG_NAME}>[\\s\\S]*?<\\/${MODIFICATIONS_TAG_NAME}>`,
  'g',
);
const MODIFICATIONS_STRAY_TAG_RE = new RegExp(`<\\/?${MODIFICATIONS_TAG_NAME}>`, 'g');

function stripModificationsFraming(content: string): string {
  return content.replace(MODIFICATIONS_BLOCK_RE, '').replace(MODIFICATIONS_STRAY_TAG_RE, '').trimEnd();
}

/**
 * Collapsible "Thinking" disclosure (Claude Code / Copilot style). Streams the
 * model's reasoning live while it is thinking, then auto-collapses once the
 * answer is in. The user can re-open it; a manual toggle wins.
 */
const ThinkingBlock = memo(({ reasoning, isStreaming }: { reasoning: string; isStreaming: boolean }) => {
  const userToggled = useRef(false);
  const [open, setOpen] = useState(true);

  useEffect(() => {
    if (!userToggled.current) {
      setOpen(isStreaming);
    }
  }, [isStreaming]);

  return (
    <div className="mb-3 rounded-lg border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2">
      <button
        onClick={() => {
          userToggled.current = true;
          setOpen((v) => !v);
        }}
        className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary"
      >
        {isStreaming ? (
          <div className="i-svg-spinners:90-ring-with-bg text-novaArc-elements-item-contentAccent text-sm shrink-0" />
        ) : (
          <div className="i-ph:brain text-novaArc-elements-item-contentAccent text-sm shrink-0" />
        )}
        <span className="font-medium">{isStreaming ? 'Thinking…' : 'Thought process'}</span>
        <div className={`${open ? 'i-ph:caret-up-bold' : 'i-ph:caret-down-bold'} ml-auto text-xs`} />
      </button>
      {open && (
        <div className="border-t border-novaArc-elements-borderColor px-3 py-2 text-xs leading-relaxed text-novaArc-elements-textSecondary whitespace-pre-wrap">
          {reasoning}
        </div>
      )}
    </div>
  );
});

export const AssistantMessage = memo(({ content, reasoning, isStreaming = false }: AssistantMessageProps) => {
  const cleanContent = stripModificationsFraming(content);

  // Reasoning always streams fully before the visible answer. Treat the thinking
  // phase as "active" only while the message is streaming and no answer text has
  // arrived yet — so the block collapses to "Thought process" the moment the
  // model starts writing its response, even though the message keeps streaming.
  const isThinking = isStreaming && cleanContent.trim().length === 0;

  return (
    <div className="overflow-hidden w-full">
      {reasoning ? <ThinkingBlock reasoning={reasoning} isStreaming={isThinking} /> : null}
      <Markdown html>{cleanContent}</Markdown>
    </div>
  );
});
