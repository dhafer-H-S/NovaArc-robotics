import { atom, map, type MapStore, type ReadableAtom, type WritableAtom } from 'nanostores';
import type { EditorDocument, ScrollPosition } from '~/components/editor/codemirror/CodeMirrorEditor';
import { ActionRunner, resetProjectRuntimeState } from '~/lib/runtime/action-runner';
import type { ActionCallbackData, ArtifactCallbackData } from '~/lib/runtime/message-parser';
import type { CheckName } from '~/types/actions';
import type { ITerminal } from '~/types/terminal';
import { WORK_DIR } from '~/utils/constants';
import { fetchWithRetry } from '~/utils/fetchWithRetry';
import { unreachable } from '~/utils/unreachable';
import { AUTOFIX_USER_MESSAGE_PREFIX } from '~/lib/autofix';
import { EditorStore } from './editor';
import { FilesStore, type FileMap } from './files';
import { PreviewsStore } from './previews';
import { currentProjectId } from './project';
import { saveStatus } from './saveStatus';
import { TerminalStore } from './terminal';

/** Path prefix inside the container where the project lives */
const CONTAINER_PROJECT_DIR = WORK_DIR;

// AUTOFIX_USER_MESSAGE_PREFIX's single source of truth lives in ~/lib/autofix
// (server-safe). Re-exported so existing client imports keep working.
export { AUTOFIX_USER_MESSAGE_PREFIX };

export interface ArtifactState {
  id: string;
  title: string;
  closed: boolean;
  checksQueued: boolean;
  runner: ActionRunner;
}

export type ArtifactUpdateState = Pick<ArtifactState, 'title' | 'closed' | 'checksQueued'>;

type Artifacts = MapStore<Record<string, ArtifactState>>;

export type WorkbenchViewType = 'code' | 'preview' | 'database' | 'media' | 'history' | 'env' | 'analytics' | 'auth';

/**
 * Build lifecycle phase. The finished project (live preview) is revealed to the
 * user ONLY in the 'ready' phase — never a half-built or blank iframe.
 *   idle      — no build yet
 *   building  — the model is streaming files (watch them land in the Files view)
 *   verifying — files written; dev server starting + automated checks running
 *   ready     — preview is healthy, renders real content, and checks pass
 */
export type BuildPhase = 'idle' | 'building' | 'verifying' | 'ready';

/** Automated-check status; part of the 'ready' gate. */
export type ChecksStatus = 'idle' | 'running' | 'passed' | 'failed';

/** Module-level debounce map: prevents rapid mtime PUTs when user saves files quickly. */
const _mtimeTimerByProject = new Map<string, ReturnType<typeof setTimeout>>();
function _scheduleMtimeUpdate(projectId: string) {
  const existing = _mtimeTimerByProject.get(projectId);
  if (existing) clearTimeout(existing);
  const timer = setTimeout(() => {
    _mtimeTimerByProject.delete(projectId);
    fetch(`/api/project/${projectId}/mtime`, { method: 'PUT' }).catch(() => {});
  }, 2000);
  _mtimeTimerByProject.set(projectId, timer);
}

/** Module-level debounce map: saves user-edited files to R2 so edits persist across container restarts. */
const _filesR2TimerByProject = new Map<string, ReturnType<typeof setTimeout>>();
const _filesR2RetryTimerByProject = new Map<string, ReturnType<typeof setTimeout>>();

function _clearFilesR2Retry(projectId: string) {
  const existing = _filesR2RetryTimerByProject.get(projectId);
  if (existing) {
    clearTimeout(existing);
    _filesR2RetryTimerByProject.delete(projectId);
  }
}

async function _postFilesToR2(projectId: string, files: Record<string, string>, label: string): Promise<boolean> {
  try {
    const res = await fetchWithRetry(
      `/api/project/${projectId}/files`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ files }),
      },
      { label },
    );

    if (res.ok) {
      return true;
    }

    const detail = await res.text().catch(() => '');
    console.error(`[Workbench] files save failed after retries (HTTP ${res.status}): ${detail}`);
    return false;
  } catch (err) {
    console.error('[Workbench] files save failed after retries (network):', err);
    return false;
  }
}

function _scheduleFilesR2Retry(projectId: string, getFiles: () => Record<string, string>, attempt = 1) {
  const MAX_ATTEMPTS = 5;

  if (attempt > MAX_ATTEMPTS) {
    console.error(
      `[Workbench] files retry gave up for ${projectId} after ${MAX_ATTEMPTS} attempts — latest state remains in memory and IndexedDB and will retry on next save/load`,
    );
    return;
  }

  _clearFilesR2Retry(projectId);

  const delay = Math.min(30_000, 2_000 * 2 ** (attempt - 1));
  const timer = setTimeout(async () => {
    _filesR2RetryTimerByProject.delete(projectId);

    const files = getFiles();
    if (Object.keys(files).length === 0) {
      return;
    }

    saveStatus.set('saving');
    const ok = await _postFilesToR2(projectId, files, `workbench-files-retry-${attempt}`);

    if (ok) {
      saveStatus.set('saved');
      setTimeout(() => saveStatus.set('idle'), 3000);
      _clearFilesR2Retry(projectId);
      return;
    }

    saveStatus.set('error');
    _scheduleFilesR2Retry(projectId, getFiles, attempt + 1);
  }, delay);

  _filesR2RetryTimerByProject.set(projectId, timer);
}

function _scheduleFilesR2Save(projectId: string, getFiles: () => Record<string, string>) {
  const existing = _filesR2TimerByProject.get(projectId);
  if (existing) clearTimeout(existing);

  // A fresh user save supersedes any previously queued retry payload.
  _clearFilesR2Retry(projectId);

  const timer = setTimeout(async () => {
    _filesR2TimerByProject.delete(projectId);
    const files = getFiles();
    if (Object.keys(files).length === 0) return;

    saveStatus.set('saving');

    const ok = await _postFilesToR2(projectId, files, 'workbench-files');
    if (ok) {
      saveStatus.set('saved');
      setTimeout(() => saveStatus.set('idle'), 3000);
      return;
    }

    saveStatus.set('error');
    _scheduleFilesR2Retry(projectId, getFiles, 1);
  }, 3000);

  _filesR2TimerByProject.set(projectId, timer);
}

export class WorkbenchStore {
  #previewsStore = new PreviewsStore();
  #filesStore = new FilesStore();
  #editorStore = new EditorStore(this.#filesStore);
  #terminalStore = new TerminalStore();

  artifacts: Artifacts = import.meta.hot?.data.artifacts ?? map({});

  showWorkbench: WritableAtom<boolean> = import.meta.hot?.data.showWorkbench ?? atom(false);
  currentView: WritableAtom<WorkbenchViewType> = import.meta.hot?.data.currentView ?? atom('code');
  unsavedFiles: WritableAtom<Set<string>> = import.meta.hot?.data.unsavedFiles ?? atom(new Set<string>());

  /** Set to true when the AI emits <detect_db_need/> — components react to open the Database panel. */
  dbNeedDetected: WritableAtom<boolean> = import.meta.hot?.data.dbNeedDetected ?? atom(false);

  /** Test credentials emitted by the AI via <nova_test_credentials ... /> after implementing auth. */
  testCredentials: WritableAtom<{ email: string; password: string; name: string } | null> =
    import.meta.hot?.data.testCredentials ?? atom<{ email: string; password: string; name: string } | null>(null);

  /**
   * Incremented (via Date.now()) each time a user saves a file from the editor.
   * Preview.tsx watches this to force-reload the iframe after user edits, since
   * Vite HMR WebSocket does not traverse the preview proxy.
   */
  lastFileSavedAt: WritableAtom<number> = import.meta.hot?.data.lastFileSavedAt ?? atom(0);

