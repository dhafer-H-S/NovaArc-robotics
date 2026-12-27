import type { ChatMessage as Message } from '~/types/chat';
import React from 'react';
import { classNames } from '~/utils/classNames';
import { AUTOFIX_USER_MESSAGE_PREFIX } from '~/lib/stores/workbench';
import { AssistantMessage } from './AssistantMessage';
import { UserMessage } from './UserMessage';
import { parsePlanAnswers } from './PlanAnswersRecap';

interface MessagesProps {
  id?: string;
  className?: string;
  isStreaming?: boolean;
  truncated?: boolean;
  onContinue?: () => void;
  messages?: Message[];
  /** Rendered after the message list, inside the scroll area (e.g. plan-mode cards). */
  trailingSlot?: React.ReactNode;
}

export const Messages = React.forwardRef<HTMLDivElement, MessagesProps>((props: MessagesProps, ref) => {
  const { id, isStreaming = false, truncated = false, onContinue, messages = [], trailingSlot } = props;

  /** Hide system-injected auto-fix user messages \u2014 they carry raw file dumps meant only for the LLM. */
  const visibleMessages = messages.filter(
    (m) => !(m.role === 'user' && typeof m.content === 'string' && m.content.startsWith(AUTOFIX_USER_MESSAGE_PREFIX)),
  );

  return (
    <div id={id} ref={ref} className={props.className}>
      {visibleMessages.length > 0
        ? visibleMessages.map((message, index) => {
            const { role, content } = message;
            const isUserMessage = role === 'user';
            const isFirst = index === 0;
            const isLast = index === visibleMessages.length - 1;
            // The plan-answers recap carries its own bordered block, so it skips the
            // filled user bubble and avatar to read as a clean summary (see reference design).
            const isAnswersRecap =
              isUserMessage && typeof content === 'string' && parsePlanAnswers(content) !== null;

            return (
              <div
                key={index}
                className={classNames('flex gap-4 p-6 w-full rounded-[calc(0.75rem-1px)]', {
                  // Only user messages get a filled bubble; assistant replies read as
                  // plain content on the page background (see chat reference design).
                  'bg-novaArc-elements-messages-background': isUserMessage && !isAnswersRecap,
                  'mt-4': !isFirst,
                })}
              >
                {isUserMessage && !isAnswersRecap && (
                  <div className="flex items-center justify-center w-[34px] h-[34px] overflow-hidden bg-white text-gray-600 rounded-full shrink-0 self-start">
                    <div className="i-ph:user-fill text-xl"></div>
                  </div>
                )}
                <div className="grid grid-col-1 w-full">
                  {isUserMessage ? (
                    <UserMessage content={content} />
                  ) : (
                    <AssistantMessage
                      content={content}
                      reasoning={message.reasoning}
                      isStreaming={isStreaming && isLast}
                    />
                  )}
                </div>
              </div>
            );
          })
        : null}
      {isStreaming && (
        <div className="text-center w-full text-novaArc-elements-textSecondary i-svg-spinners:3-dots-fade text-4xl mt-4"></div>
      )}
      {trailingSlot ? <div className="mt-4">{trailingSlot}</div> : null}
      {!isStreaming && truncated && (
        <div className="mt-4 mx-auto max-w-chat rounded-md border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 px-4 py-3 text-sm text-novaArc-elements-textSecondary">
          <div className="flex items-center justify-center gap-3">
            <div className="i-ph:info-bold text-novaArc-elements-icon-info text-base" />
            <span>Response was cut off mid-file.</span>
            <button
              onClick={onContinue}
              className="rounded-md bg-novaArc-elements-button-primary-background px-3 py-1 text-xs font-medium text-novaArc-elements-button-primary-text hover:bg-novaArc-elements-button-primary-backgroundHover transition-colors"
            >
              Continue
            </button>
          </div>
        </div>
      )}
    </div>
  );
});
