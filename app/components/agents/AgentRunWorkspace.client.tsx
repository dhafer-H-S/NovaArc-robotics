import { useCallback, useEffect, useRef, useState } from 'react';
import { ConnectedAccounts } from './ConnectedAccounts.client';

interface AgentRunWorkspaceProps {
  agentId: string;
  agentName: string;
  agentAvatar: string;
  signInSites: string[];
}

type RunStatus = 'idle' | 'starting' | 'running' | 'awaiting_user' | 'paused' | 'done' | 'failed';

interface FeedItem {
  kind: 'thought' | 'action' | 'ask' | 'done' | 'error' | 'status';
  text: string;
}

interface Frame {
  data: string;
  url: string;
  width: number;
  height: number;
}

const STATUS_LABEL: Record<RunStatus, string> = {
  idle: 'Ready',
  starting: 'Launching browser…',
  running: 'Working…',
  awaiting_user: 'Waiting for you',
  paused: 'Paused',
  done: 'Done',
  failed: 'Failed',
};

/**
 * Side-by-side live-browser workspace: an agent chat/activity rail on the left
 * and the live browser (screenshot stream) on the right. When the agent needs a
 * human (sign-in, captcha, confirmation), the user interacts directly with the
 * browser view and clicks Continue — credentials are never sent to NovaArc.
 */
