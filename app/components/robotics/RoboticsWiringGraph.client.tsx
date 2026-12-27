import { useMemo, useRef, useState, useCallback, useEffect } from 'react';
import { useRevalidator } from '@remix-run/react';
import { classNames } from '~/utils/classNames';
import { parseDiagram, type ParsedDiagram } from '~/lib/robotics/diagram';
import type { PartDefinition } from '~/lib/robotics/parts';
import { categoryMeta, classifyNet, NET_COLORS, type NetClass } from './categories';
import styles from './terminal.module.scss';

/**
 * NovaArc's node-graph wiring view. Renders each part as a node card (category
 * header + pin chips) and every connection as a colour-coded electrical net
 * (DATA green / POWER yellow-dashed / GROUND grey) with an on-wire label, plus
 * issue detection, a category-grouped parts panel and per-part / per-net
 * visibility toggles. Pan + zoom + fit. Our own original implementation.
 */

interface GNode {
  id: string;
  type: string;
  label: string;
  model: string;
  category: string;
  pins: string[];
  layer: number;
}

interface GEdge {
  id: string;
  from: string;
  to: string;
  fromPin: string;
  toPin: string;
  net: NetClass;
  label: string;
}

const NODE_W = 210;
const H_GAP = 120;
const V_GAP = 34;
// Header (category + name + model) plus the visual frame, before the pin-chip rows.
const HEADER_H = 124;
const PIN_ROW_H = 22;

/** Role → layer index for a clean left-to-right layered layout. */
function layerFor(category: string): number {
  const c = category.toLowerCase();
  if (/power|battery|pdb|bec/.test(c)) return 0;
  if (/compute|mcu|board|flight-controller/.test(c)) return 1;
  if (/sensor|camera|lidar|gps|imu/.test(c)) return 2;
  return 3; // esc, motor, module, actuator, connectivity, other
}

/** Derive an edge label (protocol / voltage) from the endpoint pins. */
function edgeLabel(fromPin: string, toPin: string, net: NetClass): string {
  const pins = `${fromPin} ${toPin}`.toUpperCase();
  if (net === 'ground') return 'gnd';
  const volt = /\b(3V3|3\.3V|5V|12V|24V)\b/.exec(pins);
  if (net === 'power') return volt ? volt[1].toLowerCase() : 'pwr';
  const proto = /\b(USB3|USB|CSI|ETH|UART|I2C|SPI|CAN|PWM|PPM|SBUS|DSHOT|ANALOG|MAVLINK)\b/.exec(pins);
  return proto ? proto[1].toLowerCase() : 'data';
}

function buildGraph(
  diagram: ParsedDiagram,
  partDefs: Record<string, PartDefinition>,
): { nodes: GNode[]; edges: GEdge[] } {
  const nodes: GNode[] = diagram.parts.map((p) => {
    const def = partDefs[p.type];
    const category = def?.category ?? inferCategory(p.type);
    // Pins: prefer the definition's pins, else the pins actually referenced in wiring.
    const referenced = new Set<string>();
    for (const c of diagram.connections) {
      if (c.from.part === p.id) referenced.add(c.from.pin);
      if (c.to.part === p.id) referenced.add(c.to.pin);
    }
    const pins = (def?.pins && def.pins.length > 0 ? def.pins : [...referenced]).slice(0, 12);
    return {
      id: p.id,
      type: p.type,
      label: def?.label || String(p.attrs?.label || p.type.replace(/^(wokwi|mod)-/, '').replace(/-/g, ' ')),
      model: def?.description?.split('—')[0]?.trim() ?? '',
      category,
      pins,
      layer: layerFor(category),
    };
  });

  const edges: GEdge[] = diagram.connections.map((c, i) => {
    const def = partDefs[diagram.parts.find((p) => p.id === c.from.part)?.type ?? ''];
    const iface = def?.interfaces?.[c.from.pin];
    const net = classifyNet(iface || c.from.pin || c.to.pin);
    return {
      id: `e${i}`,
      from: c.from.part,
      to: c.to.part,
      fromPin: c.from.pin,
      toPin: c.to.pin,
      net,
      label: edgeLabel(c.from.pin, c.to.pin, net),
    };
  });

  return { nodes, edges };
}

