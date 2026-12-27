import { useStore } from '@nanostores/react';
import { motion, type HTMLMotionProps, type Variants } from 'framer-motion';
import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { useRouteLoaderData } from '@remix-run/react';
import { toast } from 'react-toastify';
import {
  type OnChangeCallback as OnEditorChange,
  type OnScrollCallback as OnEditorScroll,
} from '~/components/editor/codemirror/CodeMirrorEditor';
import { GitHubModal } from '~/components/header/GitHubModal';
import { ProjectSettingsMenu } from '~/components/header/ProjectSettingsMenu';
import { IconButton } from '~/components/ui/IconButton';
import { workbenchStore, type WorkbenchViewType } from '~/lib/stores/workbench';
import { currentProjectId } from '~/lib/stores/project';
import { buildModeStore } from '~/lib/stores/build-mode';
import { description as chatDescription } from '~/lib/persistence/useChatHistory';
import { classNames } from '~/utils/classNames';
import { cubicEasingFn } from '~/utils/easings';
import { renderLogger } from '~/utils/logger';
import { CheckpointPanel } from './CheckpointPanel';
import { DatabasePanel } from './DatabasePanel';
import { SupabaseConnectModal } from './SupabaseConnectModal';
import { EditorPanel } from './EditorPanel';
import { EnvVarsPanel } from './EnvVarsPanel';
import { AnalyticsPanel } from './AnalyticsPanel';
import { AuthPanel } from './AuthPanel';
import { MediaPanel } from './MediaPanel';
import { Preview } from './Preview';
import { PublishModal } from './PublishModal';
import { ShareModal } from './ShareModal';

interface WorkspaceProps {
  chatStarted?: boolean;
  isStreaming?: boolean;
  sendMessage?: (event: React.UIEvent, messageInput?: string) => void;
}

interface ProjectDbConfigState {
  provider: 'novarc' | 'supabase';
  isConfigured: boolean;
  projectConnected: boolean;
  autoConnectEligible: boolean;
}

const viewTransition = { ease: cubicEasingFn };

const workbenchVariants = {
  closed: {
    width: 0,
    transition: {
      duration: 0.2,
      ease: cubicEasingFn,
    },
  },
  open: {
    width: 'var(--workbench-width)',
    transition: {
      duration: 0.2,
      ease: cubicEasingFn,
    },
  },
} satisfies Variants;

