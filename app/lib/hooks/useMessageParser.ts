import type { ChatMessage as Message } from '~/types/chat';
import { useCallback, useRef, useState } from 'react';
import { StreamingMessageParser } from '~/lib/runtime/message-parser';
import { workbenchStore } from '~/lib/stores/workbench';
import { currentProjectId } from '~/lib/stores/project';
import { chatMode } from '~/lib/stores/chat';
import { setPlanQuestionsFromJson, setPlanSummary } from '~/lib/stores/plan';
import type { FileAction } from '~/types/actions';
import { createScopedLogger } from '~/utils/logger';

const logger = createScopedLogger('useMessageParser');

/** Ask mode is discussion-only — never build, even if the model slips and emits an artifact. */
function isAskMode(): boolean {
  return chatMode.get() === 'ask';
}

/**
 * Per-artifact file action buffer. Populated as <novaArcAction type="file">
 * tags close so the artifact validator can run a single static pass over the
 * full file set when </novaArcArtifact> is parsed.
 */
const _artifactFiles = new Map<string, FileAction[]>();

/**
 * Flags that gate shell-action execution and automated checks during the
 * initial history-replay pass. Without these guards every historical message
 * triggers its own npm install + typecheck/lint/build, compounding startup
 * time by minutes. ensureDevServerRunning() in useChatHistory performs the
 * single authoritative install+start after replay finishes.
 */
let _replayInProgress = false;

const messageParser = new StreamingMessageParser({
  callbacks: {
    onArtifactOpen: (data) => {
      logger.trace('onArtifactOpen', data);

      if (isAskMode()) return;

      workbenchStore.showWorkbench.set(true);
      workbenchStore.addArtifact(data);

      /*
       * A live build began — hide any stale preview and reset the reveal gate.
       * (Replay re-opens artifacts without a real stream; keep it in 'verifying'.)
       */
      if (!_replayInProgress) {
        workbenchStore.markBuildStarted();
      }
    },
    onArtifactClose: (data) => {
      logger.trace('onArtifactClose');

      if (isAskMode()) return;

      workbenchStore.updateArtifact(data, { closed: true });

      _artifactFiles.delete(data.messageId);

      if (!_replayInProgress) {
        // All projects build as web (React + Vite / static). Run the automated
        // checks (typecheck only — guarded by --if-present) and start the dev
        // server. There is no longer any Expo/Snack pre-flight branch.
        workbenchStore.queueAutomatedChecks(data.messageId);
        workbenchStore.ensureDevServerRunning().catch(() => undefined);

        /*
         * Streaming done → enter the verify phase (dev server + checks). The
         * preview reveals itself once everything passes. Called AFTER
         * queueAutomatedChecks so a pending typecheck holds the gate closed.
         */
        workbenchStore.markGenerationFinished();

        // Force an IMMEDIATE persist of the just-written files (bypassing the
        // autosave debounce) so a reload right after this turn can't lose the
        // AI's changes.
        workbenchStore.requestFlushSave();
      }
    },
    onActionOpen: (data) => {
      logger.trace('onActionOpen', data.action);

      if (isAskMode()) return;

      // we only add shell actions when when the close tag got parsed because only then we have the content
      if (data.action.type !== 'shell') {
        workbenchStore.addAction(data);
      }
    },
    onActionClose: (data) => {
      logger.trace('onActionClose', data.action);

      if (isAskMode()) return;

      if (data.action.type === 'file') {
        const bucket = _artifactFiles.get(data.messageId) ?? [];
        bucket.push(data.action as FileAction);
        _artifactFiles.set(data.messageId, bucket);
      }

      if (data.action.type === 'shell') {
        if (_replayInProgress) {
          // skip shell actions during replay — ensureDevServerRunning handles install+start
          return;
        }

        workbenchStore.addAction(data);
      }

      workbenchStore.runAction(data);
    },
    onDbNeedDetected: () => {
      if (_replayInProgress) return;
      workbenchStore.dbNeedDetected.set(true);
    },
    onTestCredentials: (data) => {
      if (_replayInProgress) return;
      const projectId = currentProjectId.get();
      if (!projectId) return;
      // Save credentials to R2 (and create test user in Turso) then update local store
      fetch(`/api/projects/${projectId}/test-credentials`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      })
        .then((r) => r.json<{ email: string; password: string; name: string }>())
        .then((creds) => workbenchStore.testCredentials.set(creds))
        .catch(() => undefined);
    },
    onPlanQuestions: (rawJson) => {
      if (_replayInProgress) return;
      // Ask mode is discussion-only — never surface the build-funnel question card.
      if (isAskMode()) return;
      setPlanQuestionsFromJson(rawJson);
    },
    onPlanSummary: (markdown) => {
      if (_replayInProgress) return;
      // Ask mode never presents a build plan.
      if (isAskMode()) return;
      setPlanSummary(markdown);
    },
  },
});

export function useMessageParser() {
  const [parsedMessages, setParsedMessages] = useState<{ [key: number]: string }>({});

  /** true after the first streaming response has begun — prevents live responses from being treated as replay */
  const hasStreamedRef = useRef(false);
  const replayDoneRef = useRef(false);

  const parseMessages = useCallback((messages: Message[], isLoading: boolean) => {
    let reset = false;

    if (import.meta.env.DEV && !isLoading) {
      reset = true;
      messageParser.reset();
      hasStreamedRef.current = false;
      replayDoneRef.current = false;
    }

    if (isLoading) {
      hasStreamedRef.current = true;
    }

    /**
     * Replay mode: first parseMessages call that is not currently streaming
     * and carries messages loaded from IndexedDB (not yet streamed live).
     */
    const isReplay = !isLoading && !replayDoneRef.current && !hasStreamedRef.current && messages.length > 0;

    if (isReplay) {
      _replayInProgress = true;
      replayDoneRef.current = true;
    }

    for (const [index, message] of messages.entries()) {
      if (message.role === 'assistant') {
        const newParsedContent = messageParser.parse(message.id, message.content);

        setParsedMessages((prevParsed) => ({
          ...prevParsed,
          [index]: !reset ? (prevParsed[index] || '') + newParsedContent : newParsedContent,
        }));
      }
    }

    if (isReplay) {
      _replayInProgress = false;
    }
  }, []);

  return { parsedMessages, parseMessages };
}