function inferCategory(type: string): string {
  const t = type.toLowerCase();
  if (/jetson|orin|xavier|raspberry|pi-5|compute/.test(t)) return 'compute';
  if (/pixhawk|cube|flight/.test(t)) return 'flight-controller';
  if (/realsense|oak|zed|camera|csi/.test(t)) return 'camera';
  if (/lidar|rplidar|livox|ouster/.test(t)) return 'lidar';
  if (/gps|m9n|rtk/.test(t)) return 'gps';
  if (/esc/.test(t)) return 'esc';
  if (/motor/.test(t)) return 'motor';
  if (/lipo|battery|pdb|bec|power/.test(t)) return 'power';
  if (/arduino|esp32|esp8266|pico|nano|uno|mega/.test(t)) return 'mcu';
  if (/imu|sensor|dht|bme|mpu/.test(t)) return 'sensor';
  return 'module';
}

/** Simple electrical sanity checks → the issues bar. */
function findIssues(nodes: GNode[], edges: GEdge[]): string[] {
  const issues: string[] = [];
  const hasPower = new Set<string>();
  const hasGround = new Set<string>();
  const connected = new Set<string>();
  // Bus cables (USB/USB3/Ethernet/CSI) carry power + ground in a single connector,
  // so an endpoint on one is considered both powered and grounded.
  const isBus = (label: string) => /usb|eth|csi/i.test(label);
  for (const e of edges) {
    connected.add(e.from);
    connected.add(e.to);
    if (e.net === 'power' || isBus(e.label)) {
      hasPower.add(e.from);
      hasPower.add(e.to);
    }
    if (e.net === 'ground' || isBus(e.label)) {
      hasGround.add(e.from);
      hasGround.add(e.to);
    }
  }
  for (const n of nodes) {
    if (!connected.has(n.id)) issues.push(`${n.label} is not connected`);
    else if (!hasPower.has(n.id)) issues.push(`${n.label} has no power net`);
    else if (!hasGround.has(n.id)) issues.push(`${n.label} has no ground`);
  }
  return issues;
}