export const Workbench = memo(({ chatStarted, isStreaming, sendMessage }: WorkspaceProps) => {
  renderLogger.trace('Workbench');

  // Get user plan tier from parent route loader (_app.tsx).
  // chat.$id is NOT nested under _app, so also check the chat route data as a
  // fallback — this prevents planTier from always being 'free' in the chat.
  const routeData = useRouteLoaderData('routes/_app') as { authenticated: boolean; appUser?: { planTier: string } } | undefined;
  const chatRouteData = useRouteLoaderData('routes/chat.$id') as {
    planTier?: string;
    defaultDb?: 'novarc' | 'supabase' | null;
  } | undefined;
  const planTier = (routeData?.appUser?.planTier ?? chatRouteData?.planTier ?? 'free') as 'free' | 'pro' | 'teams' | 'enterprise' | 'demo';

  const buildPhase = useStore(workbenchStore.buildPhase);
  const showWorkbench = useStore(workbenchStore.showWorkbench);
  const selectedFile = useStore(workbenchStore.selectedFile);
  const currentDocument = useStore(workbenchStore.currentDocument);
  const unsavedFiles = useStore(workbenchStore.unsavedFiles);
  const files = useStore(workbenchStore.files);
  const selectedView = useStore(workbenchStore.currentView);
  const projectId = useStore(currentProjectId) ?? undefined;
  const dbNeedDetected = useStore(workbenchStore.dbNeedDetected);
  const projectName = useStore(chatDescription);

  const [dbConfig, setDbConfig] = useState<ProjectDbConfigState | null>(null);
  const [dbConfigLoading, setDbConfigLoading] = useState(false);

  const fallbackDbProvider = chatRouteData?.defaultDb ?? null;
  const effectiveDbProvider = dbConfig?.provider ?? fallbackDbProvider;
  const effectiveDbConfigured = dbConfig?.isConfigured ?? Boolean(fallbackDbProvider);

  const loadResolvedDbConfig = useCallback(async (): Promise<ProjectDbConfigState | null> => {
    if (!projectId) {
      return null;
    }

    const res = await fetch(`/api/projects/${projectId}/db-config`).catch(() => null);

    if (!res?.ok) {
      return null;
    }

    return res.json<ProjectDbConfigState>();
  }, [projectId]);

  const hydrateDbConfig = useCallback(async () => {
    if (!projectId) {
      setDbConfig(null);
      return;
    }

    setDbConfigLoading(true);

    try {
      let resolved = await loadResolvedDbConfig();
      // Chat flow owns first-message DB auto-connect. Avoid duplicate background
      // POST /auto-db attempts from Workbench hydration that can spam 422s.
      const skipAutoConnect = true;

      if (!skipAutoConnect && resolved?.autoConnectEligible && !resolved.projectConnected) {
        if (resolved.provider === 'novarc') {
          await fetch(`/api/projects/${projectId}/auto-db`, { method: 'POST' }).catch(() => null);
        } else {
          await fetch(`/api/projects/${projectId}/supabase`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ intent: 'connectDefault' }),
          }).catch(() => null);
        }

        resolved = await loadResolvedDbConfig();
      }

      setDbConfig(resolved);
    } finally {
      setDbConfigLoading(false);
    }
  }, [loadResolvedDbConfig, projectId]);

  useEffect(() => {
    void hydrateDbConfig();
  }, [hydrateDbConfig]);

  // Supabase / NovaArc connect modal (shown automatically when AI emits <detect_db_need/>)
  const [showDbConnectModal, setShowDbConnectModal] = useState(false);

  // Modal/menu state
  const [showPublish, setShowPublish] = useState(false);
  const [showShare, setShowShare] = useState(false);
  const [showGitHub, setShowGitHub] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const settingsBtnRef = useRef<HTMLButtonElement>(null!);

  // Remotion MP4 export — only relevant for animation/video build modes.
  const buildMode = useStore(buildModeStore);
  const canExportVideo = buildMode === 'animation' || buildMode === 'video';
  const [rendering, setRendering] = useState(false);
  const formatRenderError = useCallback((value: unknown): string => {
    if (typeof value === 'string') return value;
    if (value instanceof Error) return value.message || String(value);
    if (value && typeof value === 'object') {
      const obj = value as Record<string, unknown>;
      const msg = obj.message ?? obj.error ?? obj.detail ?? obj.reason;
      if (typeof msg === 'string' && msg.trim()) return msg;
      try {
        return JSON.stringify(value);
      } catch {
        return 'unknown render error';
      }
    }
    return String(value ?? 'unknown render error');
  }, []);
  const handleExportVideo = useCallback(async () => {
    if (!projectId || rendering) return;
    setRendering(true);
    const toastId = toast.loading('Rendering video… this can take a minute or two.');
    try {
      // 1) Kick off the async render job (returns immediately — the render runs in
      //    the background because it is far too long for one HTTP request).
      const res = await fetch(`/api/projects/${projectId}/render-video`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const start = (await res.json().catch(() => ({}))) as {
        ok?: boolean; jobId?: string; error?: string; message?: string; detail?: string;
      };

      if (!res.ok || !start.ok || !start.jobId) {
        if (res.status === 429) {
          const retryAfter = Number(res.headers.get('Retry-After') || '0');
          const mins = retryAfter > 0 ? Math.ceil(retryAfter / 60) : null;
          toast.update(toastId, {
            render: mins
              ? `Render rate limit reached. Please retry in about ${mins} minute${mins === 1 ? '' : 's'}.`
              : 'Render rate limit reached. Please retry shortly.',
            type: 'warning', isLoading: false, autoClose: 9000,
          });
          return;
        }
        const detail = start.detail ? ` — ${formatRenderError(start.detail).slice(0, 240)}` : '';
        toast.update(toastId, {
          render: `Render failed: ${formatRenderError(start.error ?? start.message ?? res.statusText)}${detail}`,
          type: 'error', isLoading: false, autoClose: 9000,
        });
        return;
      }

      // 2) Poll the job until it finishes (or times out client-side after ~18 min).
      const jobId = start.jobId;
      const deadline = Date.now() + 18 * 60 * 1000;
      let finalUrl: string | null = null;
      let failure: string | null = null;

      while (Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 4000));
        const poll = await fetch(`/api/projects/${projectId}/render-video?jobId=${encodeURIComponent(jobId)}`)
          .then((r) => r.json())
          .catch(() => null) as { status?: string; url?: string; error?: string; detail?: string; progress?: number } | null;

        if (!poll) continue;
        if (poll.status === 'done' && poll.url) { finalUrl = poll.url; break; }
        if (poll.status === 'failed') {
          const detail = poll.detail ? ` — ${formatRenderError(poll.detail).slice(0, 240)}` : '';
          failure = `${formatRenderError(poll.error ?? 'render failed')}${detail}`;
          break;
        }
        // Live progress in the toast.
        const pct = typeof poll.progress === 'number' ? ` ${poll.progress}%` : '';
        toast.update(toastId, { render: `Rendering video…${pct}` });
      }

      if (finalUrl) {
        toast.update(toastId, {
          render: 'Video ready! Downloading…', type: 'success', isLoading: false, autoClose: 4000,
        });
        // Force a download to the user's computer (not just open in a tab). The
        // asset route honours ?download=1 with Content-Disposition: attachment.
        const downloadUrl = `${finalUrl}${finalUrl.includes('?') ? '&' : '?'}download=1`;
        const a = document.createElement('a');
        a.href = downloadUrl;
        a.download = 'video.mp4';
        a.rel = 'noopener';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
      } else if (failure) {
        toast.update(toastId, {
          render: `Render failed: ${failure}`, type: 'error', isLoading: false, autoClose: 9000,
        });
      } else {
        toast.update(toastId, {
          render: 'Render is taking longer than expected. Check the Media panel shortly — it will appear when ready.',
          type: 'warning', isLoading: false, autoClose: 9000,
        });
      }
    } catch (e) {
      toast.update(toastId, {
        render: `Render failed: ${formatRenderError(e)}`,
        type: 'error',
        isLoading: false,
        autoClose: 6000,
      });
    } finally {
      setRendering(false);
    }
  }, [projectId, rendering, formatRenderError]);

  const setSelectedView = (view: WorkbenchViewType) => {
    workbenchStore.currentView.set(view);
  };

  // Show DB connect modal when the AI detects a DB need (and no DB is connected yet).
  useEffect(() => {
    if (!dbNeedDetected) return;
    workbenchStore.dbNeedDetected.set(false);
    if (dbConfigLoading) return;
    if (effectiveDbConfigured) return;

    setShowDbConnectModal(true);
  }, [dbNeedDetected, effectiveDbConfigured, dbConfigLoading]);

  useEffect(() => {
    if (buildPhase === 'ready') {
      setSelectedView('preview');
    }
  }, [buildPhase]);

  useEffect(() => {
    workbenchStore.setDocuments(files);
  }, [files]);

  const onEditorChange = useCallback<OnEditorChange>((update) => {
    workbenchStore.setCurrentDocumentContent(update.content);
  }, []);

  const onEditorScroll = useCallback<OnEditorScroll>((position) => {
    workbenchStore.setCurrentDocumentScrollPosition(position);
  }, []);

  const onFileSelect = useCallback((filePath: string | undefined) => {
    workbenchStore.setSelectedFile(filePath);
  }, []);

  const onFileSave = useCallback(() => {
    workbenchStore.saveCurrentDocument().catch(() => {
      toast.error('Failed to update file content');
    });
  }, []);

  const onFileReset = useCallback(() => {
    workbenchStore.resetCurrentDocument();
  }, []);

  const handleAskNova = useCallback((_message: string) => {
    // Switch to code view, then trigger the build with a short natural instruction.
    // The raw connection directive is intentionally dropped — the server injects
    // the DB context (URL/keys/client impl) into the system prompt, so internal
    // setup details are never exposed in the chat.
    setSelectedView('code');

    if (sendMessage) {
      const syntheticEvent = new Event('submit') as unknown as React.UIEvent;
      sendMessage(
        syntheticEvent,
        'The database is connected now — set up the schema and wire up all data and authentication for this project.',
      );
    }
  }, [sendMessage]);

  // Tab definitions
  const TABS: { id: WorkbenchViewType; icon: string; label: string }[] = [
    { id: 'preview', icon: 'i-ph:eye', label: 'Preview' },
    { id: 'code', icon: 'i-ph:code', label: 'Code' },
    { id: 'database', icon: 'i-ph:database', label: 'Database' },
    { id: 'media', icon: 'i-ph:images-square', label: 'Media' },
    { id: 'env', icon: 'i-ph:key', label: 'Env Vars' },
    { id: 'auth', icon: 'i-ph:shield-check', label: 'Auth' },
    { id: 'analytics', icon: 'i-ph:chart-bar', label: 'Analytics' },
    { id: 'history', icon: 'i-ph:clock-counter-clockwise', label: 'History' },
  ];

  return (
    chatStarted && (
      <motion.div
        initial="closed"
        animate={showWorkbench ? 'open' : 'closed'}
        variants={workbenchVariants}
        className="z-workbench"
      >
        <div
          className={classNames(
            'fixed top-[calc(var(--header-height)+1.5rem)] bottom-6 w-[var(--workbench-inner-width)] mr-4 z-0 transition-[left,width] duration-200 nova-arc-ease-cubic-bezier',
            {
              'left-[var(--workbench-left)]': showWorkbench,
              'left-[100%]': !showWorkbench,
            },
          )}
        >
          <div className="absolute inset-0 px-6">
            <div className="h-full flex flex-col bg-novaArc-elements-background-depth-2 border border-novaArc-elements-borderColor shadow-sm rounded-lg overflow-hidden">

              {/* ── Workbench top bar ── */}
              <div className="flex items-center px-3 py-1.5 border-b border-novaArc-elements-borderColor gap-1">

                {/* 3 view tabs */}
                <div className="flex items-center gap-0.5">
                  {TABS.map((tab) => (
                    <button
                      key={tab.id}
                      title={tab.label}
                      onClick={() => setSelectedView(tab.id)}
                      className={classNames(
                        'relative flex items-center justify-center w-8 h-8 rounded-md text-base transition-colors',
                        selectedView === tab.id
                          ? 'bg-novaArc-elements-item-backgroundAccent text-novaArc-elements-item-contentAccent'
                          : 'text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary hover:bg-novaArc-elements-item-backgroundActive',
                      )}
                    >
                      <div className={tab.icon} />
                      {/* Green dot on Database tab when provider is configured */}
                      {tab.id === 'database' && effectiveDbConfigured && (
                        <span
                          className="absolute top-0.5 right-0.5 w-2 h-2 rounded-full bg-green-500"
                        />
                      )}
                    </button>
                  ))}
                </div>

                {/* Runtime DB status pill */}
                {!dbConfigLoading && effectiveDbConfigured && (
                  <button
                    onClick={() => {
                      setSelectedView('database');
                    }}
                    className="flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium text-green-300 border border-green-500/40 bg-green-500/10 hover:bg-green-500/20 transition-colors ml-1"
                  >
                    <div className="i-ph:database-duotone text-sm" />
                    {effectiveDbProvider === 'novarc' ? 'NovaArc DB ✓' : 'Supabase ✓'}
                  </button>
                )}

                {!dbConfigLoading && !effectiveDbConfigured && (
                  <button
                    onClick={() => {
                      setSelectedView('database');
                      setShowDbConnectModal(true);
                    }}
                    className="flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium text-violet-300 border border-violet-500/50 bg-violet-500/10 hover:bg-violet-500/20 transition-colors ml-1"
                  >
                    <div className="i-ph:database-duotone text-sm" />
                    Connect DB
                  </button>
                )}

                {/* Toggle Terminal (code view only) */}
                {selectedView === 'code' && (
                  <button
                    onClick={() => workbenchStore.toggleTerminal(!workbenchStore.showTerminal.get())}
                    className="flex items-center gap-1.5 px-2 py-1 rounded-md text-xs text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary hover:bg-novaArc-elements-item-backgroundActive transition-colors ml-1"
                  >
                    <div className="i-ph:terminal text-sm" />
                    Terminal
                  </button>
                )}

                <div className="flex-1" />

                {/* Settings gear */}
                <div className="relative">
                  <button
                    ref={settingsBtnRef}
                    title="Project settings"
                    onClick={() => setShowSettings((v) => !v)}
                    className={classNames(
                      'flex items-center justify-center w-8 h-8 rounded-md text-base transition-colors',
                      showSettings
                        ? 'bg-novaArc-elements-item-backgroundAccent text-novaArc-elements-item-contentAccent'
                        : 'text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary hover:bg-novaArc-elements-item-backgroundActive',
                    )}
                  >
                    <div className="i-ph:gear" />
                  </button>
                  {showSettings && (
                    <ProjectSettingsMenu
                      projectId={projectId}
                      onClose={() => setShowSettings(false)}
                      anchorRef={settingsBtnRef}
                    />
                  )}
                </div>

                {/* GitHub icon */}
                <button
                  title="Connect to GitHub"
                  onClick={() => setShowGitHub(true)}
                  className="flex items-center justify-center w-8 h-8 rounded-md text-base text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary hover:bg-novaArc-elements-item-backgroundActive transition-colors"
                >
                  <div className="i-ph:github-logo" />
                </button>

                {/* Share button */}
                <button
                  onClick={() => { setShowShare(true); setShowPublish(false); }}
                  className="px-3 py-1 rounded-md text-xs font-medium border border-novaArc-elements-borderColor text-novaArc-elements-textPrimary hover:bg-novaArc-elements-item-backgroundActive transition-colors"
                >
                  Share
                </button>

                {/* Export MP4 button — animation / video modes only */}
                {canExportVideo && (
                  <button
                    onClick={handleExportVideo}
                    disabled={rendering}
                    title="Render this Remotion project to an MP4"
                    className="flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-medium border border-novaArc-elements-borderColor text-novaArc-elements-textPrimary hover:bg-novaArc-elements-item-backgroundActive transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <div className={classNames(rendering ? 'i-svg-spinners:90-ring-with-bg' : 'i-ph:film-slate-bold', 'w-3.5 h-3.5')} />
                    {rendering ? 'Rendering…' : 'Export MP4'}
                  </button>
                )}

                {/* Publish button */}
                <button
                  onClick={() => { setShowPublish(true); setShowShare(false); }}
                  className="px-3 py-1 rounded-md text-xs font-semibold bg-novaArc-elements-button-primary-background text-novaArc-elements-button-primary-text hover:opacity-90 transition-opacity"
                >
                  Publish
                </button>

                {/* Close workbench */}
                <IconButton
                  icon="i-ph:x-circle"
                  className="-mr-1"
                  size="xl"
                  onClick={() => {
                    workbenchStore.showWorkbench.set(false);
                  }}
                />
              </div>

              {/* ── View panels ── */}
              <div className="relative flex-1 overflow-hidden">
                <View
                  initial={{ x: selectedView === 'preview' ? 0 : '-100%' }}
                  animate={{ x: selectedView === 'preview' ? 0 : '-100%' }}
                >
                  <Preview />
                </View>
                <View
                  initial={{ x: selectedView === 'code' ? 0 : selectedView === 'preview' ? '100%' : '-100%' }}
                  animate={{ x: selectedView === 'code' ? 0 : selectedView === 'preview' ? '100%' : '-100%' }}
                >
                  <EditorPanel
                    editorDocument={currentDocument}
                    isStreaming={isStreaming}
                    selectedFile={selectedFile}
                    files={files}
                    unsavedFiles={unsavedFiles}
                    onFileSelect={onFileSelect}
                    onEditorScroll={onEditorScroll}
                    onEditorChange={onEditorChange}
                    onFileSave={onFileSave}
                    onFileReset={onFileReset}
                  />
                </View>
                <View
                  initial={{ x: selectedView === 'database' ? 0 : '100%' }}
                  animate={{ x: selectedView === 'database' ? 0 : '100%' }}
                >
                  <DatabasePanel onAskNova={handleAskNova} />
                </View>
                <View
                  initial={{ x: selectedView === 'media' ? 0 : '100%' }}
                  animate={{ x: selectedView === 'media' ? 0 : '100%' }}
                >
                  <MediaPanel />
                </View>
                <View
                  initial={{ x: selectedView === 'env' ? 0 : '100%' }}
                  animate={{ x: selectedView === 'env' ? 0 : '100%' }}
                >
                  <EnvVarsPanel />
                </View>
                <View
                  initial={{ x: selectedView === 'auth' ? 0 : '100%' }}
                  animate={{ x: selectedView === 'auth' ? 0 : '100%' }}
                >
                  <AuthPanel onSendMessage={(msg) => {
                    setSelectedView('code');
                    if (sendMessage) {
                      sendMessage(new Event('submit') as unknown as React.UIEvent, msg);
                    }
                  }} />
                </View>
                <View
                  initial={{ x: selectedView === 'analytics' ? 0 : '100%' }}
                  animate={{ x: selectedView === 'analytics' ? 0 : '100%' }}
                >
                  <AnalyticsPanel />
                </View>
                <View
                  initial={{ x: selectedView === 'history' ? 0 : '100%' }}
                  animate={{ x: selectedView === 'history' ? 0 : '100%' }}
                >
                  <CheckpointPanel />
                </View>
              </div>
            </div>
          </div>
        </div>

        {/* Modals */}
        {showPublish && <PublishModal onClose={() => setShowPublish(false)} planTier={planTier} />}
        {showShare && <ShareModal onClose={() => setShowShare(false)} planTier={planTier} projectId={projectId} />}
        {showGitHub && <GitHubModal onClose={() => setShowGitHub(false)} />}
        {showDbConnectModal && projectId && (
          <SupabaseConnectModal
            projectId={projectId}
            novaProjectName={projectName}
            showDbNeedExplanation
            onClose={() => setShowDbConnectModal(false)}
            onConnected={(message) => {
              setShowDbConnectModal(false);
              void hydrateDbConfig();
              handleAskNova(message);
            }}
          />
        )}
      </motion.div>
    )
  );
});

interface ViewProps extends HTMLMotionProps<'div'> {
  children: JSX.Element;
}

const View = memo(({ children, ...props }: ViewProps) => {
  return (
    <motion.div className="absolute inset-0" transition={viewTransition} {...props}>
      {children}
    </motion.div>
  );
});
