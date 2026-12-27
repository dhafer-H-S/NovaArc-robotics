import puppeteer, { type Browser, type Page } from '@cloudflare/puppeteer';
import type { AgentsEnv, ClientMessage, ServerMessage, StartRunPayload, RunStatus } from './types';
import { decideNextAction } from './llm';
import { snapshotElements, clickRef, typeRef, screenshotB64 } from './page-tools';
import { signBody } from './hmac';
import { getSession, putSession, registrableDomain, type StoredCookie } from './session-store';

const VIEWPORT = { width: 1280, height: 800 };
const MAX_STEPS = 25;
const NAV_TIMEOUT_MS = 30_000;

// Present a normal desktop Chrome identity so native site logins don't flag the
// session as an automated "HeadlessChrome" browser.
const USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

/**
 * A keep-alive Browser Rendering session that runs one agent's computer-use loop
 * and bridges it to the user over a WebSocket: screenshots + reasoning stream
 * out, live user input (for human sign-in) streams in. Credentials are never
 * stored — the human signs in themselves during the session.
 */
export class AgentBrowserRoom {
  private state: DurableObjectState;
  private env: AgentsEnv;

  private ws: WebSocket | null = null;
  private payload: StartRunPayload | null = null;

  private browser: Browser | null = null;
  private page: Page | null = null;

  // Popup/OAuth window tracking + a live-view ticker used during human takeover.
  private mainPage: Page | null = null;
  private pageStack: Page[] = [];
  private liveTimer: ReturnType<typeof setInterval> | null = null;
  private framing = false;

  private status: RunStatus = 'idle';
  private history: string[] = [];

  // Resolver used to pause the loop while the human interacts (sign-in).
  private resumeResolve: (() => void) | null = null;
  private stopped = false;

  constructor(state: DurableObjectState, env: AgentsEnv) {
    this.state = state;
    this.env = env;
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    // Accept the config for this run via a header set by the Pages proxy.
    const configHeader = request.headers.get('x-agent-run');
    if (configHeader) {
      try {
        this.payload = JSON.parse(configHeader) as StartRunPayload;
      } catch {
        // ignore — start message can also carry the goal
      }
    }

    if (url.pathname.endsWith('/ws') || request.headers.get('Upgrade')?.toLowerCase() === 'websocket') {
      const pair = new WebSocketPair();
      const [client, server] = [pair[0], pair[1]];
      this.acceptSocket(server);
      return new Response(null, { status: 101, webSocket: client });
    }

    return new Response('agent browser room', { status: 200 });
  }

  private acceptSocket(server: WebSocket) {
    server.accept();
    this.ws = server;

    server.addEventListener('message', (event) => {
      let msg: ClientMessage;
      try {
        msg = JSON.parse(typeof event.data === 'string' ? event.data : '') as ClientMessage;
      } catch {
        return;
      }
      void this.onClientMessage(msg);
    });

    server.addEventListener('close', () => {
      this.stopped = true;
      void this.cleanup();
    });

    this.send({ type: 'status', status: this.status });
  }

  private send(msg: ServerMessage) {
    try {
      this.ws?.send(JSON.stringify(msg));
    } catch {
      // socket closed
    }
  }

  private setStatus(status: RunStatus, detail?: string) {
    this.status = status;
    this.send({ type: 'status', status, detail });

    // While the human is in control, keep streaming the active page so OAuth
    // popups (Continue with Google/Apple) and their typing are visible live.
    if (status === 'awaiting_user') {
      this.startLive();
    } else {
      this.stopLive();
    }

    // Persist notable states back to the Pages app (HMAC-signed) so run history
    // reflects reality after the socket closes.
    if (status === 'done' || status === 'failed' || status === 'awaiting_user') {
      void this.reportStatus(status, detail);
    }
  }