export function AgentRunWorkspace({ agentId, agentName, agentAvatar, signInSites }: AgentRunWorkspaceProps) {
  const [goal, setGoal] = useState('');
  const [started, setStarted] = useState(false);
  const [status, setStatus] = useState<RunStatus>('idle');
  const [feed, setFeed] = useState<FeedItem[]>([]);
  const [frame, setFrame] = useState<Frame | null>(null);
  const [askReason, setAskReason] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const feedRef = useRef<HTMLDivElement>(null);

  const isEmoji = !agentAvatar.startsWith('i-');
  const interactive = status === 'awaiting_user';

  useEffect(() => {
    feedRef.current?.scrollTo({ top: feedRef.current.scrollHeight, behavior: 'smooth' });
  }, [feed]);

  const pushFeed = useCallback((item: FeedItem) => {
    setFeed((f) => [...f, item]);
  }, []);

  const start = useCallback(() => {
    if (!goal.trim() || started) return;

    setStarted(true);
    setStatus('starting');
    setFeed([]);

    const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
    const url = `${proto}://${window.location.host}/api/agents/${agentId}/run/ws?goal=${encodeURIComponent(goal)}`;
    const ws = new WebSocket(url);
    wsRef.current = ws;

    ws.onopen = () => ws.send(JSON.stringify({ type: 'start', goal }));

    ws.onmessage = (event) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(event.data as string);
      } catch {
        return;
      }

      switch (msg.type) {
        case 'status':
          setStatus(msg.status as RunStatus);
          if (msg.status !== 'awaiting_user') setAskReason(null);
          break;
        case 'screenshot':
          setFrame({ data: msg.data as string, url: msg.url as string, width: msg.width as number, height: msg.height as number });
          break;
        case 'thought':
          pushFeed({ kind: 'thought', text: msg.text as string });
          break;
        case 'action':
          pushFeed({ kind: 'action', text: `${msg.tool}: ${msg.detail}` });
          break;
        case 'ask_user':
          setAskReason(msg.reason as string);
          pushFeed({ kind: 'ask', text: msg.reason as string });
          break;
        case 'done':
          pushFeed({ kind: 'done', text: msg.summary as string });
          break;
        case 'error':
          pushFeed({ kind: 'error', text: msg.message as string });
          break;
      }
    };

    ws.onclose = () => {
      setStatus((s) => (s === 'done' || s === 'failed' ? s : 'paused'));
    };
    ws.onerror = () => pushFeed({ kind: 'error', text: 'Connection error.' });
  }, [goal, started, agentId, pushFeed]);

  const send = (obj: Record<string, unknown>) => {
    try {
      wsRef.current?.send(JSON.stringify(obj));
    } catch {
      // closed
    }
  };

  const continueRun = () => {
    setAskReason(null);
    send({ type: 'user_done' });
  };

  const backToMain = () => send({ type: 'focus_main' });

  const stop = () => {
    send({ type: 'stop' });
    wsRef.current?.close();
  };

  // Map a click on the displayed image to the browser's real viewport pixels.
  const onImageClick = (e: React.MouseEvent<HTMLImageElement>) => {
    if (!interactive || !frame || !imgRef.current) return;
    const rect = imgRef.current.getBoundingClientRect();
    const x = Math.round(((e.clientX - rect.left) / rect.width) * frame.width);
    const y = Math.round(((e.clientY - rect.top) / rect.height) * frame.height);
    send({ type: 'user_click', x, y });
  };

  // Relay keystrokes to the browser while the human is in control.
  useEffect(() => {
    if (!interactive) return;

    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;

      if (e.key.length === 1) {
        send({ type: 'user_type', text: e.key });
        e.preventDefault();
      } else if (['Enter', 'Backspace', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
        send({ type: 'user_key', key: e.key });
        e.preventDefault();
      }
    };

    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [interactive]);

  return (
    <div className="flex h-full min-h-0">
      {/* Left rail: goal + activity */}
      <aside className="flex flex-col w-[360px] flex-shrink-0 border-r border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-1">
        <div className="flex items-center gap-2 px-4 py-3 border-b border-novaArc-elements-borderColor">
          <div className="w-7 h-7 rounded-lg bg-novaArc-elements-background-depth-3 flex items-center justify-center text-accent">
            {isEmoji ? agentAvatar : <div className={`${agentAvatar} w-4 h-4`} />}
          </div>
          <div className="min-w-0">
            <div className="font-medium text-sm text-novaArc-elements-textPrimary truncate">{agentName}</div>
            <div className="text-xs text-novaArc-elements-textSecondary">{STATUS_LABEL[status]}</div>
          </div>
          {started && status !== 'done' && status !== 'failed' && (
            <button onClick={stop} className="ml-auto text-xs text-novaArc-elements-textTertiary hover:text-novaArc-elements-icon-error">
              Stop
            </button>
          )}
        </div>

        {!started ? (
          <div className="p-4 space-y-3">
            <label className="block text-sm font-medium text-novaArc-elements-textPrimary">What should it do?</label>
            <textarea
              value={goal}
              onChange={(e) => setGoal(e.target.value)}
              rows={4}
              placeholder="e.g. Open LinkedIn and draft a post about my new project. I'll sign in myself."
              className="w-full px-3 py-2 rounded-lg bg-novaArc-elements-background-depth-2 border border-novaArc-elements-borderColor text-novaArc-elements-textPrimary text-sm outline-none focus:border-accent resize-none"
            />
            {signInSites.length > 0 && (
              <div className="flex items-start gap-2 p-2.5 rounded-lg bg-novaArc-elements-background-depth-2 border border-novaArc-elements-borderColor">
                <div className="i-ph:shield-check-bold w-4 h-4 text-accent mt-0.5 flex-shrink-0" />
                <p className="text-xs text-novaArc-elements-textSecondary">
                  You sign in to {signInSites.join(', ')} yourself with the site's own email/password (not the Google or
                  Apple buttons — those are blocked in automated browsers). Your password is never stored; your session
                  is saved encrypted so you don't sign in every time. Manage it under Connected accounts.
                </p>
              </div>
            )}
            <ConnectedAccounts />
            <button
              onClick={start}
              disabled={!goal.trim()}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-accent text-white text-sm font-medium hover:bg-accent/90 disabled:opacity-50"
            >
              <div className="i-ph:play-bold w-4 h-4" />
              Start
            </button>
          </div>
        ) : (
          <div ref={feedRef} className="flex-1 min-h-0 overflow-y-auto p-3 space-y-2">
            {feed.map((item, i) => (
              <FeedRow key={i} item={item} />
            ))}
          </div>
        )}

        {askReason && (
          <div className="p-3 border-t border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2">
            <div className="flex items-start gap-2 mb-2">
              <div className="i-ph:hand-bold w-4 h-4 text-amber-500 mt-0.5 flex-shrink-0" />
              <p className="text-xs text-novaArc-elements-textPrimary">{askReason}</p>
            </div>
            <p className="text-[11px] text-novaArc-elements-textTertiary mb-2">
              Take over the browser on the right (sign in / solve this), then continue.
            </p>
            <button
              onClick={continueRun}
              className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-accent text-white text-sm font-medium hover:bg-accent/90"
            >
              <div className="i-ph:check-bold w-4 h-4" />
              I'm done — continue
            </button>
          </div>
        )}
      </aside>

      {/* Right: live browser */}
      <div className="flex-1 min-w-0 flex flex-col bg-novaArc-elements-background-depth-2">
        <div className="flex items-center gap-2 px-3 py-2 border-b border-novaArc-elements-borderColor text-xs text-novaArc-elements-textSecondary">
          <div className="i-ph:globe-bold w-4 h-4" />
          <span className="truncate">{frame?.url || 'about:blank'}</span>
          {interactive && (
            <div className="ml-auto flex items-center gap-3">
              <button
                onClick={backToMain}
                className="inline-flex items-center gap-1 text-novaArc-elements-textTertiary hover:text-novaArc-elements-textPrimary"
                title="Close any popup and return to the sign-in page"
              >
                <div className="i-ph:arrow-u-up-left-bold w-3.5 h-3.5" />
                Back to login page
              </button>
              <span className="inline-flex items-center gap-1 text-amber-500">
                <div className="i-ph:cursor-click-bold w-3.5 h-3.5" />
                You control the browser
              </span>
            </div>
          )}
        </div>
        <div className="flex-1 min-h-0 flex items-center justify-center p-3 overflow-auto">
          {frame ? (
            <img
              ref={imgRef}
              src={`data:image/jpeg;base64,${frame.data}`}
              onClick={onImageClick}
              className={`max-w-full max-h-full rounded-lg border border-novaArc-elements-borderColor shadow-lg ${
                interactive ? 'cursor-crosshair ring-2 ring-amber-500/50' : ''
              }`}
              alt="Live browser"
            />
          ) : (
            <div className="text-center text-novaArc-elements-textSecondary">
              <div className="i-svg-spinners:90-ring-with-bg w-8 h-8 mx-auto mb-3 text-accent" />
              <p className="text-sm">{started ? 'Starting the browser…' : 'Enter a task and press Start.'}</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function FeedRow({ item }: { item: FeedItem }) {
  const icon =
    item.kind === 'thought'
      ? 'i-ph:brain'
      : item.kind === 'action'
        ? 'i-ph:cursor-click'
        : item.kind === 'ask'
          ? 'i-ph:hand'
          : item.kind === 'done'
            ? 'i-ph:check-circle-fill'
            : item.kind === 'error'
              ? 'i-ph:warning-circle-fill'
              : 'i-ph:info';

  const tone =
    item.kind === 'error'
      ? 'text-novaArc-elements-icon-error'
      : item.kind === 'done'
        ? 'text-green-500'
        : item.kind === 'ask'
          ? 'text-amber-500'
          : item.kind === 'thought'
            ? 'text-novaArc-elements-textSecondary'
            : 'text-novaArc-elements-textPrimary';

  return (
    <div className="flex items-start gap-2 text-xs">
      <div className={`${icon} w-3.5 h-3.5 mt-0.5 flex-shrink-0 ${tone}`} />
      <span className={`${item.kind === 'thought' ? 'italic text-novaArc-elements-textSecondary' : 'text-novaArc-elements-textPrimary'} min-w-0 break-words`}>
        {item.text}
      </span>
    </div>
  );
}
