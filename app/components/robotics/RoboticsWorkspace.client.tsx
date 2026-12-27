import { useCallback, useEffect, useMemo, useRef, useState, Suspense } from 'react';
import { useLoaderData, useRevalidator, useNavigate } from '@remix-run/react';
import { lazyWithReload } from '~/utils/lazyWithReload';
import type { BundledLanguage } from 'shiki';
import { classNames } from '~/utils/classNames';
import { Markdown } from '~/components/chat/Markdown';
import { CodeBlock } from '~/components/chat/CodeBlock';
import { normalizeChatMode, type ChatMode } from '~/lib/chat-modes';
import {
  ROBOTICS_PHASE_LABELS,
  ROBOTICS_PHASE_ORDER,
  ROBOTICS_PLATFORM_LABELS,
  isConnectionMapPlatform,
  type RoboticsPhase,
  type WiringGuide,
  type WiringGuideStep,
} from '~/lib/robotics/types';
import type { PartDefinition } from '~/lib/robotics/parts';
import { classifyConnection, connectorFor, connectAction, enrichStep } from '~/lib/robotics/wiring-guide';
import type { loader } from '~/routes/robotics.$projectId';
import styles from './terminal.module.scss';
import { categoryMeta } from './categories';
import { retailerSources } from './retailers';
import { RoboticsNavDrawer } from './RoboticsNavDrawer.client';

/** The build workspace tabs (blueprint-style), plus our Firmware tab. */
type TabKey = 'info' | 'parts' | 'wiring' | 'mech' | 'instructions' | 'firmware';

const TABS: Array<{ key: TabKey; label: string; icon: string }> = [
  { key: 'info', label: 'Info', icon: 'i-ph:image-square-bold' },
  { key: 'parts', label: 'Parts', icon: 'i-ph:list-bullets-bold' },
  { key: 'wiring', label: 'Wiring', icon: 'i-ph:graph-bold' },
  { key: 'mech', label: '3D Model', icon: 'i-ph:cube-bold' },
  { key: 'instructions', label: 'Instructions', icon: 'i-ph:file-text-bold' },
  { key: 'firmware', label: 'Firmware', icon: 'i-ph:file-code-bold' },
];

// Code-split the simulator + mermaid: heavy engines only load when actually needed.
// lazyWithReload self-heals a stale chunk 404 after a redeploy (hashed filename changed).
const RoboticsSimulation = lazyWithReload(() => import('~/components/robotics/RoboticsSimulation.client'));
const MermaidDiagram = lazyWithReload(() => import('~/components/robotics/MermaidDiagram.client'));
const RoboticsWiringGraph = lazyWithReload(() => import('~/components/robotics/RoboticsWiringGraph.client'));
const RoboticsInstructions = lazyWithReload(() => import('~/components/robotics/RoboticsInstructions.client'));
const RoboticsMech = lazyWithReload(() => import('~/components/robotics/RoboticsMech.client'));
const RoboticsCadEngine = lazyWithReload(() => import('~/components/robotics/RoboticsCadEngine.client'));

interface RoboticsQuestion {
  question: string;
  options: string[];
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  /** Interactive clarifying questions rendered as clickable cards under the bubble. */
  questions?: RoboticsQuestion[];
}

/** Extract a <roboticsQuestions> JSON block into clickable question cards. */
function parseRoboticsQuestions(raw: string): RoboticsQuestion[] {
  const m = /<roboticsQuestions>([\s\S]*?)<\/roboticsQuestions>/.exec(raw);
  if (!m) return [];
  try {
    const parsed = JSON.parse(m[1].trim());
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((q): q is RoboticsQuestion => !!q && typeof q.question === 'string' && Array.isArray(q.options))
      .map((q) => ({ question: q.question, options: q.options.map(String).slice(0, 6) }))
      .slice(0, 6);
  } catch {
    return [];
  }
}

interface Segment {
  type: 'md' | 'mermaid';
  content: string;
}

/** Split assistant prose into markdown + ```mermaid diagram segments for rendering. */
function splitMermaid(text: string): Segment[] {
  const segs: Segment[] = [];
  const re = /```mermaid\s*\n([\s\S]*?)```/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) segs.push({ type: 'md', content: text.slice(last, m.index) });
    segs.push({ type: 'mermaid', content: m[1].trim() });
    last = m.index + m[0].length;
  }
  if (last < text.length) segs.push({ type: 'md', content: text.slice(last) });
  return segs.filter((s) => s.content.trim().length > 0);
}

/** Strip robotics/build structured tags from what the user sees in the bubble. */
function cleanAssistantText(raw: string): string {
  let out = raw
    .replace(/<roboticsPhase[^>]*>\s*<\/roboticsPhase>/g, '')
    .replace(/<roboticsSpec>[\s\S]*?<\/roboticsSpec>/g, '')
    .replace(/<roboticsComponents>[\s\S]*?<\/roboticsComponents>/g, '')
    .replace(/<roboticsWiring>[\s\S]*?<\/roboticsWiring>/g, '')
    .replace(/<roboticsCad>[\s\S]*?<\/roboticsCad>/g, '')
    .replace(/<roboticsCadCode>[\s\S]*?<\/roboticsCadCode>/g, '')
    .replace(/<roboticsQuestions>[\s\S]*?<\/roboticsQuestions>/g, '')
    .replace(/<novaArcAction\s+[^>]*?filePath="([^"]*)"[^>]*>[\s\S]*?<\/novaArcAction>/g, (_m, path) => {
      const name = String(path).split('/').pop() || path;
      return `\n\`${name}\` → written to the **Firmware** panel.\n`;
    })
    .replace(/<novaArcAction[\s\S]*?<\/novaArcAction>/g, '\n_(code written to the Firmware panel)_\n')
    .replace(/<novaArcArtifact[^>]*>|<\/novaArcArtifact>/g, '');

  // Hide any block still streaming in (open tag, close tag not arrived yet) so the
  // user never sees a half-written diagram.json or firmware file dumped into chat.
  const danglers = [
    '<novaArcAction',
    '<roboticsComponents',
    '<roboticsWiring',
    '<roboticsCad',
    '<roboticsCadCode',
    '<roboticsSpec',
    '<roboticsPhase',
    '<roboticsQuestions',
    '<novaArcArtifact',
  ];
  let cut = out.length;
  for (const d of danglers) {
    const idx = out.indexOf(d);
    if (idx !== -1 && idx < cut) cut = idx;
  }
  out = out.slice(0, cut);

  return out.trim();
}

