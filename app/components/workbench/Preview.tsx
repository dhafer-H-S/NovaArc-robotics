import { useStore } from '@nanostores/react';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { IconButton } from '~/components/ui/IconButton';
import { classNames } from '~/utils/classNames';
import type { FileMap } from '~/lib/stores/files';
import { workbenchStore, type BuildPhase } from '~/lib/stores/workbench';
import { PortDropdown } from './PortDropdown';

type PreviewLayoutMode = 'auto' | 'mobile' | 'desktop';

type DevicePreset = {
  label: string;
  width: number;
  height: number;
};

const DEVICE_PRESETS: DevicePreset[] = [
  { label: 'iPhone SE', width: 375, height: 667 },
  { label: 'iPhone 17', width: 390, height: 844 },
  { label: 'iPhone 17 Pro Max', width: 430, height: 932 },
  { label: 'iPad', width: 768, height: 1024 },
  { label: 'Desktop', width: 1280, height: 800 },
];

const BUILD_STEPS: Array<{ label: string; reachedAt: BuildPhase[] }> = [
  { label: 'Writing files', reachedAt: ['building', 'verifying', 'ready'] },
  { label: 'Starting & testing', reachedAt: ['verifying', 'ready'] },
  { label: 'Ready', reachedAt: ['ready'] },
];

/**
 * Calm cover shown over the preview until the project is verified working. It
 * replaces the old blank/white iframe flash with phase-aware progress so the
 * user only ever sees the finished app.
 */
function BuildingCover({ phase }: { phase: BuildPhase }) {
  const headline =
    phase === 'verifying' ? 'Verifying your project…' : phase === 'ready' ? 'Opening preview…' : 'Building your project…';
  const activeIndex = phase === 'verifying' ? 1 : phase === 'ready' ? 2 : 0;

  return (
    <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-4 bg-novaArc-elements-background-depth-1 px-6 text-center">
      <div className="i-ph:circle-notch-bold animate-spin text-2xl text-novaArc-elements-item-contentAccent" />
      <p className="text-sm font-medium text-novaArc-elements-textPrimary">{headline}</p>
      <div className="flex flex-col gap-1.5">
        {BUILD_STEPS.map((step, index) => {
          const done = step.reachedAt.includes(phase) && index < activeIndex;
          const active = index === activeIndex;
          return (
            <div key={step.label} className="flex items-center gap-2 text-xs">
              <span
                className={classNames(
                  'text-sm',
                  done
                    ? 'i-ph:check-circle-fill text-green-500'
                    : active
                      ? 'i-svg-spinners:90-ring-with-bg text-novaArc-elements-item-contentAccent'
                      : 'i-ph:circle text-novaArc-elements-textTertiary',
                )}
              />
              <span
                className={classNames(
                  done || active ? 'text-novaArc-elements-textSecondary' : 'text-novaArc-elements-textTertiary',
                )}
              >
                {step.label}
              </span>
            </div>
          );
        })}
      </div>
      <p className="text-[11px] text-novaArc-elements-textTertiary">
        The live preview opens automatically once everything passes.
      </p>
    </div>
  );
}

