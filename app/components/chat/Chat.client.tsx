import { useStore } from '@nanostores/react';
import type { ChatMessage as Message } from '~/types/chat';
import { DefaultChatTransport } from 'ai';
import { useChat } from '@ai-sdk/react';
import { toChatMessage, toUIMessage } from '~/lib/runtime/message-adapter';
import { useAnimate } from 'framer-motion';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouteLoaderData } from '@remix-run/react';
import { cssTransition, toast, ToastContainer } from 'react-toastify';
import { useMessageParser, usePromptEnhancer, useShortcuts, useSnapScroll } from '~/lib/hooks';
import { usePlanTier } from '~/lib/hooks/useAuth';
import { useChatHistory } from '~/lib/persistence';
import { loadPendingMedia, clearPendingMedia } from '~/lib/persistence/pendingMedia';
import { pendingAttachments } from '~/lib/stores/attachments';
import { expandSlashCommand } from '~/lib/slash-commands';
import { chatStore, chatMode, selectedAgentId } from '~/lib/stores/chat';
import { buildModeStore } from '~/lib/stores/build-mode';
import { normalizeBuildMode, buildModeNeedsNoDatabase } from '~/lib/build-modes';
import { normalizeChatMode } from '~/lib/chat-modes';
import {
  planQuestionsStore,
  planSummaryStore,
  clearPlanQuestions,
  clearPlanSummary,
} from '~/lib/stores/plan';
import { MODEL_ID } from '~/lib/stores/model';
import { currentProjectId } from '~/lib/stores/project';
import { workbenchStore } from '~/lib/stores/workbench';
import { CONTINUE_PROMPT } from '~/utils/constants';
import { fileModificationsToHTML } from '~/utils/diff';
import { cubicEasingFn } from '~/utils/easings';
import { createScopedLogger, renderLogger } from '~/utils/logger';
import { BaseChat } from './BaseChat';
import { DbChoiceDialog } from './DbChoiceDialog';
import { PlanQuestionCard, type PlanAnswer } from './PlanQuestionCard';
import { PlanSummaryCard } from './PlanSummaryCard';
import { buildPlanAnswersContent } from './PlanAnswersRecap';
import { VideoReplaceChoiceDialog } from './VideoReplaceChoiceDialog';
import { SupabaseConnectModal } from '~/components/workbench/SupabaseConnectModal';

const toastAnimation = cssTransition({
  enter: 'animated fadeInRight',
  exit: 'animated fadeOutRight',
});

const logger = createScopedLogger('Chat');

