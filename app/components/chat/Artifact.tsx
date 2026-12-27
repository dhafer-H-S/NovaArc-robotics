import { useStore } from '@nanostores/react';
import { AnimatePresence, motion } from 'framer-motion';
import { computed } from 'nanostores';
import { memo, useEffect, useRef, useState } from 'react';
import { createHighlighter, type BundledLanguage, type BundledTheme, type HighlighterGeneric } from 'shiki';
import type { ActionState } from '~/lib/runtime/action-runner';
import { workbenchStore } from '~/lib/stores/workbench';
import { classNames } from '~/utils/classNames';
import { cubicEasingFn } from '~/utils/easings';

const highlighterOptions = {
  langs: ['shell'],
  themes: ['light-plus', 'dark-plus'],
};

const shellHighlighter: HighlighterGeneric<BundledLanguage, BundledTheme> =
  import.meta.hot?.data.shellHighlighter ?? (await createHighlighter(highlighterOptions));

if (import.meta.hot) {
  import.meta.hot.data.shellHighlighter = shellHighlighter;
}

/**
 * The auto-start boot command is a long self-healing shell one-liner (wait for
 * package.json → verify/install deps → clean-reinstall fallback → start dev
 * server). Showing that raw script in the chat is noisy and confusing. Detect it
 * and render a clean, human-friendly summary instead. The ACTUAL command still
 * executes verbatim — this only changes what the user sees.
 */
function isInternalBootCommand(content: string): boolean {
  const c = content.trim();
  return /until \[ -f package\.json \]/.test(c) || /node_modules\/\.bin/.test(c);
}

function friendlyShellDisplay(content: string): string {
  const c = content.trim();
  const looksLikeBoot = /until \[ -f package\.json \]/.test(c) || /node_modules\/\.bin/.test(c);

  if (looksLikeBoot) {
    const startsDev = /npm run dev(\s|$|;)/.test(c);
    const startsStart = /npm run start(\s|$|;)/.test(c);
    if (startsDev) return 'Install dependencies and start the dev server';
    if (startsStart) return 'Install dependencies and start the app';
    return 'Install dependencies';
  }

  return content;
}

interface ArtifactProps {
  messageId: string;
}

