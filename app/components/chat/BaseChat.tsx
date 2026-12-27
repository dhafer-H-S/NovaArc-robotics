import type { ChatMessage as Message } from '~/types/chat';
import React, { type RefCallback } from 'react';
import { ClientOnly } from 'remix-utils/client-only';
import { useStore } from '@nanostores/react';
import { useState } from 'react';
import { Workbench } from '~/components/workbench/Workbench.client';
import { pendingAttachments } from '~/lib/stores/attachments';

import { classNames } from '~/utils/classNames';
import { Messages } from './Messages.client';

import { PlusMenu } from './PlusMenu';
import { PromptLibraryModal } from './PromptLibraryModal';
import { SendButton } from './SendButton.client';
import { BuildModePicker } from './BuildModePicker';
import { ChatModePicker } from './ChatModePicker';
import { AgentSelector } from './AgentSelector';
import { VoiceInputButton } from './VoiceInputButton';
import { matchSlashCommands } from '~/lib/slash-commands';
import { useT } from '~/lib/i18n';

import styles from './BaseChat.module.scss';

interface BaseChatProps {
  textareaRef?: React.RefObject<HTMLTextAreaElement> | undefined;
  messageRef?: RefCallback<HTMLDivElement> | undefined;
  scrollRef?: RefCallback<HTMLDivElement> | undefined;
  showChat?: boolean;
  chatStarted?: boolean;
  isStreaming?: boolean;
  truncated?: boolean;
  onContinue?: () => void;
  messages?: Message[];
  enhancingPrompt?: boolean;
  promptEnhanced?: boolean;
  input?: string;
  handleStop?: () => void;
  sendMessage?: (event: React.UIEvent, messageInput?: string) => void;
  handleInputChange?: (event: React.ChangeEvent<HTMLTextAreaElement>) => void;
  setInput?: (value: string) => void;
  enhancePrompt?: () => void;
  planTier?: 'free' | 'core' | 'pro' | 'teams' | 'enterprise' | 'demo';
  /** Inline status badge shown above composer for async media generation progress. */
  audioStatusMessage?: string | null;
  /** Optional inline DB choice dialog rendered above the input box */
  dbChoiceDialog?: React.ReactNode;
  /** Optional inline Plan-mode card (clarifying questions / plan summary) above the input box */
  planCard?: React.ReactNode;
}

const EXAMPLE_PROMPTS = [
  { text: 'Build a todo app in React using Tailwind' },
  { text: 'Build a simple blog using Astro' },
  { text: 'Create a cookie consent form using Material UI' },
  { text: 'Make a space invaders game' },
  { text: 'How do I center a div?' },
];

const TEXTAREA_MIN_HEIGHT = 76;

