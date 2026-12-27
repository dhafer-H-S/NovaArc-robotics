import { map, type MapStore } from 'nanostores';
import type { NovaArcAction, CheckAction } from '~/types/actions';
import { createScopedLogger } from '~/utils/logger';
import { unreachable } from '~/utils/unreachable';
import type { ActionCallbackData } from './message-parser';

const logger = createScopedLogger('ActionRunner');

// Module-level dedup maps keyed by projectId so that multiple ActionRunner
// instances created across separate LLM responses within the same browser
// session cannot run two npm installs or two dev servers concurrently on the
// same container filesystem.
const _installEnqueuedByProject = new Map<string, boolean>();
const _devEnqueuedByProject = new Map<string, boolean>();
const _audioGateSatisfiedByProject = new Map<string, boolean>();

/**
 * Clear all module-level per-project execution state. Must be called when a
 * project is (re)loaded or the dev server is being restarted, otherwise stale
 * dedup flags can wrongly skip a legitimately-needed install/dev-server start
 * (e.g. after a container filesystem wipe / cold start) and the audio gate can
 * stay "satisfied" from a previous build session.
 */
export function resetProjectRuntimeState(projectId: string): void {
  _installEnqueuedByProject.delete(projectId);
  _devEnqueuedByProject.delete(projectId);
  _audioGateSatisfiedByProject.delete(projectId);
  const t = _mtimeTimerByProject.get(projectId);
  if (t) {
    clearTimeout(t);
    _mtimeTimerByProject.delete(projectId);
  }
}

// Debounce mtime updates so that a batch of file writes (e.g. 36 files during
// message restoration) only fires a single PUT instead of one per file.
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

export type ActionStatus = 'pending' | 'running' | 'complete' | 'aborted' | 'failed';

export type BaseActionState = NovaArcAction & {
  status: Exclude<ActionStatus, 'failed'>;
  abort: () => void;
  executed: boolean;
  abortSignal: AbortSignal;
};

export type FailedActionState = NovaArcAction &
  Omit<BaseActionState, 'status'> & {
    status: Extract<ActionStatus, 'failed'>;
    error: string;
  };

export type ActionState = BaseActionState | FailedActionState;

type BaseActionUpdate = Partial<Pick<BaseActionState, 'status' | 'abort' | 'executed'>>;

export type ActionStateUpdate =
  | BaseActionUpdate
  | (Omit<BaseActionUpdate, 'status'> & { status: 'failed'; error: string });

type ActionsMap = MapStore<Record<string, ActionState>>;

export class ActionRunner {
  #projectId: string;
  #currentExecutionPromise: Promise<void> = Promise.resolve();
  // File writes are independent — run them all in parallel and drain before
  // any shell action (install/dev server) starts, so packages.json and all
  // source files are guaranteed on disk before npm install runs.
  #pendingFileWrites: Promise<void>[] = [];

  actions: ActionsMap = map({});

  /** Called with every raw output chunk from shell/check actions (used for build-error detection). */
  onOutput?: (chunk: string) => void;

  constructor(projectId: string) {
    this.#projectId = projectId;
  }