export const Artifact = memo(({ messageId }: ArtifactProps) => {
  const userToggledActions = useRef(false);
  const [showActions, setShowActions] = useState(false);

  const artifacts = useStore(workbenchStore.artifacts);
  const artifact = artifacts[messageId];

  const actions = useStore(
    computed(artifact.runner.actions, (actions) => {
      return Object.values(actions);
    }),
  );

  // Internal shell/check work (npm install, typecheck, dev server, auto-fix
  // verification) is confidential — it runs in the background and must never be
  // surfaced in the chat. Only file creations are shown to the user.
  const visibleActions = actions.filter((a) => a.type === 'file');

  const isRunning = visibleActions.some((a) => a.status === 'running' || a.status === 'pending');
  const fileCount = visibleActions.length;
  const anyFailed = visibleActions.some((a) => a.status === 'failed');

  const toggleActions = () => {
    userToggledActions.current = true;
    setShowActions(!showActions);
  };

  // claude-code / copilot style: stream activity live, then fold into a one-line summary when done (manual toggle wins)
  useEffect(() => {
    if (userToggledActions.current) {
      return;
    }

    setShowActions(isRunning);
  }, [isRunning]);

  const statusLine = isRunning
    ? 'Working…'
    : anyFailed
      ? 'Finished with issues — click to open Workbench'
      : fileCount > 0
        ? `Built ${fileCount} file${fileCount === 1 ? '' : 's'} · view in Files`
        : 'Click to open Workbench';

  return (
    <div className="artifact border border-novaArc-elements-borderColor flex flex-col overflow-hidden rounded-lg w-full transition-border duration-150">
      <div className="flex">
        <button
          className="flex items-stretch bg-novaArc-elements-artifacts-background hover:bg-novaArc-elements-artifacts-backgroundHover w-full overflow-hidden"
          onClick={() => {
            const showWorkbench = workbenchStore.showWorkbench.get();
            workbenchStore.showWorkbench.set(!showWorkbench);
          }}
        >
          <div className="px-5 p-3.5 w-full text-left flex items-center gap-2.5">
            {isRunning ? (
              <div className="i-svg-spinners:90-ring-with-bg text-novaArc-elements-item-contentAccent text-base shrink-0" />
            ) : anyFailed ? (
              <div className="i-ph:warning-circle-fill text-novaArc-elements-icon-error text-base shrink-0" />
            ) : (
              <div className="i-ph:check-circle-fill text-green-500 text-base shrink-0" />
            )}
            <div className="min-w-0">
              <div className="w-full text-novaArc-elements-textPrimary font-medium leading-5 text-sm truncate">
                {artifact?.title}
              </div>
              <div className="w-full text-novaArc-elements-textSecondary text-xs mt-0.5 truncate">{statusLine}</div>
            </div>
          </div>
        </button>
        <div className="bg-novaArc-elements-artifacts-borderColor w-[1px]" />
        <AnimatePresence>
          {visibleActions.length && (
            <motion.button
              initial={{ width: 0 }}
              animate={{ width: 'auto' }}
              exit={{ width: 0 }}
              transition={{ duration: 0.15, ease: cubicEasingFn }}
              className="bg-novaArc-elements-artifacts-background hover:bg-novaArc-elements-artifacts-backgroundHover"
              onClick={toggleActions}
            >
              <div className="p-4">
                <div className={showActions ? 'i-ph:caret-up-bold' : 'i-ph:caret-down-bold'}></div>
              </div>
            </motion.button>
          )}
        </AnimatePresence>
      </div>
      <AnimatePresence>
        {showActions && visibleActions.length > 0 && (
          <motion.div
            className="actions"
            initial={{ height: 0 }}
            animate={{ height: 'auto' }}
            exit={{ height: '0px' }}
            transition={{ duration: 0.15 }}
          >
            <div className="bg-novaArc-elements-artifacts-borderColor h-[1px]" />
            <div className="p-5 text-left bg-novaArc-elements-actions-background">
              <ActionList actions={visibleActions} />
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
});

interface ShellCodeBlockProps {
  classsName?: string;
  code: string;
}

function ShellCodeBlock({ classsName, code }: ShellCodeBlockProps) {
  return (
    <div
      className={classNames('text-xs', classsName)}
      dangerouslySetInnerHTML={{
        __html: shellHighlighter.codeToHtml(code, {
          lang: 'shell',
          theme: 'dark-plus',
        }),
      }}
    ></div>
  );
}

interface ActionListProps {
  actions: ActionState[];
}

const actionVariants = {
  hidden: { opacity: 0, y: 20 },
  visible: { opacity: 1, y: 0 },
};

const ActionList = memo(({ actions }: ActionListProps) => {
  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}>
      <ul className="list-none space-y-2.5">
        {actions.map((action, index) => {
          const { status, type, content } = action;
          const isLast = index === actions.length - 1;

          return (
            <motion.li
              key={index}
              variants={actionVariants}
              initial="hidden"
              animate="visible"
              transition={{
                duration: 0.2,
                ease: cubicEasingFn,
              }}
            >
              <div className="flex items-center gap-1.5 text-sm">
                <div className="text-novaArc-elements-icon-info text-base">
                  <div className={getActionTypeIcon(action.type)}></div>
                </div>
                <div className={classNames('text-lg', getIconColor(action.status))}>
                  {status === 'running' ? (
                    <div className="i-svg-spinners:90-ring-with-bg"></div>
                  ) : status === 'pending' ? (
                    <div className="i-ph:circle-duotone"></div>
                  ) : status === 'complete' ? (
                    <div className="i-ph:check"></div>
                  ) : status === 'failed' || status === 'aborted' ? (
                    <div className="i-ph:x"></div>
                  ) : null}
                </div>
                {type === 'file' ? (
                  <div>
                    Create{' '}
                    <code className="bg-novaArc-elements-artifacts-inlineCode-background text-novaArc-elements-artifacts-inlineCode-text px-1.5 py-1 rounded-md">
                      {action.filePath}
                    </code>
                  </div>
                ) : type === 'shell' ? (
                  <div className="flex items-center w-full min-h-[28px]">
                    <span className="flex-1">{isInternalBootCommand(content) ? friendlyShellDisplay(content) : 'Run command'}</span>
                  </div>
                ) : type === 'check' ? (
                  <div className="flex items-center w-full min-h-[28px]">
                    <span className="flex-1">
                      Run <span className="font-medium">{action.checkName}</span> check
                    </span>
                  </div>
                ) : null}
              </div>
              {/* Show the raw command for real LLM-authored shell actions, but
                  hide the noisy internal auto-start boot one-liner. */}
              {type === 'shell' && !isInternalBootCommand(content) && (
                <ShellCodeBlock
                  classsName={classNames('mt-1', {
                    'mb-3.5': !isLast,
                  })}
                  code={content}
                />
              )}
              {type === 'check' && (
                <ShellCodeBlock
                  classsName={classNames('mt-1', {
                    'mb-3.5': !isLast,
                  })}
                  code={content}
                />
              )}
              {status === 'failed' && 'error' in action && action.error && (
                <div className="mt-1 text-xs text-novaArc-elements-icon-error break-words">{action.error}</div>
              )}
            </motion.li>
          );
        })}
      </ul>
    </motion.div>
  );
});

function getIconColor(status: ActionState['status']) {
  switch (status) {
    case 'pending': {
      return 'text-novaArc-elements-textTertiary';
    }
    case 'running': {
      return 'text-novaArc-elements-loader-progress';
    }
    case 'complete': {
      return 'text-novaArc-elements-icon-success';
    }
    case 'aborted': {
      return 'text-novaArc-elements-textSecondary';
    }
    case 'failed': {
      return 'text-novaArc-elements-icon-error';
    }
    default: {
      return undefined;
    }
  }
}

function getActionTypeIcon(type: ActionState['type']) {
  switch (type) {
    case 'file': {
      return 'i-ph:file-code';
    }
    case 'shell': {
      return 'i-ph:terminal-window';
    }
    case 'check': {
      return 'i-ph:seal-check';
    }
    default: {
      return 'i-ph:dot-outline';
    }
  }
}