  /** HMAC-signed run-status callback to the Pages app (best-effort). */
  private async reportStatus(status: RunStatus, detail?: string) {
    const secret = this.env.AGENTS_HMAC_SECRET;
    const runId = this.payload?.runId;

    if (!secret || !runId) {
      return;
    }

    try {
      const body = JSON.stringify({
        runId,
        status,
        error: status === 'failed' ? detail ?? null : null,
      });
      const headers = await signBody(secret, body);
      await fetch(`${this.env.PUBLIC_APP_URL.replace(/\/$/, '')}/api/internal/agents/run-status`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body,
      });
    } catch {
      // best-effort — run history is non-critical
    }
  }

  // ── Saved sign-in sessions (skip the password / OAuth entirely) ──────────────

  /** Registrable domains this agent may sign into, from its skills' sites. */
  private signInDomains(): string[] {
    const sites = this.payload?.signInSites ?? [];
    const domains = new Set<string>();
    for (const site of sites) domains.add(registrableDomain(site));
    return [...domains];
  }

  /** Inject any saved cookies for this user's sign-in domains before browsing. */
  private async injectStoredSessions() {
    const userId = this.payload?.userId;
    if (!userId || !this.page) return;

    for (const domain of this.signInDomains()) {
      try {
        const cookies = await getSession(this.env, userId, domain);
        if (cookies?.length) {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          await this.page.setCookie(...(cookies as any[]));
          this.send({ type: 'thought', text: `Restored your saved sign-in for ${domain}.` });
        }
      } catch {
        // ignore — a bad/expired session just means the user signs in again
      }
    }
  }

  /** Capture + persist the current cookies for this user's sign-in domains. */
  private async captureSessions() {
    const userId = this.payload?.userId;
    if (!userId || !this.page || !this.env.AGENT_SESSION_KEY) return;

    for (const domain of this.signInDomains()) {
      try {
        const urls = [`https://${domain}/`, `https://www.${domain}/`];
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const cookies = (await this.page.cookies(...urls)) as unknown as StoredCookie[];
        // Only persist if it looks like a real logged-in session (more than a couple cookies).
        if (cookies && cookies.length >= 2) {
          await putSession(this.env, userId, domain, cookies, { label: domain, source: 'captured' });
        }
      } catch {
        // ignore
      }
    }
  }

  private async onClientMessage(msg: ClientMessage) {
    switch (msg.type) {
      case 'start':
        if (this.payload) {
          this.payload.goal = msg.goal || this.payload.goal;
          if (msg.startUrl) this.payload.startUrl = msg.startUrl;
        }
        void this.runLoop();
        break;

      case 'user_click':
        await this.relayClick(msg.x, msg.y);
        break;

      case 'user_key':
        await this.relayKey(msg.key);
        break;

      case 'user_type':
        await this.relayType(msg.text);
        break;

      case 'user_scroll':
        await this.relayScroll(msg.dy);
        break;

      case 'focus_main':
        await this.focusMain();
        break;

      case 'user_done':
        // Human finished manual interaction (e.g. signed in) — save the session
        // so they don't sign in again next time, then resume the loop.
        await this.captureSessions();
        if (this.resumeResolve) {
          const r = this.resumeResolve;
          this.resumeResolve = null;
          this.setStatus('running');
          r();
        }
        break;

      case 'stop':
        this.stopped = true;
        await this.cleanup();
        this.setStatus('paused');
        break;
    }
  }

  // ── Live user input relay (during human sign-in / takeover) ──────────────────

  private async relayClick(x: number, y: number) {
    if (!this.page) return;
    try {
      await this.page.mouse.click(x, y, { delay: 20 });
      await this.pushFrame();
    } catch {
      // ignore
    }
  }

  private async relayKey(key: string) {
    if (!this.page) return;
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await this.page.keyboard.press(key as any);
      await this.pushFrame();
    } catch {
      // ignore
    }
  }

  private async relayType(text: string) {
    if (!this.page) return;
    try {
      await this.page.keyboard.type(text, { delay: 10 });
      await this.pushFrame();
    } catch {
      // ignore
    }
  }

  private async relayScroll(dy: number) {
    if (!this.page) return;
    try {
      await this.page.evaluate((d: number) => {
        (globalThis as unknown as { scrollBy: (x: number, y: number) => void }).scrollBy(0, d);
      }, dy);
      await this.pushFrame();
    } catch {
      // ignore
    }
  }

  private async pushFrame() {
    if (!this.page || this.framing) return;
    this.framing = true;
    try {
      const shot = await screenshotB64(this.page);
      let url = '';
      try {
        url = this.page.url();
      } catch {
        // ignore
      }
      if (shot) {
        this.send({ type: 'screenshot', data: shot, url, width: VIEWPORT.width, height: VIEWPORT.height });
      }
    } finally {
      this.framing = false;
    }
  }

  // ── Popup / multi-window tracking (OAuth "Continue with Google", etc.) ───────

  /** Give a page a realistic desktop identity + viewport. */
  private async applyPageDefaults(page: Page) {
    try {
      await page.setViewport(VIEWPORT);
    } catch {
      // ignore
    }
    try {
      await page.setUserAgent(USER_AGENT);
    } catch {
      // ignore
    }
  }

  /** Follow popups a page opens so the live view + input relay track them. */
  private trackPage(page: Page) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (page as any).on?.('popup', (popup: Page | null) => {
      if (popup) void this.onPopup(popup);
    });
  }

  /** A new window opened (e.g. Google sign-in) — make it the active page. */
  private async onPopup(popup: Page) {
    await this.applyPageDefaults(popup);

    // LinkedIn (and others) auto-open Google "One Tap" — which Google blocks in
    // automated browsers and which hides the site's own login form. Dismiss it
    // so the user stays on the native email/password page.
    await new Promise((r) => setTimeout(r, 400));
    let purl = '';
    try {
      purl = popup.url();
    } catch {
      // ignore
    }
    if (/gsi\/select|cancelableAutoSelect|auto_select=true/i.test(purl)) {
      try {
        await popup.close();
      } catch {
        // ignore
      }
      if (this.mainPage) {
        this.page = this.mainPage;
        await this.mainPage.bringToFront().catch(() => undefined);
      }
      await this.pushFrame();
      return;
    }

    try {
      await popup.bringToFront();
    } catch {
      // ignore
    }
    this.pageStack.push(popup);
    this.page = popup;
    this.trackPage(popup); // handle nested popups

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (popup as any).on?.('close', () => {
      this.pageStack = this.pageStack.filter((p) => p !== popup);
      const next = this.pageStack[this.pageStack.length - 1] ?? this.mainPage;
      if (next) {
        this.page = next;
        void next.bringToFront().catch(() => undefined);
      }
      void this.pushFrame();
    });

    // Give the popup a moment to load, then stream it.
    await new Promise((r) => setTimeout(r, 500));
    await this.pushFrame();
  }

  /** Stream the active page on a timer while the human is taking over. */
  private startLive() {
    if (this.liveTimer) return;
    this.liveTimer = setInterval(() => {
      void this.pushFrame();
    }, 1000);
  }

  private stopLive() {
    if (this.liveTimer) {
      clearInterval(this.liveTimer);
      this.liveTimer = null;
    }
  }

  /** Close any popups and bring the main page back into view + control. */
  private async focusMain() {
    for (const p of this.pageStack) {
      if (p !== this.mainPage) {
        try {
          await p.close();
        } catch {
          // ignore
        }
      }
    }
    this.pageStack = this.mainPage ? [this.mainPage] : [];
    if (this.mainPage) {
      this.page = this.mainPage;
      await this.mainPage.bringToFront().catch(() => undefined);
    }
    await this.pushFrame();
  }

  // ── The agentic loop ─────────────────────────────────────────────────────────

  private async runLoop() {
    if (!this.payload) {
      this.send({ type: 'error', message: 'No run configuration.' });
      return;
    }
    if (this.status === 'running' || this.status === 'starting') {
      return; // already going
    }
    if (!this.env.OPENROUTER_API_KEY) {
      this.send({ type: 'error', message: 'Browser agent model is not configured on the server.' });
      this.setStatus('failed');
      return;
    }

    this.stopped = false;
    this.setStatus('starting', 'Launching browser…');

    try {
      this.browser = await puppeteer.launch(this.env.BROWSER, { keep_alive: 600_000 });
      this.page = await this.browser.newPage();
      await this.applyPageDefaults(this.page);
      this.mainPage = this.page;
      this.pageStack = [this.page];
      this.trackPage(this.page);

      // Restore any saved sign-in so the agent skips the login entirely.
      await this.injectStoredSessions();

      const startUrl = this.payload.startUrl || 'https://www.google.com';
      await this.page.goto(startUrl, { waitUntil: 'domcontentloaded', timeout: NAV_TIMEOUT_MS }).catch(() => undefined);

      this.setStatus('running');
      await this.pushFrame();

      for (let step = 0; step < MAX_STEPS && !this.stopped; step++) {
        const snap = await snapshotElements(this.page).catch(() => ({ elements: [], summary: '' }));
        const shot = await screenshotB64(this.page);
        let url = '';
        try {
          url = this.page.url();
        } catch {
          // ignore
        }

        if (shot) {
          this.send({ type: 'screenshot', data: shot, url, width: VIEWPORT.width, height: VIEWPORT.height });
        }

        const decision = await decideNextAction(this.env, {
          payload: this.payload,
          url,
          pageSummary: snap.summary,
          elements: snap.elements,
          screenshotBase64: shot,
          history: this.history,
        });

        if (this.stopped) break;

        if (!decision) {
          this.send({ type: 'error', message: 'The agent could not decide the next step.' });
          this.setStatus('failed');
          break;
        }

        if (decision.thought) {
          this.send({ type: 'thought', text: decision.thought });
        }

        const done = await this.executeDecision(decision, snap.elements.length);
        if (done) break;
      }

      if (!this.stopped && (this.status as RunStatus) === 'running') {
        this.send({ type: 'done', summary: 'Reached the step limit for this run.' });
        this.setStatus('done');
      }
    } catch (err) {
      this.send({ type: 'error', message: `Browser session failed: ${(err as Error).message}` });
      this.setStatus('failed');
    } finally {
      await this.cleanup();
    }
  }

  /** Execute one decision. Returns true when the loop should end. */
  private async executeDecision(
    decision: NonNullable<Awaited<ReturnType<typeof decideNextAction>>>,
    elementCount: number,
  ): Promise<boolean> {
    if (!this.page) return true;

    switch (decision.tool) {
      case 'navigate': {
        const target = decision.url || '';
        this.send({ type: 'action', tool: 'navigate', detail: target });
        this.history.push(`navigate ${target}`);
        if (/^https?:\/\//i.test(target)) {
          await this.page.goto(target, { waitUntil: 'domcontentloaded', timeout: NAV_TIMEOUT_MS }).catch(() => undefined);
        }
        return false;
      }

      case 'click': {
        const ref = decision.ref ?? -1;
        this.send({ type: 'action', tool: 'click', detail: `element #${ref}` });
        this.history.push(`click #${ref}`);
        if (ref >= 0 && ref < elementCount) {
          await clickRef(this.page, ref);
          await new Promise((r) => setTimeout(r, 600));
        }
        return false;
      }

      case 'type': {
        const ref = decision.ref ?? -1;
        const text = decision.text ?? '';
        this.send({ type: 'action', tool: 'type', detail: `"${text.slice(0, 40)}" → #${ref}` });
        this.history.push(`type "${text.slice(0, 30)}" #${ref}`);
        if (ref >= 0) await typeRef(this.page, ref, text);
        return false;
      }

      case 'scroll': {
        const dir = decision.direction === 'up' ? -1 : 1;
        this.send({ type: 'action', tool: 'scroll', detail: decision.direction ?? 'down' });
        this.history.push(`scroll ${decision.direction ?? 'down'}`);
        await this.relayScroll(dir * 600);
        return false;
      }

      case 'ask_user': {
        const reason = decision.reason || 'The agent needs you to take over (e.g. sign in).';
        this.send({ type: 'ask_user', reason });
        this.setStatus('awaiting_user', reason);
        this.history.push(`ask_user: ${reason}`);
        await this.waitForUser();
        return this.stopped;
      }

      case 'done': {
        const summary = decision.summary || 'Task complete.';
        await this.captureSessions();
        this.send({ type: 'done', summary });
        this.setStatus('done');
        return true;
      }

      default:
        return false;
    }
  }

  /** Pause the loop until the human sends `user_done` (or the socket closes). */
  private waitForUser(): Promise<void> {
    return new Promise<void>((resolve) => {
      this.resumeResolve = resolve;
    });
  }

  private async cleanup() {
    this.stopLive();
    if (this.resumeResolve) {
      const r = this.resumeResolve;
      this.resumeResolve = null;
      r();
    }
    try {
      await this.browser?.close();
    } catch {
      // ignore
    }
    this.browser = null;
    this.page = null;
    this.mainPage = null;
    this.pageStack = [];
  }
}
