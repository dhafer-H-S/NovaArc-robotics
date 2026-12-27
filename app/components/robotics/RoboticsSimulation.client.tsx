import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { classNames } from '~/utils/classNames';
import { parseDiagram, validateDiagram, type ParsedDiagram, type DiagramPart } from '~/lib/robotics/diagram';
import { AvrRuntime } from '~/lib/robotics/avr-runtime';

type SimState = 'idle' | 'compiling' | 'running' | 'error';

interface Pos {
  x: number;
  y: number;
}
interface Wire {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  valid: boolean;
}

interface RoboticsSimulationProps {
  roboticsId: string;
  diagramJson: string;
  /** true for Arduino/AVR — the only board we run natively in-browser today. */
  runnable: boolean;
  /** true for Jetson/Pi/autonomous builds: render as a module connection map, not a circuit. */
  connectionMap?: boolean;
  /** Resolved definitions (label/category/color) for module parts, keyed by type. */
  partDefs?: Record<string, PartDef>;
  /** Ask the assistant to repair the firmware when it fails to compile. */
  onFixFirmware?: (compilerError: string) => void;
}

/** Client-safe subset of a part definition (no server imports). */
interface PartDef {
  label?: string;
  category?: string;
  render?: { color?: string; icon?: string };
}

/** Default box colour per category so learned/advanced modules read consistently. */
const CATEGORY_COLOR: Record<string, string> = {
  compute: '#6366f1',
  'ai-accelerator': '#8b5cf6',
  board: '#0ea5e9',
  camera: '#06b6d4',
  lidar: '#14b8a6',
  sensor: '#22c55e',
  'flight-controller': '#f59e0b',
  esc: '#ef4444',
  motor: '#f43f5e',
  gps: '#84cc16',
  power: '#eab308',
  frame: '#94a3b8',
  connectivity: '#a855f7',
  actuator: '#fb7185',
  other: '#64748b',
};

/**
 * Live Arduino simulation: renders the diagram with @wokwi/elements and runs the
 * compiled firmware with avr8js, binding MCU pins to the on-screen parts (LEDs
 * light, Serial prints). Non-AVR boards render statically with a note. For AI
 * compute brains (Jetson/Pi/autonomous) it renders a module-level connection map.
 */
