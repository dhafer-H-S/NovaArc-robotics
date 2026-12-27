import { atom, type WritableAtom } from 'nanostores';
import type { ITerminal } from '~/types/terminal';
import { coloredText } from '~/utils/terminal';
import { toast } from 'react-toastify';

interface TerminalSession {
  terminal: ITerminal;
  ws: WebSocket;
  cols: number;
  rows: number;
}

export class TerminalStore {
  #projectId: string | null = null;
  #sessions: TerminalSession[] = [];

  showTerminal: WritableAtom<boolean> = import.meta.hot?.data.showTerminal ?? atom(false);

  constructor() {
    if (import.meta.hot) {
      import.meta.hot.data.showTerminal = this.showTerminal;
    }
  }

  setProjectId(projectId: string) {
    this.#projectId = projectId;
  }

  toggleTerminal(value?: boolean) {
    this.showTerminal.set(value !== undefined ? value : !this.showTerminal.get());
  }

  async attachTerminal(terminal: ITerminal) {
    if (!this.#projectId) {
      terminal.write(coloredText.red('No project loaded\n'));
      return;
    }

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/api/container/${this.#projectId}/terminal`;

    try {
      const healthRes = await fetch(`/api/container/${this.#projectId}/status?health=terminal`);

      if (!healthRes.ok) {
        terminal.write(coloredText.red('Terminal websocket route is unavailable.\n'));
        toast.error('Terminal is currently unavailable (websocket route unhealthy).');
        return;
      }
    } catch {
      terminal.write(coloredText.red('Terminal websocket health check failed.\n'));
      toast.error('Terminal health check failed. Please retry in a moment.');
      return;
    }

    let ws: WebSocket;
    let reconnectAttempt = 0;
    const maxReconnectAttempts = 8;
    let reconnectTimeout: ReturnType<typeof setTimeout> | null = null;
    let keepAliveInterval: ReturnType<typeof setInterval> | null = null;
    let handshakeErrorToastShown = false;

    const reconnect = () => {
      if (reconnectAttempt >= maxReconnectAttempts) {
        terminal.write(coloredText.red('\r\nCould not reconnect. Please refresh the page.\r\n'));

        if (!handshakeErrorToastShown) {
          handshakeErrorToastShown = true;
          toast.error('Terminal connection failed after multiple retries. Please refresh the project.');
        }

        return;
      }

      const delay = Math.min(1000 * 2 ** reconnectAttempt, 15000);
      reconnectAttempt++;
      terminal.write(
        coloredText.red(
          `\r\nReconnecting in ${Math.round(delay / 1000)}s... (attempt ${reconnectAttempt}/${maxReconnectAttempts})\r\n`,
        ),
      );

      reconnectTimeout = setTimeout(() => {
        if (!this.#projectId) return;
        ws = new WebSocket(wsUrl);
        const idx = this.#sessions.indexOf(session);
        if (idx !== -1) this.#sessions[idx].ws = ws;
        session.ws = ws;
        bindWsEvents();
      }, delay);
    };

    const bindWsEvents = () => {
      if (keepAliveInterval) clearInterval(keepAliveInterval);

      ws.addEventListener('open', () => {
        reconnectAttempt = 0;
        handshakeErrorToastShown = false;
        terminal.write(coloredText.green('\r\nConnected to container shell\r\n'));
      });

      ws.addEventListener('message', (event) => {
        if (typeof event.data === 'string') {
          terminal.write(event.data);
        } else if (event.data instanceof ArrayBuffer) {
          terminal.write(new TextDecoder().decode(event.data));
        } else if (event.data instanceof Blob) {
          event.data.arrayBuffer().then((buf) => terminal.write(new TextDecoder().decode(buf)));
        }
      });

      ws.addEventListener('close', (event) => {
        if (reconnectTimeout) clearTimeout(reconnectTimeout);
        if (keepAliveInterval) clearInterval(keepAliveInterval);
        // 1000 = normal, 1001 = going away — don't reconnect
        if (event.code === 1000 || event.code === 1001) {
          terminal.write(coloredText.red('\r\nConnection closed\r\n'));
          this.#sessions = this.#sessions.filter((s) => s !== session);
        } else {
          // Abnormal close (1006, etc.) — auto-reconnect with bounded retries.
          // Avoid spamming toasts on each transient close while reconnecting.
          reconnect();
        }
      });

      ws.addEventListener('error', () => {
        // error events are always followed by close, reconnect handled there
      });

      // Client-side keepalive: send a no-op ping every 25s to keep proxies alive
      keepAliveInterval = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'ping' }));
        } else {
          if (keepAliveInterval) clearInterval(keepAliveInterval);
        }
      }, 25000);
    };

    try {
      ws = new WebSocket(wsUrl);
    } catch (error: any) {
      terminal.write(coloredText.red('Failed to connect to container terminal\n\n') + error.message);
      return;
    }

    const session: TerminalSession = { terminal, ws, cols: 80, rows: 24 };
    this.#sessions.push(session);

    bindWsEvents();

    // Pipe terminal input -> WebSocket
    terminal.onData?.((data: string) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'input', data }));
      }
    });
  }

  onTerminalResize(cols: number, rows: number) {
    for (const session of this.#sessions) {
      session.cols = cols;
      session.rows = rows;

      if (session.ws.readyState === WebSocket.OPEN) {
        session.ws.send(JSON.stringify({ type: 'resize', cols, rows }));
      }
    }
  }
}