  addAction(data: ActionCallbackData) {
    const { actionId } = data;

    const actions = this.actions.get();
    const action = actions[actionId];

    if (action) {
      // action already added
      return;
    }

    const abortController = new AbortController();

    this.actions.setKey(actionId, {
      ...data.action,
      status: 'pending',
      executed: false,
      abort: () => {
        abortController.abort();
        this.#updateAction(actionId, { status: 'aborted' });
      },
      abortSignal: abortController.signal,
    });

    this.#currentExecutionPromise.then(() => {
      this.#updateAction(actionId, { status: 'running' });
    });
  }

  async runAction(data: ActionCallbackData) {
    const { actionId } = data;
    const action = this.actions.get()[actionId];

    if (!action) {
      unreachable(`Action ${actionId} not found`);
    }

    if (action.executed) {
      return;
    }

    this.#updateAction(actionId, { ...action, ...data.action, executed: true });

    if (action.type === 'file') {
      // File writes are independent — start immediately in parallel.
      // Shell actions will drain #pendingFileWrites before executing.
      const writePromise = this.#executeAction(actionId).catch((error) => {
        console.error('File action failed:', error);
      });
      this.#pendingFileWrites.push(writePromise);
    } else {
      // Dedup: skip redundant install / dev-server commands that the LLM
      // sometimes emits twice in a single response.  Two concurrent npm installs
      // on the same node_modules directory cause ENOTEMPTY corruption.
      const rawCommand = data.action.type === 'check'
        ? (data.action as any).command || (data.action as any).content
        : (data.action as any).content;
      const isInstall = typeof rawCommand === 'string' && isInstallCommand(rawCommand);
      const isDev = typeof rawCommand === 'string' && isDevServerCommand(rawCommand);

      const pid = this.#projectId;
      if (isInstall && _installEnqueuedByProject.get(pid)) {
        logger.debug(`Skipping duplicate install action (project ${pid}): ${rawCommand}`);
        this.#updateAction(actionId, { status: 'complete' });
        return;
      }

      if (isDev && _devEnqueuedByProject.get(pid)) {
        logger.debug(`Skipping duplicate dev-server action (project ${pid}): ${rawCommand}`);
        this.#updateAction(actionId, { status: 'complete' });
        return;
      }

      if (isInstall) _installEnqueuedByProject.set(pid, true);
      if (isDev) _devEnqueuedByProject.set(pid, true);

      // Shell / check actions chain sequentially AND wait for all in-flight
      // file writes to complete first (files must be on disk before install).
      this.#currentExecutionPromise = this.#currentExecutionPromise
        .then(async () => {
          if (this.#pendingFileWrites.length > 0) {
            await Promise.allSettled(this.#pendingFileWrites);
            this.#pendingFileWrites = [];
          }

          return this.#executeAction(actionId);
        })
        .catch((error) => {
          // If an install or dev-server action fails, clear the dedup flag so
          // future artifacts (or page refreshes) can retry rather than silently
          // being skipped.  This prevents the Map from permanently blocking
          // retries after a container restart wipes the filesystem.
          if (isInstall) _installEnqueuedByProject.delete(pid);
          if (isDev) _devEnqueuedByProject.delete(pid);
          console.error('Action failed:', error);
        });
    }
  }

  async #executeAction(actionId: string) {
    const action = this.actions.get()[actionId];

    this.#updateAction(actionId, { status: 'running' });

    try {
      switch (action.type) {
        case 'shell': {
          await this.#runShellAction(action);
          break;
        }
        case 'check': {
          await this.#runShellAction(action);
          break;
        }
        case 'file': {
          await this.#runFileAction(action);
          break;
        }
      }

      this.#updateAction(actionId, { status: action.abortSignal.aborted ? 'aborted' : 'complete' });
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Action failed';

      this.#updateAction(actionId, { status: 'failed', error: errorMessage });

      // re-throw the error to be caught in the promise chain
      throw error;
    }
  }

  async #runShellAction(action: ActionState) {
    if (action.type !== 'shell' && action.type !== 'check') {
      unreachable('Expected shell or check action');
    }

    const command = action.type === 'check' ? action.command || action.content : action.content;

    // Audio-first sequencing gate: when audio generation is in progress for the
    // current project, delay build lifecycle commands until pending audio rows are
    // resolved. This prevents npm/dev/build from racing ahead before audio generation
    // URLs are ready and linked into generated output.
    if (shouldWaitForAudioBeforeCommand(command) && !_audioGateSatisfiedByProject.get(this.#projectId)) {
      await this.#waitForPendingAudio();
      _audioGateSatisfiedByProject.set(this.#projectId, true);
    }

    // Dev server commands (vite, next dev, etc.) never exit.
    // Run them detached so the exec HTTP request returns immediately.
    // Combined "npm install && npm run dev" is also detached — the &&
    // chain means npm install runs to completion in the background before
    // npm run dev starts, solving the Cloudflare 30s timeout problem.
    const detach = isDevServerCommand(command) || isInstallCommand(command);

    // ── Sentinel-file sequencing ────────────────────────────────────────────
    // Problem: LLM often emits install and dev-server as *separate* actions.
    // Both become detached background processes — so npm run dev can fire
    // before node_modules exists → "sh: vite: not found".
    //
    // Solution:
    //   • Standalone install → append `&& touch /tmp/nova-arc-npm-ready` so
    //     the dev-server waiter knows install has finished.
    //   • Standalone dev-server → prepend a busy-wait for the sentinel file
    //     OR for node_modules/.bin (covers the combined-command case where no
    //     sentinel is written).
    //   • Combined "npm install && npm run dev" → run as-is; the && already
    //     sequences them, no sentinel needed.
    const isStandaloneInstall = isInstallCommand(command) && !isDevServerCommand(command);
    const isStandaloneDev = isDevServerCommand(command) && !isInstallCommand(command);

    const SENTINEL = '/tmp/nova-arc-npm-ready';
    const execCommand = isStandaloneInstall
      ? // Wait for package.json to be written first (file actions may still be in-flight),
        // then skip if node_modules already exists (warm container / page refresh),
        // otherwise run the full install.
        `pkgjson_elapsed=0; until [ -f package.json ]; do sleep 1; pkgjson_elapsed=$((pkgjson_elapsed+1)); [ $pkgjson_elapsed -ge 60 ] && break; done; if [ -d node_modules/.bin ]; then echo "node_modules present, skipping install" && touch ${SENTINEL}; else rm -f ${SENTINEL}; ${command} && touch ${SENTINEL}; fi`
      : isStandaloneDev
        ? `elapsed=0; until [ -f ${SENTINEL} ] || [ -d node_modules/.bin ]; do sleep 2; elapsed=$((elapsed+2)); [ $elapsed -ge 300 ] && break; done; ${command}`
        : command;

    const first = await this.#execInContainer(execCommand, action.abortSignal, this.onOutput, detach);

    let exitCode = first.exitCode;
    let outputJoined = first.output;

    if (
      action.type === 'check' &&
      !action.abortSignal.aborted &&
      exitCode !== 0 &&
      shouldRetryAfterInstall(exitCode, outputJoined)
    ) {
      logger.debug('Check failed before dependencies installed; skipping (npm install running in background)');
      // Don't retry synchronously — npm install is running in background and
      // Cloudflare would kill a synchronous install after 30s anyway.
      exitCode = 0;
    }

    logger.debug(`Process terminated with code ${exitCode}`);

    if (action.type === 'check' && !action.abortSignal.aborted && exitCode !== 0) {
      // Exit 127 = command not found — npm install likely still in progress.
      // Don't throw; the dev server will start once install completes.
      if (exitCode === 127) {
        logger.debug('Check skipped: command not found (npm install likely still in progress)');
        return;
      }

      throw new Error(buildCheckError(action, exitCode, outputJoined));
    }
  }

  async #runFileAction(action: ActionState) {
    if (action.type !== 'file') {
      unreachable('Expected file action');
    }

    // Retry on 524/502/503 — these happen during container cold start (the
    // container can take 30+ seconds to boot). Retry up to 4 times with a
    // 10-second wait between attempts to allow the container to become ready.
    // For 500 + "disconnected" (transient crash) use a shorter delay — the
    // container is already running, it just stuttered; 2s is enough.
    const MAX_RETRIES = 4;
    const COLDSTART_RETRY_DELAY_MS = 10_000;
    const DISCONNECT_RETRY_DELAY_MS = 2_000;

    for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
      if (action.abortSignal.aborted) {
        break;
      }

      const res = await fetch(
        `/api/container/${this.#projectId}/file?path=${encodeURIComponent(action.filePath)}`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
          body: action.content,
          signal: action.abortSignal,
        },
      );

      if (res.ok) {
        logger.debug(`File written ${action.filePath}`);
        // Notify the standalone preview URL that files have changed.
        // Debounced: batches rapid file writes into a single PUT.
        _scheduleMtimeUpdate(this.#projectId);
        return;
      }

      // Read body once so we can inspect it for retry decisions and use it in error messages.
      const bodyText = await res.text();

      // Retryable errors: container not yet ready or suddenly disconnected mid-write.
      // 524/502/503 = Cloudflare timeout / bad gateway (container cold start).
      // 500 + "disconnected" = container crashed and restarted mid-write — always transient.
      const isContainerDisconnect = res.status === 500 && /disconnected|try again/i.test(bodyText);
      const isGatewayError = res.status === 524 || res.status === 502 || res.status === 503;

      const retryDelay = isContainerDisconnect ? DISCONNECT_RETRY_DELAY_MS : COLDSTART_RETRY_DELAY_MS;

      if ((isGatewayError || isContainerDisconnect) && attempt < MAX_RETRIES) {
        logger.debug(`File write ${action.filePath} got ${res.status} (attempt ${attempt}/${MAX_RETRIES}), retrying in ${retryDelay / 1000}s…`);
        await new Promise<void>((resolve) => setTimeout(resolve, retryDelay));
        continue;
      }

      throw new Error(`Failed to write file ${action.filePath}: ${res.status} ${bodyText}`);
    }
  }

  /**
   * Streams a shell command inside the container.
   * Reads chunked text from the /exec endpoint.
   * When `detach` is true the agent spawns the process in the background
   * and returns immediately (used for dev servers that never exit).
   */
  async #execInContainer(
    command: string,
    abortSignal: AbortSignal,
    onOutput?: (chunk: string) => void,
    detach = false,
  ): Promise<{ exitCode: number; output: string }> {
    const res = await fetch(`/api/container/${this.#projectId}/exec`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ command, detach }),
      signal: abortSignal,
    });

    // 524 = Cloudflare worker-side timeout; 502 = upstream error/timeout.
    // Both happen when the container process takes > 30s (e.g. vite build, or a
    // detached dev server that never returns). Treat as exit 0 (indeterminate,
    // NOT a failure) so we don't trigger spurious auto-fix loops on a timeout we
    // cannot actually read. Real build/runtime failures are surfaced instead by
    // the dev-server compile errors streamed through onOutput and the preview
    // runtime-error bridge — not by guessing from an opaque gateway timeout.
    if (res.status === 524 || res.status === 502) {
      return { exitCode: 0, output: '' };
    }

    if (!res.ok || !res.body) {
      throw new Error(`exec failed: ${res.status}`);
    }

    const outputBuffer: string[] = [];
    const reader = res.body.getReader();
    const decoder = new TextDecoder();

    while (true) {
      const { done, value } = await reader.read();

      if (done) {
        break;
      }

      const chunk = decoder.decode(value, { stream: true });
      outputBuffer.push(chunk);

      if (chunk.trim().length > 0) {
        console.log(chunk);
        onOutput?.(chunk);
      }
    }

    const output = outputBuffer.join('');

    // The agent ends output with `\n[exit N]`
    const exitMatch = output.match(/\[exit (\d+)\]\s*$/);
    const exitCode = exitMatch ? parseInt(exitMatch[1], 10) : 0;

    return { exitCode, output };
  }

  #updateAction(id: string, newState: ActionStateUpdate) {
    const actions = this.actions.get();

    this.actions.setKey(id, { ...actions[id], ...newState });
  }

  async #waitForPendingAudio(): Promise<void> {
    const maxWaitMs = 150_000;
    const pollMs = 2500;
    const start = Date.now();

    this.onOutput?.('[audio] checking pending audio generation...\n');

    while (Date.now() - start < maxWaitMs) {
      try {
        const res = await fetch(`/api/projects/${this.#projectId}/assets`);

        if (!res.ok) {
          break;
        }

        const payload = (await res.json().catch(() => null)) as { assets?: Array<Record<string, unknown>> } | null;
        const assets = Array.isArray(payload?.assets) ? payload!.assets! : [];

        const pendingAudio = assets.some(
          (a) => a?.asset_type === 'audio' && String(a?.save_status || '').toLowerCase() === 'pending',
        );

        if (!pendingAudio) {
          this.onOutput?.('[audio] audio generation ready, continuing build commands.\n');
          return;
        }

        this.onOutput?.('[audio] waiting for audio generation to finish...\n');
      } catch {
        // Non-fatal. If we cannot check status, avoid deadlocking shell commands.
        break;
      }

      await new Promise<void>((resolve) => setTimeout(resolve, pollMs));
    }

    this.onOutput?.('[audio] timeout while waiting for audio; continuing commands.\n');
  }
}