export function RoboticsSimulation({ roboticsId, diagramJson, runnable, connectionMap, partDefs, onFixFirmware }: RoboticsSimulationProps) {
  const diagram = useMemo(() => parseDiagram(diagramJson), [diagramJson]);
  // A connection map is intentionally made of custom module boxes with interface-named
  // "pins", so the breadboard/pin validator doesn't apply — skip it to avoid noise.
  const issues = useMemo(() => (connectionMap ? [] : validateDiagram(diagram)), [diagram, connectionMap]);
  const [state, setState] = useState<SimState>('idle');
  const [error, setError] = useState<string | null>(null);
  const [serial, setSerial] = useState('');
  const [elementsReady, setElementsReady] = useState(false);
  const [layout, setLayout] = useState<Record<string, Pos>>({});
  const [wires, setWires] = useState<Wire[]>([]);
  const [canvas, setCanvas] = useState<{ w: number; h: number }>({ w: 900, h: 520 });
  const runtimeRef = useRef<AvrRuntime | null>(null);
  const rafRef = useRef<number | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const layerRef = useRef<HTMLDivElement>(null);

  // Register the <wokwi-*> custom elements in the browser only (they touch
  // window/customElements at import time, so this must not run during SSR).
  useEffect(() => {
    let alive = true;
    import('@wokwi/elements')
      .then(() => {
        if (alive) setElementsReady(true);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  // Map of Arduino pin → set of DOM elements to drive (e.g. LEDs), resolved once.
  const pinTargetsRef = useRef<Map<string, HTMLElement[]>>(new Map());

  // Auto-layout + accurate pin-to-pin wiring. After the custom elements mount we
  // measure each part, arrange them so nothing overlaps (board on the left,
  // peripherals in columns to the right), then read each element's `pinInfo` to
  // route every wire to its REAL pin coordinates. This is what makes the wiring
  // look correct regardless of the raw top/left the model emitted.
  useLayoutEffect(() => {
    if (!elementsReady || !layerRef.current || diagram.parts.length === 0) return;

    let cancelled = false;
    const raf = requestAnimationFrame(() => {
      if (cancelled || !layerRef.current) return;
      const layer = layerRef.current;

      // 1) Measure rendered part sizes.
      const size = new Map<string, { w: number; h: number }>();
      for (const part of diagram.parts) {
        const host = layer.querySelector<HTMLElement>(`[data-part-id="${part.id}"] > *`);
        const r = host?.getBoundingClientRect();
        size.set(part.id, { w: Math.max(24, r?.width ?? 60), h: Math.max(16, r?.height ?? 40) });
      }

      // 2) Deterministic layout: board top-left; peripherals flow in columns.
      const PAD = 24;
      const GAP_X = 90; // room for wires between board and parts
      const GAP_Y = 28;
      const nextLayout: Record<string, Pos> = {};
      const board = diagram.board;
      let boardW = 0;
      let boardH = 0;
      if (board) {
        nextLayout[board.id] = { x: PAD, y: PAD };
        boardW = size.get(board.id)?.w ?? 200;
        boardH = size.get(board.id)?.h ?? 120;
      }

      const peripherals = diagram.parts.filter((p) => p.id !== board?.id);
      const colX = PAD + boardW + GAP_X;
      const colWidth = 160;
      let cx = colX;
      let cy = PAD;
      let colMaxW = 0;
      let maxRight = PAD + boardW;
      let maxBottom = PAD + boardH;
      for (const p of peripherals) {
        const s = size.get(p.id) ?? { w: 60, h: 40 };
        if (cy + s.h > Math.max(PAD + boardH, 460) && cy > PAD) {
          cx += colMaxW + GAP_X;
          cy = PAD;
          colMaxW = 0;
        }
        nextLayout[p.id] = { x: cx, y: cy };
        colMaxW = Math.max(colMaxW, s.w, colWidth);
        cy += s.h + GAP_Y;
        maxRight = Math.max(maxRight, cx + s.w);
        maxBottom = Math.max(maxBottom, cy);
      }

      // 3) Read pin positions from each element's pinInfo (element-local px). Parts
      //    without a real Wokwi element (transistor, diode, relay, motor…) render as
      //    a labeled placeholder box; synthesize their pins on the box edges from the
      //    connections that reference them, so every wire lands somewhere sensible.
      const referenced = new Map<string, string[]>();
      for (const conn of diagram.connections) {
        for (const ep of [conn.from, conn.to]) {
          const arr = referenced.get(ep.part) ?? [];
          if (!arr.includes(ep.pin)) arr.push(ep.pin);
          referenced.set(ep.part, arr);
        }
      }

      const pinPos = new Map<string, Map<string, Pos>>();
      for (const part of diagram.parts) {
        const host = layer.querySelector<HTMLElement>(`[data-part-id="${part.id}"] > *`);
        const info = (host as unknown as { pinInfo?: Array<{ name: string; x: number; y: number }> })?.pinInfo;
        if (Array.isArray(info) && info.length > 0) {
          const m = new Map<string, Pos>();
          for (const pin of info) m.set(String(pin.name), { x: pin.x, y: pin.y });
          pinPos.set(part.id, m);
          continue;
        }
        // Placeholder: distribute referenced pins on the left/right edges.
        const names = referenced.get(part.id) ?? [];
        if (names.length === 0) continue;
        const s = size.get(part.id) ?? { w: 76, h: 46 };
        const m = new Map<string, Pos>();
        const perSide = Math.ceil(names.length / 2);
        names.forEach((name, i) => {
          const onLeft = i < perSide;
          const idxOnSide = onLeft ? i : i - perSide;
          const countSide = onLeft ? perSide : names.length - perSide;
          const y = (s.h * (idxOnSide + 1)) / (countSide + 1);
          m.set(name, { x: onLeft ? 0 : s.w, y });
        });
        pinPos.set(part.id, m);
      }

      // 4) Build wire segments from real pin coordinates.
      const nextWires: Wire[] = [];
      for (const conn of diagram.connections) {
        const fromBase = nextLayout[conn.from.part];
        const toBase = nextLayout[conn.to.part];
        if (!fromBase || !toBase) continue;
        const fromPin = pinPos.get(conn.from.part)?.get(conn.from.pin);
        const toPin = pinPos.get(conn.to.part)?.get(conn.to.pin);
        const valid = !!fromPin && !!toPin;
        const fx = fromBase.x + (fromPin?.x ?? (size.get(conn.from.part)?.w ?? 40) / 2);
        const fy = fromBase.y + (fromPin?.y ?? (size.get(conn.from.part)?.h ?? 30) / 2);
        const tx = toBase.x + (toPin?.x ?? (size.get(conn.to.part)?.w ?? 40) / 2);
        const ty = toBase.y + (toPin?.y ?? (size.get(conn.to.part)?.h ?? 30) / 2);
        nextWires.push({ x1: fx, y1: fy, x2: tx, y2: ty, color: conn.color, valid });
      }

      setLayout(nextLayout);
      setWires(nextWires);
      setCanvas({ w: Math.ceil(maxRight + PAD), h: Math.ceil(Math.max(maxBottom, boardH + PAD * 2) + PAD) });
    });

    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
    };
  }, [elementsReady, diagram]);

  const stopLoop = useCallback(() => {
    if (rafRef.current != null) cancelAnimationFrame(rafRef.current);
    rafRef.current = null;
    runtimeRef.current?.stop();
  }, []);

  useEffect(() => () => stopLoop(), [stopLoop]);

  // Resolve which on-screen part each board pin drives. Walks the net across passive
  // parts (a resistor between the pin and an LED is the common case) to find the
  // drivable component (LED, buzzer, NeoPixel) and its DOM element.
  const resolvePinTargets = useCallback(() => {
    const map = new Map<string, HTMLElement[]>();
    if (!diagram.board || !layerRef.current) return map;
    const boardId = diagram.board.id;
    const typeOf = new Map(diagram.parts.map((p) => [p.id, p.type.replace(/^wokwi-/, '')]));
    const isPassive = (t?: string) => !!t && /resistor|diode/.test(t);
    const isDrivable = (t?: string) => !!t && /led|buzzer|neopixel/.test(t);

    // Adjacency across connections (ignoring pin, part-level graph).
    const neighbors = (partId: string): string[] => {
      const out: string[] = [];
      for (const c of diagram.connections) {
        if (c.from.part === partId) out.push(c.to.part);
        else if (c.to.part === partId) out.push(c.from.part);
      }
      return out;
    };

    for (const conn of diagram.connections) {
      // Find connections that start at a board pin.
      let boardPin: string | null = null;
      let firstHop: string | null = null;
      if (conn.from.part === boardId) {
        boardPin = conn.from.pin;
        firstHop = conn.to.part;
      } else if (conn.to.part === boardId) {
        boardPin = conn.to.pin;
        firstHop = conn.from.part;
      }
      if (!boardPin || !firstHop) continue;

      // BFS from firstHop through passive parts to a drivable target (max 3 hops).
      const seen = new Set<string>([boardId]);
      const queue: Array<{ id: string; depth: number }> = [{ id: firstHop, depth: 0 }];
      const found: string[] = [];
      while (queue.length) {
        const { id, depth } = queue.shift()!;
        if (seen.has(id)) continue;
        seen.add(id);
        const t = typeOf.get(id);
        if (isDrivable(t)) {
          found.push(id);
          continue;
        }
        if (depth < 3 && (isPassive(t) || id === firstHop)) {
          for (const n of neighbors(id)) if (!seen.has(n)) queue.push({ id: n, depth: depth + 1 });
        }
      }

      for (const targetId of found) {
        const el = layerRef.current.querySelector<HTMLElement>(`[data-part-id="${targetId}"] > *`);
        if (el) {
          const arr = map.get(boardPin) ?? [];
          if (!arr.includes(el)) arr.push(el);
          map.set(boardPin, arr);
        }
      }
    }
    return map;
  }, [diagram]);

  const handlePinChange = useCallback((arduinoPin: string, high: boolean) => {
    const targets = pinTargetsRef.current.get(arduinoPin) ?? [];
    for (const el of targets) {
      const tag = el.tagName.toLowerCase();
      if (tag.includes('led')) {
        (el as unknown as { value: boolean }).value = high;
      } else if (tag.includes('buzzer')) {
        (el as unknown as { hasSignal: boolean }).hasSignal = high;
      }
    }
  }, []);

  const run = useCallback(async () => {
    if (!runnable) return;
    setError(null);
    setSerial('');
    setState('compiling');
    stopLoop();

    try {
      const res = await fetch(`/api/robotics/${roboticsId}/compile`, { method: 'POST' });
      const data = (await res.json()) as { ok: boolean; hex?: string; error?: string };
      if (!data.ok || !data.hex) {
        setState('error');
        setError(data.error || 'Compilation failed.');
        return;
      }

      pinTargetsRef.current = resolvePinTargets();

      const runtime = new AvrRuntime({
        hex: data.hex,
        onPinChange: handlePinChange,
        onSerial: (text) => setSerial((s) => (s + text).slice(-4000)),
      });
      runtimeRef.current = runtime;
      runtime.start();
      setState('running');

      let last = performance.now();
      const loop = () => {
        if (!runtime.isRunning()) return;
        const now = performance.now();
        runtime.runFor(now - last);
        last = now;
        rafRef.current = requestAnimationFrame(loop);
      };
      rafRef.current = requestAnimationFrame(loop);
    } catch (err) {
      setState('error');
      setError(err instanceof Error ? err.message : 'Simulation failed to start.');
    }
  }, [runnable, roboticsId, stopLoop, resolvePinTargets, handlePinChange]);

  const stop = useCallback(() => {
    stopLoop();
    setState('idle');
  }, [stopLoop]);

  // Auto-launch the simulation once the build is ready (firmware present + AVR board
  // + elements loaded). Fires once per mount; the compiled hex is R2-cached so repeat
  // opens are instant.
  const autoRan = useRef(false);
  useEffect(() => {
    if (autoRan.current || !runnable || !elementsReady || state !== 'idle') return;
    autoRan.current = true;
    void run();
  }, [runnable, elementsReady, state, run]);

  if (diagram.parts.length === 0) {
    return null;
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <span className="text-sm text-novaArc-elements-textSecondary">
          {diagram.parts.length} {connectionMap ? 'modules · connection map' : 'parts · live simulation'}
        </span>
        {connectionMap ? (
          <span className="text-xs text-novaArc-elements-textTertiary">System integration map</span>
        ) : runnable ? (
          state === 'running' ? (
            <button
              onClick={stop}
              className="text-xs px-3 py-1.5 rounded-lg bg-red-500/15 text-red-400 inline-flex items-center gap-1.5"
            >
              <div className="i-ph:stop-fill w-3.5 h-3.5" />
              Stop
            </button>
          ) : (
            <button
              onClick={run}
              disabled={state === 'compiling'}
              className="text-xs px-3 py-1.5 rounded-lg bg-accent text-white inline-flex items-center gap-1.5 disabled:opacity-60"
            >
              {state === 'compiling' ? (
                <>
                  <div className="i-ph:circle-notch-bold w-3.5 h-3.5 animate-spin" />
                  Compiling…
                </>
              ) : (
                <>
                  <div className="i-ph:play-fill w-3.5 h-3.5" />
                  Run simulation
                </>
              )}
            </button>
          )
        ) : (
          <span className="text-xs text-novaArc-elements-textTertiary">
            Live run supported for Arduino boards
          </span>
        )}
      </div>

      {error && (
        <div className="rounded-lg border border-red-500/30 bg-red-500/5 p-3 text-xs text-red-400">
          <div className="whitespace-pre-wrap">{error}</div>
          {onFixFirmware && (
            <button
              onClick={() => onFixFirmware(error)}
              className="mt-2 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-accent text-white text-[11px] font-medium"
            >
              <div className="i-ph:wrench-bold w-3.5 h-3.5" />
              Ask AI to fix the firmware
            </button>
          )}
        </div>
      )}

      {issues.length > 0 && (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-2.5 text-[11px] text-amber-400">
          <div className="font-medium mb-0.5">
            {issues.length} wiring {issues.length === 1 ? 'issue' : 'issues'} detected
          </div>
          <ul className="list-disc pl-4 space-y-0.5">
            {issues.slice(0, 4).map((iss, i) => (
              <li key={i}>{iss.detail}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Board canvas */}
      <div
        ref={containerRef}
        className="relative rounded-lg border border-novaArc-elements-borderColor bg-white overflow-auto"
        style={{ minHeight: 320, maxHeight: 460 }}
      >
        {elementsReady ? (
          <div ref={layerRef} className="relative" style={{ width: canvas.w, height: canvas.h }}>
            {/* Wires drawn under the parts so pins stay visible on top. */}
            <svg className="absolute inset-0 pointer-events-none" width={canvas.w} height={canvas.h}>
              {wires.map((w, i) => (
                <line
                  key={i}
                  x1={w.x1}
                  y1={w.y1}
                  x2={w.x2}
                  y2={w.y2}
                  stroke={w.valid ? (w.color === 'black' ? '#333' : w.color) : '#ef4444'}
                  strokeWidth={w.valid ? 2 : 1.5}
                  strokeDasharray={w.valid ? undefined : '4 3'}
                  strokeOpacity={0.85}
                  strokeLinecap="round"
                />
              ))}
            </svg>
            {diagram.parts.map((part) => (
              <PartHost key={part.id} part={part} pos={layout[part.id]} def={partDefs?.[part.type]} />
            ))}
          </div>
        ) : (
          <div className="h-[320px] flex items-center justify-center text-xs text-novaArc-elements-textTertiary">
            <div className="i-ph:circle-notch-bold w-4 h-4 animate-spin mr-2" />
            Loading board…
          </div>
        )}
      </div>

      {state === 'running' && (
        <div>
          <div className="text-xs text-novaArc-elements-textTertiary mb-1">Serial Monitor</div>
          <pre className="rounded-lg border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-1 p-2 text-[11px] text-green-400 h-24 overflow-auto whitespace-pre-wrap">
            {serial || '(waiting for Serial output…)'}
          </pre>
        </div>
      )}
    </div>
  );
}

export default RoboticsSimulation;

/** Renders one <wokwi-*> custom element at its computed layout position. Parts
 * whose element isn't in the library (transistor, diode, relay, motor…) render as a
 * labeled placeholder box so the diagram stays complete and wires have a target.
 * The pin-bearing node is always the DIRECT child of the [data-part-id] wrapper so
 * the layout effect can read its size and pinInfo. */
function PartHost({ part, pos, def }: { part: DiagramPart; pos?: Pos; def?: PartDef }) {
  const defined =
    typeof window !== 'undefined' && !!window.customElements && !!window.customElements.get(part.type);
  const style: CSSProperties = {
    position: 'absolute',
    top: pos?.y ?? part.top,
    left: pos?.x ?? part.left,
    transition: 'top 120ms ease, left 120ms ease',
  };

  if (defined) {
    const Tag = part.type as unknown as string;
    const attrs: Record<string, string> = { ...part.attrs };
    return (
      <div
        data-part-id={part.id}
        style={style}
        dangerouslySetInnerHTML={{
          __html: `<${Tag} ${Object.entries(attrs)
            .map(([k, v]) => `${k}="${String(v).replace(/"/g, '&quot;')}"`)
            .join(' ')}></${Tag}>`,
        }}
      />
    );
  }

  // Module box (connection-map part or a learned/advanced part). Prefer the resolved
  // definition's label + category colour, then the diagram's attrs.label, then the type.
  const isModule = part.type.startsWith('mod-') || !!def;
  const label = def?.label?.trim() || part.attrs.label?.trim() || part.type.replace(/^(wokwi|mod)-/, '').replace(/-/g, ' ');
  const boxColor = def?.render?.color || (def?.category ? CATEGORY_COLOR[def.category] : undefined);
  const icon = def?.render?.icon;
  const moduleStyle: CSSProperties = {
    minWidth: 104,
    minHeight: 52,
    ...(boxColor
      ? { borderColor: boxColor, background: `${boxColor}14`, color: boxColor }
      : {}),
  };
  return (
    <div data-part-id={part.id} style={style}>
      <div
        className={
          isModule
            ? 'flex items-center justify-center gap-1 rounded-lg border border-solid border-indigo-300 bg-indigo-50 text-[11px] font-medium text-indigo-900 px-3 py-1.5 text-center leading-tight shadow-sm'
            : 'flex items-center justify-center rounded-md border border-dashed border-gray-400 bg-gray-50 text-[10px] text-gray-600 px-2 text-center leading-tight'
        }
        style={isModule ? moduleStyle : { minWidth: 76, minHeight: 46 }}
        title={`${label}${part.attrs.value ? ` (${part.attrs.value})` : ''}`}
      >
        {icon ? <span aria-hidden>{icon}</span> : null}
        <span>
          {label}
          {part.attrs.value ? ` ${part.attrs.value}` : ''}
        </span>
      </div>
    </div>
  );
}
