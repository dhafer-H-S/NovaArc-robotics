import { atom } from 'nanostores';

export interface PreviewInfo {
  port: number;
  ready: boolean;
  baseUrl: string;
  browserUrl: string;
  expoUrl?: string;
  likelyPhoneReachable: boolean;
  usesPublicFallback: boolean;
  /**
   * Always true for container previews — real HTTPS URL accessible from any tab.
   */
  isPubliclyAccessible: boolean;
}

export interface PreviewIssue {
  title: string;
  message: string;
  details?: string;
}

export interface PreviewHealth {
  timedOut: boolean;
  timeoutMs: number;
  since: number | null;
  lastReadyAt: number | null;
  lastPendingAt: number | null;
}

/**
 * Ports to probe simultaneously when searching for a running dev server.
 * Port 3000 is first (it's what the system prompt instructs the AI to use).
 * The others are fallbacks in case the AI ignored the instruction.
 */
const PROBE_PORTS = [3000, 5173, 4000, 8080, 8000];

export class PreviewsStore {
  previews = atom<PreviewInfo[]>([]);
  issue = atom<PreviewIssue | undefined>(undefined);
  runtimeError = atom<string | undefined>(undefined);
  health = atom<PreviewHealth>({ timedOut: false, timeoutMs: 120_000, since: null, lastReadyAt: null, lastPendingAt: null });

  #projectId: string | null = null;
  #pollTimer: ReturnType<typeof setTimeout> | null = null;
  /** The port that has been confirmed ready. null = still scanning all ports. */
  #confirmedPort: number | null = null;
  #watchdogTimer: ReturnType<typeof setTimeout> | null = null;
  #watchdogDeferredOnce = false;
  /** Count of consecutive not-ready probes — drives polling backoff. */
  #pendingProbeCount = 0;