export const BaseChat = React.forwardRef<HTMLDivElement, BaseChatProps>(
  (
    {
      textareaRef,
      messageRef,
      scrollRef,
      showChat = true,
      chatStarted = false,
      isStreaming = false,
      truncated = false,
      onContinue,
      enhancingPrompt = false,
      promptEnhanced = false,
      messages,
      input = '',
      sendMessage,
      handleInputChange,
      setInput,
      enhancePrompt,
      handleStop,
      planTier = 'free',
      audioStatusMessage = null,
      dbChoiceDialog,
      planCard,
    },
    ref,
  ) => {
    const TEXTAREA_MAX_HEIGHT = chatStarted ? 400 : 200;
    const [promptLibraryOpen, setPromptLibraryOpen] = useState(false);
    const d = useT();
    const attachments = useStore(pendingAttachments);

    // Slash-command autocomplete (e.g. /fix, /upgrade-design). Shown while the
    // user is typing the command word at the start of the input.
    const [slashOpen, setSlashOpen] = useState(true);
    const slashMatches = slashOpen ? matchSlashCommands(input) : [];

    const completeSlashCommand = (command: string) => {
      setInput?.(command + ' ');
      setSlashOpen(false);
      textareaRef?.current?.focus();
    };

    return (
      <>
      <div
        ref={ref}
        dir="ltr"
        className={classNames(
          styles.BaseChat,
          'relative flex h-full w-full overflow-hidden bg-novaArc-elements-background-depth-1',
        )}
        data-chat-visible={showChat}
      >
        <div ref={scrollRef} className="flex overflow-y-auto w-full h-full">
          {/* dir=auto lets messages/text remain RTL when Arabic is active while the outer layout stays LTR */}
          <div dir="auto" className={classNames(styles.Chat, 'flex flex-col flex-grow min-w-[var(--chat-min-width)] h-full')}>
            {!chatStarted && (
              <div id="intro" className="mt-[26vh] max-w-chat mx-auto">
                <h1 className="text-5xl text-center font-bold text-novaArc-elements-textPrimary mb-2">
                  Where ideas begin
                </h1>
                <p className="mb-4 text-center text-novaArc-elements-textSecondary">
                  Bring ideas to life in seconds or get help on existing projects.
                </p>
              </div>
            )}
            <div
              className={classNames('pt-6 px-6', {
                'h-full flex flex-col': chatStarted,
              })}
            >
              <ClientOnly>
                {() => {
                  return chatStarted ? (
                    <Messages
                      ref={messageRef}
                      className="flex flex-col w-full flex-1 max-w-chat px-4 pb-6 mx-auto z-1"
                      messages={messages}
                      isStreaming={isStreaming}
                      truncated={truncated}
                      onContinue={onContinue}
                      trailingSlot={planCard}
                    />
                  ) : null;
                }}
              </ClientOnly>
              <div
                className={classNames('relative w-full max-w-chat mx-auto z-prompt', {
                  'sticky bottom-0': chatStarted,
                })}
              >
                {audioStatusMessage ? (
                  <div className="mb-2 px-3 py-2 rounded-md border border-violet-500/35 bg-violet-500/10 text-xs text-violet-200">
                    {audioStatusMessage}
                  </div>
                ) : null}
                {/* DB choice dialog — shown before first message on new projects */}
                {dbChoiceDialog}
                <div
                  className={classNames(
                    'relative shadow-sm border border-novaArc-elements-borderColor bg-novaArc-elements-prompt-background backdrop-filter backdrop-blur-[8px] rounded-lg',
                  )}
                >
                  {/* Slash-command autocomplete menu */}
                  {slashMatches.length > 0 && (
                    <div className="absolute left-3 right-3 bottom-full mb-2 z-30 rounded-lg border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 shadow-2xl overflow-hidden">
                      <div className="px-3 py-1.5 text-[11px] uppercase tracking-wide text-novaArc-elements-textTertiary border-b border-novaArc-elements-borderColor">
                        Quick commands
                      </div>
                      {slashMatches.map((cmd) => (
                        <button
                          key={cmd.command}
                          type="button"
                          onClick={() => completeSlashCommand(cmd.command)}
                          className="flex w-full items-center gap-2.5 px-3 py-2 text-left hover:bg-accent/10 transition-colors"
                        >
                          <div className={classNames(cmd.icon, 'w-4 h-4 text-accent shrink-0')} />
                          <span className="text-sm font-medium text-novaArc-elements-textPrimary shrink-0">{cmd.label}</span>
                          <span className="text-xs text-novaArc-elements-textSecondary truncate">{cmd.description}</span>
                        </button>
                      ))}
                    </div>
                  )}
                  <textarea
                    ref={textareaRef}
                    className={`w-full pl-4 pt-4 pr-16 focus:outline-none resize-none text-md text-novaArc-elements-textPrimary placeholder-novaArc-elements-textTertiary bg-transparent`}
                    onKeyDown={(event) => {
                      // When the slash menu is open, Tab / Enter completes the
                      // top match instead of sending; Esc dismisses it.
                      if (slashMatches.length > 0) {
                        if (event.key === 'Escape') {
                          event.preventDefault();
                          setSlashOpen(false);
                          return;
                        }
                        if (event.key === 'Tab' || (event.key === 'Enter' && !event.shiftKey)) {
                          event.preventDefault();
                          completeSlashCommand(slashMatches[0].command);
                          return;
                        }
                      }

                      if (event.key === 'Enter') {
                        if (event.shiftKey) {
                          return;
                        }

                        event.preventDefault();

                        sendMessage?.(event);
                      }
                    }}
                    value={input}
                    onChange={(event) => {
                      setSlashOpen(true);
                      handleInputChange?.(event);
                    }}
                    style={{
                      minHeight: TEXTAREA_MIN_HEIGHT,
                      maxHeight: TEXTAREA_MAX_HEIGHT,
                    }}
                    placeholder={d.home.chatPlaceholder}
                    translate="no"
                  />
                  {/* Pending file attachment chips */}
                  {attachments.length > 0 && (
                    <div className="flex flex-wrap gap-2 px-4 pt-2 pb-1">
                      {attachments.map((att, i) => {
                        const removeBtn = (
                          <button
                            onClick={() =>
                              pendingAttachments.set(pendingAttachments.get().filter((_, j) => j !== i))
                            }
                            style={{ color: 'inherit', opacity: 0.7 }}
                            className="hover:opacity-100 transition-opacity"
                            aria-label={`Remove ${att.name}`}
                          >
                            <div className="i-ph:x text-xs" />
                          </button>
                        );

                        // Rich thumbnail previews for images & videos so the user sees
                        // their file in the chat while still writing the request.
                        if ((att.kind === 'image' || att.kind === 'video') && att.previewUrl) {
                          return (
                            <div
                              key={i}
                              style={{ background: 'rgba(124,101,246,0.12)', border: '1px solid rgba(124,101,246,0.35)', color: 'rgba(180,165,255,0.95)' }}
                              className="flex items-center gap-2 pl-1 pr-2 py-1 rounded-lg text-xs font-medium"
                            >
                              {att.kind === 'image' ? (
                                <img
                                  src={att.previewUrl}
                                  alt={att.name}
                                  className="w-8 h-8 rounded object-cover shrink-0"
                                />
                              ) : (
                                <div className="relative w-8 h-8 rounded overflow-hidden shrink-0 bg-black/30">
                                  <video src={att.previewUrl} className="w-full h-full object-cover" muted playsInline />
                                  <div className="absolute inset-0 flex items-center justify-center">
                                    <div className="i-ph:play-fill text-white/90 text-sm" />
                                  </div>
                                </div>
                              )}
                              <span className="max-w-[140px] truncate">{att.name}</span>
                              {removeBtn}
                            </div>
                          );
                        }

                        return (
                          <div
                            key={i}
                            style={{ background: 'rgba(124,101,246,0.12)', border: '1px solid rgba(124,101,246,0.35)', color: 'rgba(180,165,255,0.95)' }}
                            className="flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium"
                          >
                            <div
                              className={
                                att.kind === 'image'
                                  ? 'i-ph:image shrink-0'
                                  : att.kind === 'video'
                                    ? 'i-ph:video shrink-0'
                                    : att.kind === 'pdf'
                                      ? 'i-ph:file-pdf shrink-0'
                                      : 'i-ph:file-code shrink-0'
                              }
                            />
                            <span className="max-w-[160px] truncate">{att.name}</span>
                            <div className="ml-0.5">{removeBtn}</div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                  <ClientOnly>
                    {() => (
                      <SendButton
                        show={input.length > 0 || isStreaming || attachments.length > 0}
                        isStreaming={isStreaming}
                        onClick={(event) => {
                          if (isStreaming) {
                            handleStop?.();
                            return;
                          }

                          sendMessage?.(event);
                        }}
                      />
                    )}
                  </ClientOnly>
                  <div className="flex justify-between items-center text-sm p-4 pt-2">
                    <div className="flex gap-1.5 items-center">
                      {/* "+" dropdown menu */}
                      <ClientOnly>
                        {() => (
                          <PlusMenu
                            enhancingPrompt={enhancingPrompt}
                            inputLength={input.length}
                            onOpenPromptLibrary={() => setPromptLibraryOpen(true)}
                          />
                        )}
                      </ClientOnly>
                      {/* Chat-mode picker (Agent / Plan / Ask) */}
                      <ClientOnly>{() => <ChatModePicker />}</ClientOnly>
                      {/* Custom-agent selector (appears when agents are assigned to this project) */}
                      <ClientOnly>{() => <AgentSelector />}</ClientOnly>
                      {/* Build-mode picker */}
                      <ClientOnly>{() => <BuildModePicker />}</ClientOnly>
                      {/* Voice dictation — speak to fill the prompt */}
                      <ClientOnly>
                        {() => (
                          <VoiceInputButton
                            value={input}
                            onChange={(value) => setInput?.(value)}
                            onStop={() => textareaRef?.current?.focus()}
                          />
                        )}
                      </ClientOnly>
                      {/* Enhance prompt — always-visible button */}
                      <ClientOnly>
                        {() => (
                          <button
                            onClick={enhancePrompt}
                            disabled={input.length === 0 || enhancingPrompt}
                            title={input.length === 0 ? 'Type a prompt first' : 'Enhance your prompt with AI'}
                            className={classNames(
                              'flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-colors',
                              promptEnhanced
                                ? 'text-novaArc-elements-item-contentAccent bg-novaArc-elements-item-backgroundAccent'
                                : input.length === 0 || enhancingPrompt
                                ? 'text-novaArc-elements-textTertiary cursor-not-allowed'
                                : 'text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary hover:bg-novaArc-elements-item-backgroundActive',
                            )}
                          >
                            {enhancingPrompt ? (
                              <>
                                <div className="i-svg-spinners:90-ring-with-bg text-novaArc-elements-loader-progress text-sm shrink-0" />
                                <span>{d.home.enhancing}</span>
                              </>
                            ) : promptEnhanced ? (
                              <>
                                <div className="i-ph:sparkle-bold text-sm shrink-0" />
                                <span>{d.home.enhanced}</span>
                              </>
                            ) : (
                              <>
                                <div className="i-ph:magic-wand-bold text-sm shrink-0" />
                                <span>{d.home.enhancePrompt}</span>
                              </>
                            )}
                          </button>
                        )}
                      </ClientOnly>
                    </div>
                    <div className="flex items-center gap-2">
                      {input.length > 3 ? (
                        <div className="text-xs text-novaArc-elements-textTertiary hidden sm:block">
                          <kbd className="kdb">Shift</kbd>+<kbd className="kdb">↵</kbd> new line
                        </div>
                      ) : null}
                    </div>
                  </div>
                </div>
                <div className="bg-novaArc-elements-background-depth-1 pb-6">{/* Ghost Element */}</div>
              </div>
            </div>
            {!chatStarted && (
              <div id="examples" className="relative w-full max-w-xl mx-auto mt-8 flex justify-center">
                <div className="flex flex-col space-y-2 [mask-image:linear-gradient(to_bottom,black_0%,transparent_180%)] hover:[mask-image:none]">
                  {EXAMPLE_PROMPTS.map((examplePrompt, index) => {
                    return (
                      <button
                        key={index}
                        onClick={(event) => {
                          sendMessage?.(event, examplePrompt.text);
                        }}
                        className="group flex items-center w-full gap-2 justify-center bg-transparent text-novaArc-elements-textTertiary hover:text-novaArc-elements-textPrimary transition-theme"
                      >
                        {examplePrompt.text}
                        <div className="i-ph:arrow-bend-down-left" />
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
          <ClientOnly>{() => <Workbench chatStarted={chatStarted} isStreaming={isStreaming} sendMessage={sendMessage} />}</ClientOnly>
        </div>
      </div>
      <ClientOnly>
        {() => (
          <PromptLibraryModal
            open={promptLibraryOpen}
            onClose={() => setPromptLibraryOpen(false)}
            onSelect={(text) => setInput?.(text)}
          />
        )}
      </ClientOnly>
      </>
    );
  },
);