export const Preview = memo(() => {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [activePreviewIndex, setActivePreviewIndex] = useState(0);
  const [layoutMode, setLayoutMode] = useState<PreviewLayoutMode>('auto');
  const [isPortDropdownOpen, setIsPortDropdownOpen] = useState(false);
  const hasSelectedPreview = useRef(false);
  const files = useStore(workbenchStore.files);
  const previews = useStore(workbenchStore.previews);
  const previewIssue = useStore(workbenchStore.previewIssue);
  const buildPhase = useStore(workbenchStore.buildPhase);
  const lastFileSavedAt = useStore(workbenchStore.lastFileSavedAt);
  const lastArtifactClosedAt = useStore(workbenchStore.lastArtifactClosedAt);
  const activePreview = previews[activePreviewIndex];
  // Mobile apps are now built as web (React + Vite) and shown inside a phone
  // frame. We auto-detect a mobile-targeted web build from its viewport/layout
  // signals so the iPhone frame is shown by default for those projects.
  const isMobileWebApp = useMemo(() => detectMobileWebApp(files), [files]);

  // Device selector + zoom state
  const [selectedDevice, setSelectedDevice] = useState<DevicePreset>(DEVICE_PRESETS[1]); // iPhone 17 default
  const [deviceDropdownOpen, setDeviceDropdownOpen] = useState(false);
  const [zoomLevel, setZoomLevel] = useState(100);
  const deviceDropdownRef = useRef<HTMLDivElement>(null);

  // Close device dropdown on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (deviceDropdownRef.current && !deviceDropdownRef.current.contains(e.target as Node)) {
        setDeviceDropdownOpen(false);
      }
    };

    if (deviceDropdownOpen) {
      document.addEventListener('mousedown', handler);
    }

    return () => document.removeEventListener('mousedown', handler);
  }, [deviceDropdownOpen]);

  const [url, setUrl] = useState('');
  const [iframeUrl, setIframeUrl] = useState<string | undefined>();
  const [isCrossOriginIsolated, setIsCrossOriginIsolated] = useState(() =>
    typeof crossOriginIsolated !== 'undefined' ? crossOriginIsolated : false,
  );

  /**
   * Safari does not support COEP:credentialless — public WebContainer tunnel URLs
   * require crossOriginIsolation which Safari cannot achieve with our current headers.
   */
  const isSafari =
    typeof navigator !== 'undefined' &&
    /^((?!chrome|android).)*safari/i.test(navigator.userAgent) &&
    !navigator.userAgent.includes('Chrome');

  const previewReachableForPhone =
    !!activePreview && (activePreview.likelyPhoneReachable || activePreview.usesPublicFallback);

  /**
   * Only offer a QR/share link when the preview URL is publicly accessible
   * (has real DNS). Service-worker-only URLs (WC 1.6.4 auth mode) cannot be
   * opened from a standalone browser tab or scanned from a phone.
   */
  const browserQrPayload = activePreview?.isPubliclyAccessible ? activePreview.browserUrl : undefined;
  const browserQrCodeDataUrl = useQrCodeDataUrl(browserQrPayload);
  const [previewIssueDismissed, setPreviewIssueDismissed] = useState(false);

  /** Whether the QR overlay is collapsed to the right edge. Persisted across reloads. */
  const [qrCollapsed, setQrCollapsed] = useState<boolean>(() => {
    if (typeof window === 'undefined') {
      return false;
    }

    return window.localStorage.getItem('novaarc:previewQrCollapsed') === '1';
  });

  const toggleQrCollapsed = useCallback(() => {
    setQrCollapsed((prev) => {
      const next = !prev;

      if (typeof window !== 'undefined') {
        window.localStorage.setItem('novaarc:previewQrCollapsed', next ? '1' : '0');
      }

      return next;
    });
  }, []);

  useEffect(() => {
    setPreviewIssueDismissed(false);
  }, [previewIssue?.title, previewIssue?.message]);

  useEffect(() => {
    setIsCrossOriginIsolated(typeof crossOriginIsolated !== 'undefined' ? crossOriginIsolated : false);
  }, []);

  // Bridge runtime errors from the preview iframe into the auto-fix loop.
  useEffect(() => {
    function onMessage(event: MessageEvent) {
      if (event.data?.type === 'nova-arc-error' && typeof event.data.message === 'string') {
        workbenchStore.reportRuntimeError(event.data.message);
      }
    }
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  /**
   * True while the preview iframe is showing Vite's compile-error overlay
   * (e.g. a transient "Failed to resolve import" that appears for a moment
   * after a hot file rewrite / auto-fix, before the dev server recompiles).
   * The preview is SAME-ORIGIN (novaarc.dev/preview/...), so we can inspect it
   * directly. We use this to keep the calm "Building…" cover up until the error
   * clears, so the user never sees a raw Vite error screen.
   */
  const [previewHasCompileError, setPreviewHasCompileError] = useState(false);

  // Only poll for the Vite error overlay once a preview is actually ready (the
  // iframe is loaded). Polling before then is wasted work, and we reset the
  // flag when there's no ready preview so a stale error state can't linger.
  const hasReadyPreview = !!activePreview?.ready;

  useEffect(() => {
    if (!hasReadyPreview) {
      setPreviewHasCompileError(false);
      return;
    }
    const interval = window.setInterval(() => {
      const doc = iframeRef.current?.contentDocument;
      if (!doc) {
        return;
      }
      try {
        // Vite injects a custom element <vite-error-overlay> when a module fails
        // to compile/resolve. Its presence means the user would see a red error.
        const hasOverlay = !!doc.querySelector('vite-error-overlay');
        setPreviewHasCompileError((prev) => (prev !== hasOverlay ? hasOverlay : prev));
      } catch {
        // cross-origin or not-ready — ignore
      }
    }, 1500);
    return () => window.clearInterval(interval);
  }, [hasReadyPreview]);

  const showMobileLayout = useMemo(() => {
    if (!activePreview) {
      return false;
    }

    if (layoutMode === 'desktop') {
      return false;
    }

    if (layoutMode === 'mobile') {
      return true;
    }

    return isMobileWebApp;
  }, [activePreview, layoutMode, isMobileWebApp]);

  /**
   * While the LLM is still streaming an artifact, the dev server can start
   * before every file has landed — so the iframe briefly shows raw Vite errors
   * (e.g. "Failed to resolve ./screens/X.jsx"). We must NOT show the live
   * preview during generation; instead overlay a clean "Building…" state and
   * only reveal the iframe once generation has fully finished. The preview also
   * auto-reloads when `lastArtifactClosedAt` fires, so the first thing the user
   * sees is the finished app, never a half-built one.
   *
   * We ALSO keep the cover up when the iframe is currently showing a Vite
   * compile-error overlay — that happens transiently after an auto-fix rewrites
   * a file, and recompiles within a second or two. The user should see a calm
   * "Building…" state during that window, never the raw red error screen.
   */
  // Once the dev server is actually serving (activePreview.ready), show the live
  // iframe even if the model is still streaming files — Vite HMR updates the
  // preview in place as new files land. Gating on `isGenerating` here caused the
  // panel to be stuck on "Building your app…" after a page reload, because the
  // message-parser replay re-opens the artifact (closed=false) without a real
  // stream running, leaving isGenerating permanently true. We only fall back to
  // the building cover when there is NO ready preview yet, or while a transient
  // Vite compile-error overlay is showing (which recompiles within ~1-2s).
  //
  // The `buildPhase` gate makes this authoritative: the live app is revealed
  // ONLY once the project is verified working ('ready'). During building /
  // verifying we keep a calm cover up instead of a blank or half-built iframe.
  const showBuildingState = buildPhase !== 'ready' || previewHasCompileError;

  useEffect(() => {
    if (!activePreview) {
      setUrl('');
      setIframeUrl(undefined);

      return;
    }

    const { baseUrl } = activePreview;

    setUrl(baseUrl);
    setIframeUrl(baseUrl);
  }, [activePreview]);

  /**
   * Force-reload the iframe once a preview transitions to ready, in case it
   * loaded before the dev server was actually serving content.
   */
  const wasReadyRef = useRef(false);
  /**
   * When lastArtifactClosedAt fires before the dev server is ready (initial
   * generation), we park the timestamp here so the wasReady effect can pick it
   * up and use a longer delay to let Vite finish compiling.
   */
  const pendingReloadRef = useRef(0);

  useEffect(() => {
    const ready = !!activePreview?.ready;

    if (ready && !wasReadyRef.current) {
      wasReadyRef.current = true;

      // Use a 5 s delay if there is a parked artifact-close timestamp — this
      // covers initial generation where Vite needs to install deps and compile
      // before the browser can load a meaningful page.
      const delay = pendingReloadRef.current !== 0 ? 5000 : 1500;
      pendingReloadRef.current = 0;

      const timer = window.setTimeout(() => {
        if (iframeRef.current) {
          // Use a ?t= param so browsers don't treat the same-URL assignment
          // as a no-op (Chrome/Safari ignore src = src when already loaded).
          const base = iframeRef.current.src.split('?')[0];
          iframeRef.current.src = `${base}?t=${Date.now()}`;
        }
      }, delay);

      return () => window.clearTimeout(timer);
    }

    if (!ready) {
      wasReadyRef.current = false;
    }

    return undefined;
  }, [activePreview?.ready]);

  /**
   * Reload the iframe whenever the user saves a file from the code editor.
   * Vite HMR WebSocket does not traverse the preview proxy, so we force a
   * full iframe refresh instead.  A 600 ms delay lets the container process
   * the write before the browser re-fetches the page.
   */
  const lastFileSavedAtRef = useRef(0);

  useEffect(() => {
    if (lastFileSavedAt === 0 || lastFileSavedAt === lastFileSavedAtRef.current) {
      return;
    }

    lastFileSavedAtRef.current = lastFileSavedAt;

    if (!activePreview?.ready) {
      // Park it — wasReady will fire the reload once the dev server comes up.
      pendingReloadRef.current = lastFileSavedAt;
      return;
    }

    const timer = window.setTimeout(() => {
      if (iframeRef.current) {
        const base = iframeRef.current.src.split('?')[0];
        iframeRef.current.src = `${base}?t=${lastFileSavedAt}`;
      }
    }, 600);

    return () => window.clearTimeout(timer);
  }, [lastFileSavedAt, activePreview?.ready]);

  /**
   * Reload the iframe after the AI closes an artifact that contained file
   * writes. Vite HMR WebSocket is blocked by the preview proxy, so the LLM's
   * file changes (auto-fixes, follow-up edits) never hot-reload on their own.
   * A 1200 ms delay gives Vite time to detect the file change and rebuild
   * before the browser re-fetches.
   */
  const lastArtifactClosedAtRef = useRef(0);

  useEffect(() => {
    if (lastArtifactClosedAt === 0 || lastArtifactClosedAt === lastArtifactClosedAtRef.current) {
      return;
    }

    lastArtifactClosedAtRef.current = lastArtifactClosedAt;

    if (!activePreview?.ready) {
      // Dev server not ready yet — park the timestamp so wasReady picks it up
      // with a longer compile delay once the server comes up.
      pendingReloadRef.current = lastArtifactClosedAt;
      return;
    }

    const timer = window.setTimeout(() => {
      if (iframeRef.current) {
        const base = iframeRef.current.src.split('?')[0];
        iframeRef.current.src = `${base}?t=${lastArtifactClosedAt}`;
      }
    }, 1200);

    return () => window.clearTimeout(timer);
  }, [lastArtifactClosedAt, activePreview?.ready]);

  const validateUrl = useCallback(    (value: string) => {
      if (!activePreview) {
        return false;
      }

      const { baseUrl } = activePreview;

      if (value === baseUrl) {
        return true;
      } else if (value.startsWith(baseUrl)) {
        return ['/', '?', '#'].includes(value.charAt(baseUrl.length));
      }

      return false;
    },
    [activePreview],
  );

  const findMinPortIndex = useCallback(
    (minIndex: number, preview: { port: number }, index: number, array: { port: number }[]) => {
      return preview.port < array[minIndex].port ? index : minIndex;
    },
    [],
  );

  // when previews change, display the lowest port if user hasn't selected a preview
  useEffect(() => {
    if (previews.length > 1 && !hasSelectedPreview.current) {
      const minPortIndex = previews.reduce(findMinPortIndex, 0);

      setActivePreviewIndex(minPortIndex);
    }
  }, [previews]);

  const reloadPreview = () => {
    if (iframeRef.current) {
      // Assigning the same src is a no-op in Chrome/Safari — always append a
      // cache-busting query param to force a real navigation.
      const base = iframeRef.current.src.split('?')[0];
      iframeRef.current.src = `${base}?t=${Date.now()}`;
    }
  };

  return (
    <div className="w-full h-full flex flex-col">
      {isPortDropdownOpen && (
        <div className="z-iframe-overlay w-full h-full absolute" onClick={() => setIsPortDropdownOpen(false)} />
      )}
      <div className="bg-novaArc-elements-background-depth-2 p-2 flex items-center gap-1.5">
        <IconButton icon="i-ph:arrow-clockwise" onClick={reloadPreview} />
        <div className="flex items-center rounded-md border border-novaArc-elements-borderColor overflow-hidden">
          <button
            title="Auto layout"
            onClick={() => setLayoutMode('auto')}
            className={`flex items-center justify-center w-7 h-7 text-base transition-colors ${
              layoutMode === 'auto'
                ? 'bg-novaArc-elements-button-primary-background text-novaArc-elements-button-primary-text'
                : 'bg-novaArc-elements-background-depth-2 text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary hover:bg-novaArc-elements-background-depth-3'
            }`}
          >
            <div className="i-ph:devices" />
          </button>
          <button
            title="Mobile layout"
            onClick={() => setLayoutMode('mobile')}
            className={`flex items-center justify-center w-7 h-7 text-base transition-colors border-x border-novaArc-elements-borderColor ${
              layoutMode === 'mobile'
                ? 'bg-novaArc-elements-button-primary-background text-novaArc-elements-button-primary-text'
                : 'bg-novaArc-elements-background-depth-2 text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary hover:bg-novaArc-elements-background-depth-3'
            }`}
          >
            <div className="i-ph:device-mobile" />
          </button>
          <button
            title="Desktop layout"
            onClick={() => setLayoutMode('desktop')}
            className={`flex items-center justify-center w-7 h-7 text-base transition-colors ${
              layoutMode === 'desktop'
                ? 'bg-novaArc-elements-button-primary-background text-novaArc-elements-button-primary-text'
                : 'bg-novaArc-elements-background-depth-2 text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary hover:bg-novaArc-elements-background-depth-3'
            }`}
          >
            <div className="i-ph:monitor" />
          </button>
        </div>
        <div
          className="flex items-center gap-1 flex-grow bg-novaArc-elements-preview-addressBar-background border border-novaArc-elements-borderColor text-novaArc-elements-preview-addressBar-text rounded-full px-3 py-1 text-sm hover:bg-novaArc-elements-preview-addressBar-backgroundHover hover:focus-within:bg-novaArc-elements-preview-addressBar-backgroundActive focus-within:bg-novaArc-elements-preview-addressBar-backgroundActive
        focus-within-border-novaArc-elements-borderColorActive focus-within:text-novaArc-elements-preview-addressBar-textActive"
        >
          <input
            ref={inputRef}
            className="w-full bg-transparent outline-none"
            type="text"
            value={url}
            onChange={(event) => {
              setUrl(event.target.value);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && validateUrl(url)) {
                setIframeUrl(url);

                if (inputRef.current) {
                  inputRef.current.blur();
                }
              }
            }}
          />
        </div>
        {activePreview && (
          <IconButton
            icon="i-ph:arrow-square-out"
            title={
              activePreview.isPubliclyAccessible
                ? 'Open preview in new tab'
                : 'Preview URL requires the app context (service-worker routing) — cannot open in a standalone tab'
            }
            disabled={!activePreview.isPubliclyAccessible}
            onClick={() => {
              if (activePreview.isPubliclyAccessible) {
                // Append a cache-busting timestamp so the browser always
                // fetches the latest version rather than serving a cached page.
                const tabUrl = new URL(activePreview.browserUrl);
                tabUrl.searchParams.set('t', String(Date.now()));
                window.open(tabUrl.toString(), '_blank', 'noopener,noreferrer');
              }
            }}
          />
        )}
        <button
          title={
            isSafari
              ? 'Safari does not support cross-origin isolation — preview sharing is unavailable. Use Chrome or Firefox.'
              : isCrossOriginIsolated
                ? 'Cross-origin isolated — preview URLs are publicly accessible'
                : 'Not cross-origin isolated — click to reload and activate sharing'
          }
          onClick={() => {
            if (!isCrossOriginIsolated && !isSafari) {
              sessionStorage.removeItem('coepReloadAttempted');
              location.reload();
            }
          }}
          className={`flex items-center justify-center w-5 h-5 rounded-full text-xs transition-opacity ${
            isSafari
              ? 'text-novaArc-elements-icon-warning cursor-default'
              : isCrossOriginIsolated
                ? 'text-novaArc-elements-icon-success cursor-default'
                : 'text-novaArc-elements-icon-error hover:opacity-70 cursor-pointer'
          }`}
        >
          <div
            className={
              isSafari
                ? 'i-ph:warning-bold'
                : isCrossOriginIsolated
                  ? 'i-ph:lock-simple-bold'
                  : 'i-ph:lock-simple-open-bold'
            }
          />
        </button>
        {previews.length > 1 && (
          <PortDropdown
            activePreviewIndex={activePreviewIndex}
            setActivePreviewIndex={setActivePreviewIndex}
            isDropdownOpen={isPortDropdownOpen}
            setHasSelectedPreview={(value) => (hasSelectedPreview.current = value)}
            setIsDropdownOpen={setIsPortDropdownOpen}
            previews={previews}
          />
        )}
      </div>

      {/* ── Device selector + zoom controls bar ── */}
      <div className="flex items-center justify-between px-3 py-1.5 bg-novaArc-elements-background-depth-2 border-b border-novaArc-elements-borderColor gap-2">
        {/* Device selector */}
        <div ref={deviceDropdownRef} className="relative">
          <button
            onClick={() => setDeviceDropdownOpen((v) => !v)}
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-novaArc-elements-borderColor text-xs text-novaArc-elements-textPrimary hover:bg-novaArc-elements-item-backgroundActive transition-colors"
          >
            <div className="i-ph:device-mobile text-sm" />
            <span>{selectedDevice.label}</span>
            <div className={classNames('text-novaArc-elements-textTertiary text-xs', deviceDropdownOpen ? 'i-ph:caret-up' : 'i-ph:caret-down')} />
          </button>
          {deviceDropdownOpen && (
            <div className="absolute top-full left-0 mt-1 w-44 bg-novaArc-elements-background-depth-2 border border-novaArc-elements-borderColor rounded-lg shadow-lg z-50 overflow-hidden">
              {DEVICE_PRESETS.map((device) => (
                <button
                  key={device.label}
                  onClick={() => { setSelectedDevice(device); setDeviceDropdownOpen(false); }}
                  className="flex items-center justify-between w-full px-3 py-2 text-xs text-novaArc-elements-textPrimary hover:bg-novaArc-elements-item-backgroundActive transition-colors"
                >
                  <span>{device.label}</span>
                  {selectedDevice.label === device.label && (
                    <div className="i-ph:check text-novaArc-elements-item-contentAccent" />
                  )}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Dimensions display */}
        <span className="text-xs text-novaArc-elements-textSecondary tabular-nums">
          {selectedDevice.width} × {selectedDevice.height}
        </span>

        {/* Zoom controls */}
        <div className="flex items-center gap-1">
          <button
            onClick={() => setZoomLevel((z) => Math.max(25, z - 10))}
            className="flex items-center justify-center w-6 h-6 rounded text-xs text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary hover:bg-novaArc-elements-item-backgroundActive transition-colors"
            title="Zoom out"
          >
            <div className="i-ph:minus" />
          </button>
          <button
            onClick={() => setZoomLevel(100)}
            className="text-xs text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary tabular-nums min-w-[42px] text-center"
            title="Reset zoom"
          >
            {zoomLevel}%
          </button>
          <button
            onClick={() => setZoomLevel((z) => Math.min(200, z + 10))}
            className="flex items-center justify-center w-6 h-6 rounded text-xs text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary hover:bg-novaArc-elements-item-backgroundActive transition-colors"
            title="Zoom in"
          >
            <div className="i-ph:plus" />
          </button>
        </div>
      </div>

      <div className="flex-1 border-t border-novaArc-elements-borderColor" style={{ overflow: 'hidden' }}>
        {activePreview ? (
          showMobileLayout ? (
            <div className="w-full h-full overflow-y-auto bg-novaArc-elements-background-depth-1">
              <div className="flex min-h-full flex-nowrap items-start justify-center gap-4 p-4">
                {/* iPhone mockup */}
                <div className="flex flex-shrink-0 flex-col items-center gap-3">
                  <div className="relative w-[182px]">
                    {/* Mute toggle */}
                    <div className="pointer-events-none absolute -left-[3px] top-[68px] h-[22px] w-[3px] rounded-l-sm bg-neutral-600" />
                    {/* Volume up */}
                    <div className="pointer-events-none absolute -left-[3px] top-[102px] h-[38px] w-[3px] rounded-l-sm bg-neutral-600" />
                    {/* Volume down */}
                    <div className="pointer-events-none absolute -left-[3px] top-[150px] h-[38px] w-[3px] rounded-l-sm bg-neutral-600" />
                    {/* Power */}
                    <div className="pointer-events-none absolute -right-[3px] top-[120px] h-[52px] w-[3px] rounded-r-sm bg-neutral-600" />

                    {/* Phone body — overflow-hidden clips iframe to rounded frame */}
                    <div className="relative aspect-[9/19.5] overflow-hidden rounded-[2.4rem] border-[10px] border-neutral-900 bg-black shadow-[0_20px_50px_-10px_rgba(0,0,0,0.8)]">
                      {/* Dynamic Island */}
                      <div className="pointer-events-none absolute left-1/2 top-[7px] z-10 h-[20px] w-[68px] -translate-x-1/2 rounded-full bg-black" />
                      {/* render at real iPhone viewport (390×844) and scale to fit so mobile breakpoints apply */}
                      <iframe
                        ref={iframeRef}
                        className="absolute left-0 top-0 border-none bg-white"
                        style={{
                          width: '390px',
                          height: '844px',
                          transform: 'scale(0.42)',
                          transformOrigin: 'top left',
                        }}
                        src={iframeUrl}
                      />
                      {/* Building overlay — hides the half-built app + transient Vite
                          errors until generation finishes and the dev server is ready. */}
                      {showBuildingState && <BuildingCover phase={buildPhase} />}
                      {/* Home indicator */}
                      <div className="pointer-events-none absolute bottom-[7px] left-1/2 z-10 h-[4px] w-[60px] -translate-x-1/2 rounded-full bg-white/50" />
                    </div>
                  </div>
                  <p className="text-xs text-novaArc-elements-textSecondary">
                    Live preview · iPhone
                  </p>
                </div>

                {/* QR section */}
                <div className="flex min-w-0 flex-col items-center gap-3 text-center">
                  <div>
                    <h3 className="text-base font-semibold text-novaArc-elements-textPrimary">Scan on your phone</h3>
                    <p className="mt-1 max-w-xs text-sm text-novaArc-elements-textSecondary">
                      Open this preview URL in your phone's browser by scanning the QR below.
                    </p>
                  </div>

                  <div className="flex h-[150px] w-[150px] items-center justify-center rounded-xl bg-white p-2 shadow-lg sm:h-[170px] sm:w-[170px]">
                    {isSafari ? (
                      <div className="flex flex-col items-center gap-2 p-3 text-center">
                        <div className="i-ph:warning text-3xl text-yellow-500" />
                        <p className="text-xs text-gray-500 leading-relaxed">
                          Safari doesn&apos;t support the cross-origin isolation required for public preview links. Use
                          Chrome or Firefox to scan a QR code.
                        </p>
                      </div>
                    ) : browserQrCodeDataUrl ? (
                      <img src={browserQrCodeDataUrl} alt="Preview QR code" className="h-full w-full" />
                    ) : browserQrPayload ? (
                      <div className="text-sm text-gray-500">Generating QR…</div>
                    ) : (
                      <div className="text-sm text-gray-400">Waiting for preview URL…</div>
                    )}
                  </div>

                  {!isSafari && activePreview && activePreview.isPubliclyAccessible && (
                    <button
                      type="button"
                      onClick={() => {
                        const tabUrl = new URL(activePreview.browserUrl);
                        tabUrl.searchParams.set('t', String(Date.now()));
                        window.open(tabUrl.toString(), '_blank', 'noopener,noreferrer');
                      }}
                      className="inline-flex items-center gap-1 rounded-md bg-novaArc-elements-button-primary-background px-3 py-1.5 text-xs font-medium text-novaArc-elements-button-primary-text hover:opacity-90"
                    >
                      <span className="i-ph:arrow-square-out" />
                      Open in new tab
                    </button>
                  )}

                  {!isSafari && !previewReachableForPhone && browserQrPayload && (
                    <div className="max-w-[180px] rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-[10px] leading-snug text-amber-200">
                      Phone reachability not guaranteed. The QR works best when your phone is on the same network and
                      using Chrome or Firefox.
                    </div>
                  )}

                  {!isSafari && browserQrPayload && (
                    <div className="max-w-[170px] break-all font-mono text-[8px] leading-relaxed text-novaArc-elements-textSecondary">
                      {browserQrPayload}
                    </div>
                  )}

                  {!isSafari && activePreview?.usesPublicFallback && (
                    <div className="max-w-[170px] text-[8px] text-novaArc-elements-textTertiary">
                      Using public share fallback URL for phone reachability.
                    </div>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <div className="relative h-full w-full overflow-hidden">
              <div
                style={{
                  width: `${10000 / zoomLevel}%`,
                  height: `${10000 / zoomLevel}%`,
                  transform: `scale(${zoomLevel / 100})`,
                  transformOrigin: 'top left',
                }}
              >
                <iframe ref={iframeRef} className="border-none w-full h-full bg-white" src={iframeUrl} />
              </div>
              {showBuildingState && <BuildingCover phase={buildPhase} />}
              {!isSafari && browserQrCodeDataUrl && browserQrPayload && (
                <div className="absolute right-0 top-3 flex items-start">
                  <button
                    type="button"
                    onClick={toggleQrCollapsed}
                    title={qrCollapsed ? 'Show QR code' : 'Hide QR code'}
                    className="flex h-12 w-5 items-center justify-center rounded-l-md border border-r-0 border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 text-novaArc-elements-textSecondary shadow-sm hover:bg-novaArc-elements-background-depth-3"
                  >
                    <div className={qrCollapsed ? 'i-ph:caret-left text-sm' : 'i-ph:caret-right text-sm'} />
                  </button>
                  <div
                    className="overflow-hidden transition-[max-width,opacity] duration-200 ease-out"
                    style={{ maxWidth: qrCollapsed ? 0 : 200, opacity: qrCollapsed ? 0 : 1 }}
                    aria-hidden={qrCollapsed}
                  >
                    <div className="mr-3 rounded-lg rounded-l-none border border-l-0 border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 p-2 shadow-sm">
                      <div className="flex items-center gap-1.5 text-[10px] text-novaArc-elements-textSecondary">
                        <div className="i-ph:qr-code text-novaArc-elements-icon-info text-sm" />
                        Scan for manual phone test
                      </div>
                      <img
                        src={browserQrCodeDataUrl}
                        alt="Preview QR code"
                        className="mt-1.5 h-20 w-20 rounded bg-white p-1"
                      />
                      {!previewReachableForPhone && (
                        <div className="mt-1 max-w-[120px] text-[8px] leading-snug text-amber-300">
                          Reachability not guaranteed — use &ldquo;Open in new tab&rdquo; as a fallback.
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}
              {/* Keep preview recovery diagnostics internal; users should see a calm
                  loading experience while auto-recovery runs in the background. */}
            </div>
          )
        ) : (
          <div className="flex w-full h-full justify-center items-center bg-novaArc-elements-background-depth-1 p-6">
            <PreviewEmptyState />
          </div>
        )}
      </div>
    </div>
  );
});

function PreviewEmptyState() {
  return (
    <div className="relative flex h-full w-full items-center justify-center overflow-hidden">
      {/* Animated gradient blobs — adapt to light/dark via low-opacity accent colors */}
      <div
        aria-hidden
        className="preview-empty-blob pointer-events-none absolute -top-24 -left-24 h-72 w-72 rounded-full opacity-30 blur-3xl"
        style={{
          background:
            'radial-gradient(circle at 30% 30%, rgba(43,166,255,0.55), rgba(20,136,252,0.15) 60%, transparent 70%)',
        }}
      />
      <div
        aria-hidden
        className="preview-empty-blob pointer-events-none absolute -bottom-24 -right-16 h-80 w-80 rounded-full opacity-25 blur-3xl"
        style={{
          animationDelay: '-6s',
          background:
            'radial-gradient(circle at 70% 70%, rgba(138,218,255,0.55), rgba(43,166,255,0.18) 60%, transparent 70%)',
        }}
      />
      <div
        aria-hidden
        className="preview-empty-blob pointer-events-none absolute top-1/3 left-1/2 h-56 w-56 -translate-x-1/2 rounded-full opacity-20 blur-3xl"
        style={{
          animationDelay: '-3s',
          background: 'radial-gradient(circle, rgba(83,196,255,0.5), rgba(18,95,89,0.15) 60%, transparent 70%)',
        }}
      />

      {/* Foreground content */}
      <div className="relative z-10 flex flex-col items-center gap-6 px-6 text-center">
        {/* Pulse rings + floating icon */}
        <div className="relative flex h-28 w-28 items-center justify-center">
          <div
            aria-hidden
            className="preview-empty-ring absolute inset-0 rounded-full border border-novaArc-elements-borderColorActive"
          />
          <div
            aria-hidden
            className="preview-empty-ring absolute inset-0 rounded-full border border-novaArc-elements-borderColorActive"
            style={{ animationDelay: '0.8s' }}
          />
          <div
            aria-hidden
            className="preview-empty-ring absolute inset-0 rounded-full border border-novaArc-elements-borderColorActive"
            style={{ animationDelay: '1.6s' }}
          />

          <div className="preview-empty-float relative flex h-20 w-20 items-center justify-center rounded-2xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 shadow-lg shadow-black/5 dark:shadow-black/30">
            <div className="i-ph:browsers-duotone text-4xl text-novaArc-elements-item-contentAccent" />
          </div>
        </div>

        {/* Shimmering title */}
        <div className="flex flex-col items-center gap-2">
          <h3
            className="preview-empty-shimmer bg-clip-text text-lg font-semibold text-transparent"
            style={{
              backgroundImage:
                'linear-gradient(90deg, var(--nova-arc-elements-textSecondary) 0%, var(--nova-arc-elements-textPrimary) 50%, var(--nova-arc-elements-textSecondary) 100%)',
            }}
          >
            Waiting for preview
          </h3>
          <p className="max-w-xs text-sm text-novaArc-elements-textSecondary">
            Your live preview will appear here as soon as the dev server starts.
          </p>
        </div>

        {/* Bouncing dots */}
        <div className="flex items-center gap-1.5" aria-hidden>
          <span
            className="preview-empty-dot h-1.5 w-1.5 rounded-full bg-novaArc-elements-item-contentAccent"
            style={{ animationDelay: '0s' }}
          />
          <span
            className="preview-empty-dot h-1.5 w-1.5 rounded-full bg-novaArc-elements-item-contentAccent"
            style={{ animationDelay: '0.18s' }}
          />
          <span
            className="preview-empty-dot h-1.5 w-1.5 rounded-full bg-novaArc-elements-item-contentAccent"
            style={{ animationDelay: '0.36s' }}
          />
        </div>
      </div>
    </div>
  );
}

function useQrCodeDataUrl(payload?: string) {
  const [qrCodeDataUrl, setQrCodeDataUrl] = useState<string | undefined>();

  useEffect(() => {
    let cancelled = false;

    if (!payload) {
      setQrCodeDataUrl(undefined);
      return undefined;
    }

    import('qrcode')
      .then((qrcodeModule) => {
        const toDataURL = qrcodeModule.toDataURL ?? qrcodeModule.default?.toDataURL;

        if (!toDataURL) {
          throw new Error('QR generator unavailable');
        }

        return toDataURL(payload, {
          margin: 1,
          width: 320,
        });
      })
      .then((dataUrl) => {
        if (!cancelled) {
          setQrCodeDataUrl(dataUrl);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setQrCodeDataUrl(undefined);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [payload]);

  return qrCodeDataUrl;
}

/**
 * Detect whether the generated WEB project is a mobile-targeted app so the
 * preview defaults to the iPhone phone frame. Mobile apps are built as React +
 * Vite web (no Expo / React Native), so we look for mobile-first signals in the
 * source: a phone-width container, a viewport meta lock, or app-shell chrome
 * (bottom tab bar) commonly produced by the mobile build mode.
 */
function detectMobileWebApp(files: FileMap): boolean {
  const entries = Object.entries(files);

  for (const [filePath, dirent] of entries) {
    if (!dirent || dirent.type !== 'file' || dirent.isBinary) {
      continue;
    }

    if (!/\.(css|scss|html|jsx?|tsx?)$/i.test(filePath)) {
      continue;
    }

    const content = dirent.content;

    // Phone-width app container (the mobile build mode uses ~430px max-width).
    if (/max-width:\s*(3[5-9]\d|4[0-5]\d)px/i.test(content)) {
      return true;
    }

    // Bottom tab bar app chrome is a strong mobile-app signal.
    if (/(bottom-?tab|tab-?bar|navbar-bottom|bottomNav)/i.test(content)) {
      return true;
    }

    // Viewport meta that disables zoom is typical of app-like mobile builds.
    if (/user-scalable\s*=\s*no/i.test(content) || /maximum-scale=1[^0-9]/i.test(content)) {
      return true;
    }

    // Safe-area insets — only used by mobile-first layouts.
    if (/env\(safe-area-inset/i.test(content)) {
      return true;
    }
  }

  return false;
}