export default function RoboticsWiringGraph({
  roboticsId,
  diagramJson,
  partDefs,
}: {
  roboticsId: string;
  diagramJson: string;
  partDefs: Record<string, PartDefinition>;
}) {
  const revalidator = useRevalidator();
  // Local, live copy so Enrich / Fix update the graph IN PLACE (not via chat).
  const [liveDiagram, setLiveDiagram] = useState(diagramJson);
  const [liveDefs, setLiveDefs] = useState(partDefs);
  const [busy, setBusy] = useState<null | 'enrich' | 'fix'>(null);
  const [error, setError] = useState<string | null>(null);

  // Keep in sync if the loader hands us a newer diagram (e.g. after a chat edit).
  useEffect(() => {
    setLiveDiagram(diagramJson);
  }, [diagramJson]);
  useEffect(() => {
    setLiveDefs(partDefs);
  }, [partDefs]);

  const diagram = useMemo(() => parseDiagram(liveDiagram), [liveDiagram]);
  const { nodes, edges } = useMemo(() => buildGraph(diagram, liveDefs), [diagram, liveDefs]);
  const issues = useMemo(() => findIssues(nodes, edges), [nodes, edges]);

  const runWiring = useCallback(
    async (action: 'enrich' | 'fix', issueList?: string[]) => {
      if (busy) return;
      setBusy(action);
      setError(null);
      try {
        const res = await fetch(`/api/robotics/${roboticsId}/wiring`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action, issues: issueList ?? [] }),
        });
        const data = (await res.json().catch(() => null)) as
          | { diagramJson?: string; partDefs?: Record<string, PartDefinition>; error?: string }
          | null;
        if (data?.diagramJson) {
          setLiveDiagram(data.diagramJson);
          if (data.partDefs) setLiveDefs(data.partDefs);
          revalidator.revalidate(); // keep other tabs (MECH/notes) in sync
        } else {
          setError('Could not update the wiring. Please try again.');
        }
      } catch {
        setError('Could not update the wiring. Please try again.');
      } finally {
        setBusy(null);
      }
    },
    [busy, roboticsId, revalidator],
  );

  const [hiddenNodes, setHiddenNodes] = useState<Set<string>>(new Set());
  const [hiddenNets, setHiddenNets] = useState<Set<NetClass>>(new Set());
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 24, y: 24 });
  const dragRef = useRef<{ x: number; y: number; px: number; py: number } | null>(null);

  // Layered layout: X by layer, Y stacked per layer.
  const layout = useMemo(() => {
    const byLayer = new Map<number, GNode[]>();
    for (const n of nodes) {
      const arr = byLayer.get(n.layer) ?? [];
      arr.push(n);
      byLayer.set(n.layer, arr);
    }
    const pos = new Map<string, { x: number; y: number; h: number }>();
    const layers = [...byLayer.keys()].sort((a, b) => a - b);
    layers.forEach((layer, li) => {
      const arr = byLayer.get(layer)!;
      let y = 0;
      for (const n of arr) {
        const rows = Math.ceil(Math.max(1, n.pins.length) / 3);
        const h = HEADER_H + rows * PIN_ROW_H + 12;
        pos.set(n.id, { x: li * (NODE_W + H_GAP), y, h });
        y += h + V_GAP;
      }
    });
    return pos;
  }, [nodes]);

  const bounds = useMemo(() => {
    let w = 400;
    let h = 300;
    for (const [, p] of layout) {
      w = Math.max(w, p.x + NODE_W + 40);
      h = Math.max(h, p.y + p.h + 40);
    }
    return { w, h };
  }, [layout]);

  const visibleEdges = edges.filter(
    (e) => !hiddenNets.has(e.net) && !hiddenNodes.has(e.from) && !hiddenNodes.has(e.to),
  );

  // Edge geometry: exit source right, enter target left; spread multiple edges.
  const edgePaths = useMemo(() => {
    const perNodeOut = new Map<string, number>();
    const perNodeIn = new Map<string, number>();
    const outTotal = new Map<string, number>();
    const inTotal = new Map<string, number>();
    for (const e of visibleEdges) {
      outTotal.set(e.from, (outTotal.get(e.from) ?? 0) + 1);
      inTotal.set(e.to, (inTotal.get(e.to) ?? 0) + 1);
    }
    return visibleEdges.map((e) => {
      const a = layout.get(e.from);
      const b = layout.get(e.to);
      if (!a || !b) return null;
      const oi = perNodeOut.get(e.from) ?? 0;
      perNodeOut.set(e.from, oi + 1);
      const ii = perNodeIn.get(e.to) ?? 0;
      perNodeIn.set(e.to, ii + 1);
      const ot = outTotal.get(e.from) ?? 1;
      const it = inTotal.get(e.to) ?? 1;
      const leftToRight = a.x <= b.x;
      const sx = leftToRight ? a.x + NODE_W : a.x;
      const sy = a.y + HEADER_H + ((oi + 1) / (ot + 1)) * (a.h - HEADER_H);
      const tx = leftToRight ? b.x : b.x + NODE_W;
      const ty = b.y + HEADER_H + ((ii + 1) / (it + 1)) * (b.h - HEADER_H);
      const midx = (sx + tx) / 2;
      const path = `M ${sx} ${sy} L ${midx} ${sy} L ${midx} ${ty} L ${tx} ${ty}`;
      return { e, path, lx: midx, ly: (sy + ty) / 2 };
    });
  }, [visibleEdges, layout]);

  const onWheel = useCallback((ev: React.WheelEvent) => {
    ev.preventDefault();
    setZoom((z) => Math.min(2, Math.max(0.4, z - ev.deltaY * 0.0015)));
  }, []);
  const onMouseDown = (ev: React.MouseEvent) => {
    dragRef.current = { x: ev.clientX, y: ev.clientY, px: pan.x, py: pan.y };
  };
  const onMouseMove = (ev: React.MouseEvent) => {
    if (!dragRef.current) return;
    setPan({ x: dragRef.current.px + (ev.clientX - dragRef.current.x), y: dragRef.current.py + (ev.clientY - dragRef.current.y) });
  };
  const endDrag = () => {
    dragRef.current = null;
  };
  const fit = useCallback(() => {
    setPan({ x: 24, y: 24 });
    setZoom(1);
  }, []);

  const byCategory = useMemo(() => {
    const m = new Map<string, GNode[]>();
    for (const n of nodes) {
      const arr = m.get(n.category) ?? [];
      arr.push(n);
      m.set(n.category, arr);
    }
    return [...m.entries()];
  }, [nodes]);

  const toggleNode = (id: string) =>
    setHiddenNodes((s) => {
      const next = new Set(s);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  const toggleNet = (net: NetClass) =>
    setHiddenNets((s) => {
      const next = new Set(s);
      next.has(net) ? next.delete(net) : next.add(net);
      return next;
    });

  if (nodes.length === 0) {
    return (
      <div className="h-full flex items-center justify-center text-xs" style={{ color: 'var(--rt-text-3)' }}>
        The wiring graph appears here once parts are chosen.
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0">
      {/* Canvas */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Issues bar */}
        <div
          className="flex items-center justify-between px-4 h-11 flex-shrink-0 border-b"
          style={{ borderColor: 'var(--rt-border)', background: issues.length ? '#1c160a' : 'var(--rt-bg-1)' }}
        >
          <div className="flex items-center gap-2 text-xs min-w-0">
            <div className="i-ph:code-bold w-4 h-4 flex-shrink-0" style={{ color: issues.length ? '#eab308' : 'var(--rt-text-3)' }} />
            <span className={styles.label} style={{ color: issues.length ? '#eab308' : 'var(--rt-text-3)' }}>
              {issues.length ? `${issues.length} issue${issues.length > 1 ? 's' : ''}` : 'No issues'}
            </span>
            {error ? (
              <span className="truncate" style={{ color: '#f87171' }}>· {error}</span>
            ) : (
              issues[0] && <span className="truncate" style={{ color: 'var(--rt-text-3)' }}>· {issues[0]}</span>
            )}
          </div>
          <div className="flex items-center gap-2 flex-shrink-0">
            <button
              className={styles.btnGhost}
              onClick={() => runWiring('enrich')}
              disabled={!!busy}
              title="Enrich the wiring in place"
            >
              {busy === 'enrich' ? (
                <div className="i-ph:circle-notch-bold w-3.5 h-3.5 animate-spin" />
              ) : (
                <div className="i-ph:sparkle-bold w-3.5 h-3.5" />
              )}
              {busy === 'enrich' ? 'Enriching…' : 'Enrich'}
            </button>
            {issues.length > 0 && (
              <button
                onClick={() => runWiring('fix', issues)}
                disabled={!!busy}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5"
                style={{ border: '1px solid #eab308', color: '#eab308', opacity: busy ? 0.6 : 1 }}
              >
                {busy === 'fix' && <div className="i-ph:circle-notch-bold w-3.5 h-3.5 animate-spin" />}
                {busy === 'fix' ? 'Fixing…' : 'Fix all'}
              </button>
            )}
          </div>
        </div>

        {/* Graph viewport */}
        <div
          className="relative flex-1 min-h-0 overflow-hidden"
          style={{ background: 'var(--rt-bg)', backgroundImage: 'radial-gradient(var(--rt-border) 1px, transparent 0)', backgroundSize: '24px 24px', cursor: dragRef.current ? 'grabbing' : 'grab' }}
          onWheel={onWheel}
          onMouseDown={onMouseDown}
          onMouseMove={onMouseMove}
          onMouseUp={endDrag}
          onMouseLeave={endDrag}
        >
          <div
            className="absolute top-0 left-0 origin-top-left"
            style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`, width: bounds.w, height: bounds.h }}
          >
            {/* Edges */}
            <svg className="absolute inset-0 pointer-events-none" width={bounds.w} height={bounds.h}>
              {edgePaths.map((ep) =>
                ep ? (
                  <g key={ep.e.id}>
                    <path
                      d={ep.path}
                      fill="none"
                      stroke={NET_COLORS[ep.e.net]}
                      strokeWidth={2}
                      strokeDasharray={ep.e.net === 'power' ? '6 5' : undefined}
                    />
                    <rect x={ep.lx - ep.e.label.length * 3.4 - 4} y={ep.ly - 8} width={ep.e.label.length * 6.8 + 8} height={16} rx={4} fill="var(--rt-bg-1)" stroke="var(--rt-border)" />
                    <text x={ep.lx} y={ep.ly + 3} textAnchor="middle" fontSize={10} fill={NET_COLORS[ep.e.net]} fontFamily="'JetBrains Mono', monospace">
                      {ep.e.label}
                    </text>
                  </g>
                ) : null,
              )}
            </svg>

            {/* Nodes */}
            {nodes.map((n) => {
              const p = layout.get(n.id);
              if (!p || hiddenNodes.has(n.id)) return null;
              const meta = categoryMeta(n.category);
              return (
                <div
                  key={n.id}
                  className="absolute rounded-xl overflow-hidden"
                  style={{ left: p.x, top: p.y, width: NODE_W, background: 'var(--rt-bg-1)', border: `1px solid ${meta.color}66`, boxShadow: `0 0 0 1px ${meta.color}22, 0 8px 24px rgba(0,0,0,0.35)` }}
                >
                  {/* Header */}
                  <div className="px-3 pt-2 pb-1.5" style={{ borderBottom: '1px solid var(--rt-border)' }}>
                    <div className="flex items-center gap-1.5 text-[10px]" style={{ color: meta.color }}>
                      <div className={classNames(meta.icon, 'w-3 h-3')} />
                      <span className={styles.label}>{meta.label}</span>
                    </div>
                    <div className="text-xs font-semibold truncate mt-0.5" style={{ color: 'var(--rt-text)' }}>
                      {n.label}
                    </div>
                    {n.model && (
                      <div className="text-[10px] truncate" style={{ color: 'var(--rt-text-3)' }}>
                        {n.model}
                      </div>
                    )}
                  </div>
                  {/* Visual frame */}
                  <div
                    className="mx-2 mt-2 rounded-lg flex items-center justify-center overflow-hidden"
                    style={{ height: 54, background: 'var(--rt-bg)', border: '1px solid var(--rt-border)' }}
                  >
                    {liveDefs[n.type]?.imageAssetId ? (
                      <img src={`/asset/${liveDefs[n.type]?.imageAssetId}`} alt={n.label} className="w-full h-full object-contain" />
                    ) : (
                      <div className={classNames(meta.icon, 'w-7 h-7')} style={{ color: `${meta.color}cc` }} />
                    )}
                  </div>
                  {/* Pin chips (connection points) */}
                  <div className="flex flex-wrap gap-1 px-2 py-2">
                    {n.pins.map((pin) => {
                      const net = classifyNet(liveDefs[n.type]?.interfaces?.[pin] || pin);
                      return (
                        <span
                          key={pin}
                          className="px-1.5 py-0.5 rounded text-[9px] inline-flex items-center gap-1"
                          style={{ background: 'var(--rt-bg-2)', border: `1px solid ${NET_COLORS[net]}55`, color: 'var(--rt-text-2)' }}
                        >
                          <span className="w-1.5 h-1.5 rounded-full flex-shrink-0" style={{ background: NET_COLORS[net] }} />
                          {pin}
                        </span>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Busy overlay while regenerating in place */}
          {busy && (
            <div
              className="absolute inset-0 flex items-center justify-center backdrop-blur-[1px]"
              style={{ background: 'rgba(10,11,13,0.55)' }}
            >
              <div className="flex items-center gap-2 px-4 py-2 rounded-lg" style={{ background: 'var(--rt-bg-1)', border: '1px solid var(--rt-border)', color: 'var(--rt-text-2)' }}>
                <div className="i-ph:circle-notch-bold w-4 h-4 animate-spin" />
                <span className="text-xs">{busy === 'fix' ? 'Fixing wiring…' : 'Enriching wiring…'}</span>
              </div>
            </div>
          )}

          {/* Zoom controls */}
          <div className="absolute bottom-4 left-4 flex flex-col gap-1">
            <button className={styles.btnGhost} onClick={() => setZoom((z) => Math.min(2, z + 0.15))} title="Zoom in">
              <div className="i-ph:plus-bold w-4 h-4" />
            </button>
            <button className={styles.btnGhost} onClick={() => setZoom((z) => Math.max(0.4, z - 0.15))} title="Zoom out">
              <div className="i-ph:minus-bold w-4 h-4" />
            </button>
            <button className={styles.btnGhost} onClick={fit} title="Fit">
              <div className="i-ph:corners-out-bold w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Right panel: parts + net legend */}
      <aside className="w-64 flex-shrink-0 overflow-y-auto p-4 border-l" style={{ borderColor: 'var(--rt-border)', background: 'var(--rt-bg-1)' }}>
        <div className={classNames(styles.label, 'text-xs mb-3')} style={{ color: 'var(--rt-text-2)' }}>
          Electrical Parts
        </div>
        <div className="space-y-3">
          {byCategory.map(([cat, arr]) => {
            const meta = categoryMeta(cat);
            return (
              <div key={cat}>
                <div className="flex items-center gap-1.5 text-[11px] mb-1" style={{ color: meta.color }}>
                  <div className={classNames(meta.icon, 'w-3.5 h-3.5')} />
                  <span className={styles.label}>
                    {meta.label} ({arr.length})
                  </span>
                </div>
                {arr.map((n) => (
                  <button
                    key={n.id}
                    onClick={() => toggleNode(n.id)}
                    className="flex items-center gap-1.5 w-full text-left px-1 py-0.5 rounded hover:bg-white/5"
                    style={{ color: hiddenNodes.has(n.id) ? 'var(--rt-text-3)' : 'var(--rt-text-2)' }}
                  >
                    <div className={classNames(hiddenNodes.has(n.id) ? 'i-ph:eye-slash' : 'i-ph:eye', 'w-3.5 h-3.5 flex-shrink-0')} />
                    <span className="text-xs truncate">{n.label}</span>
                  </button>
                ))}
              </div>
            );
          })}
        </div>

        <div className="mt-5 pt-4" style={{ borderTop: '1px solid var(--rt-border)' }}>
          {(['data', 'power', 'ground'] as NetClass[]).map((net) => (
            <button
              key={net}
              onClick={() => toggleNet(net)}
              className="flex items-center gap-2 w-full text-left px-1 py-1 rounded hover:bg-white/5"
              style={{ opacity: hiddenNets.has(net) ? 0.4 : 1 }}
            >
              <div className={classNames(hiddenNets.has(net) ? 'i-ph:eye-slash' : 'i-ph:eye', 'w-3.5 h-3.5')} style={{ color: 'var(--rt-text-3)' }} />
              <span
                className="inline-block w-6 h-0"
                style={{ borderTop: `2px ${net === 'power' ? 'dashed' : 'solid'} ${NET_COLORS[net]}` }}
              />
              <span className={classNames(styles.label, 'text-xs')} style={{ color: NET_COLORS[net] }}>
                {net}
              </span>
            </button>
          ))}
        </div>
      </aside>
    </div>
  );
}