  #scheduleWatchdog(projectId: string, delayMs: number) {
    if (this.#watchdogTimer) {
      clearTimeout(this.#watchdogTimer);
    }

    this.#watchdogTimer = setTimeout(() => {
      const current = this.previews.get();
      const hasReady = current.some((p) => p.ready);

      if (hasReady) {
        return;
      }

      const prev = this.health.get();

      // Allow one short defer when fresh pending traffic is observed, but never
      // defer forever (that previously kept preview in permanent "waiting").
      if (!this.#watchdogDeferredOnce && prev.lastPendingAt && Date.now() - prev.lastPendingAt < 15_000) {
        this.#watchdogDeferredOnce = true;
        this.#scheduleWatchdog(projectId, 15_000);
        return;
      }

      this.health.set({
        ...prev,
        timedOut: true,
      });

      const timeoutSeconds = Math.round((prev.timeoutMs || 120_000) / 1000);

      this.issue.set({
        title: 'Preview startup timeout',
        message: `Preview did not become ready within ${timeoutSeconds} seconds. Attempting automatic recovery…`,
        details: `project=${projectId}`,
      });
    }, delayMs);
  }

  /**
   * Start polling port status for the given project.
   * Call this when a project is loaded.
   */
  startPolling(projectId: string, port = 3000) {
    if (
      this.#projectId === projectId &&
      this.#pollTimer &&
      (this.#confirmedPort === port || (this.#confirmedPort === null && port === 3000))
    ) {
      return; // already polling this project on the right port
    }

    this.stopPolling();
    this.#projectId = projectId;
    this.#confirmedPort = null; // will scan all PROBE_PORTS until one responds
    this.#watchdogDeferredOnce = false;
    this.#pendingProbeCount = 0;
    this.health.set({ timedOut: false, timeoutMs: 120_000, since: Date.now(), lastReadyAt: null, lastPendingAt: null });

    // If caller explicitly requested a non-default port (e.g., detected from
    // terminal output), lock directly to that port and skip multi-scan.
    if (port !== 3000) {
      this.#confirmedPort = port;
    }

    const timeoutMs = this.health.get().timeoutMs || 120_000;
    this.#scheduleWatchdog(projectId, timeoutMs);

    // Self-rescheduling poll loop with backoff. A fixed 1.5s interval that never
    // backs off floods the console with 503s for minutes when a dev server is
    // slow/stuck and can crash the browser tab (render process OOM). We start
    // fast (snappy when the server comes up quickly) and back off to a calm
    // cadence the longer it stays not-ready.
    const tick = () => {
      if (this.#projectId !== projectId) {
        return; // polling was stopped / switched projects
      }
      void this.#probe().finally(() => {
        if (this.#projectId !== projectId) {
          return;
        }
        const ready = this.previews.get().some((p) => p.ready);
        // ready → slow heartbeat; not ready → ramp 1.5s → 6s as pending grows.
        const delay = ready ? 5000 : Math.min(1500 + this.#pendingProbeCount * 750, 6000);
        this.#pollTimer = setTimeout(tick, delay);
      });
    };
    tick();
  }

  stopPolling() {
    if (this.#pollTimer) {
      clearTimeout(this.#pollTimer);
      this.#pollTimer = null;
    }

    this.#projectId = null;
    this.#confirmedPort = null;
    this.#watchdogDeferredOnce = false;
    this.#pendingProbeCount = 0;
    if (this.#watchdogTimer) {
      clearTimeout(this.#watchdogTimer);
      this.#watchdogTimer = null;
    }
    this.health.set({ timedOut: false, timeoutMs: 120_000, since: null, lastReadyAt: null, lastPendingAt: null });
    this.previews.set([]);
  }

  /**
   * Switch to a different port (called when terminal output reveals the actual
   * port the dev server started on). No-ops if already confirmed on that port.
   */
  switchPort(port: number) {
    if (this.#confirmedPort === port) {
      return;
    }

    const projectId = this.#projectId;

    if (!projectId) {
      return;
    }

    this.#confirmedPort = port;
    this.previews.set([]); // clear stale entries
    this.#probe(); // immediate re-probe on new port
  }

  async #probe() {
    const projectId = this.#projectId;

    if (!projectId) {
      return;
    }

    if (this.#confirmedPort !== null) {
      // Fast path — already know which port is running
      await this.#probePort(projectId, this.#confirmedPort);
    } else {
      // Scan all candidate ports simultaneously; first one that responds wins
      await Promise.all(PROBE_PORTS.map((p) => this.#probePort(projectId, p)));
    }

    // Track pending streak once per tick (drives polling backoff + fallback gate).
    if (this.previews.get().some((p) => p.ready)) {
      this.#pendingProbeCount = 0;
    } else {
      this.#pendingProbeCount += 1;
    }
  }

  async #probePort(projectId: string, port: number): Promise<void> {
    try {
      let ready = false;

      const res = await fetch(`/api/container/${projectId}/status?port=${port}`);

      if (res.ok) {
        ready = ((await res.json()) as { ready: boolean; port: number }).ready;
      }

      // Ground-truth fallback: the status endpoint probes the container AGENT
      // (port 8787 → TCP probe), which can lag or be briefly unreachable even
      // though the dev server itself is already serving. The authoritative
      // signal is the preview proxy: if GET /preview/<id>/ returns a real
      // response from the dev server (anything that is NOT the container's 503
      // "Starting dev server…" holding page), the preview IS ready. This stops
      // the panel from being stuck on "Building your app…" while the site is
      // actually live. Only worth doing for the default dev port (3000), and
      // only every few pending ticks so we don't double the failing-request
      // volume (which floods the console and can crash the tab).
      if (!ready && port === 3000 && this.#pendingProbeCount % 3 === 0) {
        try {
          const proxyRes = await fetch(`/preview/${projectId}/`, { method: 'GET', cache: 'no-store' });
          // 503 = container holding page (not bound yet). Any other status means
          // the dev server answered (200 app, 304, 404 SPA route, 30x, etc.).
          if (proxyRes.status !== 503) {
            ready = true;
          }
        } catch {
          // network hiccup — fall through to not-ready
        }
      }

      if (!ready) {
        const prev = this.health.get();
        this.health.set({
          ...prev,
          lastPendingAt: Date.now(),
        });
      }

      // Lock onto this port the first time we see it respond
      if (ready && this.#confirmedPort === null) {
        this.#confirmedPort = port;
      }

      const baseUrl = `/preview/${projectId}/`;
      const browserUrl = `${window.location.origin}/preview/${projectId}/`;

      const current = this.previews.get();
      const existing = current.find((p) => p.port === port);

      if (!existing) {
        if (ready) {
          if (this.#watchdogTimer) {
            clearTimeout(this.#watchdogTimer);
            this.#watchdogTimer = null;
          }
          const prev = this.health.get();
          this.health.set({
            ...prev,
            timedOut: false,
            lastReadyAt: Date.now(),
            lastPendingAt: null,
          });
          this.previews.set([
            ...current,
            {
              port,
              ready: true,
              baseUrl,
              browserUrl,
              likelyPhoneReachable: true,
              usesPublicFallback: false,
              isPubliclyAccessible: true,
            },
          ]);
          this.issue.set(undefined);
        }
      } else if (existing.ready !== ready) {
        this.previews.set(current.map((p) => (p.port === port ? { ...p, ready } : p)));
      }
    } catch {
      // network error — will retry on next tick
    }
  }

  /**
   * Manually signal a runtime error from the preview iframe postMessage.
   */
  reportRuntimeError(message: string) {
    this.runtimeError.set(message);
  }
}