export function RoboticsWorkspace() {
  const data = useLoaderData<typeof loader>();
  const { robotics, phases, components, wiring, visuals, files } = data;
  const partDefs = (data as { partDefs?: Record<string, PartDefinition> }).partDefs ?? {};
  const revalidator = useRevalidator();
  const navigate = useNavigate();

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [activeTab, setActiveTab] = useState<TabKey>('info');
  const [chatOpen, setChatOpen] = useState(true);
  const [navOpen, setNavOpen] = useState(false);
  const [companionOpen, setCompanionOpen] = useState(false);
  const [companionGoal, setCompanionGoal] = useState('');
  const [companionBusy, setCompanionBusy] = useState(false);
  const [visualGenerating, setVisualGenerating] = useState(false);
  const [wiringGenerating, setWiringGenerating] = useState(false);
  const [instructionsGenerating, setInstructionsGenerating] = useState(false);
  const [cadGenerating, setCadGenerating] = useState(false);
  // When the AI CAD code fails after its repair attempts, fall back to the primitive
  // model so the 3D tab never dead-ends on an error. Reset whenever the code changes.
  const [cadEngineFailed, setCadEngineFailed] = useState(false);
  useEffect(() => {
    setCadEngineFailed(false);
  }, [data.cadCode]);
  const [mode, setMode] = useState<ChatMode>(normalizeChatMode(data.chatMode));
  // Chat rail width (px) — user-resizable via the drag handle, persisted across reloads.
  const [chatWidth, setChatWidth] = useState<number>(() => {
    if (typeof window === 'undefined') return 380;
    const saved = Number(window.localStorage.getItem('novaarc:robotics-chat-width'));
    return saved >= 280 && saved <= 900 ? saved : 380;
  });
  const resizingRef = useRef(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const visualRequested = useRef(false);
  const wiringRequested = useRef(false);
  const instructionsRequested = useRef(false);
  const cadRequested = useRef(false);
  const autoStartRef = useRef(false);
  const [autoStartIdea, setAutoStartIdea] = useState<string | null>(null);

  // Drag-to-resize the chat rail. Clamped to a sensible range; width persisted.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onMove = (e: MouseEvent) => {
      if (!resizingRef.current) return;
      const next = Math.min(900, Math.max(280, e.clientX));
      setChatWidth(next);
    };
    const onUp = () => {
      if (!resizingRef.current) return;
      resizingRef.current = false;
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      window.localStorage.setItem('novaarc:robotics-chat-width', String(chatWidth));
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [chatWidth]);

  const startResize = useCallback(() => {
    resizingRef.current = true;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
  }, []);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [messages]);

  // Kick off product-concept image generation once (server generates it synchronously
  // and returns; then we revalidate so the finished image appears). Fired when there's
  // an idea and no saved visual yet — but not in Ask mode (discuss-only).
  const hasSavedVisual = visuals.some((v) => !v.pending);
  useEffect(() => {
    if (visualRequested.current || hasSavedVisual || !robotics.idea || mode === 'ask') return;
    visualRequested.current = true;
    setVisualGenerating(true);
    fetch(`/api/robotics/${robotics.id}/visual`, { method: 'POST' })
      .catch(() => undefined)
      .finally(() => {
        setVisualGenerating(false);
        revalidator.revalidate();
      });
  }, [hasSavedVisual, robotics.id, robotics.idea, mode, revalidator]);

  // Auto-generate the WIRING once components exist but no diagram is saved. This makes
  // the wiring a guaranteed deliverable instead of depending on the chat emitting a
  // perfect diagram block. Runs only when idle (not mid-build) and not in Ask mode.
  useEffect(() => {
    if (wiringRequested.current || streaming || mode === 'ask') return;
    if (components.length === 0 || wiring) return;
    wiringRequested.current = true;
    setWiringGenerating(true);
    fetch(`/api/robotics/${robotics.id}/wiring`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'generate' }),
    })
      .catch(() => undefined)
      .finally(() => {
        setWiringGenerating(false);
        revalidator.revalidate();
      });
  }, [components.length, wiring, streaming, robotics.id, mode, revalidator]);

  // Auto-generate the INSTRUCTIONS checklist once the parts + wiring exist. The user
  // shouldn't have to click "Generate" — it appears on its own, like the visual.
  const hasInstructions = !!data.instructions;
  useEffect(() => {
    if (instructionsRequested.current || streaming || mode === 'ask') return;
    if (components.length === 0 || !wiring || hasInstructions) return;
    instructionsRequested.current = true;
    setInstructionsGenerating(true);
    fetch(`/api/robotics/${robotics.id}/instructions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'generate' }),
    })
      .catch(() => undefined)
      .finally(() => {
        setInstructionsGenerating(false);
        revalidator.revalidate();
      });
  }, [components.length, wiring, hasInstructions, streaming, robotics.id, mode, revalidator]);

  // Auto-generate the 3D MODEL from the CONCEPT IMAGE. We wait for the Info-page
  // concept image to be saved, then run the image-grounded CAD-kernel generator: the
  // server analyses that exact image and writes OpenCASCADE code that reproduces the
  // SAME object as a real BREP solid. Fires once per build (gated on imageAnalysis),
  // for both pure parts and electronics enclosures; the primitive model is a fallback.
  const hasCad = !!data.cad;
  const hasCadCode = !!data.cadCode;
  const hasImageAnalysis = !!data.imageAnalysis;
  useEffect(() => {
    if (cadRequested.current || streaming || mode === 'ask') return;
    // Generate once a build has a model target: a saved concept image to recreate, or
    // a component list. Gate on "no model yet" so it never loops when vision analysis
    // is unavailable. The route analyses the saved image and grounds the kernel on it.
    if (hasCadCode) return;
    const canStart = (hasSavedVisual && !!robotics.idea) || components.length > 0;
    if (!canStart) return;
    cadRequested.current = true;
    setCadGenerating(true);
    const jobs: Promise<unknown>[] = [
      fetch(`/api/robotics/${robotics.id}/cad-code`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'generate' }),
      }),
    ];
    if (components.length > 0 && !hasCad) {
      jobs.push(
        fetch(`/api/robotics/${robotics.id}/cad`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'generate' }),
        }),
      );
    }
    Promise.allSettled(jobs).finally(() => {
      setCadGenerating(false);
      revalidator.revalidate();
    });
  }, [hasSavedVisual, hasCadCode, hasCad, components.length, robotics.idea, streaming, robotics.id, mode, revalidator]);

  // Manual "Regenerate" — rebuild the CAD-kernel model on demand (the advanced path).
  const regenerateCad = useCallback(async () => {
    if (cadGenerating) return;
    setCadGenerating(true);
    try {
      await fetch(`/api/robotics/${robotics.id}/cad-code`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'generate' }),
      });
    } finally {
      setCadGenerating(false);
      revalidator.revalidate();
    }
  }, [cadGenerating, robotics.id, revalidator]);

  // Self-heal: when the CAD kernel fails to run the code, send the error back to the
  // AI to repair its own code, then revalidate so the viewer re-runs the fixed code.
  const repairCad = useCallback(
    async (error: string, code: string) => {
      if (cadGenerating) return;
      setCadGenerating(true);
      try {
        const res = await fetch(`/api/robotics/${robotics.id}/cad-code`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'repair', error, code }),
        });
        const fixed = res.ok ? ((await res.json().catch(() => null)) as { cadCode?: string } | null) : null;
        // If the repair couldn't produce new code, fall back to the primitive model so
        // the 3D tab shows something instead of dead-ending on the kernel error.
        if (!fixed?.cadCode || fixed.cadCode === code) {
          setCadEngineFailed(true);
        }
      } catch {
        setCadEngineFailed(true);
      } finally {
        setCadGenerating(false);
        revalidator.revalidate();
      }
    },
    [cadGenerating, robotics.id, revalidator],
  );

  // Seed the conversation once. A NEW project (no history) opens with the user's own
  // idea as their FIRST message, then auto-sends it so the assistant immediately
  // responds with interactive clarifying questions. Existing projects restore history.
  useEffect(() => {
    if (data.savedMessages && data.savedMessages.length > 0) {
      setMessages(
        data.savedMessages.filter((m) => m !== null).map((m) => {
          if (m.role === 'assistant') {
            // Rebuild any clarifying-question cards persisted with the message, and
            // clean them out of the visible prose.
            const questions = parseRoboticsQuestions(m.content);
            return {
              id: crypto.randomUUID(),
              role: m.role,
              content: cleanAssistantText(m.content),
              questions: questions.length ? questions : undefined,
            };
          }
          return { id: crypto.randomUUID(), role: m.role, content: m.content };
        }),
      );
    } else if (robotics.idea && robotics.idea.trim().length > 0) {
      setAutoStartIdea(robotics.idea.trim());
    } else {
      setMessages([
        {
          id: 'seed',
          role: 'assistant',
          content:
            `Hi! I'm your robotics co-builder. Tell me what you want to build — even a rough idea is fine. ` +
            `I'll ask a few quick questions, then design the whole thing: the parts to buy, how to wire them, ` +
            `a real 3D model you can spin and print, and the code to run it.`,
        },
      ]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const send = useCallback(
    async (text: string) => {
      const trimmed = text.trim();
      if (!trimmed || streaming) return;

      const userMsg: ChatMessage = { id: crypto.randomUUID(), role: 'user', content: trimmed };
      const assistantId = crypto.randomUUID();
      const history = [...messages, userMsg];
      setMessages([...history, { id: assistantId, role: 'assistant', content: '' }]);
      setInput('');
      setStreaming(true);

      try {
        const res = await fetch(`/api/robotics/${robotics.id}/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            messages: history.map((m) => ({ role: m.role, content: m.content })),
            chatMode: mode,
          }),
        });

        if (!res.body) throw new Error('No response body');
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let full = '';

        const flushLines = (lines: string[]) => {
          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed.startsWith('data:')) continue;

            const data = trimmed.slice(5).trim();
            if (!data || data === '[DONE]') continue;

            try {
              // v5 UI-message stream: only text-delta parts carry visible content.
              const part = JSON.parse(data) as { type?: string; delta?: string };
              if (part.type === 'text-delta' && typeof part.delta === 'string') {
                full += part.delta;
              }
            } catch {
              /* ignore non-JSON keepalive / protocol lines */
            }
          }
        };

        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';
          flushLines(lines);
          const visible = cleanAssistantText(full);
          setMessages((prev) => prev.map((m) => (m.id === assistantId ? { ...m, content: visible } : m)));
        }

        if (buffer) flushLines([buffer]);
        // On completion, attach any interactive clarifying questions the assistant
        // emitted so they render as clickable cards under the message.
        const questions = parseRoboticsQuestions(full);
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? { ...m, content: cleanAssistantText(full), questions: questions.length ? questions : undefined }
              : m,
          ),
        );
      } catch {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId ? { ...m, content: 'Something went wrong. Please try again.' } : m,
          ),
        );
      } finally {
        setStreaming(false);
        // Refresh the loader so newly-persisted phases/components/wiring appear.
        revalidator.revalidate();
      }
    },
    [messages, streaming, robotics.id, mode, revalidator],
  );

  // Auto-send the user's intake idea as their first message once, so the assistant
  // immediately responds with interactive clarifying questions on a fresh build.
  useEffect(() => {
    if (!autoStartIdea || autoStartRef.current) return;
    autoStartRef.current = true;
    void send(autoStartIdea);
    setAutoStartIdea(null);
  }, [autoStartIdea, send]);

  // Compile failure → ask the assistant to repair the firmware (switches to Agent so
  // it actually rewrites the .ino), passing the compiler error for context.
  const fixFirmware = useCallback(
    (compilerError: string) => {
      setMode('agent');
      setActiveTab('firmware');
      send(
        `The firmware doesn't compile for this board. Fix the sketch so it builds and runs. ` +
          `Use only APIs valid for ${ROBOTICS_PLATFORM_LABELS[robotics.platform as never] ?? robotics.platform} ` +
          `and keep the pins matching the wiring diagram.\n\nCompiler error:\n${compilerError.slice(0, 800)}`,
      );
    },
    [send, robotics.platform],
  );

  // Companion build: create a NEW project (e.g. a mobile app) seeded with this
  // robotics project's memory, then open the main builder for it.
  const startCompanion = useCallback(async () => {
    if (companionBusy) return;
    setCompanionBusy(true);
    try {
      const res = await fetch(`/api/robotics/${robotics.id}/companion`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ goal: companionGoal.trim(), buildMode: 'mobile' }),
      });
      const dataRes = (await res.json().catch(() => null)) as { redirectTo?: string } | null;
      if (dataRes?.redirectTo) {
        navigate(dataRes.redirectTo);
      }
    } finally {
      setCompanionBusy(false);
      setCompanionOpen(false);
    }
  }, [companionBusy, companionGoal, robotics.id, navigate]);

  return (
    <div className={classNames(styles.rterm, 'flex flex-col h-full min-h-0')}>
      <RoboticsNavDrawer
        open={navOpen}
        onClose={() => setNavOpen(false)}
        sessions={data.sessions}
        currentId={robotics.id}
        onCompanion={() => {
          setCompanionGoal(`A mobile app to monitor and control "${robotics.title}".`);
          setCompanionOpen(true);
        }}
      />
      {companionOpen && (
        <CompanionModal
          goal={companionGoal}
          setGoal={setCompanionGoal}
          busy={companionBusy}
          onClose={() => setCompanionOpen(false)}
          onStart={startCompanion}
        />
      )}
      {/* ── Top bar ─────────────────────────────────────────────────────── */}
      <header
        className="flex-shrink-0 flex items-center gap-3 px-4 h-14 border-b"
        style={{ borderColor: 'var(--rt-border)' }}
      >
        <button
          onClick={() => setNavOpen(true)}
          className="p-1.5 rounded-lg hover:bg-white/5 flex-shrink-0"
          style={{ color: 'var(--rt-text-2)', border: '1px solid var(--rt-border)' }}
          title="Open navigation"
          aria-label="Open navigation"
        >
          <div className="i-ph:list-bold w-4 h-4" />
        </button>
        <div className="flex items-center gap-2 min-w-0">
          <div
            className="w-7 h-7 rounded-lg flex items-center justify-center flex-shrink-0"
            style={{ background: 'var(--rt-bg-2)', border: '1px solid var(--rt-border)' }}
          >
            <div className="i-ph:cpu-bold w-4 h-4" style={{ color: 'var(--rt-accent)' }} />
          </div>
          <div className="min-w-0">
            <div className={classNames(styles.label, 'text-sm truncate')} style={{ color: 'var(--rt-text)' }}>
              {robotics.title}
            </div>
          </div>
        </div>

        {/* Tabs (centered) */}
        <div className="flex-1 flex justify-center">
          <div className={styles.tabbar} role="tablist">
            {TABS.map((t) => (
              <button
                key={t.key}
                role="tab"
                aria-selected={activeTab === t.key}
                onClick={() => setActiveTab(t.key)}
                className={classNames(styles.tab, activeTab === t.key && styles.tabActive)}
              >
                <div className={classNames(t.icon, 'w-3.5 h-3.5')} />
                <span className="hidden lg:inline">{t.label}</span>
                {tabHasContent(t.key, { components, wiring, files }) && activeTab !== t.key && (
                  <span className={styles.tabDot} />
                )}
              </button>
            ))}
          </div>
        </div>

        {/* Actions */}
        <div className="flex items-center gap-2">
          <form action={`/api/projects/${robotics.projectId}/download`} method="post">
            <button type="submit" className={styles.btnSecondary} title="Download project ZIP">
              <div className="i-ph:download-simple-bold w-4 h-4" />
              <span className="hidden md:inline">Download</span>
            </button>
          </form>
          <button className={styles.btnPrimary} title="Publish project (coming soon)" disabled>
            <div className="i-ph:globe-bold w-4 h-4" />
            <span className="hidden md:inline">Publish</span>
          </button>
        </div>
      </header>

      {/* ── Body: chat rail + tab content ───────────────────────────────── */}
      <div className="flex-1 min-h-0 flex">
        {/* Chat rail */}
        {chatOpen ? (
          <aside
            className="flex flex-col flex-shrink-0"
            style={{ width: chatWidth, minWidth: 280, background: 'var(--rt-bg-1)' }}
          >
            <div
              className="flex items-center justify-between px-4 h-11 border-b flex-shrink-0"
              style={{ borderColor: 'var(--rt-border)' }}
            >
              <span className={classNames(styles.label, 'text-xs')} style={{ color: 'var(--rt-text-2)' }}>
                Chat
              </span>
              <button
                onClick={() => setChatOpen(false)}
                className="p-1 rounded hover:bg-white/5"
                title="Collapse chat"
                style={{ color: 'var(--rt-text-3)' }}
              >
                <div className="i-ph:sidebar-simple-bold w-4 h-4" />
              </button>
            </div>

            <div ref={scrollRef} className="flex-1 min-h-0 overflow-y-auto px-4 py-4 space-y-4">
              {messages.map((m) => (
                <div key={m.id} className={classNames('text-sm', m.role === 'user' ? 'text-right' : '')}>
                  <div
                    className={classNames('inline-block rounded-xl px-3 py-2 max-w-[92%] text-left')}
                    style={
                      m.role === 'user'
                        ? { background: 'var(--rt-accent-2)', color: '#150a2e', whiteSpace: 'pre-wrap' }
                        : { background: 'var(--rt-bg-2)', color: 'var(--rt-text)', border: '1px solid var(--rt-border)' }
                    }
                  >
                    {m.role === 'assistant' ? (
                      m.content ? (
                        <AssistantContent content={m.content} />
                      ) : (
                        <span style={{ color: 'var(--rt-text-3)' }}>{streaming ? '…' : ''}</span>
                      )
                    ) : (
                      m.content
                    )}
                  </div>
                  {m.role === 'assistant' && m.questions && m.questions.length > 0 && (
                    <QuestionsCard questions={m.questions} disabled={streaming} onSubmit={send} />
                  )}
                </div>
              ))}
            </div>

            <form
              className="flex-shrink-0 p-3 border-t"
              style={{ borderColor: 'var(--rt-border)' }}
              onSubmit={(e) => {
                e.preventDefault();
                send(input);
              }}
            >
              <textarea
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                    e.preventDefault();
                    send(input);
                  }
                }}
                rows={2}
                placeholder={mode === 'ask' ? 'Ask anything about your build…' : 'Describe a change to your build…'}
                className="w-full resize-none rounded-lg px-3 py-2 text-sm focus:outline-none"
                style={{ background: 'var(--rt-bg-2)', border: '1px solid var(--rt-border)', color: 'var(--rt-text)' }}
              />
              <div className="mt-2 flex items-center justify-between gap-2">
                <div
                  className="inline-flex items-center rounded-lg p-0.5"
                  style={{ background: 'var(--rt-bg-2)', border: '1px solid var(--rt-border)' }}
                >
                  <ModeToggle mode={mode} onChange={setMode} />
                </div>
                <button
                  type="submit"
                  disabled={streaming || !input.trim()}
                  className={styles.btnPrimary}
                  style={{ opacity: streaming || !input.trim() ? 0.5 : 1 }}
                >
                  {streaming ? <div className="i-ph:circle-notch-bold w-4 h-4 animate-spin" /> : 'Send'}
                </button>
              </div>
            </form>
          </aside>
        ) : (
          <button
            onClick={() => setChatOpen(true)}
            className="flex-shrink-0 w-11 border-r flex items-start justify-center pt-4 hover:bg-white/5"
            style={{ borderColor: 'var(--rt-border)', color: 'var(--rt-text-3)' }}
            title="Open chat"
          >
            <div className="i-ph:chat-circle-bold w-5 h-5" />
          </button>
        )}

        {/* Drag handle to resize the chat rail (double-click to reset). */}
        {chatOpen && (
          <div
            onMouseDown={startResize}
            onDoubleClick={() => setChatWidth(380)}
            className="flex-shrink-0 w-1.5 cursor-col-resize group relative"
            style={{ background: 'var(--rt-border)' }}
            title="Drag to resize · double-click to reset"
            role="separator"
            aria-orientation="vertical"
          >
            <div
              className="absolute inset-y-0 -left-1 -right-1 group-hover:bg-white/10"
              style={{ transition: 'background 0.12s' }}
            />
          </div>
        )}

        {/* Tab content */}
        <main className="flex-1 min-w-0 flex flex-col" style={{ background: 'var(--rt-bg)' }}>
          <div className="flex-1 min-h-0 overflow-y-auto">
            {activeTab === 'info' && (
              <InfoTab
                robotics={robotics}
                roboticsId={robotics.id}
                info={data.info}
                visuals={visuals}
                generating={visualGenerating}
                phases={phases}
              />
            )}
            {activeTab === 'parts' && <PartsTab components={components} roboticsId={robotics.id} />}
            {activeTab === 'wiring' && (
              <WiringTab
                wiring={wiring}
                wiringGuide={data.wiringGuide}
                simulatable={robotics.simulatable}
                platform={robotics.platform}
                roboticsId={robotics.id}
                partDefs={partDefs}
                generating={wiringGenerating}
                hasFirmware={files.some((f) => f.path.toLowerCase().endsWith('.ino'))}
                onFixFirmware={fixFirmware}
              />
            )}
            {activeTab === 'mech' && (
              <Suspense
                fallback={
                  <div className="h-full flex items-center justify-center text-xs" style={{ color: 'var(--rt-text-3)' }}>
                    <div className="i-ph:circle-notch-bold w-4 h-4 animate-spin mr-2" />
                    Loading 3D…
                  </div>
                }
              >
                {data.cadCode && !cadEngineFailed ? (
                  <RoboticsCadEngine
                    code={data.cadCode}
                    projectTitle={robotics.title}
                    generating={cadGenerating}
                    fromImage={hasImageAnalysis}
                    onRegenerate={regenerateCad}
                    onRepair={repairCad}
                    onExhausted={() => setCadEngineFailed(true)}
                  />
                ) : (
                  <RoboticsMech
                    components={components}
                    projectTitle={robotics.title}
                    cad={data.cad}
                    generating={cadGenerating}
                    onRegenerate={regenerateCad}
                  />
                )}
              </Suspense>
            )}
            {activeTab === 'instructions' && (
              <Suspense
                fallback={
                  <div className="h-full flex items-center justify-center text-xs" style={{ color: 'var(--rt-text-3)' }}>
                    <div className="i-ph:circle-notch-bold w-4 h-4 animate-spin mr-2" />
                    Loading…
                  </div>
                }
              >
                <RoboticsInstructions
                  roboticsId={robotics.id}
                  instructions={data.instructions}
                  generating={instructionsGenerating}
                />
              </Suspense>
            )}
            {activeTab === 'firmware' && (
              <div className="p-5">
                <FirmwarePanel projectId={robotics.projectId} files={files} />
              </div>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}

/** Which tabs currently have persisted content (drives the status dot). */
function tabHasContent(
  key: TabKey,
  data: { components: unknown[]; wiring: unknown; files: unknown[] },
): boolean {
  if (key === 'parts') return data.components.length > 0;
  if (key === 'wiring') return !!data.wiring;
  if (key === 'firmware') return data.files.length > 0;
  return false;
}

/** Edit / Ask segmented toggle for the chat (Edit mutates the build; Ask is Q&A). */
function ModeToggle({ mode, onChange }: { mode: ChatMode; onChange: (m: ChatMode) => void }) {
  const modes: Array<{ key: ChatMode; label: string; icon: string; title: string }> = [
    { key: 'plan', label: 'Plan', icon: 'i-ph:list-checks-bold', title: 'Plan — interview + propose, build after you approve' },
    { key: 'agent', label: 'Agent', icon: 'i-ph:pencil-simple-bold', title: 'Agent — build and modify as we go' },
    { key: 'ask', label: 'Ask', icon: 'i-ph:chat-circle-bold', title: 'Ask — discuss only, nothing is built' },
  ];
  return (
    <>
      {modes.map((m) => (
        <button
          key={m.key}
          type="button"
          onClick={() => onChange(m.key)}
          className="px-2.5 py-1.5 rounded-md text-xs inline-flex items-center gap-1"
          style={mode === m.key ? { background: 'var(--rt-accent)', color: '#06210f', fontWeight: 600 } : { color: 'var(--rt-text-3)' }}
          title={m.title}
        >
          <div className={classNames(m.icon, 'w-3.5 h-3.5')} />
          {m.label}
        </button>
      ))}
    </>
  );
}

/** Modal to start a companion build seeded with this project's memory. */
function CompanionModal({
  goal,
  setGoal,
  busy,
  onClose,
  onStart,
}: {
  goal: string;
  setGoal: (v: string) => void;
  busy: boolean;
  onClose: () => void;
  onStart: () => void;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,0.55)' }}>
      <div
        className={classNames(styles.rterm, 'w-full max-w-md rounded-xl p-5')}
        style={{ background: 'var(--rt-bg-1)', border: '1px solid var(--rt-border)' }}
      >
        <div className="flex items-center gap-2 mb-1">
          <div className="i-ph:link-bold w-5 h-5" style={{ color: 'var(--rt-accent)' }} />
          <span className={classNames(styles.label, 'text-sm')} style={{ color: 'var(--rt-text)' }}>
            Build companion app
          </span>
        </div>
        <p className="text-xs mb-3" style={{ color: 'var(--rt-text-3)' }}>
          Starts a new NovaArc build seeded with this project's memory — its platform, components,
          communication interfaces and firmware — so the two work together.
        </p>
        <textarea
          value={goal}
          onChange={(e) => setGoal(e.target.value)}
          rows={3}
          placeholder="Describe what you want to build (e.g. a mobile app to control the robot)…"
          className="w-full rounded-lg px-3 py-2 text-sm focus:outline-none resize-none"
          style={{ background: 'var(--rt-bg-2)', border: '1px solid var(--rt-border)', color: 'var(--rt-text)' }}
        />
        <div className="flex items-center justify-end gap-2 mt-4">
          <button className={styles.btnGhost} onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button className={styles.btnPrimary} onClick={onStart} disabled={busy || !goal.trim()}>
            {busy ? <div className="i-ph:circle-notch-bold w-4 h-4 animate-spin" /> : <div className="i-ph:arrow-right-bold w-4 h-4" />}
            {busy ? 'Creating…' : 'Start build'}
          </button>
        </div>
      </div>
    </div>
  );
}