function generateClientMessageId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }

  return `cmid_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Detect a generation that was interrupted (e.g. the user reloaded the page
 * while the AI was still streaming files). When that happens the last persisted
 * assistant message contains an artifact that was OPENED but never CLOSED — i.e.
 * a `<novaArcArtifact …>` tag with no matching close tag.
 * We use this to auto-resume the build with a continue prompt on mount, so a
 * refresh never leaves the user with a half-built project they must manually
 * nudge with "continue".
 */
function lastAssistantMessageIsIncomplete(messages: readonly { role: string; content: string }[]): boolean {
  // The definitive "interrupted stream" marker: the LAST message is an assistant
  // message whose artifact was opened but never closed. We deliberately do NOT
  // treat a trailing user message as incomplete (that happens normally right
  // before/around an assistant reply and would cause false-positive resumes).
  const last = messages[messages.length - 1];
  if (!last || last.role !== 'assistant') {
    return false;
  }

  const content = last.content;
  const opens = content.match(/<novaArcArtifact\b/g)?.length ?? 0;
  const closes = content.match(/<\/novaArcArtifact>/g)?.length ?? 0;

  // An artifact was opened but its close tag never arrived → interrupted stream.
  return opens > closes;
}

export function Chat() {
  renderLogger.trace('Chat');

  const { ready, initialMessages, storeMessageHistory, seedPrompt, hasServerFiles, hasServerMessages } = useChatHistory();

  return (
    <>
      {ready && <ChatImpl initialMessages={initialMessages} storeMessageHistory={storeMessageHistory} seedPrompt={seedPrompt} hasServerFiles={hasServerFiles} hasServerMessages={hasServerMessages} />}
      <ToastContainer
        closeButton={({ closeToast }) => {
          return (
            <button className="Toastify__close-button" onClick={closeToast}>
              <div className="i-ph:x text-lg" />
            </button>
          );
        }}
        icon={({ type }) => {
          /**
           * @todo Handle more types if we need them. This may require extra color palettes.
           */
          switch (type) {
            case 'success': {
              return <div className="i-ph:check-bold text-novaArc-elements-icon-success text-2xl" />;
            }
            case 'error': {
              return <div className="i-ph:warning-circle-bold text-novaArc-elements-icon-error text-2xl" />;
            }
            case 'info': {
              return <div className="i-ph:info-bold text-novaArc-elements-icon-info text-2xl" />;
            }
          }

          return undefined;
        }}
        position="bottom-right"
        pauseOnFocusLoss
        transition={toastAnimation}
      />
    </>
  );
}

interface ChatProps {
  initialMessages: Message[];
  storeMessageHistory: (messages: Message[]) => Promise<void>;
  seedPrompt?: string | null;
  hasServerFiles?: boolean;
  hasServerMessages?: boolean;
}

interface ProjectDbConfigState {
  provider: 'novarc' | 'supabase';
  isConfigured: boolean;
  projectConnected: boolean;
  autoConnectEligible: boolean;
  dbPreferenceConfirmed?: boolean;
  userDefaultProvider?: 'novarc' | 'supabase' | null;
}

interface ProjectAssetVideoCandidate {
  id: string;
  source: 'user_upload' | 'ai_generated' | 'pexels';
  asset_type: 'video';
  purpose: string | null;
  thumbnail_url: string | null;
  duration_seconds: number | null;
  created_at: string;
}

const VIDEO_REPLACEMENT_INTENT_RE =
  /(different|another|new|replace|change).{0,30}\bvideo\b|\bvideo\b.{0,30}(different|another|new|replace|change)|generate\s+(a\s+)?(new\s+)?video/i;
const VIDEO_REPLACEMENT_TARGET_TAG_RE = /<video_replacement_target\s+asset_id=["']([^"']+)["']\s*\/?\s*>/i;

/**
 * Upload the user's image/video attachments to the project as real assets
 * (source 'user_upload'). They then appear in the Media panel and are included in
 * the build's visual asset manifest so the AI embeds them. Returns the uploaded
 * asset rows (id + url + type) so the caller can reference them in the prompt.
 */
async function uploadAttachmentAssets(
  projectId: string,
  attachments: { kind: string; file?: File; name: string }[],
): Promise<{ id: string; url: string; name: string; type: string }[]> {
  const uploadable = attachments.filter(
    (a) => (a.kind === 'image' || a.kind === 'video') && a.file instanceof File,
  );
  if (uploadable.length === 0) return [];

  const fd = new FormData();
  fd.set('intent', 'upload');
  for (const a of uploadable) fd.append('files', a.file as File, a.name);

  try {
    const res = await fetch(`/api/projects/${projectId}/assets`, { method: 'POST', body: fd });
    if (!res.ok) return [];
    const data = (await res.json().catch(() => null)) as {
      uploaded?: { id: string; url: string; asset_type: string; original_name?: string; filename?: string }[];
    } | null;
    const saved = data?.uploaded ?? [];
    return saved.map((s) => ({
      id: s.id,
      url: s.url,
      name: s.original_name || s.filename || 'upload',
      type: s.asset_type,
    }));
  } catch {
    return [];
  }
}

/** Build the prompt guidance block telling the AI to embed the uploaded media. */
function buildUploadedAssetsGuidance(
  uploadedAssets: { url: string; name: string; type: string }[],
): string | null {
  if (uploadedAssets.length === 0) return null;
  const lines = uploadedAssets
    .map((u) => `- ${u.type === 'video' ? 'Video' : 'Image'} "${u.name}" → ${u.url}`)
    .join('\n');
  return `<uploaded_assets>\nThe user uploaded the following media. USE these exact URLs in the build (they are also in the visual asset manifest). Embed images with <img> and videos with <video> (or Remotion <OffthreadVideo> for video projects). Do not invent other media URLs for these.\n${lines}\n</uploaded_assets>`;
}

/** Upload File blobs handed off from the home composer (via IndexedDB) as assets. */
async function uploadFilesAsAssets(
  projectId: string,
  files: File[],
): Promise<{ id: string; url: string; name: string; type: string }[]> {
  if (files.length === 0) return [];
  const fd = new FormData();
  fd.set('intent', 'upload');
  for (const f of files) fd.append('files', f, f.name);
  try {
    const res = await fetch(`/api/projects/${projectId}/assets`, { method: 'POST', body: fd });
    if (!res.ok) return [];
    const data = (await res.json().catch(() => null)) as {
      uploaded?: { id: string; url: string; asset_type: string; original_name?: string; filename?: string }[];
    } | null;
    return (data?.uploaded ?? []).map((s) => ({
      id: s.id,
      url: s.url,
      name: s.original_name || s.filename || 'upload',
      type: s.asset_type,
    }));
  } catch {
    return [];
  }
}

export const ChatImpl = memo(({ initialMessages, storeMessageHistory, seedPrompt, hasServerFiles, hasServerMessages }: ChatProps) => {
  useShortcuts();

  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const [chatStarted, setChatStarted] = useState(
    initialMessages.length > 0 || (!!seedPrompt && initialMessages.length === 0) || !!hasServerFiles || !!hasServerMessages,
  );

  const { showChat, truncated } = useStore(chatStore);

  const [animationScope, animate] = useAnimate();

  // Use live SessionContext-backed plan tier so admin-side tier changes
  // propagate in-app without waiting for a full route-loader refresh.
  const planTier = usePlanTier();

  // DB pre-connect state — read from chat route loader
  const chatRouteData = useRouteLoaderData('routes/chat.$id') as {
    defaultDb?: 'novarc' | 'supabase' | null;
    dbPreferenceConfirmed?: boolean;
    supabaseAccountConnected?: boolean;
    buildMode?: string | null;
    chatMode?: string | null;
  } | undefined;
  const defaultDb = chatRouteData?.defaultDb ?? null;
  const dbPreferenceConfirmed = chatRouteData?.dbPreferenceConfirmed ?? false;
  const supabaseAccountConnected = chatRouteData?.supabaseAccountConnected ?? false;
  const dbPrefixRef = useRef<string | null>(null);

  // Active build mode — seeded from the project row (set on the home composer),
  // mutable via the in-chat picker, and attached to every chat request.
  const buildMode = useStore(buildModeStore);
  useEffect(() => {
    buildModeStore.set(normalizeBuildMode(chatRouteData?.buildMode));
  }, [chatRouteData?.buildMode]);

  // Active chat mode (agent | plan | ask) — seeded from the project row, mutable via
  // the in-chat picker, attached to every chat request.
  useEffect(() => {
    chatMode.set(normalizeChatMode(chatRouteData?.chatMode));
  }, [chatRouteData?.chatMode]);

  // Plan-mode cards (clarifying questions / plan summary) emitted by the assistant.
  const planQuestions = useStore(planQuestionsStore);
  const planSummary = useStore(planSummaryStore);
  // Reactive current chat mode — used to suppress build-only UI (e.g. the asset
  // "Generating…" toast) while the user is still planning or just asking.
  const activeChatMode = useStore(chatMode);

  // Clear any stale Plan-mode cards when opening or switching projects.
  const activeProjectIdForPlan = useStore(currentProjectId);
  useEffect(() => {
    clearPlanQuestions();
    clearPlanSummary();
  }, [activeProjectIdForPlan]);

  // Whether we've already done the DB pre-check for this project (avoid repeated checks)
  const dbPreCheckDone = useRef(false);
  // Pending message queued while DbChoiceDialog is open
  const pendingMessageRef = useRef<{ input: string; opts?: Record<string, unknown> } | null>(null);
  // UI state for the DB choice dialog
  const [showDbChoiceDialog, setShowDbChoiceDialog] = useState(false);
  // UI state for the Supabase modal (triggered from DbChoiceDialog)
  const [showSupabaseModal, setShowSupabaseModal] = useState(false);
  const [showVideoReplaceChoiceDialog, setShowVideoReplaceChoiceDialog] = useState(false);
  const [videoReplaceCandidates, setVideoReplaceCandidates] = useState<ProjectAssetVideoCandidate[]>([]);
  const [videoReplaceRequestPreview, setVideoReplaceRequestPreview] = useState<string | null>(null);
  const [audioStatusMessage, setAudioStatusMessage] = useState<string | null>(null);
  const lastAudioPendingRef = useRef(false);
  const pendingVideoReplaceMessageRef = useRef<string | null>(null);
  const sendInFlightRef = useRef(false);
  const lastSendFingerprintRef = useRef<{ value: string; at: number } | null>(null);
  const seedPromptDispatchedRef = useRef(false);
  const resumeDispatchedRef = useRef(false);
  const inFlightClientMessageIdsRef = useRef(new Set<string>());
  const recentlySentClientMessageIdsRef = useRef(new Map<string, number>());
  const recentlySentPromptFingerprintsRef = useRef(new Map<string, number>());
  type OutboundPayload = {
    message: {
      role: 'user';
      content: string;
      experimental_attachments?: Array<{ url: string; contentType: string; name?: string }>;
    };
    options: {
      body: { projectId: string | null; model: string; chatMode?: string; clientMessageId: string };
    };
    attempts: number;
  };
  const lastOutboundRef = useRef<OutboundPayload | null>(null);
  const retryingOutboundRef = useRef(false);

  const isAbortLikeError = useCallback((error: unknown) => {
    const text = String((error as { message?: string } | null)?.message ?? error ?? '').toLowerCase();
    return (
      text.includes('abort') ||
      text.includes('err_aborted') ||
      text.includes('failed to fetch') ||
      text.includes('network')
    );
  }, []);

  // v5 useChat no longer manages the input box — own it locally.
  const [input, setInput] = useState('');
  const handleInputChange = useCallback(
    (event: React.ChangeEvent<HTMLTextAreaElement>) => setInput(event.target.value),
    [],
  );

  const initialUIMessages = useMemo(() => initialMessages.map(toUIMessage), [initialMessages]);

  const {
    messages: uiMessages,
    status,
    stop,
    sendMessage: sdkSendMessage,
  } = useChat({
    transport: new DefaultChatTransport({
      api: '/api/chat',
      // Keep the server's content-based wire contract: convert v5 UIMessages
      // back to {role, content} and inject the default body fields (read fresh
      // from the stores so a mode/project switch is never stale).
      prepareSendMessagesRequest: ({ messages, body }) => ({
        body: {
          projectId: currentProjectId.get(),
          buildMode: buildModeStore.get(),
          agentId: selectedAgentId.get(),
          ...body,
          messages: messages.map(toChatMessage),
        },
      }),
    }),
    messages: initialUIMessages,
    onError: (error) => {
      logger.error('Request failed\n\n', error);

      if (isAbortLikeError(error)) {
        // Transient transport interruptions (QUIC retry / brief network hiccups)
        // can happen during long streams; avoid surfacing noisy errors to users.
        chatStore.setKey('truncated', false);
        return;
      } else {
        toast.error('There was an error processing your request');
      }

      chatStore.setKey('truncated', false);
    },
    onFinish: () => {
      // Server-side continuation now handles MAX_TOKENS, so a delivered message is complete.
      lastOutboundRef.current = null;
      chatStore.setKey('truncated', false);
    },
  });

  const isLoading = status === 'submitted' || status === 'streaming';
  const messages = useMemo(() => uiMessages.map(toChatMessage), [uiMessages]);

  const sendWithRetry = useCallback(
    async (message: OutboundPayload['message'], options: OutboundPayload['options'], attempt = 0): Promise<void> => {
      const clientMessageId = options.body.clientMessageId;

      if (attempt === 0) {
        // Prune old IDs so the map stays bounded.
        const cutoff = Date.now() - 60_000;
        for (const [id, ts] of recentlySentClientMessageIdsRef.current.entries()) {
          if (ts < cutoff) {
            recentlySentClientMessageIdsRef.current.delete(id);
          }
        }

        if (
          inFlightClientMessageIdsRef.current.has(clientMessageId) ||
          recentlySentClientMessageIdsRef.current.has(clientMessageId)
        ) {
          return;
        }

        // Additional guard: if the exact same user prompt is submitted twice in
        // quick succession (e.g. overlapping auto-send triggers), drop the
        // duplicate attempt even if it got a new clientMessageId.
        if (message.role === 'user') {
          const normalized = message.content
            .trim()
            .replace(/\s+/g, ' ')
            .slice(0, 1200);

          if (normalized.length > 0) {
            const now = Date.now();
            const existingTs = recentlySentPromptFingerprintsRef.current.get(normalized);

            // Keep only a small rolling window.
            const cutoff = now - 15_000;
            for (const [k, ts] of recentlySentPromptFingerprintsRef.current.entries()) {
              if (ts < cutoff) {
                recentlySentPromptFingerprintsRef.current.delete(k);
              }
            }

            if (existingTs && now - existingTs < 6_000) {
              return;
            }

            recentlySentPromptFingerprintsRef.current.set(normalized, now);
          }
        }

        inFlightClientMessageIdsRef.current.add(clientMessageId);
      }

      lastOutboundRef.current = { message, options, attempts: attempt + 1 };
      let sent = false;

      try {
        const files = (message.experimental_attachments ?? []).map((att) => ({
          type: 'file' as const,
          url: att.url,
          mediaType: att.contentType,
          filename: att.name,
        }));

        await sdkSendMessage(
          { text: message.content, ...(files.length > 0 ? { files } : {}) },
          { body: options.body },
        );
        sent = true;
      } catch (error) {
        if (attempt < 2 && isAbortLikeError(error)) {
          const delayMs = 300 * (attempt + 1);
          await new Promise((resolve) => window.setTimeout(resolve, delayMs));
          await sendWithRetry(message, options, attempt + 1);
          return;
        }

        throw error;
      } finally {
        if (attempt === 0) {
          inFlightClientMessageIdsRef.current.delete(clientMessageId);

          if (sent) {
            recentlySentClientMessageIdsRef.current.set(clientMessageId, Date.now());
          }
        }
      }
    },
    [sdkSendMessage, isAbortLikeError],
  );

  const { enhancingPrompt, promptEnhanced, enhancePrompt, resetEnhancer } = usePromptEnhancer();
  const { parsedMessages, parseMessages } = useMessageParser();

  const TEXTAREA_MAX_HEIGHT = chatStarted ? 400 : 200;

  useEffect(() => {
    const started = initialMessages.length > 0 || (!!seedPrompt && initialMessages.length === 0);
    chatStore.setKey('started', started);
  }, []);

  // The server injects the authoritative <novadb_context>/<supabase_context>
  // block (URL, keys, client impl) into the system prompt, so the raw connection
  // directive must never be prepended to the visible user message. Clearing the
  // ref drops any stale prefix left by an auto-connect side effect.
  const consumeDbPreface = useCallback((messageInput: string): string => {
    dbPrefixRef.current = null;
    return messageInput;
  }, []);

  const maybePromptVideoReplacementChoice = useCallback(async (messageInput: string): Promise<boolean> => {
    const projectId = currentProjectId.get();

    if (!projectId?.startsWith('p_')) {
      return false;
    }

    if (VIDEO_REPLACEMENT_TARGET_TAG_RE.test(messageInput)) {
      return false;
    }

    if (!VIDEO_REPLACEMENT_INTENT_RE.test(messageInput)) {
      return false;
    }

    const res = await fetch(`/api/projects/${projectId}/assets`).catch(() => null);

    if (!res?.ok) {
      return false;
    }

    const payload = await res.json<{ assets?: Array<Record<string, unknown>> }>().catch(() => null);
    const candidates = (payload?.assets ?? [])
      .filter((asset) => asset?.asset_type === 'video' && Number(asset?.is_deleted ?? 0) === 0)
      .map((asset) => asset as unknown as ProjectAssetVideoCandidate)
      .sort((a, b) => {
        const left = Date.parse(a.created_at ?? '') || 0;
        const right = Date.parse(b.created_at ?? '') || 0;
        return right - left;
      });

    if (candidates.length <= 1) {
      return false;
    }

    setVideoReplaceCandidates(candidates);
    pendingVideoReplaceMessageRef.current = messageInput;
    setVideoReplaceRequestPreview(messageInput.trim().slice(0, 180));
    setShowVideoReplaceChoiceDialog(true);
    return true;
  }, []);

  // ── DB pre-connect helper ────────────────────────────────────────────────
  // Resolution order is server-backed:
  // project override -> user default -> null (show chooser only when null).
  const ensureDbBeforeFirstMessage = useCallback(async (messageInput: string): Promise<'sent' | 'pending'> => {
    const projectId = currentProjectId.get();
    if (!projectId?.startsWith('p_') || dbPreCheckDone.current) {
      return 'sent';
    }
    dbPreCheckDone.current = true;

    // Non-DB build modes (Remotion video/animation, slides, design, document, game,
    // spreadsheet) are purely client-side — never auto-connect a database or inject
    // the auth/migration instruction, which would derail the build.
    if (buildModeNeedsNoDatabase(normalizeBuildMode(chatRouteData?.buildMode))) {
      return 'sent';
    }

    try {
      const dbRes = await fetch(`/api/projects/${projectId}/db-config`).catch(() => null);
      const dbConfig = dbRes?.ok ? await dbRes.json<ProjectDbConfigState>().catch(() => null) : null;

      if (dbConfig?.isConfigured) {
        if (dbConfig.autoConnectEligible && !dbConfig.projectConnected) {
          if (dbConfig.provider === 'novarc') {
            const autoRes: { connected: boolean; integrationMessage?: string } = await fetch(`/api/projects/${projectId}/auto-db`, { method: 'POST' })
              .then((r) => r.json<{ connected: boolean; integrationMessage?: string }>())
              .catch(() => ({ connected: false }));

            if (autoRes.connected && autoRes.integrationMessage) {
              dbPrefixRef.current = autoRes.integrationMessage;
            }
          } else {
            const supabaseAutoRes = await fetch(`/api/projects/${projectId}/supabase`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ intent: 'connectDefault' }),
            }).catch(() => null);

            const autoPayload = (await supabaseAutoRes?.json().catch(() => null)) as {
              integrationMessage?: string;
            } | null;

            if (supabaseAutoRes?.ok && typeof autoPayload?.integrationMessage === 'string') {
              dbPrefixRef.current = autoPayload.integrationMessage;
            }
          }
        }

        return 'sent';
      }

      // Legacy fallback when db-config endpoint is temporarily unavailable.
      if (!dbConfig) {
        if (defaultDb === 'novarc') {
          const autoRes: { connected: boolean; integrationMessage?: string } = await fetch(`/api/projects/${projectId}/auto-db`, { method: 'POST' })
            .then((r) => r.json<{ connected: boolean; integrationMessage?: string }>())
            .catch(() => ({ connected: false }));

          if (autoRes.connected && autoRes.integrationMessage) {
            dbPrefixRef.current = autoRes.integrationMessage;
          }

          return 'sent';
        }

        if (defaultDb === 'supabase') {
          const supabaseAutoRes = await fetch(`/api/projects/${projectId}/supabase`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ intent: 'connectDefault' }),
          }).catch(() => null);

          if (supabaseAutoRes?.ok) {
            return 'sent';
          }

          if (dbPreferenceConfirmed) {
            if (!supabaseAccountConnected) {
              toast.info('Default Supabase provider is set but no connected account was found.');
            }
            toast.warn('Could not auto-connect your default Supabase settings. Continuing without reconnect prompt.');
            return 'sent';
          }
        }

        if (dbPreferenceConfirmed) {
          return 'sent';
        }
      }

      // The user already has a confirmed/resolved default provider — the server
      // resolves and provisions it authoritatively before building, so never block
      // the build with the chooser dialog. Only a truly unresolved project asks.
      if (dbPreferenceConfirmed || defaultDb || dbConfig?.userDefaultProvider) {
        return 'sent';
      }

      pendingMessageRef.current = { input: messageInput };
      setShowDbChoiceDialog(true);
      return 'pending';
    } catch {
      // Non-fatal — proceed with the message regardless
    }
    return 'sent';
  }, [dbPreferenceConfirmed, defaultDb, supabaseAccountConnected, chatRouteData?.buildMode]);

  // Called when user picks NovaArc in the DbChoiceDialog
  const handleDbChoiceNovaArc = useCallback(async () => {
    setShowDbChoiceDialog(false);
    const projectId = currentProjectId.get();
    if (!projectId) return;

    toast.info('Setting up NovaArc Database…', { autoClose: 2500 });
    // Provision NovaArc DB (side effect); the resulting DB context is injected
    // server-side, so we never surface the connection directive in the chat.
    await fetch(`/api/projects/${projectId}/auto-db`, { method: 'POST' }).catch(() => null);

    const pending = pendingMessageRef.current;
    pendingMessageRef.current = null;
    if (!pending) return;

    runAnimation();
    await sendWithRetry(
      { role: 'user', content: pending.input },
      { body: { projectId, model: MODEL_ID, chatMode: chatMode.get(), clientMessageId: generateClientMessageId() } },
    );
  }, [sendWithRetry]);

  // Called when user picks Supabase in the DbChoiceDialog
  const handleDbChoiceSupabase = useCallback(() => {
    setShowDbChoiceDialog(false);
    setShowSupabaseModal(true);
  }, []);

  // Called when user skips the DbChoiceDialog
  const handleDbChoiceSkip = useCallback(async () => {
    setShowDbChoiceDialog(false);
    const pending = pendingMessageRef.current;
    pendingMessageRef.current = null;
    if (!pending) return;
    runAnimation();
    await sendWithRetry(
      { role: 'user', content: pending.input },
      {
        body: {
          projectId: currentProjectId.get(),
          model: MODEL_ID,
          chatMode: chatMode.get(),
          clientMessageId: generateClientMessageId(),
        },
      },
    );
  }, [sendWithRetry]);

  // Called when user submits the Plan-mode clarifying questions — send answers back
  // to the assistant, which then refines or produces a plan summary.
  const handlePlanAnswers = useCallback(async (answers: PlanAnswer[]) => {
    clearPlanQuestions();
    const content = buildPlanAnswersContent(
      answers.map((a) => ({ question: a.question, answer: a.answer ? a.answer : '(no preference)' })),
    );
    runAnimation();
    await sendWithRetry(
      { role: 'user', content },
      {
        body: {
          projectId: currentProjectId.get(),
          model: MODEL_ID,
          // Keep the active mode so Agent ask-back answers build, while Plan answers refine.
          chatMode: chatMode.get(),
          clientMessageId: generateClientMessageId(),
        },
      },
    );
  }, [sendWithRetry]);

  // User dismissed the questions card without answering — just hide it.
  const handlePlanDismiss = useCallback(() => {
    clearPlanQuestions();
  }, []);

  // User approved the plan summary — flip to Agent mode and build it now.
  const handlePlanApprove = useCallback(async () => {
    clearPlanSummary();
    chatMode.set('agent');
    runAnimation();
    await sendWithRetry(
      { role: 'user', content: 'Approved — build it now.' },
      {
        body: {
          projectId: currentProjectId.get(),
          model: MODEL_ID,
          chatMode: 'agent',
          clientMessageId: generateClientMessageId(),
        },
      },
    );
  }, [sendWithRetry]);

  // User dismissed the plan summary to keep refining by typing.
  const handlePlanSummaryDismiss = useCallback(() => {
    clearPlanSummary();
  }, []);

  // Called when Supabase modal completes — send the pending message with integration context
  const handleSupabaseConnected = useCallback(() => {
    setShowSupabaseModal(false);
    const pending = pendingMessageRef.current;
    pendingMessageRef.current = null;
    // DB context is injected server-side; keep the visible message clean. With no
    // pending prompt, send a short natural trigger so the AI wires things up.
    const content = pending
      ? pending.input
      : 'The database is connected now — set up the schema and wire up all data and authentication for this project.';
    runAnimation();
    void sendWithRetry(
      { role: 'user', content },
      {
        body: {
          projectId: currentProjectId.get(),
          model: MODEL_ID,
          chatMode: chatMode.get(),
          clientMessageId: generateClientMessageId(),
        },
      },
    );
  }, [sendWithRetry]);

  const handleVideoReplacementCandidateSelect = useCallback(async (assetId: string) => {
    setShowVideoReplaceChoiceDialog(false);
    setVideoReplaceRequestPreview(null);
    const pending = pendingVideoReplaceMessageRef.current;
    pendingVideoReplaceMessageRef.current = null;

    if (!pending) {
      return;
    }

    const content = `<video_replacement_target asset_id="${assetId}" />\n${pending}`;
    runAnimation();
    await sendWithRetry(
      { role: 'user', content },
      {
        body: {
          projectId: currentProjectId.get(),
          model: MODEL_ID,
          chatMode: chatMode.get(),
          clientMessageId: generateClientMessageId(),
        },
      },
    );
  }, [sendWithRetry]);

  const handleVideoReplacementUseMostRecent = useCallback(async () => {
    const recent = videoReplaceCandidates[0];

    if (!recent) {
      setShowVideoReplaceChoiceDialog(false);
      setVideoReplaceRequestPreview(null);
      return;
    }

    await handleVideoReplacementCandidateSelect(recent.id);
  }, [handleVideoReplacementCandidateSelect, videoReplaceCandidates]);

  const handleVideoReplacementCancel = useCallback(() => {
    setShowVideoReplaceChoiceDialog(false);
    setVideoReplaceRequestPreview(null);
    const pending = pendingVideoReplaceMessageRef.current;
    pendingVideoReplaceMessageRef.current = null;

    if (pending) {
      setInput(pending);
    }
  }, [setInput]);

  // Auto-send the seed prompt when opening a freshly-created project from the home page
  useEffect(() => {
    if (seedPrompt && initialMessages.length === 0 && !isLoading && !seedPromptDispatchedRef.current) {
      seedPromptDispatchedRef.current = true;
      // Upload any media the user attached on the home composer (handed off via
      // IndexedDB), then prepend guidance so the AI embeds it in the build.
      const sendSeed = async () => {
        let guidance: string | null = null;
        try {
          const media = await loadPendingMedia();
          if (media.length > 0) {
            const pid = currentProjectId.get();
            if (pid) {
              const uploaded = await uploadFilesAsAssets(pid, media);
              guidance = buildUploadedAssetsGuidance(uploaded);
            }
          }
        } catch {
          // non-fatal — proceed without the uploaded media
        } finally {
          await clearPendingMedia().catch(() => undefined);
        }

        const result = await ensureDbBeforeFirstMessage(seedPrompt).catch(() => 'sent' as const);
        // Never stall first-build startup behind DB choice UI. If db pre-check
        // is pending, continue with the seed prompt and let DB setup remain optional.
        if (result === 'pending') {
          setShowDbChoiceDialog(false);
          pendingMessageRef.current = null;
        }

        const base = consumeDbPreface(seedPrompt);
        const content = guidance ? `${guidance}\n\n${base}` : base;
        await sendWithRetry(
          { role: 'user', content },
          {
            body: {
              projectId: currentProjectId.get(),
              model: MODEL_ID,
              // Carry the selected mode into the FIRST turn — without this the seed
              // prompt defaults to Agent server-side, breaking Plan/Ask on turn one.
              chatMode: chatMode.get(),
              clientMessageId: generateClientMessageId(),
            },
          },
        );
      };
      sendSeed().catch(() => {
        seedPromptDispatchedRef.current = false;
        void sendWithRetry(
          { role: 'user', content: seedPrompt },
          {
            body: {
              projectId: currentProjectId.get(),
              model: MODEL_ID,
              chatMode: chatMode.get(),
              clientMessageId: generateClientMessageId(),
            },
          },
        );
      });
    }
  }, [consumeDbPreface, ensureDbBeforeFirstMessage, seedPrompt, sendWithRetry]);

  useEffect(() => {
    if (!seedPrompt) {
      seedPromptDispatchedRef.current = false;
    }
  }, [seedPrompt]);

  // Auto-resume an interrupted generation. If the page was reloaded while the
  // AI was still streaming files, the last persisted assistant message has an
  // unclosed artifact (or the last turn is a user message with no reply). In
  // that case we fire a single CONTINUE_PROMPT on mount so the build finishes
  // on its own — a refresh must never strand the user with a half-built project.
  useEffect(() => {
    if (
      resumeDispatchedRef.current ||
      seedPrompt || // fresh project → seed effect handles it
      isLoading || // a stream is already active
      initialMessages.length === 0
    ) {
      return;
    }

    if (lastAssistantMessageIsIncomplete(initialMessages)) {
      resumeDispatchedRef.current = true;
      toast.info('Resuming the interrupted build…');
      void sendWithRetry(
        { role: 'user', content: CONTINUE_PROMPT },
        {
          body: {
            projectId: currentProjectId.get(),
            model: MODEL_ID,
            clientMessageId: generateClientMessageId(),
          },
        },
      );
    } else {
      // Nothing to resume — mark as handled so we don't re-check on every render.
      resumeDispatchedRef.current = true;
    }
    // Only run on mount once initialMessages are available.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialMessages, isLoading, seedPrompt, sendWithRetry]);

  useEffect(() => {
    parseMessages(messages, isLoading);

    if (messages.length > initialMessages.length) {
      storeMessageHistory(messages).catch(() => undefined);
    }
  }, [messages, isLoading, parseMessages]);

  // Hard ceiling on automatic fix round-trips per user message. The central
  // coordinator in workbenchStore also enforces a session cap, cooldown and
  // de-dupe; this is the final safety net that surfaces a clear message and
  // hands control back to the user instead of looping/burning tokens.
  const AUTO_FIX_MAX_ATTEMPTS = 6;
  const autoFixAttemptsRef = useRef(0);
  const autoFixRequest = useStore(workbenchStore.autoFixRequest);

  useEffect(() => {
    if (!autoFixRequest || isLoading) {
      return;
    }

    if (autoFixAttemptsRef.current >= AUTO_FIX_MAX_ATTEMPTS) {
      workbenchStore.autoFixRequest.set(undefined);
      workbenchStore.clearAutoFixInFlight();
      toast.error(`Auto-fix gave up after ${AUTO_FIX_MAX_ATTEMPTS} attempts. Please review the errors manually.`);

      return;
    }

    autoFixAttemptsRef.current += 1;
    const content = autoFixRequest;
    workbenchStore.autoFixRequest.set(undefined);
    toast.info(`Auto-fixing errors (attempt ${autoFixAttemptsRef.current}/${AUTO_FIX_MAX_ATTEMPTS})…`);
    void sendWithRetry(
      { role: 'user', content },
      { body: { projectId: currentProjectId.get(), model: MODEL_ID, clientMessageId: generateClientMessageId() } },
    ).finally(() => {
      // Release the coordinator lock so the next genuinely-new error can fire.
      workbenchStore.clearAutoFixInFlight();
    });
  }, [autoFixRequest, isLoading, sendWithRetry]);

  const scrollTextArea = () => {
    const textarea = textareaRef.current;

    if (textarea) {
      textarea.scrollTop = textarea.scrollHeight;
    }
  };

  const abort = () => {
    stop();
    chatStore.setKey('aborted', true);
    chatStore.setKey('truncated', false);
    workbenchStore.abortAllActions();
  };

  useEffect(() => {
    const textarea = textareaRef.current;

    if (textarea) {
      textarea.style.height = 'auto';

      const scrollHeight = textarea.scrollHeight;

      textarea.style.height = `${Math.min(scrollHeight, TEXTAREA_MAX_HEIGHT)}px`;
      textarea.style.overflowY = scrollHeight > TEXTAREA_MAX_HEIGHT ? 'auto' : 'hidden';
    }
  }, [input, textareaRef]);

  const runAnimation = async () => {
    if (chatStarted) {
      return;
    }

    await Promise.all([
      animate('#examples', { opacity: 0, display: 'none' }, { duration: 0.1 }),
      animate('#intro', { opacity: 0, flex: 1 }, { duration: 0.2, ease: cubicEasingFn }),
    ]);

    chatStore.setKey('started', true);

    setChatStarted(true);
  };

  const sendMessage = async (_event: React.UIEvent, messageInput?: string) => {
    const _input = messageInput || input;

    if (sendInFlightRef.current) {
      return;
    }

    if (_input.length === 0 || isLoading) {
      return;
    }

    const normalizedInput = _input.trim().replace(/\s+/g, ' ').slice(0, 1200);
    if (normalizedInput.length > 0 && lastSendFingerprintRef.current) {
      const { value, at } = lastSendFingerprintRef.current;
      if (value === normalizedInput && Date.now() - at < 5000) {
        return;
      }
    }

    sendInFlightRef.current = true;
    lastSendFingerprintRef.current = { value: normalizedInput, at: Date.now() };

    // Clear the composer IMMEDIATELY (optimistic) so the just-sent text doesn't
    // linger in the input while the async send pipeline (save files, DB check,
    // asset upload, network) runs. The user message bubble appears via `append`,
    // so leaving the text in the box made it look like it was never sent.
    // We only clear when sending the live `input` (not a programmatic
    // messageInput like CONTINUE_PROMPT or an auto-fix), to avoid wiping text the
    // user may still be editing in an unrelated flow.
    if (!messageInput) {
      setInput('');
    }

    try {

    if (await maybePromptVideoReplacementChoice(_input)) {
      setInput('');
      resetEnhancer();
      return;
    }

    autoFixAttemptsRef.current = 0;
    workbenchStore.resetAutoFixBudget();

    await workbenchStore.saveAllFiles();

    const fileModifications = workbenchStore.getFileModifcations();

    chatStore.setKey('aborted', false);
    chatStore.setKey('truncated', false);

    // Ensure project DB preference is resolved/applied once per project session.
    const result = await ensureDbBeforeFirstMessage(_input);
    if (result === 'pending') {
      // DbChoiceDialog or SupabaseModal has taken control — don't proceed
      setInput('');
      resetEnhancer();
      return;
    }

    // Slash-command expansion: `/fix`, `/upgrade-design`, etc. expand into a
    // full instruction for the agent. The user typed a shortcut; the model
    // receives the complete, well-formed request.
    const slashExpanded = expandSlashCommand(_input);
    const effectiveInput = consumeDbPreface(slashExpanded ?? _input);

    runAnimation();

    // Prepend any pending file attachments to the message content
    const attachments = pendingAttachments.get();
    let fullInput = effectiveInput;

    // 1) Upload image/video attachments as real project assets so they appear in
    //    the Media panel AND are embedded in the build (via the visual manifest).
    const projectIdForUpload = currentProjectId.get();
    let uploadedAssets: { id: string; url: string; name: string; type: string }[] = [];
    if (projectIdForUpload && attachments.some((a) => (a.kind === 'image' || a.kind === 'video') && a.file)) {
      uploadedAssets = await uploadAttachmentAssets(projectIdForUpload, attachments);
    }

    // 2) PDFs/documents → still sent to the model (vision for PDFs), but we ask the
    //    AI to infer from the request what to do with the document.
    const pdfAttachments = attachments.filter((a) => a.kind === 'pdf');

    // Build experimental_attachments for images/PDFs (Claude vision). Images are
    // still given to the model for understanding even though they're also uploaded.
    const mediaAttachments = attachments
      .filter((a) => (a.kind === 'image' || a.kind === 'pdf') && a.dataUrl && a.mimeType)
      .map((a) => ({ url: a.dataUrl!, contentType: a.mimeType!, name: a.name }));

    // Build a guidance block so the AI uses the uploaded media + handles documents.
    const guidanceParts: string[] = [];
    if (uploadedAssets.length > 0) {
      const lines = uploadedAssets
        .map((u) => `- ${u.type === 'video' ? 'Video' : 'Image'} "${u.name}" → ${u.url}`)
        .join('\n');
      guidanceParts.push(
        `<uploaded_assets>\nThe user uploaded the following media. USE these exact URLs in the build (they are also in the visual asset manifest). Embed images with <img> and videos with <video> (or Remotion <OffthreadVideo> for video projects). Do not invent other media URLs for these.\n${lines}\n</uploaded_assets>`,
      );
    }
    if (pdfAttachments.length > 0) {
      const names = pdfAttachments.map((a) => `"${a.name}"`).join(', ');
      guidanceParts.push(
        `<uploaded_document>\nThe user attached the document(s): ${names}. Read the document content (provided to you) and determine from the user's request what to do with it — e.g. extract text/data, base the build's content on it, summarize it, or recreate it as a page. If the request is unclear, make the most reasonable assumption and proceed.\n</uploaded_document>`,
      );
    }

    // Build inline text blocks for text/code files
    const textAttachments = attachments.filter((a) => a.kind === 'text');

    if (textAttachments.length > 0) {
      const textBlocks = textAttachments
        .map((a) => `<file_attachment name="${a.name}">\n${a.content}\n</file_attachment>`)
        .join('\n\n');
      fullInput = `${textBlocks}\n\n${effectiveInput}`;
    }

    // Prepend the uploaded-media / document guidance so the AI uses them in the build.
    if (guidanceParts.length > 0) {
      fullInput = `${guidanceParts.join('\n\n')}\n\n${fullInput}`;
    }

    if (attachments.length > 0) {
      pendingAttachments.set([]);
    }

    if (fileModifications !== undefined) {
      const diff = fileModificationsToHTML(fileModifications);

      /**
       * If we have file modifications we append a new user message manually since we have to prefix
       * the user input with the file modifications and we don't want the new user input to appear
       * in the prompt. Using `append` is almost the same as `handleSubmit` except that we have to
       * manually reset the input and we'd have to manually pass in file attachments. However, those
       * aren't relevant here.
       */
      await sendWithRetry(
        {
          role: 'user',
          content: `${diff}\n\n${fullInput}`,
          ...(mediaAttachments.length > 0 ? { experimental_attachments: mediaAttachments } : {}),
        },
        {
          body: {
            projectId: currentProjectId.get(),
            model: MODEL_ID,
            chatMode: chatMode.get(),
            clientMessageId: generateClientMessageId(),
          },
        },
      );

      /**
       * After sending a new message we reset all modifications since the model
       * should now be aware of all the changes.
       */
      workbenchStore.resetAllFileModifications();
    } else {
      await sendWithRetry(
        {
          role: 'user',
          content: fullInput,
          ...(mediaAttachments.length > 0 ? { experimental_attachments: mediaAttachments } : {}),
        },
        {
          body: {
            projectId: currentProjectId.get(),
            model: MODEL_ID,
            chatMode: chatMode.get(),
            clientMessageId: generateClientMessageId(),
          },
        },
      );
    }

    setInput('');

    resetEnhancer();

    textareaRef.current?.blur();
    } finally {
      sendInFlightRef.current = false;
    }
  };

  const [messageRef, scrollRef] = useSnapScroll();

  const projectId = useStore(currentProjectId);

  useEffect(() => {
    if (!projectId?.startsWith('p_')) {
      setAudioStatusMessage(null);
      lastAudioPendingRef.current = false;
      return;
    }

    // Assets are only generated during a build (Agent mode). While planning or asking
    // we must never surface a "Generating background music…" toast — no build decision
    // has been made yet.
    if (activeChatMode !== 'agent') {
      setAudioStatusMessage(null);
      lastAudioPendingRef.current = false;
      return;
    }

    let cancelled = false;
    let timer: number | null = null;

    const updateAudioStatus = async () => {
      try {
        const res = await fetch(`/api/projects/${projectId}/assets`);
        if (!res.ok) return;
        const payload = (await res.json().catch(() => null)) as { assets?: Array<Record<string, unknown>> } | null;
        const assets = Array.isArray(payload?.assets) ? payload!.assets! : [];
        const pendingAudio = assets.filter(
          (a) => a?.asset_type === 'audio' && String(a?.save_status || '').toLowerCase() === 'pending',
        );

        if (cancelled) return;

        if (pendingAudio.length > 0) {
          const hasMusic = pendingAudio.some((a) => String(a?.purpose || '').toLowerCase() === 'background_music');

          setAudioStatusMessage(hasMusic ? 'Generating background music...' : 'Generating audio...');
          lastAudioPendingRef.current = true;
          return;
        }

        if (lastAudioPendingRef.current) {
          setAudioStatusMessage('Audio ready and linked.');
          lastAudioPendingRef.current = false;
          if (timer) window.clearTimeout(timer);
          timer = window.setTimeout(() => setAudioStatusMessage(null), 4500);
        } else {
          setAudioStatusMessage(null);
        }
      } catch {
        // non-fatal
      }
    };

    void updateAudioStatus();
    const intervalId = window.setInterval(() => {
      void updateAudioStatus();
    }, 3000);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
      if (timer) window.clearTimeout(timer);
    };
  }, [projectId, activeChatMode]);

  useEffect(() => {
    const handler = (event: Event) => {
      const custom = event as CustomEvent<{ prompt?: string; autoSend?: boolean }>;
      const prompt = custom.detail?.prompt?.trim();

      if (!prompt) {
        return;
      }

      setInput(prompt);

      if (custom.detail?.autoSend && !isLoading) {
        const syntheticEvent = new Event('submit') as unknown as React.UIEvent;
        void sendMessage(syntheticEvent, prompt);
      }
    };

    window.addEventListener('novaarc:prefillPrompt', handler as EventListener);

    return () => {
      window.removeEventListener('novaarc:prefillPrompt', handler as EventListener);
    };
  }, [isLoading, sendMessage, setInput]);

  return (
    <>
      <BaseChat
        ref={animationScope}
        textareaRef={textareaRef}
        input={input}
        showChat={showChat}
        chatStarted={chatStarted}
        isStreaming={isLoading}
        enhancingPrompt={enhancingPrompt}
        promptEnhanced={promptEnhanced}
        sendMessage={sendMessage}
        messageRef={messageRef}
        scrollRef={scrollRef}
        handleInputChange={handleInputChange}
        setInput={setInput}
        handleStop={abort}
        truncated={truncated}
        onContinue={() => {
          chatStore.setKey('truncated', false);
          void sendWithRetry(
            { role: 'user', content: CONTINUE_PROMPT },
            {
              body: {
                projectId: currentProjectId.get(),
                model: MODEL_ID,
                clientMessageId: generateClientMessageId(),
              },
            },
          );
        }}
        messages={messages.map((message, i) => {
          if (message.role === 'user') {
            return message;
          }

          return {
            ...message,
            content: parsedMessages[i] || '',
          };
        })}
        enhancePrompt={() => {
          enhancePrompt(
            input,
            (input) => {
              setInput(input);
              scrollTextArea();
            },
            buildMode,
          );
        }}
        planTier={planTier}
        audioStatusMessage={audioStatusMessage}
        planCard={
          planQuestions ? (
            <PlanQuestionCard
              key={planQuestions.nonce}
              questions={planQuestions.questions}
              onSubmit={handlePlanAnswers}
              onDismiss={handlePlanDismiss}
            />
          ) : planSummary ? (
            <PlanSummaryCard
              key={planSummary.nonce}
              markdown={planSummary.markdown}
              onApprove={handlePlanApprove}
              onDismiss={handlePlanSummaryDismiss}
            />
          ) : null
        }
        dbChoiceDialog={
          showDbChoiceDialog && projectId ? (
            <DbChoiceDialog
              projectId={projectId}
              onNovaArc={handleDbChoiceNovaArc}
              onSupabase={handleDbChoiceSupabase}
              onSkip={handleDbChoiceSkip}
            />
          ) : showVideoReplaceChoiceDialog && projectId ? (
            <VideoReplaceChoiceDialog
              projectId={projectId}
              candidates={videoReplaceCandidates}
              requestPreview={videoReplaceRequestPreview}
              onSelect={handleVideoReplacementCandidateSelect}
              onUseMostRecent={handleVideoReplacementUseMostRecent}
              onCancel={handleVideoReplacementCancel}
            />
          ) : null
        }
      />

      {/* Supabase connect modal — shown when user picks Supabase in DbChoiceDialog */}
      {showSupabaseModal && projectId && (
        <SupabaseConnectModal
          projectId={projectId}
          onClose={() => {
            setShowSupabaseModal(false);
            // If user closes without connecting, still send the pending message
            const pending = pendingMessageRef.current;
            pendingMessageRef.current = null;
            if (pending) {
              runAnimation();
              void sendWithRetry(
                { role: 'user', content: pending.input },
                {
                  body: {
                    projectId,
                    model: MODEL_ID,
                    chatMode: chatMode.get(),
                    clientMessageId: generateClientMessageId(),
                  },
                },
              );
            }
          }}
          onConnected={handleSupabaseConnected}
        />
      )}
    </>
  );
});