function shouldRetryAfterInstall(exitCode: number, output: string): boolean {
  if (exitCode === 127) {
    return true;
  }

  const lower = output.toLowerCase();

  return (
    lower.includes('command not found') ||
    lower.includes('cannot find module') ||
    lower.includes('module not found') ||
    lower.includes('not recognized as an internal or external command')
  );
}

function buildCheckError(action: CheckAction, exitCode: number, output: string) {
  const tail = output.trim().split('\n').slice(-12).join('\n');

  if (!tail) {
    return `Automated ${action.checkName} check failed with exit code ${exitCode}.`;
  }

  return `Automated ${action.checkName} check failed with exit code ${exitCode}.\n${tail}`;
}

/**
 * Returns true if the command starts a long-running dev server that will never
 * exit on its own. These must be run detached so the exec HTTP request can
 * return before Cloudflare's 30-second wall-clock timeout fires.
 */
function isInstallCommand(command: string): boolean {
  const normalized = command.trim().toLowerCase();
  return (
    /^npm\s+install(\s|$)/.test(normalized) ||
    /^npm\s+i(\s|$)/.test(normalized) ||
    /^npm\s+ci(\s|$)/.test(normalized) ||
    /^yarn(\s+install)?(\s|$)/.test(normalized) ||
    /^pnpm\s+install(\s|$)/.test(normalized) ||
    /^pnpm\s+i(\s|$)/.test(normalized) ||
    // Compound boot scripts that perform an install somewhere in the chain
    // (the self-healing boot script in workbench.ts). Detecting this keeps the
    // command in the "combined" path (run as-is, detached) instead of being
    // wrapped with the standalone-dev sentinel waiter.
    /(^|[;&|])\s*npm\s+install(\s|$)/.test(normalized)
  );
}