  /**
   * Incremented (via Date.now()) when an AI artifact that contains file writes
   * closes. Preview.tsx watches this to force-reload the iframe after the LLM
   * finishes editing files (auto-fix, follow-up changes, etc.).
   */
  lastArtifactClosedAt: WritableAtom<number> = import.meta.hot?.data.lastArtifactClosedAt ?? atom(0);

  /**
   * Build lifecycle phase — gates when the live preview is revealed. Only the
   * 'ready' phase shows the real app; every other phase keeps a calm build cover
   * up so the user never sees a blank/half-built/erroring iframe.
   */
  buildPhase: WritableAtom<BuildPhase> = import.meta.hot?.data.buildPhase ?? atom<BuildPhase>('idle');

  /** Automated-check status; part of the 'ready' gate. */
  checksStatus: WritableAtom<ChecksStatus> = import.meta.hot?.data.checksStatus ?? atom<ChecksStatus>('idle');

  modifiedFiles = new Set<string>();
  artifactIdList: string[] = [];

  constructor() {
    if (import.meta.hot) {
      import.meta.hot.data.artifacts = this.artifacts;
      import.meta.hot.data.unsavedFiles = this.unsavedFiles;
      import.meta.hot.data.showWorkbench = this.showWorkbench;
      import.meta.hot.data.currentView = this.currentView;
      import.meta.hot.data.dbNeedDetected = this.dbNeedDetected;
      import.meta.hot.data.testCredentials = this.testCredentials;
      import.meta.hot.data.lastFileSavedAt = this.lastFileSavedAt;
      import.meta.hot.data.lastArtifactClosedAt = this.lastArtifactClosedAt;
      import.meta.hot.data.buildPhase = this.buildPhase;
      import.meta.hot.data.checksStatus = this.checksStatus;
    }

    /*
     * Re-evaluate the reveal gate whenever the preview set changes (a preview
     * becoming ready is the main trigger for flipping to the 'ready' phase).
     */
    this.#previewsStore.previews.subscribe(() => this.#recomputeBuildReady());

    /**
     * Forward runtime errors from the preview iframe into the auto-fix loop
     * so the LLM can repair broken code without manual user intervention.
     */
    this.#previewsStore.runtimeError.subscribe((errorText) => {
      if (!errorText) {
        return;
      }

      const now = Date.now();
      this.#previewsStore.runtimeError.set(undefined);

      const truncated = errorText.length > 2000 ? errorText.slice(0, 2000) + '\n…(truncated)' : errorText;
      const suspectFiles = extractSuspectFilePaths(errorText);
      const filesLine = suspectFiles.length
        ? `\n\nSuspect files (modify ONLY these unless the error clearly originates elsewhere):\n${suspectFiles
            .map((f) => `- ${f}`)
            .join('\n')}`
        : '';

      // Tailor the headline + diagnosis to the failure class so the LLM gets
      // targeted guidance for silent failures that throw no JS error.
      const isBlankRender = errorText.startsWith('[blank-render]');
      const isBrokenAsset = errorText.startsWith('[broken-asset]');
      const isContrast = errorText.startsWith('[contrast]');

      // Contrast is purely cosmetic — never drive an LLM rewrite from it.
      // It is surfaced as advisory only (the preview detector still logs it).
      if (isContrast) {
        return;
      }

      void this.#lastRuntimeFixAt; // retained for compatibility; gating now central

      // ── Database connectivity — self-heal FIRST, LLM only as a fallback ──────
      // A [db-connectivity] report means the running app can't reach its database.
      // Before spending an LLM turn, re-sync the connection (re-provision / re-write
      // env vars) and reload the preview once; most failures (a lost or incomplete
      // env sync) clear instantly. Only a genuine code bug (hardcoded / empty creds)
      // reaches the LLM. A short cooldown prevents a reload loop when the bug is real.
      const isDbConnectivity = errorText.startsWith('[db-connectivity]');

      // Whole-screen failures — a blank render or an uncaught runtime/build error —
      // mean the user is looking at a broken page. Put the calm building cover back
      // up so the fix runs in the background instead of on a visibly broken preview.
      // Partial failures (a broken asset, a data-only DB fault) keep the app shell
      // visible, so they don't trigger the cover.
      if (isBlankRender || (!isBrokenAsset && !isDbConnectivity)) {
        this.#holdRevealForRepair();
      }

      if (isDbConnectivity) {
        const projectId = currentProjectId.get();
        const recentlySelfHealed = now - this.#lastDbSelfHealAt < 60_000;

        const dispatchDbFix = () => {
          const message =
            'The app cannot reach its database — it is NOT fully connected. Apply the SMALLEST possible fix.\n\n' +
            'The database IS provisioned and its credentials ARE injected as environment variables ' +
            '(NovaArc: VITE_NOVADB_URL / VITE_NOVADB_KEY; Supabase: VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY). ' +
            'The bug is in the generated client code — it reads them incorrectly, hardcodes them, or leaves them empty.\n\n' +
            'STRICT RULES:\n' +
            '1. The database client MUST read credentials from `import.meta.env` (and `window.__NOVA_ENV__` for NovaArc) — NEVER hardcoded or empty strings.\n' +
            '2. For NovaArc, `src/lib/novadb.js` MUST resolve the base URL as: const BASE = (typeof window !== "undefined" && window.__NOVA_ENV__ && window.__NOVA_ENV__.VITE_NOVADB_URL) || import.meta.env.VITE_NOVADB_URL || "";\n' +
            '3. Wrap every database call so a failure renders a friendly state instead of crashing.\n' +
            '4. Touch ONLY the database client/config file(s). DO NOT regenerate the project, modify package.json, or re-run the dev server.\n' +
            '5. Respond with a single `<novaArcArtifact>` containing only the `<novaArcAction type="file">` actions for the file(s) you change. No shell actions. No explanation.' +
            filesLine +
            `\n\n### Database connectivity report\n\`\`\`\n${truncated}\n\`\`\``;

          this.#requestAutoFix(message, 100, `db-connectivity:${projectId ?? 'na'}`);
        };

        if (projectId?.startsWith('p_') && !recentlySelfHealed) {
          this.#lastDbSelfHealAt = now;
          void fetch(`/api/projects/${projectId}/db-verify`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
          })
            .then((res) => res.json().catch(() => null) as Promise<{ ok?: boolean; reconnected?: boolean } | null>)
            .then((payload) => {
              if (payload?.ok && payload.reconnected) {
                // Credentials re-synced — reload the preview to reconnect. No LLM turn.
                this.lastArtifactClosedAt.set(Date.now());
                return;
              }
              dispatchDbFix();
            })
            .catch(dispatchDbFix);
        } else {
          // Self-heal already ran recently (the bug is real) or there's no project
          // context — hand the fix to the LLM.
          dispatchDbFix();
        }

        return;
      }