function InfoTab({
  robotics,
  roboticsId,
  info,
  visuals,
  generating,
  phases,
}: {
  robotics: { title: string; platform: string; origin: string; idea: string };
  roboticsId: string;
  info: { tags: string[]; summary: string; imagePrompt: string; notes: string };
  visuals: Array<{ id: string; url: string; name: string | null; pending?: boolean }>;
  generating?: boolean;
  phases: Array<{ phase: string; status: string; summary: string | null }>;
}) {
  const [active, setActive] = useState(0);
  const [tags, setTags] = useState<string[]>(info.tags);
  const [tagInput, setTagInput] = useState('');
  const [summary, setSummary] = useState(info.summary || robotics.idea);
  const [editingSummary, setEditingSummary] = useState(false);
  const [regen, setRegen] = useState(false);
  const [regenImg, setRegenImg] = useState(false);
  const [prompt, setPrompt] = useState(info.imagePrompt);
  const [notes, setNotes] = useState(info.notes);
  const revalidator = useRevalidator();
  const hero = visuals[active] ?? visuals[0];
  const doneCount = phases.filter((p) => p.status === 'done').length;

  const persist = (action: string, payload: Record<string, unknown>) =>
    fetch(`/api/robotics/${roboticsId}/info`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, ...payload }),
    }).catch(() => undefined);

  const commitTags = (next: string[]) => {
    setTags(next);
    void persist('tags', { tags: next });
  };
  const addTag = () => {
    const t = tagInput.trim();
    if (!t || tags.includes(t)) return;
    commitTags([...tags, t]);
    setTagInput('');
  };
  const regenSummary = async () => {
    setRegen(true);
    try {
      const res = await fetch(`/api/robotics/${roboticsId}/info`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'regenerateSummary' }),
      });
      const data = (await res.json().catch(() => null)) as { info?: { summary?: string } } | null;
      if (data?.info?.summary) setSummary(data.info.summary);
    } finally {
      setRegen(false);
    }
  };

  // Force a fresh concept image (overwrites the saved one) — e.g. to fix a wrong render.
  const regenImage = async () => {
    if (regenImg) return;
    setRegenImg(true);
    try {
      await fetch(`/api/robotics/${roboticsId}/visual`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ force: true }),
      });
    } finally {
      setRegenImg(false);
      revalidator.revalidate();
    }
  };

  return (
    <div className="p-6 max-w-5xl">
      <div className="grid md:grid-cols-2 gap-6">
        {/* Render + thumbnails */}
        <div>
          <div
            className="relative rounded-xl overflow-hidden aspect-square flex items-center justify-center"
            style={{ background: 'var(--rt-bg-1)', border: '1px solid var(--rt-border)' }}
          >
            {hero ? (
              <img src={hero.url} alt={hero.name ?? 'AI render'} className="w-full h-full object-contain" />
            ) : generating || regenImg ? (
              <div className="flex flex-col items-center gap-2" style={{ color: 'var(--rt-text-3)' }}>
                <div className="i-ph:circle-notch-bold w-7 h-7 animate-spin" />
                <span className="text-xs">Generating render…</span>
              </div>
            ) : (
              <div className="flex flex-col items-center gap-2" style={{ color: 'var(--rt-text-3)' }}>
                <div className="i-ph:image w-8 h-8" />
                <span className="text-xs">Render appears here</span>
              </div>
            )}
            {hero && (
              <button
                onClick={regenImage}
                disabled={regenImg}
                title="Regenerate the concept image"
                className="absolute top-2 right-2 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs"
                style={{ background: 'rgba(11,18,32,0.72)', border: '1px solid var(--rt-border)', color: 'var(--rt-text-2)', backdropFilter: 'blur(4px)' }}
              >
                <div className={classNames(regenImg ? 'i-ph:circle-notch-bold animate-spin' : 'i-ph:arrows-clockwise-bold', 'w-3.5 h-3.5')} />
                {regenImg ? 'Generating…' : 'Regenerate'}
              </button>
            )}
          </div>
          {visuals.length > 1 && (
            <div className="flex gap-2 mt-3">
              {visuals.slice(0, 6).map((v, i) => (
                <button
                  key={v.id}
                  onClick={() => setActive(i)}
                  className="w-14 h-14 rounded-lg overflow-hidden flex-shrink-0"
                  style={{ border: `1px solid ${i === active ? 'var(--rt-accent)' : 'var(--rt-border)'}` }}
                >
                  <img src={v.url} alt="" className="w-full h-full object-cover" />
                </button>
              ))}
            </div>
          )}
          {/* Image prompt (editable) */}
          <div className="mt-3">
            <div className={classNames(styles.label, 'text-[11px] mb-1')} style={{ color: 'var(--rt-text-3)' }}>
              Image Prompt
            </div>
            <input
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onBlur={() => persist('imagePrompt', { imagePrompt: prompt })}
              placeholder="Prompt used to render the concept image…"
              className="w-full rounded-lg px-3 py-2 text-xs focus:outline-none"
              style={{ background: 'var(--rt-bg-2)', border: '1px solid var(--rt-border)', color: 'var(--rt-text-2)' }}
            />
          </div>
        </div>

        {/* Meta */}
        <div className="space-y-5">
          <div className="flex flex-wrap gap-2">
            <span className={styles.chip}>
              <div className="i-ph:cpu-bold w-3.5 h-3.5" style={{ color: 'var(--cat-compute)' }} />
              {ROBOTICS_PLATFORM_LABELS[robotics.platform as never] ?? robotics.platform}
            </span>
            <span className={styles.chip}>
              <div className="i-ph:flag-bold w-3.5 h-3.5" style={{ color: 'var(--rt-accent)' }} />
              {robotics.origin === 'improve' ? 'Improve existing' : 'From scratch'}
            </span>
            <span className={styles.chip}>
              <div className="i-ph:check-circle-bold w-3.5 h-3.5" style={{ color: 'var(--rt-accent)' }} />
              {doneCount}/{phases.length} phases
            </span>
          </div>

          {/* Tags (editable) */}
          <div>
            <div className={classNames(styles.label, 'text-xs mb-2')} style={{ color: 'var(--rt-text-3)' }}>
              Tags
            </div>
            <div className="flex flex-wrap gap-1.5 items-center">
              {tags.map((t) => (
                <span
                  key={t}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px]"
                  style={{ background: 'var(--rt-bg-2)', border: '1px solid var(--rt-border-strong)', color: 'var(--rt-text-2)' }}
                >
                  {t}
                  <button onClick={() => commitTags(tags.filter((x) => x !== t))} title="Remove tag" style={{ color: 'var(--rt-text-3)' }}>
                    <div className="i-ph:x-bold w-3 h-3" />
                  </button>
                </span>
              ))}
              <span
                className="inline-flex items-center rounded-md"
                style={{ background: 'var(--rt-bg-2)', border: '1px dashed var(--rt-border-strong)' }}
              >
                <input
                  value={tagInput}
                  onChange={(e) => setTagInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addTag();
                    }
                  }}
                  placeholder="add tag"
                  className="bg-transparent px-2 py-1 text-[11px] focus:outline-none w-20"
                  style={{ color: 'var(--rt-text)' }}
                />
                <button onClick={addTag} disabled={!tagInput.trim()} className="px-1.5" style={{ color: 'var(--rt-accent)' }} title="Add tag">
                  <div className="i-ph:plus-bold w-3 h-3" />
                </button>
              </span>
            </div>
          </div>

          {/* AI summary (regenerate + edit) */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <div className={classNames(styles.label, 'text-xs')} style={{ color: 'var(--rt-text-3)' }}>
                AI Summary
              </div>
              <div className="flex items-center gap-1">
                <button onClick={() => setEditingSummary((v) => !v)} className="p-1 rounded hover:bg-white/5" title="Edit summary" style={{ color: 'var(--rt-text-3)' }}>
                  <div className="i-ph:pencil-simple-bold w-3.5 h-3.5" />
                </button>
                <button onClick={regenSummary} disabled={regen} className="p-1 rounded hover:bg-white/5" title="Regenerate summary" style={{ color: 'var(--rt-text-3)' }}>
                  <div className={classNames(regen ? 'i-ph:circle-notch-bold animate-spin' : 'i-ph:arrows-clockwise-bold', 'w-3.5 h-3.5')} />
                </button>
              </div>
            </div>
            {editingSummary ? (
              <textarea
                value={summary}
                onChange={(e) => setSummary(e.target.value)}
                onBlur={() => {
                  setEditingSummary(false);
                  void persist('summary', { summary });
                }}
                rows={4}
                className="w-full rounded-lg px-3 py-2 text-sm focus:outline-none resize-none"
                style={{ background: 'var(--rt-bg-2)', border: '1px solid var(--rt-border)', color: 'var(--rt-text)' }}
                autoFocus
              />
            ) : (
              <p className="text-sm leading-relaxed" style={{ color: 'var(--rt-text-2)' }}>
                {summary || 'Describe your build in the chat, then regenerate a summary.'}
              </p>
            )}
          </div>

          {/* Notes */}
          <div>
            <div className={classNames(styles.label, 'text-xs mb-1.5')} style={{ color: 'var(--rt-text-3)' }}>
              Notes
            </div>
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              onBlur={() => persist('notes', { notes })}
              rows={4}
              placeholder="Add notes about your project…"
              className="w-full rounded-lg px-3 py-2 text-sm focus:outline-none resize-none"
              style={{ background: 'var(--rt-bg-2)', border: '1px solid var(--rt-border)', color: 'var(--rt-text)' }}
            />
          </div>

          {/* Phase strip */}
          <div>
            <div className={classNames(styles.label, 'text-xs mb-2')} style={{ color: 'var(--rt-text-3)' }}>
              Build Progress
            </div>
            <div className="flex flex-wrap gap-1.5">
              {ROBOTICS_PHASE_ORDER.map((phase) => {
                const p = phases.find((x) => x.phase === phase);
                const status = p?.status ?? 'pending';
                const done = status === 'done';
                const activeP = status === 'active';
                return (
                  <span
                    key={phase}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px]"
                    style={{
                      background: 'var(--rt-bg-2)',
                      border: `1px solid ${done ? 'var(--rt-accent)' : 'var(--rt-border)'}`,
                      color: done ? 'var(--rt-accent)' : activeP ? 'var(--rt-text)' : 'var(--rt-text-3)',
                    }}
                  >
                    <div
                      className={classNames(
                        'w-3 h-3',
                        done ? 'i-ph:check-circle-fill' : activeP ? 'i-ph:circle-notch-bold animate-spin' : 'i-ph:circle',
                      )}
                    />
                    {ROBOTICS_PHASE_LABELS[phase]}
                  </span>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function PartsTab({
  components,
  roboticsId,
}: {
  components: Array<{
    id: string;
    name: string;
    category: string | null;
    quantity: number;
    spec: string | null;
    purpose: string | null;
    estPriceUsd: number | null;
    buyUrl: string | null;
  }>;
  roboticsId: string;
}) {
  const [query, setQuery] = useState('');
  const filtered = components.filter(
    (c) =>
      !query.trim() ||
      c.name.toLowerCase().includes(query.toLowerCase()) ||
      (c.category ?? '').toLowerCase().includes(query.toLowerCase()),
  );
  const total = components.reduce((s, c) => s + (c.estPriceUsd ?? 0) * c.quantity, 0);

  if (components.length === 0) {
    return (
      <div className="p-6">
        <EmptyPanel icon="i-ph:list-bullets" text="Your bill of materials appears here after brainstorming." />
      </div>
    );
  }

  return (
    <div className="p-6">
      {/* Search + actions */}
      <div className="flex items-center gap-3 mb-4">
        <div
          className="flex-1 flex items-center gap-2 rounded-lg px-3 py-2"
          style={{ background: 'var(--rt-bg-1)', border: '1px solid var(--rt-border)' }}
        >
          <div className="i-ph:magnifying-glass w-4 h-4" style={{ color: 'var(--rt-text-3)' }} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search parts…"
            className="flex-1 bg-transparent text-sm focus:outline-none"
            style={{ color: 'var(--rt-text)' }}
          />
        </div>
        <a href={`/api/robotics/${roboticsId}/bom.csv`} className={styles.btnGhost}>
          <div className="i-ph:download-simple-bold w-4 h-4" />
          CSV
        </a>
      </div>

      {/* Table header */}
      <div
        className="grid items-center gap-3 px-3 py-2 text-[11px]"
        style={{ gridTemplateColumns: '1fr 48px 88px 150px 96px', color: 'var(--rt-text-3)' }}
      >
        <span className={styles.label}>Part</span>
        <span className={classNames(styles.label, 'text-center')}>Qty</span>
        <span className={classNames(styles.label, 'text-right')}>Unit</span>
        <span className={styles.label}>Source</span>
        <span className={classNames(styles.label, 'text-right')}>Subtotal</span>
      </div>
      <div style={{ borderBottom: '1px solid var(--rt-border-strong)' }} />

      {/* Rows */}
      <div>
        {filtered.map((c) => {
          const meta = categoryMeta(c.category);
          const sources = retailerSources(c.name);
          return (
            <div
              key={c.id}
              className="grid items-center gap-3 px-3 py-3"
              style={{ gridTemplateColumns: '1fr 48px 88px 150px 96px', borderBottom: '1px solid var(--rt-border)' }}
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-semibold truncate" style={{ color: 'var(--rt-text)' }}>
                    {c.name}
                  </span>
                  <span
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] flex-shrink-0"
                    style={{ color: meta.color, border: `1px solid ${meta.color}55`, background: `${meta.color}12` }}
                  >
                    <div className={classNames(meta.icon, 'w-3 h-3')} />
                    {meta.label}
                  </span>
                </div>
                {(c.purpose || c.spec) && (
                  <div className="text-xs truncate mt-0.5" style={{ color: 'var(--rt-text-3)' }}>
                    {c.purpose || c.spec}
                  </div>
                )}
              </div>
              <div className="text-center text-sm" style={{ color: 'var(--rt-text-2)' }}>
                {c.quantity}
              </div>
              <div className="text-right text-sm" style={{ color: 'var(--rt-text-2)' }}>
                {c.estPriceUsd != null ? `~$${c.estPriceUsd.toFixed(2)}` : '—'}
              </div>
              <div className="flex flex-wrap gap-1">
                {sources.map((s) => (
                  <a
                    key={s.name}
                    href={s.url}
                    target="_blank"
                    rel="noreferrer"
                    className="px-1.5 py-0.5 rounded text-[10px] font-semibold"
                    style={{ background: s.bg, color: s.color }}
                    title={`Search ${s.name}`}
                  >
                    {s.name}
                  </a>
                ))}
              </div>
              <div className="text-right text-sm font-semibold" style={{ color: 'var(--rt-text)' }}>
                {c.estPriceUsd != null ? `~$${(c.estPriceUsd * c.quantity).toFixed(2)}` : '—'}
              </div>
            </div>
          );
        })}
      </div>

      {/* Total */}
      <div className="flex items-center justify-between px-3 py-4 mt-2">
        <span className={classNames(styles.label, 'text-xs')} style={{ color: 'var(--rt-text-3)' }}>
          Total Estimated Cost
        </span>
        <span className="text-lg font-bold" style={{ color: 'var(--rt-text)' }}>
          ~${total.toFixed(2)}
        </span>
      </div>
    </div>
  );
}

function WiringTab({
  wiring,
  wiringGuide,
  simulatable,
  platform,
  roboticsId,
  partDefs,
  generating,
  hasFirmware,
  onFixFirmware,
}: {
  wiring: { diagramJson: string | null; notes: string | null; revision: number } | null;
  wiringGuide?: WiringGuide | null;
  simulatable: boolean;
  platform: string;
  roboticsId: string;
  partDefs?: Record<string, PartDefinition>;
  generating?: boolean;
  hasFirmware: boolean;
  onFixFirmware?: (compilerError: string) => void;
}) {
  // Default to the beginner-friendly "Simple" view; Diagram/Simulate are advanced.
  const [view, setView] = useState<'simple' | 'graph' | 'sim'>('simple');
  const canSimulate = simulatable && !!wiring?.diagramJson;

  if (!wiring?.diagramJson) {
    return (
      <div className="p-6">
        {generating ? (
          <div className="h-full flex flex-col items-center justify-center text-center py-16" style={{ color: 'var(--rt-text-3)' }}>
            <div className="i-ph:circuitry-bold w-10 h-10 mb-3" style={{ color: 'var(--rt-accent)' }} />
            <div className={classNames(styles.label, 'text-sm mb-1')} style={{ color: 'var(--rt-text-2)' }}>
              Designing the wiring…
            </div>
            <div className="text-xs max-w-xs flex items-center gap-1.5 mt-1">
              <div className="i-ph:circle-notch-bold w-3.5 h-3.5 animate-spin" />
              Routing power, ground and data for every part.
            </div>
          </div>
        ) : (
          <EmptyPanel icon="i-ph:graph" text="The wiring diagram is generated automatically once parts are chosen." />
        )}
      </div>
    );
  }

  const tabs: Array<{ key: 'simple' | 'graph' | 'sim'; label: string; icon: string }> = [
    { key: 'simple', label: 'Simple', icon: 'i-ph:hand-pointing-bold' },
    { key: 'graph', label: 'Diagram', icon: 'i-ph:graph-bold' },
    ...(canSimulate ? [{ key: 'sim' as const, label: 'Simulate', icon: 'i-ph:play-circle-bold' }] : []),
  ];

  return (
    <div className="h-full flex flex-col min-h-0">
      <div
        className="flex items-center gap-1 px-4 h-11 flex-shrink-0 border-b"
        style={{ borderColor: 'var(--rt-border)', background: 'var(--rt-bg-1)' }}
      >
        <div
          className="inline-flex items-center rounded-lg p-0.5"
          style={{ background: 'var(--rt-bg-2)', border: '1px solid var(--rt-border)' }}
        >
          {tabs.map((t) => (
            <button
              key={t.key}
              onClick={() => setView(t.key)}
              className="px-3 py-1.5 rounded-md text-xs inline-flex items-center gap-1.5"
              style={view === t.key ? { background: 'var(--rt-accent)', color: '#06210f', fontWeight: 600 } : { color: 'var(--rt-text-3)' }}
            >
              <div className={classNames(t.icon, 'w-3.5 h-3.5')} />
              {t.label}
            </button>
          ))}
        </div>
        {view === 'simple' && (
          <span className="text-[11px] ml-2" style={{ color: 'var(--rt-text-3)' }}>
            {isConnectionMapPlatform(platform as never)
              ? 'Plain-language cable harness — connect the parts in order.'
              : 'Plain-language, step-by-step — no electronics knowledge needed.'}
          </span>
        )}
        {view === 'graph' && isConnectionMapPlatform(platform as never) && (
          <span className="text-[11px] ml-2" style={{ color: 'var(--rt-text-3)' }}>
            System connection map — modules linked by real interfaces (USB, UART, CAN, power). No breadboard simulation on this platform.
          </span>
        )}
      </div>

      {view === 'simple' ? (
        <div className="flex-1 min-h-0 overflow-y-auto">
          <SimpleWiring
            guide={wiringGuide ?? null}
            diagramJson={wiring.diagramJson}
            connectionMap={isConnectionMapPlatform(platform as never)}
          />
        </div>
      ) : view === 'graph' ? (
        <div className="flex-1 min-h-0">
          <Suspense
            fallback={
              <div className="h-full flex items-center justify-center text-xs" style={{ color: 'var(--rt-text-3)' }}>
                <div className="i-ph:circle-notch-bold w-4 h-4 animate-spin mr-2" />
                Loading graph…
              </div>
            }
          >
            <RoboticsWiringGraph
              roboticsId={roboticsId}
              diagramJson={wiring.diagramJson}
              partDefs={partDefs ?? {}}
            />
          </Suspense>
        </div>
      ) : (
        <div className="flex-1 min-h-0 overflow-y-auto p-5">
          <WiringPanel
            wiring={wiring}
            simulatable={simulatable}
            platform={platform}
            roboticsId={roboticsId}
            partDefs={partDefs}
            hasFirmware={hasFirmware}
            onFixFirmware={onFixFirmware}
          />
        </div>
      )}
    </div>
  );
}

/** Plain-colour dot + label used in the beginner wiring guide. */
const WIRE_SWATCH: Record<string, string> = {
  red: '#ef4444',
  black: '#1f2937',
  green: '#22c55e',
  blue: '#3b82f6',
  yellow: '#eab308',
  orange: '#f97316',
  white: '#e5e7eb',
  gray: '#9ca3af',
  purple: '#a855f7',
  brown: '#92400e',
};

/**
 * Beginner-friendly wiring view: a numbered "connect this to that" list grouped by
 * what each connection carries (power / ground / signal), with colour dots, the real
 * connector to use (jumper wire, XT60 lead, USB-C cable, servo lead…) and a plain-
 * language purpose — so a non-engineer can follow it. Platform-aware: advanced
 * builds (Jetson/Pi/drones) are described as a real cable harness, not a breadboard.
 */
function SimpleWiring({
  guide,
  diagramJson,
  connectionMap,
}: {
  guide: WiringGuide | null;
  diagramJson: string;
  connectionMap: boolean;
}) {
  const derived = useMemo(() => (guide ? null : deriveSimpleSteps(diagramJson, connectionMap)), [guide, diagramJson, connectionMap]);
  // Always ensure every step has a correct kind + connector (fills gaps the model left).
  const steps = useMemo(
    () => (guide?.steps ?? derived ?? []).map((s) => enrichStep(s, connectionMap)),
    [guide, derived, connectionMap],
  );

  if (steps.length === 0) {
    return (
      <div className="p-6">
        <EmptyPanel icon="i-ph:hand-pointing" text="A plain-language wiring guide appears here once the wiring is ready." />
      </div>
    );
  }

  const kindMeta: Record<WiringGuideStep['kind'], { label: string; icon: string; color: string; hint: string }> = {
    power: { label: 'Power', icon: 'i-ph:lightning-bold', color: '#ef4444', hint: 'Delivers electricity to each part' },
    ground: { label: 'Ground', icon: 'i-ph:arrow-line-down-bold', color: '#64748b', hint: 'Completes the circuit (the “−” return)' },
    data: {
      label: connectionMap ? 'Data & cables' : 'Signal',
      icon: 'i-ph:wave-sine-bold',
      color: '#22c55e',
      hint: 'Carries information between parts',
    },
  };
  const order: WiringGuideStep['kind'][] = ['power', 'ground', 'data'];
  const defaultIntro = connectionMap
    ? `This build is a system of ${steps.length} connections — real cables and connectors, not a breadboard. Make them in order: power and battery first, then grounds, then the data cables.`
    : `You'll make ${steps.length} connections with jumper wires. Follow them top to bottom — each row is one wire.`;
  let n = 0;

  return (
    <div className="p-5 max-w-3xl mx-auto">
      <div className="flex items-start gap-2 mb-5">
        <div className="i-ph:info-bold w-4 h-4 mt-0.5 flex-shrink-0" style={{ color: 'var(--rt-accent)' }} />
        <p className="text-sm" style={{ color: 'var(--rt-text-2)' }}>
          {guide?.intro ?? defaultIntro}
        </p>
      </div>

      {order.map((kind) => {
        const group = steps.filter((s) => s.kind === kind);
        if (group.length === 0) return null;
        const meta = kindMeta[kind];
        return (
          <div key={kind} className="mb-6">
            <div className="flex items-center gap-2 mb-2">
              <div className={classNames(meta.icon, 'w-4 h-4')} style={{ color: meta.color }} />
              <span className={classNames(styles.label, 'text-xs')} style={{ color: 'var(--rt-text-2)' }}>
                {meta.label}
              </span>
              <span className="text-[11px]" style={{ color: 'var(--rt-text-3)' }}>
                {meta.hint}
              </span>
            </div>
            <div className="space-y-2">
              {group.map((s, i) => {
                n += 1;
                const swatch = WIRE_SWATCH[s.wireColor] ?? '#9ca3af';
                const connector = s.connector || connectorFor(s.fromPin, s.toPin, s.kind, connectionMap);
                const verb = connectAction(connector);
                return (
                  <div
                    key={`${kind}-${i}`}
                    className={classNames(styles.card, 'flex items-center gap-3 p-3')}
                  >
                    <div
                      className="w-6 h-6 rounded-full flex items-center justify-center text-[11px] font-bold flex-shrink-0"
                      style={{ background: 'var(--rt-bg-2)', color: 'var(--rt-text-2)', border: '1px solid var(--rt-border)' }}
                    >
                      {n}
                    </div>
                    <div className="flex items-center gap-1.5 flex-shrink-0 w-28" title={`${connector} (${s.wireColor})`}>
                      <span
                        className="w-3 h-3 rounded-full flex-shrink-0"
                        style={{ background: swatch, border: s.wireColor === 'white' ? '1px solid var(--rt-border)' : 'none' }}
                      />
                      <span className="text-[11px] leading-tight" style={{ color: 'var(--rt-text-3)' }}>
                        <span style={{ color: 'var(--rt-text-2)' }}>{verb}</span> {connector}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 min-w-0 flex-1 flex-wrap">
                      <span className="inline-flex items-baseline gap-1 text-sm" style={{ color: 'var(--rt-text)' }}>
                        <strong>{s.fromPart}</strong>
                        <span className="text-xs" style={{ color: 'var(--rt-text-3)' }}>{s.fromPin}</span>
                      </span>
                      <div className="i-ph:arrow-right-bold w-3.5 h-3.5 flex-shrink-0" style={{ color: meta.color }} />
                      <span className="inline-flex items-baseline gap-1 text-sm" style={{ color: 'var(--rt-text)' }}>
                        <strong>{s.toPart}</strong>
                        <span className="text-xs" style={{ color: 'var(--rt-text-3)' }}>{s.toPin}</span>
                      </span>
                    </div>
                    {s.purpose && (
                      <span className="text-xs hidden md:block flex-shrink-0 max-w-[36%] text-right" style={{ color: 'var(--rt-text-3)' }}>
                        {s.purpose}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}

      {guide?.tips && guide.tips.length > 0 && (
        <div className={classNames(styles.card, 'p-4 mt-2')}>
          <div className="flex items-center gap-1.5 mb-2">
            <div className="i-ph:lightbulb-bold w-4 h-4" style={{ color: '#eab308' }} />
            <span className={classNames(styles.label, 'text-xs')} style={{ color: 'var(--rt-text-2)' }}>
              Good to know
            </span>
          </div>
          <ul className="space-y-1.5">
            {guide.tips.map((t, i) => (
              <li key={i} className="text-sm flex items-start gap-2" style={{ color: 'var(--rt-text-2)' }}>
                <div className="i-ph:dot-outline-bold w-4 h-4 flex-shrink-0 mt-0.5" style={{ color: 'var(--rt-accent)' }} />
                {t}
              </li>
            ))}
          </ul>
        </div>
      )}

      {!guide && (
        <p className="text-[11px] mt-4 text-center" style={{ color: 'var(--rt-text-3)' }}>
          Simplified from the wiring diagram. Switch to “Diagram” for the full technical view.
        </p>
      )}
    </div>
  );
}

/** Fallback: build rough plain-language steps straight from the diagram connections. */
function deriveSimpleSteps(diagramJson: string, connectionMap: boolean): WiringGuideStep[] {
  let parsed: { parts?: Array<{ id: string; type: string; attrs?: Record<string, string> }>; connections?: unknown[] };
  try {
    parsed = JSON.parse(diagramJson);
  } catch {
    return [];
  }
  const nameOf = (id: string): string => {
    const p = (parsed.parts ?? []).find((x) => x.id === id);
    if (!p) return id;
    return p.attrs?.label || p.type.replace(/^wokwi-/, '').replace(/-/g, ' ');
  };
  const steps: WiringGuideStep[] = [];
  for (const conn of parsed.connections ?? []) {
    if (!Array.isArray(conn) || conn.length < 2) continue;
    const [a, b, color] = conn as [string, string, string];
    if (typeof a !== 'string' || typeof b !== 'string') continue;
    const [aid, apin = ''] = a.split(':');
    const [bid, bpin = ''] = b.split(':');
    const kind = classifyConnection(apin, bpin);
    const wireColor =
      typeof color === 'string' && WIRE_SWATCH[color.toLowerCase()]
        ? color.toLowerCase()
        : kind === 'power'
          ? 'red'
          : kind === 'ground'
            ? 'black'
            : 'green';
    steps.push({
      fromPart: nameOf(aid),
      fromPin: apin,
      toPart: nameOf(bid),
      toPin: bpin,
      wireColor,
      purpose: '',
      kind,
      connector: connectorFor(apin, bpin, kind, connectionMap),
    });
  }
  return steps;
}

function WiringPanel({
  wiring,
  simulatable,
  platform,
  roboticsId,
  partDefs,
  hasFirmware,
  onFixFirmware,
}: {
  wiring: { diagramJson: string | null; notes: string | null; revision: number } | null;
  simulatable: boolean;
  platform: RoboticsPhase | string;
  roboticsId: string;
  partDefs?: Record<string, PartDefinition>;
  hasFirmware: boolean;
  onFixFirmware?: (compilerError: string) => void;
}) {
  if (!wiring?.diagramJson) {
    return <EmptyPanel icon="i-ph:circuitry" text="The wiring diagram appears here once components are chosen." />;
  }

  let partsCount = 0;
  let connCount = 0;
  try {
    const d = JSON.parse(wiring.diagramJson);
    partsCount = Array.isArray(d.parts) ? d.parts.length : 0;
    connCount = Array.isArray(d.connections) ? d.connections.length : 0;
  } catch {
    /* noop */
  }

  // AI compute brains (Jetson/Pi/autonomous) render a module CONNECTION MAP instead of a
  // runnable Wokwi circuit — hide the breadboard/Wokwi affordances for these platforms.
  const connectionMap = isConnectionMapPlatform(platform as never);
  const wokwiHref = `https://wokwi.com/projects/new/${platform === 'arduino' ? 'arduino-uno' : platform}`;
  // Native in-browser run is AVR-only (Arduino). Others still get the live board
  // render + a Wokwi deep-link for running.
  const runnable = platform === 'arduino' && hasFirmware;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <span className="text-sm text-novaArc-elements-textSecondary">
          {partsCount} {connectionMap ? 'modules' : 'parts'} · {connCount} connections · rev {wiring.revision}
        </span>
        {!connectionMap && (
          <a
            href={wokwiHref}
            target="_blank"
            rel="noreferrer"
            className="text-xs px-2.5 py-1.5 rounded-lg border border-novaArc-elements-borderColor text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary"
          >
            Open in Wokwi
          </a>
        )}
      </div>

      {/* Live board render + AVR simulation (or module connection map for AI builds) */}
      <Suspense
        fallback={
          <div className="h-40 flex items-center justify-center text-xs text-novaArc-elements-textTertiary">
            <div className="i-ph:circle-notch-bold w-4 h-4 animate-spin mr-2" />
            Loading{connectionMap ? ' diagram' : ' simulator'}…
          </div>
        }
      >
        <RoboticsSimulation
          roboticsId={roboticsId}
          diagramJson={wiring.diagramJson}
          runnable={runnable}
          connectionMap={connectionMap}
          partDefs={partDefs}
          onFixFirmware={onFixFirmware}
        />
      </Suspense>

      {connectionMap ? (
        <p className="text-xs text-novaArc-elements-textTertiary">
          This is a system integration map for {ROBOTICS_PLATFORM_LABELS[platform as never] ?? platform} — each box is
          a module and each line is a real interface (USB, CSI, Ethernet, UART, CAN, power). See the connection table
          below.
        </p>
      ) : (
        !simulatable &&
        platform !== 'unknown' && (
          <p className="text-xs text-novaArc-elements-textTertiary">
            In-browser run is available for Arduino boards. For{' '}
            {ROBOTICS_PLATFORM_LABELS[platform as never] ?? platform}, use “Open in Wokwi”.
          </p>
        )
      )}

      {wiring.notes && (
        <div className="robotics-markdown rounded-lg border border-novaArc-elements-borderColor p-3 text-sm text-novaArc-elements-textSecondary">
          <Markdown>{wiring.notes}</Markdown>
        </div>
      )}

      <details className="rounded-lg border border-novaArc-elements-borderColor p-3">
        <summary className="text-xs text-novaArc-elements-textTertiary cursor-pointer">diagram.json</summary>
        <pre className="mt-2 text-[11px] text-novaArc-elements-textSecondary overflow-x-auto">
          {wiring.diagramJson}
        </pre>
      </details>
    </div>
  );
}

function FirmwarePanel({
  projectId,
  files,
}: {
  projectId: string;
  files: Array<{ path: string; content: string }>;
}) {
  const [selected, setSelected] = useState<string | null>(files[0]?.path ?? null);

  const active = useMemo(() => files.find((f) => f.path === selected) ?? files[0] ?? null, [files, selected]);

  if (files.length === 0) {
    return (
      <EmptyPanel
        icon="i-ph:file-code"
        text="Your firmware code appears here as named files once we reach the firmware phase."
      />
    );
  }

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="flex-shrink-0 flex items-center justify-between mb-3">
        <span className="text-sm text-novaArc-elements-textSecondary">
          {files.length} file{files.length === 1 ? '' : 's'}
        </span>
        <form action={`/api/projects/${projectId}/download`} method="post">
          <button
            type="submit"
            className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-accent text-white text-xs font-medium"
          >
            <div className="i-ph:download-simple-bold w-4 h-4" />
            Download ZIP
          </button>
        </form>
      </div>

      <div className="flex-1 min-h-0 flex gap-3 border border-novaArc-elements-borderColor rounded-lg overflow-hidden">
        {/* File list */}
        <div className="w-52 flex-shrink-0 border-r border-novaArc-elements-borderColor overflow-y-auto bg-novaArc-elements-background-depth-2">
          {files.map((f) => (
            <button
              key={f.path}
              onClick={() => setSelected(f.path)}
              className={classNames(
                'w-full flex items-center gap-2 px-3 py-2 text-left text-xs border-l-2 transition-colors',
                active?.path === f.path
                  ? 'border-accent bg-accent/10 text-novaArc-elements-textPrimary'
                  : 'border-transparent text-novaArc-elements-textSecondary hover:bg-novaArc-elements-background-depth-3',
              )}
              title={f.path}
            >
              <div className={classNames(fileIcon(f.path), 'w-3.5 h-3.5 flex-shrink-0')} />
              <span className="truncate">{f.path}</span>
            </button>
          ))}
        </div>

        {/* Code viewer */}
        <div className="flex-1 min-w-0 overflow-auto">
          {active && (
            <CodeBlock
              key={active.path}
              code={active.content}
              language={languageForPath(active.path)}
              className="text-xs"
            />
          )}
        </div>
      </div>
    </div>
  );
}

function fileIcon(path: string): string {
  if (/\.(ino|c|cpp|h|hpp)$/i.test(path)) return 'i-ph:file-c';
  if (/\.py$/i.test(path)) return 'i-ph:file-py';
  if (/\.(md|txt)$/i.test(path)) return 'i-ph:file-text';
  if (/\.(json|ya?ml|ini|toml)$/i.test(path)) return 'i-ph:brackets-curly';
  return 'i-ph:file';
}

function languageForPath(path: string): BundledLanguage {
  const ext = path.split('.').pop()?.toLowerCase();
  switch (ext) {
    case 'ino':
    case 'c':
    case 'h':
      return 'c';
    case 'cpp':
    case 'hpp':
    case 'cc':
      return 'cpp';
    case 'py':
      return 'python';
    case 'js':
    case 'mjs':
      return 'javascript';
    case 'ts':
      return 'typescript';
    case 'json':
      return 'json';
    case 'yml':
    case 'yaml':
      return 'yaml';
    case 'ini':
    case 'toml':
      return 'ini';
    case 'md':
      return 'markdown';
    default:
      return 'text' as BundledLanguage;
  }
}

function EmptyPanel({ icon, text }: { icon: string; text: string }) {
  return (
    <div className="h-full flex flex-col items-center justify-center text-center py-12">
      <div className={classNames(icon, 'w-10 h-10 text-novaArc-elements-textTertiary mb-3')} />
      <p className="text-sm text-novaArc-elements-textSecondary max-w-xs">{text}</p>
    </div>
  );
}

/** Assistant message: markdown prose with any ```mermaid blocks rendered as diagrams. */
function AssistantContent({ content }: { content: string }) {
  const segments = useMemo(() => splitMermaid(content), [content]);
  return (
    <div className="robotics-markdown space-y-2">
      {segments.map((seg, i) =>
        seg.type === 'mermaid' ? (
          <Suspense
            key={i}
            fallback={
              <div className="text-xs text-novaArc-elements-textTertiary py-2">Loading diagram…</div>
            }
          >
            <MermaidDiagram code={seg.content} />
          </Suspense>
        ) : (
          <Markdown key={i}>{seg.content}</Markdown>
        ),
      )}
    </div>
  );
}

/** Interactive clarifying questions: one selectable chip-group per question. */
function QuestionsCard({
  questions,
  disabled,
  onSubmit,
}: {
  questions: RoboticsQuestion[];
  disabled?: boolean;
  onSubmit: (text: string) => void;
}) {
  const [answers, setAnswers] = useState<Record<number, string>>({});
  const [sent, setSent] = useState(false);

  const submit = () => {
    if (sent) return;
    const lines = questions.map((q, i) => `- ${q.question} ${answers[i] ? `→ ${answers[i]}` : '(no preference)'}`);
    setSent(true);
    onSubmit(`Here are my answers:\n${lines.join('\n')}`);
  };

  if (sent) return null;

  return (
    <div className="mt-2 rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-1 p-3 space-y-3 max-w-[95%]">
      {questions.map((q, qi) => (
        <div key={qi}>
          <div className="text-xs font-medium text-novaArc-elements-textPrimary mb-1.5">{q.question}</div>
          <div className="flex flex-wrap gap-1.5">
            {q.options.map((opt, oi) => (
              <button
                key={oi}
                onClick={() => setAnswers((a) => ({ ...a, [qi]: opt }))}
                className={classNames(
                  'px-2.5 py-1 rounded-full text-xs border transition-colors',
                  answers[qi] === opt
                    ? 'border-accent bg-accent text-white'
                    : 'border-novaArc-elements-borderColor text-novaArc-elements-textSecondary hover:border-accent/50',
                )}
              >
                {opt}
              </button>
            ))}
          </div>
        </div>
      ))}
      <button
        onClick={submit}
        disabled={disabled || Object.keys(answers).length === 0}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-accent text-white text-xs font-medium disabled:opacity-50"
      >
        <div className="i-ph:paper-plane-tilt-bold w-3.5 h-3.5" />
        Send answers
      </button>
    </div>
  );
}