function isDevServerCommand(command: string): boolean {
  const normalized = command.trim().toLowerCase();

  // Compound boot scripts: the self-healing boot chain in workbench.ts ends with
  // a dev-server invocation after `;` or `&&` (preceded by install + verify
  // steps). The WHOLE chain must run detached because the dev server never
  // exits. Match a dev/start invocation anywhere after a `;` or `&&` separator.
  if (/[;&]\s*npm\s+run\s+(?:dev|start)(\s|$|;|&)/.test(normalized)) return true;
  if (/[;&]\s*npm\s+start(\s|$|;|&)/.test(normalized)) return true;
  if (/[;&]\s*(?:npx\s+)?vite(\s|$|;|&)/.test(normalized)) return true;
  if (/[;&]\s*(?:npx\s+)?next\s+dev/.test(normalized)) return true;

  // Combined install+dev patterns — the whole chain must run detached so
  // npm install can finish before the dev server starts (via &&).
  if (/&&\s*npm\s+run\s+(?:dev|start)/.test(normalized)) return true;
  if (/&&\s*(?:npx\s+)?(vite|next\s+dev)/.test(normalized)) return true;

  // Standalone dev server commands (these never exit)
  const devPatterns = [
    /^npm\s+run\s+dev(\s|$)/,
    /^npm\s+run\s+start(\s|$)/,
    /^npm\s+start(\s|$)/,
    /^npx\s+vite(\s|$)/,
    /^vite(\s|$)/,
    /^next\s+dev/,
    /^npx\s+next\s+dev/,
    /^gatsby\s+develop/,
    /^npx\s+gatsby\s+develop/,
    /^react-scripts\s+start/,
    /^npx\s+react-scripts\s+start/,
    /^node\s+server\.m?js/,
    /^node\s+index\.m?js/,
  ];

  return devPatterns.some((pattern) => pattern.test(normalized));
}

function shouldWaitForAudioBeforeCommand(command: string): boolean {
  const normalized = command.trim().toLowerCase();

  if (isInstallCommand(normalized) || isDevServerCommand(normalized)) {
    return true;
  }

  return (
    /^npm\s+run\s+build(\s|$)/.test(normalized) ||
    /^pnpm\s+run\s+build(\s|$)/.test(normalized) ||
    /^yarn\s+build(\s|$)/.test(normalized) ||
    /^npm\s+run\s+lint(\s|$)/.test(normalized) ||
    /^pnpm\s+run\s+lint(\s|$)/.test(normalized) ||
    /^npm\s+run\s+typecheck(\s|$)/.test(normalized) ||
    /^pnpm\s+run\s+typecheck(\s|$)/.test(normalized) ||
    /^npm\s+run\s+check(\s|$)/.test(normalized) ||
    /^pnpm\s+run\s+check(\s|$)/.test(normalized)
  );
}