      if (isBlankRender || isBrokenAsset) {
        const projectId = currentProjectId.get();

        // Deterministic self-heal for a stale Vite module graph: with HMR off in
        // the container, a file written AFTER its importer was first compiled
        // leaves a cached "Failed to resolve import" that blanks the page. A dev
        // server restart re-reads every file from disk and clears it — no LLM turn.
        // Gated to once per build so it can't loop; falls through to the LLM if the
        // blank persists after the restart.
        if (isBlankRender && !this.#blankRestartDone) {
          this.#blankRestartDone = true;
          this.restartDevServer();
          this.lastArtifactClosedAt.set(Date.now());
          return;
        }

        if (projectId?.startsWith('p_')) {
          void fetch(`/api/projects/${projectId}/repair`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              errors: [
                {
                  type: isBlankRender ? 'blank_screen' : isBrokenAsset ? 'broken_asset' : 'contrast',
                  context: {},
                },
              ],
            }),
          })
            .then((res) => res.json().catch(() => null) as Promise<{ rebuilt?: boolean; needsRebuild?: boolean } | null>)
            .then((payload) => {
              if (payload?.rebuilt) {
                this.lastArtifactClosedAt.set(Date.now());
              } else if (!payload?.needsRebuild) {
                return;
              }

              const truncated = errorText.length > 2000 ? errorText.slice(0, 2000) + '\n…(truncated)' : errorText;
              const suspectFiles = extractSuspectFilePaths(errorText);
              const filesLine = suspectFiles.length
                ? `\n\nSuspect files (modify ONLY these unless the error clearly originates elsewhere):\n${suspectFiles
                    .map((f) => `- ${f}`)
                    .join('\n')}`
                : '';

              let headline: string;
              let diagnosis: string;
              let errorLabel: string;

              if (isBlankRender) {
                headline = 'The live preview rendered a BLANK page (no visible content, no JS error).';
                diagnosis =
                  'Likely causes: the root component threw during render, the entry file did not mount the app ' +
                  '(missing ReactDOM.createRoot(...).render / createApp().mount), a default export is missing, or a ' +
                  'top-level import path is wrong. Inspect the entry file and the root App component first.';
                errorLabel = 'Blank render report';
              } else if (isBrokenAsset) {
                headline = 'The live preview references a BROKEN asset (resource failed to load / 404).';
                diagnosis =
                  'Replace the broken URL with a valid asset URL from the project visual manifest (served under /asset/...), ' +
                  'or remove the reference. Never invent external image/video URLs.';
                errorLabel = 'Broken asset report';
              } else {
                headline = 'The live preview has UNREADABLE text (failing color contrast).';
                diagnosis =
                  'Body text must meet a 4.5:1 contrast ratio. Fix the offending text or background color.';
                errorLabel = 'Contrast report';
              }

              const message =
                `${headline} Apply the SMALLEST possible fix.\n\n` +
                (diagnosis ? `Diagnosis: ${diagnosis}\n\n` : '') +
                'STRICT RULES:\n' +
                '1. DO NOT regenerate the whole project. Touch only the file(s) directly responsible for the error.\n' +
                '2. DO NOT modify `package.json`, lockfiles, configs, or unrelated files unless the error is literally about them.\n' +
                '3. DO NOT re-run the dev server. The dev server is already running and will hot-reload your file edits.\n' +
                '4. Preserve all existing imports, exports, and unrelated logic in the edited file — re-emit the FULL file content but change as little as possible.\n' +
                '5. Respond with a single `<novaArcArtifact>` containing only the `<novaArcAction type="file">` actions for the file(s) you change. No shell actions. No explanation.' +
                filesLine +
                `\n\n### ${errorLabel}\n` +
                '```\n' +
                truncated +
                '\n```';

              this.#requestAutoFix(message, isBlankRender ? 80 : 80, `runtime:${errorLabel}:${truncated.slice(0, 80)}`);
            })
            .catch(() => {
              // Fall through to AI auto-fix below if repair endpoint is unavailable.
            });

          return;
        }
      }

      let headline: string;
      let diagnosis: string;
      let errorLabel: string;

      if (isBlankRender) {
        headline = 'The live preview rendered a BLANK page (no visible content, no JS error).';
        diagnosis =
          'Likely causes: the root component threw during render, the entry file did not mount the app ' +
          '(missing ReactDOM.createRoot(...).render / createApp().mount), a default export is missing, or a ' +
          'top-level import path is wrong. Inspect the entry file and the root App component first.';
        errorLabel = 'Blank render report';
      } else if (isBrokenAsset) {
        headline = 'The live preview references a BROKEN asset (resource failed to load / 404).';
        diagnosis =
          'Replace the broken URL with a valid asset URL from the project visual manifest (served under /asset/...), ' +
          'or remove the reference. Never invent external image/video URLs.';
        errorLabel = 'Broken asset report';
      } else if (isContrast) {
        headline = 'The live preview has UNREADABLE text (failing color contrast).';
        diagnosis =
          'Body text must meet a 4.5:1 contrast ratio. Fix the offending text or background color: use dark text ' +
          '(#111111) on light backgrounds and light text (#fafafa) on dark backgrounds. If text sits over an image, ' +
          'add a dark scrim overlay (e.g. a ::before with rgba(0,0,0,.5)) and use light text. Change ONLY the ' +
          'color/background of the affected element(s).';
        errorLabel = 'Contrast report';
      } else {
        headline = 'The live preview is failing with a runtime/build error.';
        diagnosis = '';
        errorLabel = 'Preview runtime error';
      }

      const message =
        `${headline} Apply the SMALLEST possible fix.\n\n` +
        (diagnosis ? `Diagnosis: ${diagnosis}\n\n` : '') +
        'STRICT RULES:\n' +
        '1. DO NOT regenerate the whole project. Touch only the file(s) directly responsible for the error.\n' +
        '2. DO NOT modify `package.json`, lockfiles, configs, or unrelated files unless the error is literally about them.\n' +
        '3. DO NOT re-run the dev server. The dev server is already running and will hot-reload your file edits.\n' +
        '4. Preserve all existing imports, exports, and unrelated logic in the edited file — re-emit the FULL file content but change as little as possible.\n' +
        '5. Respond with a single `<novaArcArtifact>` containing only the `<novaArcAction type="file">` actions for the file(s) you change. No shell actions. No explanation.' +
        filesLine +
        `\n\n### ${errorLabel}\n\`\`\`\n` +
        truncated +
        '\n```';

      const severity = isBlankRender ? 80 : isBrokenAsset ? 80 : 100;
      this.#requestAutoFix(message, severity, `runtime:${errorLabel}:${truncated.slice(0, 80)}`);
    });

    this.#previewsStore.health.subscribe((health) => {
      if (!health.timedOut) {
        return;
      }

      const now = Date.now();

      if (now - this.#lastPreviewTimeoutRecoveryAt < 60_000) {
        this.#previewsStore.health.set({ ...health, timedOut: false });
        return;
      }

      this.#lastPreviewTimeoutRecoveryAt = now;

      this.#previewsStore.health.set({ ...health, timedOut: false });

      // The dev server died after the app was revealed — restore the calm cover
      // while it restarts so the user isn't left on a dead/broken preview.
      this.#holdRevealForRepair();
      this.restartDevServer();
    });
  }

  #checksSafetyTimer: ReturnType<typeof setTimeout> | undefined;

  /** True once at least one preview reports it is serving content. */
  get previewReady(): boolean {
    return this.#previewsStore.previews.get().some((p) => p.ready);
  }

  /**
   * A live build began streaming — hide any stale preview and reset the gate so
   * the finished app is only revealed again once it re-passes verification.
   */
  markBuildStarted(): void {
    this.checksStatus.set('idle');
    this.buildPhase.set('building');
    this.#repairHoldUntil = 0;
    this.#clearChecksSafetyTimer();

    // Don't sit on a stale/blank preview while a fresh build streams; show files.
    if (this.currentView.get() === 'preview') {
      this.currentView.set('code');
    }
  }

  /**
   * The model finished streaming files — enter the verify phase (dev server +
   * automated checks). Reveal happens later, from #recomputeBuildReady().
   */
  markGenerationFinished(): void {
    if (this.buildPhase.get() === 'building') {
      this.buildPhase.set('verifying');
    }

    this.#recomputeBuildReady();

    /**
     * Post-build visual review: after files are flushed and assets have settled,
     * scan the result for broken/external/off-theme images and route any findings
     * into the auto-fix loop (delayed so it never races the file flush or reveal).
     */
    setTimeout(() => this.runVisualReview(), 4000);
  }

  /**
   * Used on reload/replay (no live stream): skip 'building' and let the gate
   * flip straight to 'ready' once the restored preview is serving.
   */
  markVerifying(): void {
    const phase = this.buildPhase.get();

    if (phase === 'idle' || phase === 'building') {
      this.buildPhase.set('verifying');
    }

    this.#recomputeBuildReady();
  }

  /**
   * The single reveal gate: flip to 'ready' only when the preview is actually
   * serving, healthy (no startup timeout), free of runtime errors, and the
   * automated checks are not pending/failing. Never reveals mid-stream.
   */
  #recomputeBuildReady(): void {
    if (this.buildPhase.get() === 'building') {
      return;
    }

    // A whole-screen error surfaced after reveal — hold the preview behind the
    // calm cover while the background fix runs, so the user never sees the
    // broken/blank page again mid-repair. Bounded so the UI can't be trapped.
    if (this.#repairHoldUntil && Date.now() < this.#repairHoldUntil) {
      return;
    }

    const healthy = !this.#previewsStore.health.get().timedOut;
    const noRuntimeError = !this.#previewsStore.runtimeError.get();
    const checks = this.checksStatus.get();
    const checksOk = checks === 'passed' || checks === 'idle';

    if (this.previewReady && healthy && noRuntimeError && checksOk) {
      this.buildPhase.set('ready');
      this.#clearChecksSafetyTimer();
    }
  }

  /**
   * A whole-screen failure (blank render or an uncaught runtime/build error) was
   * detected AFTER the preview was already revealed. Restore the calm building
   * cover and hold the reveal briefly so the background auto-fix can run without
   * the user staring at a broken page. The hold is bounded (and cleared the
   * moment a real fix stream starts) so the preview can never be trapped.
   */
  #repairHoldUntil = 0;

  #holdRevealForRepair(): void {
    this.#repairHoldUntil = Date.now() + 30_000;

    if (this.buildPhase.get() === 'ready') {
      this.buildPhase.set('verifying');
    }
  }

  #clearChecksSafetyTimer(): void {
    if (this.#checksSafetyTimer) {
      clearTimeout(this.#checksSafetyTimer);
      this.#checksSafetyTimer = undefined;
    }
  }

  /**
   * Never let a slow/hung typecheck block the reveal forever — checks are a
   * correctness signal, not a hard blocker. After a grace period a still-running
   * check is treated as advisory (passed) so the finished app is shown.
   */
  #startChecksSafetyTimer(): void {
    this.#clearChecksSafetyTimer();
    this.#checksSafetyTimer = setTimeout(() => {
      if (this.checksStatus.get() === 'running') {
        this.checksStatus.set('passed');
        this.#recomputeBuildReady();
      }
    }, 45_000);
  }

  #lastRuntimeFixAt = 0;
  #lastBuildFixAt = 0;
  #lastPreviewTimeoutRecoveryAt = 0;
  #lastDbSelfHealAt = 0;
  #buildOutputBuffer = '';

  #onBuildOutput(raw: string): void {
    // strip ANSI escape codes so pattern matching works on plain text
    const clean = raw.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '').replace(/\x1b\][^\x07]*\x07/g, '');

    this.#buildOutputBuffer = (this.#buildOutputBuffer + clean).slice(-6000);

    // ── Dev server port detection ──────────────────────────────────────────
    // Vite prints "Local:   http://localhost:5173/" when it starts.
    // If it's NOT on port 3000 (which the system prompt requires but the AI
    // sometimes ignores), switch the preview store to the actual port so the
    // preview can still load.
    const portMatch = clean.match(/(?:Local|Network|➜)\s*:?\s+https?:\/\/(?:localhost|0\.0\.0\.0|127\.0\.0\.1):(\d+)/i);

    if (portMatch) {
      const detectedPort = parseInt(portMatch[1], 10);

      if (!isNaN(detectedPort)) {
        this.#previewsStore.switchPort(detectedPort);
      }
    }

    const BUILD_ERROR_PATTERNS = [
      /\[plugin:vite:/,
      /error TS\d+:/,
      /\[vite\]\s+error/i,
      /Transform failed/,
      /Build failed/,
      // npm install / module resolution errors
      /\bnpm ERR!/i,
      /\bERESOLVE\b/,
      /\bModule not found\b/i,
      /\bCannot find module\b/i,
      /\bERR_MODULE_NOT_FOUND\b/,
      /\bfailed to resolve\b/i,
      /\bERR_REQUIRE_ESM\b/,
      /\bPeer dependencies could not be resolved\b/i,
    ];

    const isBuildError = BUILD_ERROR_PATTERNS.some((re) => re.test(clean));

    if (!isBuildError) {
      return;
    }

    void this.#lastBuildFixAt; // gating now handled by the central coordinator

    // grab the relevant lines around the error for context
    const lines = this.#buildOutputBuffer.split('\n');
    const errorLineIdx = lines.findIndex((l) => BUILD_ERROR_PATTERNS.some((re) => re.test(l)));
    const start = Math.max(0, errorLineIdx - 2);
    const snippet = lines
      .slice(start, start + 20)
      .join('\n')
      .trim();
    const truncated = snippet.length > 2000 ? snippet.slice(0, 2000) + '\n\u2026(truncated)' : snippet;

    this.#buildOutputBuffer = '';

    // Determine if this looks like a dependency/install error vs a code error
    const isInstallError = /\bnpm ERR!|\bERESOLVE\b|\bPeer dep/i.test(truncated);

    const suspectFiles = extractSuspectFilePaths(truncated);
    const filesLine = suspectFiles.length
      ? `\n\nSuspect files (modify ONLY these unless the error clearly originates elsewhere):\n${suspectFiles
          .map((f) => `- ${f}`)
          .join('\n')}`
      : '';

    const installNote = isInstallError
      ? '2. This appears to be a DEPENDENCY error — you MAY update `package.json` to fix the version or add/remove a package.\n'
      : '2. DO NOT modify `package.json`, lockfiles, configs, or unrelated files unless the error is literally about them.\n';

    const message =
      'The live preview is failing with a build or install error. Apply the SMALLEST possible fix.\n\n' +
      'STRICT RULES:\n' +
      '1. DO NOT regenerate the whole project. Touch only the file(s) directly responsible for the error.\n' +
      installNote +
      '3. DO NOT re-run the dev server. The dev server is already running and will hot-reload your file edits.\n' +
      '4. Preserve all existing imports, exports, and unrelated logic in the edited file \u2014 re-emit the FULL file content but change as little as possible.\n' +
      '5. Respond with a single `<novaArcArtifact>` containing only the `<novaArcAction type="file">` actions for the file(s) you change. No shell actions. No explanation.' +
      filesLine +
      '\n\n### Build / install error\n```\n' +
      truncated +
      '\n```';

    // Build/install failures are real, high-severity blockers.
    this.#requestAutoFix(message, 100, `build:${truncated.slice(0, 120)}`);
    this.#buildOutputBuffer = '';
  }

  get previews() {
    return this.#previewsStore.previews;
  }

  get previewIssue() {
    return this.#previewsStore.issue;
  }

  get files() {
    return this.#filesStore.files;
  }

  get currentDocument(): ReadableAtom<EditorDocument | undefined> {
    return this.#editorStore.currentDocument;
  }

  get selectedFile(): ReadableAtom<string | undefined> {
    return this.#editorStore.selectedFile;
  }

  get firstArtifact(): ArtifactState | undefined {
    return this.#getArtifact(this.artifactIdList[0]);
  }

  get filesCount(): number {
    return this.#filesStore.filesCount;
  }

  get showTerminal() {
    return this.#terminalStore.showTerminal;
  }

  toggleTerminal(value?: boolean) {
    this.#terminalStore.toggleTerminal(value);
  }

  /**
   * Set the active project ID. Propagates to all sub-stores that need it.
   * Call this when a new project/chat is loaded.
   */
  setProjectId(projectId: string) {
    currentProjectId.set(projectId);
    this.#filesStore.setProjectId(projectId);
    this.#terminalStore.setProjectId(projectId);
    this.#previewsStore.startPolling(projectId);
  }

  attachTerminal(terminal: ITerminal) {
    this.#terminalStore.attachTerminal(terminal);
  }

  onTerminalResize(cols: number, rows: number) {
    this.#terminalStore.onTerminalResize(cols, rows);
  }

  setDocuments(files: FileMap) {
    this.#editorStore.setDocuments(files);

    if (this.#filesStore.filesCount > 0 && this.currentDocument.get() === undefined) {
      // we find the first file and select it
      for (const [filePath, dirent] of Object.entries(files)) {
        if (dirent?.type === 'file') {
          this.setSelectedFile(filePath);
          break;
        }
      }
    }
  }

  setShowWorkbench(show: boolean) {
    this.showWorkbench.set(show);
  }

  setCurrentDocumentContent(newContent: string) {
    const filePath = this.currentDocument.get()?.filePath;

    if (!filePath) {
      return;
    }

    const originalContent = this.#filesStore.getFile(filePath)?.content;
    const unsavedChanges = originalContent !== undefined && originalContent !== newContent;

    this.#editorStore.updateFile(filePath, newContent);

    const currentDocument = this.currentDocument.get();

    if (currentDocument) {
      const previousUnsavedFiles = this.unsavedFiles.get();

      if (unsavedChanges && previousUnsavedFiles.has(currentDocument.filePath)) {
        return;
      }

      const newUnsavedFiles = new Set(previousUnsavedFiles);

      if (unsavedChanges) {
        newUnsavedFiles.add(currentDocument.filePath);
      } else {
        newUnsavedFiles.delete(currentDocument.filePath);
      }

      this.unsavedFiles.set(newUnsavedFiles);
    }
  }

  setCurrentDocumentScrollPosition(position: ScrollPosition) {
    const editorDocument = this.currentDocument.get();

    if (!editorDocument) {
      return;
    }

    const { filePath } = editorDocument;

    this.#editorStore.updateScrollPosition(filePath, position);
  }

  setSelectedFile(filePath: string | undefined) {
    this.#editorStore.setSelectedFile(filePath);
  }

  async saveFile(filePath: string) {
    const documents = this.#editorStore.documents.get();
    const document = documents[filePath];

    if (document === undefined) {
      return;
    }

    await this.#filesStore.saveFile(filePath, document.value);

    const newUnsavedFiles = new Set(this.unsavedFiles.get());
    newUnsavedFiles.delete(filePath);
    this.unsavedFiles.set(newUnsavedFiles);

    // Signal the preview to reload — Vite HMR WebSocket doesn't cross the proxy
    this.lastFileSavedAt.set(Date.now());

    // Notify the standalone preview URL that files have changed so its
    // polling script can trigger an auto-reload for external viewers.
    const pid = currentProjectId.get();

    if (pid) {
      _scheduleMtimeUpdate(pid);

      // Persist user-edited files to R2 so they survive container restarts.
      _scheduleFilesR2Save(pid, () => {
        const rawFiles = this.files.get();
        const out: Record<string, string> = {};
        for (const [p, dirent] of Object.entries(rawFiles)) {
          if (!dirent || dirent.type !== 'file') continue;
          if (p.includes('/node_modules/') || p.includes('/.git/')) continue;
          out[p] = dirent.content;
        }
        return out;
      });
    }

    // Re-run build/type checks so errors surface immediately after a user edit
    this.#queueChecksForSave();
  }

  async saveCurrentDocument() {
    const currentDocument = this.currentDocument.get();

    if (currentDocument === undefined) {
      return;
    }

    await this.saveFile(currentDocument.filePath);
  }

  resetCurrentDocument() {
    const currentDocument = this.currentDocument.get();

    if (currentDocument === undefined) {
      return;
    }

    const { filePath } = currentDocument;
    const file = this.#filesStore.getFile(filePath);

    if (!file) {
      return;
    }

    this.setCurrentDocumentContent(file.content);
  }

  async saveAllFiles() {
    for (const filePath of this.unsavedFiles.get()) {
      await this.saveFile(filePath);
    }
  }

  getFileModifcations() {
    return this.#filesStore.getFileModifications();
  }

  resetAllFileModifications() {
    this.#filesStore.resetFileModifications();
  }

  abortAllActions() {
    // TODO: what do we wanna do and how do we wanna recover from this?
  }

  addArtifact({ messageId, title, id }: ArtifactCallbackData) {
    const artifact = this.#getArtifact(messageId);

    if (artifact) {
      return;
    }

    if (!this.artifactIdList.includes(messageId)) {
      this.artifactIdList.push(messageId);
    }

    this.artifacts.setKey(messageId, {
      id,
      title,
      closed: false,
      checksQueued: false,
      runner: (() => {
        const projectId = currentProjectId.get() ?? 'default';
        const runner = new ActionRunner(projectId);
        runner.onOutput = (chunk) => this.#onBuildOutput(chunk);

        return runner;
      })(),
    });
  }

  updateArtifact({ messageId }: ArtifactCallbackData, state: Partial<ArtifactUpdateState>) {
    const artifact = this.#getArtifact(messageId);

    if (!artifact) {
      return;
    }

    this.artifacts.setKey(messageId, { ...artifact, ...state });

    // When the artifact closes, check if it contained file writes. If so,
    // signal the preview to reload — Vite HMR WebSocket doesn't cross the
    // preview proxy so file changes from the LLM never hot-reload on their own.
    if (state.closed) {
      const actions = artifact.runner.actions.get();
      const hasFileWrites = Object.values(actions).some((a) => a.type === 'file');

      if (hasFileWrites) {
        this.lastArtifactClosedAt.set(Date.now());
      }
    }
  }

  async addAction(data: ActionCallbackData) {
    const { messageId } = data;

    const artifact = this.#getArtifact(messageId);

    if (!artifact) {
      unreachable('Artifact not found');
    }

    artifact.runner.addAction(data);
  }

  async runAction(data: ActionCallbackData) {
    const { messageId } = data;

    const artifact = this.#getArtifact(messageId);

    if (!artifact) {
      unreachable('Artifact not found');
    }

    // Immediately reflect file writes in the in-memory store so the file tree
    // updates without waiting for any polling to propagate.
    if (data.action.type === 'file') {
      const absolutePath = `${CONTAINER_PROJECT_DIR}/${data.action.filePath}`;
      this.#filesStore.notifyFileWritten(absolutePath, data.action.content);
    }

    artifact.runner.runAction(data);
  }

  /**
   * Stores an auto-fix request message when automated checks fail. The chat layer
   * subscribes to this atom and forwards the text as a user message so the LLM
   * can self-correct without manual intervention.
   */
  autoFixRequest: WritableAtom<string | undefined> = atom<string | undefined>(undefined);

  /**
   * Bumped (to Date.now()) when an AI turn's artifact closes — i.e. all of the
   * turn's file changes have landed. The persistence layer (useChatHistory)
   * subscribes and performs an IMMEDIATE forced save to R2/D1, bypassing the
   * normal debounce. Without this, a reload within the debounce window right
   * after an edit could lose the just-made changes.
   */
  flushSaveRequest: WritableAtom<number> = atom<number>(0);

  /** Call when a turn finishes writing files, to force an immediate persist. */
  requestFlushSave() {
    this.flushSaveRequest.set(Date.now());
  }

  /**
   * ── Central auto-fix coordinator ─────────────────────────────────────────
   * ALL auto-fix triggers (build output, runtime errors, automated checks,
   * dev-server watchdog) MUST route through #requestAutoFix instead of writing
   * this.autoFixRequest directly. This prevents the previous behaviour where
   * independent triggers each had their own cooldown and stomped one another,
   * producing runaway loops on cosmetic/transient issues.
   *
   * Severity ranking (higher wins when two fixes race within the global
   * cooldown window):
   *   build/runtime crash = 100, automated check = 60,
   *   watchdog = 40, blank-render = 30, broken-asset = 20, contrast = 0 (never).
   */
  #autoFixInFlight = false;
  #lastAutoFixAt = 0;
  #autoFixCount = 0;
  #lastAutoFixSignature = '';

  /** One post-build visual review per genuine user build (reset on new user message). */
  #visualReviewDone = false;
  /** One deterministic dev-server restart per build to clear a stale Vite module graph. */
  #blankRestartDone = false;

  /** Global cap shared across every trigger for one build session. */
  static readonly AUTO_FIX_SESSION_CAP = 15;
  /** Minimum gap between any two auto-fix dispatches, regardless of source. */
  static readonly AUTO_FIX_GLOBAL_COOLDOWN_MS = 12_000;

  /** Reset the global auto-fix budget — called when the user sends a new message. */
  resetAutoFixBudget(): void {
    this.#autoFixCount = 0;
    this.#lastAutoFixSignature = '';
    this.#autoFixInFlight = false;
    this.#visualReviewDone = false;
    this.#blankRestartDone = false;
  }

  /** Mark the in-flight fix as resolved (chat layer calls this after dispatch settles). */
  clearAutoFixInFlight(): void {
    this.#autoFixInFlight = false;
  }

  /**
   * ── Post-build visual review ─────────────────────────────────────────────
   * After a genuine build finishes, scan the generated code for images that are
   * external, broken, or off-theme for their slot (the pass a human does by
   * eye), then route any findings into the SAME gated auto-fix loop as every
   * other fix. Runs at most once per user build (reset in resetAutoFixBudget)
   * and never during an auto-fix turn, so it can't loop.
   */
  runVisualReview(): void {
    if (this.#visualReviewDone) {
      return;
    }

    const projectId = currentProjectId.get();

    if (!projectId || !projectId.startsWith('p_')) {
      return;
    }

    this.#visualReviewDone = true;

    const imageRefs = this.#extractImageRefs();

    if (imageRefs.length === 0) {
      return;
    }

    void fetch(`/api/projects/${projectId}/visual-review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ imageRefs }),
    })
      .then((res) => (res.ok ? (res.json() as Promise<{ fixMessage?: string | null }>) : null))
      .then((payload) => {
        const fixMessage = payload?.fixMessage;

        if (fixMessage) {
          this.#requestAutoFix(fixMessage, 50, 'visual-review');
        }
      })
      .catch(() => {
        // non-fatal: a failed review must never break the build flow
      });
  }

  /**
   * Pull every image reference (with its intended-subject context) out of the
   * generated text files, so the server review can judge each against the asset
   * manifest. Heuristic + bounded; skips binaries and build output.
   */
  #extractImageRefs(): Array<{ src: string; alt?: string; context?: string; filePath?: string }> {
    const refs: Array<{ src: string; alt?: string; context?: string; filePath?: string }> = [];
    const files = this.#filesStore.files.get();
    const MAX = 40;

    const stripTags = (s: string) =>
      s
        .replace(/<[^>]*>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

    for (const [path, dirent] of Object.entries(files)) {
      if (refs.length >= MAX) {
        break;
      }

      if (!dirent || dirent.type !== 'file' || dirent.isBinary) {
        continue;
      }

      if (!/\.(jsx?|tsx?|html?|css|vue|svelte)$/i.test(path) || /(^|\/)(node_modules|dist|build)\//.test(path)) {
        continue;
      }

      const content = dirent.content;

      /**
       * <img> tags: capture src (quoted or JSX-braced literal) + alt + a bit of
       * preceding text (a nearby heading/label reveals the intended subject)
       */
      const imgTag = /<img\b[^>]*>/gi;
      let m: RegExpExecArray | null;

      while ((m = imgTag.exec(content)) !== null && refs.length < MAX) {
        const tag = m[0];
        const srcMatch = tag.match(/\bsrc\s*=\s*(?:["']([^"']+)["']|\{\s*["']([^"']+)["']\s*\})/i);
        const src = srcMatch?.[1] || srcMatch?.[2];

        if (!src) {
          continue;
        }

        const alt = tag.match(/\balt\s*=\s*(?:["']([^"']*)["']|\{\s*["']([^"']*)["']\s*\})/i);
        const before = stripTags(content.slice(Math.max(0, m.index - 160), m.index)).slice(-120);
        refs.push({ src, alt: alt?.[1] || alt?.[2] || undefined, context: before || undefined, filePath: path });
      }

      // background-image / poster references
      const urlRe = /(?:background(?:-image)?\s*:\s*[^;{}]*url\(|poster\s*=\s*)['"(]?([^'")]+)['")]?/gi;

      while ((m = urlRe.exec(content)) !== null && refs.length < MAX) {
        const src = m[1]?.trim();

        if (src && !/^data:/i.test(src)) {
          refs.push({ src, filePath: path });
        }
      }
    }

    return refs;
  }

  /**
   * Single gate that decides whether an auto-fix message is dispatched.
   * Returns true if accepted. `severity` higher = more important.
   */
  #requestAutoFix(message: string, severity: number, signature?: string): boolean {
    const now = Date.now();

    // contrast / purely-cosmetic signals never drive an LLM rewrite.
    if (severity <= 0) {
      return false;
    }

    // ── Suppress while the LLM is still streaming an artifact ─────────────────
    // During generation the dev server can start before every file has landed,
    // so a half-written project produces TRANSIENT failures (e.g. Vite "failed
    // to resolve ./components/X.jsx", a momentarily-empty mount point → blank
    // render). These are NOT real bugs — they clear as soon as the remaining
    // files are written. Firing an auto-fix here causes a needless rewrite and
    // wastes a turn. Only blank-render/asset/contrast-class signals (severity
    // < 100) are suppressed; a hard build/runtime crash (100) still passes so a
    // genuinely fatal error during generation is not masked.
    if (severity < 100) {
      const generating = Object.values(this.artifacts.get()).some((a) => !a.closed);
      if (generating) {
        return false;
      }
    }

    // Hard session cap protects against runaway token usage.
    if (this.#autoFixCount >= WorkbenchStore.AUTO_FIX_SESSION_CAP) {
      return false;
    }

    // One fix at a time; a higher-severity signal may pre-empt a low one.
    if (this.#autoFixInFlight && severity < 100) {
      return false;
    }

    // Global cooldown — but a high-severity crash bypasses a stale cooldown.
    if (now - this.#lastAutoFixAt < WorkbenchStore.AUTO_FIX_GLOBAL_COOLDOWN_MS && severity < 100) {
      return false;
    }

    // De-dupe identical errors so we don't loop on a fix that didn't help.
    const sig = signature ?? message.slice(0, 200);
    if (sig === this.#lastAutoFixSignature && now - this.#lastAutoFixAt < 20_000) {
      return false;
    }

    this.#autoFixInFlight = true;
    this.#lastAutoFixAt = now;
    this.#autoFixCount += 1;
    this.#lastAutoFixSignature = sig;
    this.autoFixRequest.set(AUTOFIX_USER_MESSAGE_PREFIX + message);

    return true;
  }

  /**
   * Forward a runtime error captured by the preview iframe to the auto-fix loop.
   * Called from Preview.tsx via the postMessage bridge.
   */
  reportRuntimeError(message: string) {
    this.#previewsStore.reportRuntimeError(message);
  }

  /**
   * Re-trigger the dev server startup sequence. Resets the guard flag so
   * ensureDevServerRunning() is not a no-op even if it ran before.
   * Call this after operations that may kill the running dev server
   * (e.g. `npm run build` during publish).
   */
  restartDevServer(): void {
    this.#autoStartTriggered = false;
    // Clear stale per-project dedup/audio-gate flags so the install + dev-server
    // start is genuinely re-attempted (a prior half-failed start could have left
    // flags set that would otherwise skip the restart).
    const pid = currentProjectId.get();
    if (pid) {
      resetProjectRuntimeState(pid);
    }
    void this.ensureDevServerRunning();
  }

  queueAutomatedChecks(messageId: string) {
    const artifact = this.#getArtifact(messageId);

    if (!artifact || artifact.checksQueued || !this.#hasPackageJson()) {
      return;
    }

    this.artifacts.setKey(messageId, { ...artifact, checksQueued: true });

    // Gate the preview reveal on these checks completing.
    this.checksStatus.set('running');
    this.#startChecksSafetyTimer();

    // typecheck = real correctness signal (kept, but advisory-gated downstream).
    // lint = cosmetic → removed (never blocks).
    // build = removed here: running `npm run build` while the dev server is
    // running competes for the container and the dev server already compiles
    // the code, which is the authoritative preview-correctness signal.
    const checks: Array<{ checkName: CheckName; command: string }> = [
      { checkName: 'typecheck', command: 'npm run --if-present typecheck' },
    ];

    const actionIds: string[] = [];

    checks.forEach(({ checkName, command }, index) => {
      const actionId = `__auto-check-${checkName}-${Date.now()}-${index}`;
      actionIds.push(actionId);

      const data: ActionCallbackData = {
        artifactId: artifact.id,
        messageId,
        actionId,
        action: {
          type: 'check',
          checkName,
          command,
          content: command,
        },
      };

      artifact.runner.addAction(data);
      artifact.runner.runAction(data);
    });

    this.#watchCheckResults(artifact.runner, actionIds);
  }

  /**
   * Debounce handle for save-triggered checks so rapid successive saves
   * collapse into a single check run.
   */
  #saveCheckTimer: ReturnType<typeof setTimeout> | undefined;

  /**
   * Queue build/type checks after a user file save. Unlike queueAutomatedChecks
   * this bypasses the `checksQueued` guard so it runs on every save.
   * Uses a 1.5 s debounce so rapid saves only trigger one check run.
   */
  #queueChecksForSave() {
    if (this.#saveCheckTimer) {
      clearTimeout(this.#saveCheckTimer);
    }

    this.#saveCheckTimer = setTimeout(() => {
      this.#saveCheckTimer = undefined;

      if (!this.#hasPackageJson()) {
        return;
      }

      const artifact = this.firstArtifact;

      if (!artifact) {
        return;
      }

      const baseId = `__save-check-${Date.now()}`;

      // After a manual save only run typecheck (real correctness). Lint is
      // cosmetic and build competes with the running dev server.
      const checks: Array<{ checkName: CheckName; command: string }> = [
        { checkName: 'typecheck', command: 'npm run --if-present typecheck' },
      ];

      const actionIds: string[] = [];

      checks.forEach(({ checkName, command }, index) => {
        const actionId = `${baseId}-${checkName}-${index}`;
        actionIds.push(actionId);

        const data: ActionCallbackData = {
          artifactId: artifact.id,
          messageId: artifact.id,
          actionId,
          action: { type: 'check', checkName, command, content: command },
        };

        artifact.runner.addAction(data);
        artifact.runner.runAction(data);
      });

      this.#watchCheckResults(artifact.runner, actionIds);
    }, 1500);
  }

  #watchCheckResults(runner: ActionRunner, actionIds: string[]) {
    const unsubscribe = runner.actions.subscribe((actions) => {
      const states = actionIds.map((id) => actions[id]);

      if (states.some((s) => !s || s.status === 'pending' || s.status === 'running')) {
        return;
      }

      unsubscribe();

      const allFailures = states
        .filter((s): s is typeof s & { status: 'failed'; error: string } => s?.status === 'failed')
        .map((s) => ({
          checkName: s.type === 'check' ? s.checkName : 'check',
          error: s.error,
        }));

      // Lint failures are advisory ONLY — cosmetic/style issues must never
      // trigger an LLM rewrite (that was a major source of preview churn).
      // Only typecheck/build failures represent real correctness problems.
      const failures = allFailures.filter((f) => f.checkName !== 'lint');

      /*
       * Feed the reveal gate: passing checks let the finished app show; failing
       * ones keep it hidden while the auto-fix below repairs the code.
       */
      this.#clearChecksSafetyTimer();
      this.checksStatus.set(failures.length === 0 ? 'passed' : 'failed');
      this.#recomputeBuildReady();

      if (failures.length === 0) {
        return;
      }

      const errorList = failures
        .map((f) => `### ${f.checkName} failed\n\`\`\`\n${f.error.slice(0, 2000)}\n\`\`\``)
        .join('\n\n');

      const allErrorText = failures.map((f) => f.error).join('\n');
      const suspectFiles = extractSuspectFilePaths(allErrorText);
      const filesLine = suspectFiles.length
        ? `\n\nSuspect files (modify ONLY these unless the error clearly originates elsewhere):\n${suspectFiles
            .map((f) => `- ${f}`)
            .join('\n')}`
        : '';

      const message =
        'Automated checks failed after your last change. Apply the SMALLEST possible fix.\n\n' +
        'STRICT RULES:\n' +
        '1. DO NOT regenerate the whole project. Touch only the file(s) directly responsible for the error.\n' +
        '2. DO NOT modify `package.json`, lockfiles, configs, or unrelated files unless the error is literally about them.\n' +
        '3. DO NOT re-run the dev server. It is already running and will hot-reload your file edits.\n' +
        '4. Preserve all existing imports, exports, and unrelated logic — re-emit the FULL file content but change as little as possible.\n' +
        '5. Respond with a single `<novaArcArtifact>` containing only the `<novaArcAction type="file">` actions for the file(s) you change. No shell actions. No explanation.' +
        filesLine +
        '\n\n' +
        errorList;

      const sig = `checks:${failures.map((f) => f.checkName).join(',')}:${allErrorText.slice(0, 80)}`;
      this.#requestAutoFix(message, 60, sig);
    });
  }

  #autoStartTriggered = false;
  #autoStartInFlight = false;

  /**
   * Auto-start the project's dev server if files are present and no preview is registered yet.
   * Safe to call repeatedly; only one start runs at a time, and the guard resets if no
   * preview becomes ready within 30 seconds.
   */
  async ensureDevServerRunning(): Promise<void> {
    if (this.#autoStartInFlight) {
      return;
    }

    if (this.previews.get().some((p) => p.ready)) {
      return;
    }

    const pkg = this.#readPackageJson();

    if (!pkg) {
      return;
    }

    const startCommand = this.#pickStartCommand(pkg);

    if (!startCommand) {
      return;
    }

    const artifact = this.firstArtifact;

    if (!artifact) {
      return;
    }

    if (this.#autoStartTriggered) {
      return;
    }

    this.#autoStartTriggered = true;
    this.#autoStartInFlight = true;

    /**
     * If no preview becomes ready within 30s, allow another start attempt.
     */
    window.setTimeout(() => {
      if (!this.previews.get().some((p) => p.ready)) {
        this.#autoStartTriggered = false;
      }
    }, 30000);

    const baseId = `__auto-start-${Date.now()}`;

    try {
      // ── Single self-healing boot command ─────────────────────────────────
      // The whole startup runs as ONE detached shell chain so the dev server can
      // NEVER start against a missing/partial install (the failure that leaves a
      // permanent "Starting dev server…" 503). The chain:
      //   1. Wait (≤60s) for package.json to land — file actions may still stream.
      //   2. Determine the start binary (vite/next/…) and check it actually EXISTS
      //      in node_modules/.bin. A partial/aborted prior install can leave the
      //      .bin dir present but the binary missing → we must reinstall, not trust
      //      the dir's existence.
      //   3. If the binary is missing: install (offline-fast, then network fallback).
      //   4. Re-verify the binary; if STILL missing, do a clean reinstall
      //      (rm -rf node_modules) as a last-resort self-heal.
      //   5. Only then exec the start command.
      const startBin = this.#startBinaryName(startCommand); // e.g. "vite", "next", "" if unknown
      const installFast = 'npm install --no-audit --no-fund --prefer-offline';
      const installNet = 'npm install --no-audit --no-fund';

      // Guard expression: the binary is considered ready when it exists in .bin.
      // When we can't infer a binary name, fall back to "node_modules/.bin exists".
      const haveBin = startBin
        ? `[ -x node_modules/.bin/${startBin} ]`
        : `[ -d node_modules/.bin ]`;

      const bootScript =
        `pkg_wait=0; until [ -f package.json ]; do sleep 1; pkg_wait=$((pkg_wait+1)); [ $pkg_wait -ge 60 ] && break; done; ` +
        `if ${haveBin}; then echo "deps present"; ` +
        `else echo "installing deps…"; ${installFast} || ${installNet}; fi; ` +
        // Self-heal: if the start binary is still missing after install, wipe and reinstall once.
        `if ! ${haveBin}; then echo "deps incomplete — clean reinstall"; rm -rf node_modules package-lock.json; ${installNet}; fi; ` +
        `${startCommand}`;

      const bootData: ActionCallbackData = {
        artifactId: artifact.id,
        messageId: artifact.id,
        actionId: `${baseId}-boot`,
        action: { type: 'shell', content: bootScript },
      };

      artifact.runner.addAction(bootData);
      // Detached (dev-server command at the tail) — returns immediately.
      artifact.runner.runAction(bootData).catch(() => undefined);

      // Watchdog: if no preview becomes ready within 90s after triggering the dev
      // server, fire auto-fix with whatever terminal output accumulated so far.
      // This catches silent failures (wrong start command, port conflict, missing
      // dependency not caught by the pattern matcher) that would otherwise leave
      // the user staring at a blank preview with no feedback.
      const watchdogMs = 90_000;
      window.setTimeout(() => {
        if (this.#previewsStore.previews.get().some((p) => p.ready)) {
          return; // preview came up — all good
        }

        // Don't fire while the model is still streaming the project — a server
        // that hasn't started yet during an in-progress generation is expected.
        // Once generation is done, a never-ready server is a HARD failure.
        const stillGenerating = Object.values(this.artifacts.get()).some((a) => !a.closed);
        if (stillGenerating) {
          // Re-arm: allow ensureDevServerRunning() to run the watchdog again.
          this.#autoStartTriggered = false;
          return;
        }

        const buffered = this.#buildOutputBuffer.trim();
        const context = buffered
          ? buffered.length > 2000
            ? buffered.slice(-2000) + '\n…(truncated)'
            : buffered
          : '(no terminal output captured)';

        const watchdogMsg =
          'The preview never became ready — the dev server failed to start or crashed at compile time. This is a FATAL build error: the user sees a permanent "Starting dev server…" / 503 screen. Find and fix the exact cause now.\n\n' +
          'MOST COMMON CAUSES (check the terminal output below first):\n' +
          '1. A stray markdown code fence (```css, ```js, ```tsx, ``` etc.) accidentally written INTO a source file (e.g. src/style.css, src/main.js). A literal fence line inside a real source file is a syntax/parse error that stops Vite from compiling. Open the offending file and DELETE any ``` fence lines so only valid code remains.\n' +
          '2. A real syntax error (unclosed bracket/brace/quote, bad import path) in a source file.\n' +
          '3. Missing dependency: add it to package.json.\n' +
          '4. Wrong start script in package.json. For a Remotion video/animation the "dev" script MUST be "vite" (serving an index.html + src/main.tsx that mount <App/> with the <Player>) — NEVER "remotion preview"/"remotion studio"/"remotion render" (those do not serve the preview port and fail with "sh: remotion: not found"). If you see "remotion: not found", change package.json "dev" to "vite", ensure devDependencies include vite + @vitejs/plugin-react, and add index.html + src/main.tsx if missing.\n\n' +
          'STRICT RULES:\n' +
          '- Identify the failing file from the terminal output, then rewrite ONLY that file with the fix. DO NOT regenerate the whole project.\n' +
          '- After your fix, the system automatically re-runs the dev server.\n\n' +
          '### Dev server terminal output at timeout\n```\n' +
          context +
          '\n```';

        // Allow a new ensureDevServerRunning() attempt after the fix is applied.
        this.#autoStartTriggered = false;
        // Severity 100: a server that never becomes ready is the ONLY signal for
        // this failure class (there is no iframe to poll for a Vite overlay
        // because the app never loaded). It must bypass the streaming-suppression,
        // in-flight, and cooldown gates so the fix is always dispatched.
        this.#requestAutoFix(watchdogMsg, 100, 'watchdog:dev-server');
      }, watchdogMs);
    } finally {
      this.#autoStartInFlight = false;
    }
  }

  #readPackageJson(): { scripts?: Record<string, string>; dependencies?: Record<string, string> } | undefined {
    const files = this.#filesStore.files.get();

    for (const [filePath, dirent] of Object.entries(files)) {
      if (dirent?.type === 'file' && /\/package\.json$/.test(filePath)) {
        try {
          return JSON.parse(dirent.content);
        } catch {
          return undefined;
        }
      }
    }

    return undefined;
  }

  #pickStartCommand(pkg: {
    scripts?: Record<string, string>;
    dependencies?: Record<string, string>;
  }): string | undefined {
    const scripts = pkg.scripts ?? {};

    if (scripts.dev) {
      return 'npm run dev';
    }

    if (scripts.start) {
      return 'npm run start';
    }

    if (scripts.web) {
      return 'npm run web';
    }

    return undefined;
  }

  /**
   * Infer the dev-server BINARY name (vite, next, …) from package.json scripts so
   * the boot script can verify it actually exists in node_modules/.bin before
   * starting. Returns '' when it can't be inferred (boot falls back to a generic
   * node_modules/.bin presence check).
   */
  #startBinaryName(startCommand: string): string {
    const pkg = this.#readPackageJson();
    const scripts = pkg?.scripts ?? {};

    // Map the chosen `npm run <name>` back to the underlying script text.
    const scriptName = startCommand.startsWith('npm run ')
      ? startCommand.slice('npm run '.length).trim()
      : undefined;
    const scriptText = (scriptName && scripts[scriptName]) || startCommand;

    // Known dev-server binaries we may scaffold. First match wins.
    const KNOWN = ['vite', 'next', 'remotion', 'astro', 'react-scripts', 'parcel', 'webpack', 'serve', 'vinxi'];
    for (const bin of KNOWN) {
      // word-boundary match so "vite" doesn't match "viteX"
      if (new RegExp(`(^|[\\s/&])${bin}([\\s]|$)`).test(scriptText)) {
        return bin;
      }
    }

    return '';
  }

  #getArtifact(id: string) {
    const artifacts = this.artifacts.get();
    return artifacts[id];
  }

  #hasPackageJson() {
    const files = this.#filesStore.files.get();

    return Object.entries(files).some(
      ([filePath, dirent]) => dirent?.type === 'file' && filePath.endsWith('/package.json'),
    );
  }
}

export const workbenchStore = new WorkbenchStore();

/**
 * Extract probable workspace-relative source file paths from an error stack
 * or message. Filters out vendor/node_modules paths so the LLM focuses on
 * project code.
 */
function extractSuspectFilePaths(errorText: string): string[] {
  const found = new Set<string>();
  const regex =
    /(?:file:\/\/)?(?:\/home\/project\/|\.\/|(?<=\s|\(|^))((?:src|app|components|pages|routes|lib|utils|hooks|styles)\/[\w./\-@]+\.(?:t|j)sx?|[\w\-.]+\.(?:t|j)sx?)/g;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(errorText)) !== null) {
    const candidate = match[1];

    if (!candidate) {
      continue;
    }

    if (candidate.includes('node_modules') || candidate.startsWith('vite/') || candidate.includes('/dist/')) {
      continue;
    }

    found.add(candidate.replace(/^\/+/, ''));

    if (found.size >= 5) {
      break;
    }
  }

  return Array.from(found);
}
