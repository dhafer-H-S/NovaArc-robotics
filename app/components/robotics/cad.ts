/**
 * Parametric 3D model helpers (framework-free, client-safe).
 *
 * - normalizeCadModel: validate/clean a raw <roboticsCad> JSON payload.
 * - mechLayoutToCadModel / componentsToCadModel: derive a fallback CadModel from
 *   the Bill of Materials so every build has a 3D view even before the AI authors one.
 * - generateOpenScadFromCad: emit a real, parametric OpenSCAD file (holes via
 *   difference()), remapping our Y-up millimetre convention to OpenSCAD's Z-up.
 *
 * Coordinate convention (see types.ts): right-handed, Y-up, millimetres.
 */
import type { CadModel, CadPart, CadHole, CadShape, CadRole, MechLayout } from '~/lib/robotics/types';
import { generateMechLayout } from './mech';

const SHAPES: CadShape[] = ['box', 'cylinder', 'sphere'];
const ROLES: CadRole[] = ['enclosure', 'plate', 'bracket', 'component', 'structural', 'other'];
const FINISHES = ['plastic', 'matte', 'metal', 'glass', 'pcb', 'rubber'] as const;
type CadFinish = (typeof FINISHES)[number];

const num = (v: unknown, fallback = 0): number =>
  typeof v === 'number' && Number.isFinite(v) ? v : fallback;

const posFrom = (v: unknown, fallback: [number, number, number] = [0, 0, 0]): [number, number, number] => {
  if (Array.isArray(v) && v.length >= 3) return [num(v[0]), num(v[1]), num(v[2])];
  return fallback;
};

const sizeFrom = (v: unknown): [number, number, number] | undefined => {
  if (Array.isArray(v) && v.length >= 3) {
    const s: [number, number, number] = [Math.abs(num(v[0], 10)), Math.abs(num(v[1], 10)), Math.abs(num(v[2], 10))];
    return s.map((n) => Math.max(0.2, n)) as [number, number, number];
  }
  return undefined;
};

/** Parse a tube's swept path: an array of [x,y,z] points (mm). Needs ≥2 points. */
const pathFrom = (v: unknown): Array<[number, number, number]> | undefined => {
  if (!Array.isArray(v)) return undefined;
  const pts: Array<[number, number, number]> = [];
  for (const p of v.slice(0, 200)) {
    if (Array.isArray(p) && p.length >= 3) pts.push([num(p[0]), num(p[1]), num(p[2])]);
  }
  return pts.length >= 2 ? pts : undefined;
};

function normalizeHole(raw: unknown): CadHole | null {
  if (!raw || typeof raw !== 'object') return null;
  const h = raw as Record<string, unknown>;
  const shape = h.shape === 'box' ? 'box' : 'cylinder';
  const axis = h.axis === 'x' || h.axis === 'z' ? h.axis : 'y';
  if (shape === 'box') {
    const size = sizeFrom(h.size);
    if (!size) return null;
    return { shape, size, pos: posFrom(h.pos), axis };
  }
  const r = Math.max(0.2, Math.abs(num(h.r, 1.5)));
  return { shape, r, pos: posFrom(h.pos), axis };
}

/** Clean a raw parsed <roboticsCad> payload into a safe CadModel, or null. */
export function normalizeCadModel(raw: unknown): CadModel | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const partsRaw = Array.isArray(obj.parts) ? obj.parts : [];
  const parts: CadPart[] = [];

  for (const p of partsRaw.slice(0, 120)) {
    if (!p || typeof p !== 'object') continue;
    const rec = p as Record<string, unknown>;
    const shape: CadShape = SHAPES.includes(rec.shape as CadShape) ? (rec.shape as CadShape) : 'box';
    const role = ROLES.includes(rec.role as CadRole) ? (rec.role as CadRole) : undefined;
    const holes = Array.isArray(rec.holes)
      ? (rec.holes.slice(0, 60).map(normalizeHole).filter(Boolean) as CadHole[])
      : undefined;

    const part: CadPart = {
      id: typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim() : `part-${parts.length}`,
      label: typeof rec.label === 'string' && rec.label.trim() ? rec.label.trim() : `Part ${parts.length + 1}`,
      category: typeof rec.category === 'string' ? rec.category : undefined,
      role,
      shape,
      pos: posFrom(rec.pos),
      rot: Array.isArray(rec.rot) && rec.rot.length >= 3 ? [num(rec.rot[0]), num(rec.rot[1]), num(rec.rot[2])] : undefined,
      color: typeof rec.color === 'string' && /^#?[0-9a-fA-F]{3,8}$/.test(rec.color) ? rec.color : undefined,
      finish: FINISHES.includes(rec.finish as CadFinish) ? (rec.finish as CadFinish) : undefined,
      transparent: rec.transparent === true,
      componentRef: typeof rec.componentRef === 'string' ? rec.componentRef : undefined,
      holes: holes && holes.length ? holes : undefined,
    };

    if (shape === 'box') {
      part.size = sizeFrom(rec.size) ?? [20, 10, 20];
      const radius = num(rec.radius, 0);
      if (radius > 0) part.radius = Math.min(radius, Math.min(part.size[0], part.size[1], part.size[2]) / 2);
    } else if (shape === 'cylinder') {
      part.r = Math.max(0.2, Math.abs(num(rec.r, 5)));
      part.h = Math.max(0.2, Math.abs(num(rec.h, 10)));
    } else if (shape === 'tube') {
      const path = pathFrom(rec.path);
      if (!path) continue; // a tube with no usable path is meaningless — drop it
      part.path = path;
      part.r = Math.max(0.2, Math.abs(num(rec.r, 3)));
      part.closed = rec.closed === true;
    } else if (shape === 'torus') {
      part.r = Math.max(0.2, Math.abs(num(rec.r, 10)));
      part.tube = Math.max(0.2, Math.abs(num(rec.tube, Math.max(1, part.r * 0.25))));
      const arc = num(rec.arc, 360);
      if (arc > 0 && arc < 360) part.arc = arc;
    } else {
      part.r = Math.max(0.2, Math.abs(num(rec.r, 5)));
    }
    parts.push(part);
  }

  if (parts.length === 0) return null;

  const env = obj.envelope as Record<string, unknown> | undefined;
  return {
    units: 'mm',
    envelope: env
      ? { w: Math.abs(num(env.w, 100)), h: Math.abs(num(env.h, 60)), d: Math.abs(num(env.d, 100)) }
      : undefined,
    notes: typeof obj.notes === 'string' ? obj.notes : undefined,
    parts,
    generatedAt: new Date().toISOString(),
  };
}

const CATEGORY_COLOR: Record<string, string> = {
  board: '#38bdf8',
  compute: '#38bdf8',
  'flight-controller': '#38bdf8',
  'ai-accelerator': '#818cf8',
  sensor: '#22c55e',
  camera: '#22c55e',
  lidar: '#22c55e',
  gps: '#22c55e',
  motor: '#f97316',
  esc: '#f59e0b',
  actuator: '#f97316',
  power: '#ef4444',
  connectivity: '#a855f7',
  frame: '#2dd4bf',
  passive: '#94a3b8',
  enclosure: '#64748b',
  plate: '#475569',
  bracket: '#a78bfa',
};

/** Colour for a part, honouring an explicit colour then category/role. */
export function cadPartColor(part: Pick<CadPart, 'color' | 'category' | 'role'>): string {
  if (part.color) return part.color.startsWith('#') ? part.color : `#${part.color}`;
  const key = (part.category ?? part.role ?? 'other').toLowerCase();
  for (const k of Object.keys(CATEGORY_COLOR)) {
    if (key.includes(k)) return CATEGORY_COLOR[k];
  }
  return '#94a3b8';
}

/** Convert a packed mechanical layout into a CAD assembly (fallback model). */
export function mechLayoutToCadModel(layout: MechLayout): CadModel {
  const wall = 2;
  const pad = 6;
  const parts: CadPart[] = [];
  const env = layout.envelope;
  const cx = env.w / 2;
  const cz = env.d / 2;
  const shellH = Math.max(env.h + pad, 24);

  // Rounded base plate.
  parts.push({
    id: 'base-plate',
    label: 'Base plate',
    role: 'plate',
    shape: 'box',
    size: [env.w + pad * 2, 3, env.d + pad * 2],
    radius: 3,
    finish: 'plastic',
    pos: [cx, -1.5, cz],
    color: '#e5e7eb',
  });

  // Placed components with realistic finishes/colours.
  for (const p of layout.parts) {
    parts.push({
      id: p.id,
      label: p.label,
      category: p.category,
      role: 'component',
      shape: 'box',
      size: [p.w, p.h, p.d],
      radius: Math.min(1.5, Math.min(p.w, p.h, p.d) / 3),
      finish: /board|compute|mcu|flight/.test(p.category) ? 'pcb' : 'matte',
      pos: [p.x, p.y, p.z],
    });
  }

  // Corner mounting standoffs.
  for (const [sx, sz] of [
    [pad + 3, pad + 3],
    [env.w + pad - 3, pad + 3],
    [pad + 3, env.d + pad - 3],
    [env.w + pad - 3, env.d + pad - 3],
  ]) {
    parts.push({
      id: `standoff-${sx}-${sz}`,
      label: 'Standoff',
      role: 'structural',
      shape: 'cylinder',
      r: 2.6,
      h: 6,
      finish: 'plastic',
      pos: [sx, 3, sz],
      color: '#cbd5e1',
    });
  }

  // Translucent rounded outer shell so the internals read like a finished product.
  parts.push({
    id: 'enclosure',
    label: 'Enclosure shell',
    role: 'enclosure',
    shape: 'box',
    size: [env.w + pad * 2 + wall, shellH, env.d + pad * 2 + wall],
    radius: 4,
    finish: 'plastic',
    pos: [cx, shellH / 2 - 1, cz],
    color: '#eef2f7',
    transparent: true,
  });

  return {
    units: 'mm',
    envelope: { w: env.w + pad * 2, h: shellH, d: env.d + pad * 2 },
    notes: 'Auto-derived from the parts list. Ask the assistant to "design the enclosure" for a detailed, product-matching model.',
    parts,
    generatedAt: new Date().toISOString(),
  };
}

/** Derive a fallback CAD model straight from the Bill of Materials. */
export function componentsToCadModel(
  components: Array<{ id: string; name: string; category: string | null; quantity: number }>,
  seed = 0,
): CadModel {
  return mechLayoutToCadModel(generateMechLayout(components, seed));
}

// ── OpenSCAD export ───────────────────────────────────────────────────────────
// Remap our Y-up convention to OpenSCAD's Z-up: (x, y, z) → (x, -z, y).

const f = (n: number) => Number(n.toFixed(3)).toString();
const swap = (p: [number, number, number]): [number, number, number] => [p[0], -p[2], p[1]];

function holeScad(hole: CadHole, through: number): string {
  const [hx, hy, hz] = swap(hole.pos);
  const depth = through + 4;
  if (hole.shape === 'box' && hole.size) {
    const [w, h, d] = hole.size;
    return `    translate([${f(hx)}, ${f(hy)}, ${f(hz)}]) cube([${f(w)}, ${f(d)}, ${f(h)}], center=true);`;
  }
  const r = hole.r ?? 1.5;
  // Default hole axis 'y' (vertical) maps to OpenSCAD Z — no rotation needed.
  let rot = '';
  if (hole.axis === 'x') rot = 'rotate([0,90,0]) ';
  else if (hole.axis === 'z') rot = 'rotate([90,0,0]) ';
  return `    translate([${f(hx)}, ${f(hy)}, ${f(hz)}]) ${rot}cylinder(h=${f(depth)}, r=${f(r)}, center=true, $fn=32);`;
}

function solidScad(part: CadPart): string {
  if (part.shape === 'cylinder') {
    return `    cylinder(h=${f(part.h ?? 10)}, r=${f(part.r ?? 5)}, center=true, $fn=48);`;
  }
  if (part.shape === 'sphere') {
    return `    sphere(r=${f(part.r ?? 5)}, $fn=32);`;
  }
  const [w, h, d] = part.size ?? [20, 10, 20];
  // Rounded box via minkowski of an inset cube with a small sphere.
  if (part.radius && part.radius > 0.2) {
    const r = Math.min(part.radius, Math.min(w, h, d) / 2 - 0.1);
    return (
      `    minkowski() {\n` +
      `      cube([${f(w - 2 * r)}, ${f(d - 2 * r)}, ${f(h - 2 * r)}], center=true);\n` +
      `      sphere(r=${f(r)}, $fn=24);\n` +
      `    }`
    );
  }
  return `    cube([${f(w)}, ${f(d)}, ${f(h)}], center=true);`;
}

/** OpenSCAD for a torus (ring in the XZ plane → axis Z after the Y-up→Z-up swap). */
function torusScad(part: CadPart): string {
  const R = part.r ?? 10;
  const t = part.tube ?? Math.max(1, R * 0.25);
  return `    rotate_extrude($fn=64) translate([${f(R)}, 0, 0]) circle(r=${f(t)}, $fn=24);`;
}

/** OpenSCAD for a swept tube: a hull chain of spheres along the (swapped) path. */
function tubeScad(part: CadPart): string {
  const path = part.path ?? [];
  if (path.length < 2) return '';
  const r = part.r ?? 3;
  const pt = (p: [number, number, number]) => {
    const [x, y, z] = swap(p);
    return `translate([${f(x)}, ${f(y)}, ${f(z)}]) sphere(r=${f(r)}, $fn=20)`;
  };
  const segs: string[] = [];
  for (let i = 0; i < path.length - 1; i++) {
    segs.push(`    hull() { ${pt(path[i])}; ${pt(path[i + 1])}; }`);
  }
  if (part.closed && path.length > 2) {
    segs.push(`    hull() { ${pt(path[path.length - 1])}; ${pt(path[0])}; }`);
  }
  return segs.join('\n');
}

/** Generate a parametric OpenSCAD file for the whole CAD assembly. */
export function generateOpenScadFromCad(model: CadModel, title: string): string {
  const lines: string[] = [];
  lines.push(`// ${title} — 3D model (generated by NovaArc)`);
  lines.push(`// Units: millimetres. Open in OpenSCAD to render / export STL.`);
  lines.push(`// Axis-aligned parts are exact; rotated/swept parts are best-effort.`);
  lines.push(`$fn = 48;`);
  lines.push('');

  for (const part of model.parts) {
    const [px, py, pz] = swap(part.pos);
    const through =
      part.shape === 'box' ? (part.size?.[1] ?? 10) : part.shape === 'cylinder' ? (part.h ?? 10) : (part.r ?? 5) * 2;
    const rot = part.rot ? `rotate([${f(part.rot[0])}, ${f(part.rot[2])}, ${f(part.rot[1])}]) ` : '';
    const colour = cadPartColor(part);

    lines.push(`// ${part.label}${part.category ? ` [${part.category}]` : ''}`);
    const open = `color("${colour}") translate([${f(px)}, ${f(py)}, ${f(pz)}]) ${rot}`;
    if (part.shape === 'tube') {
      // Tube path points are already in world space (relative to pos) — translate by pos only.
      lines.push(`color("${colour}") translate([${f(px)}, ${f(py)}, ${f(pz)}]) ${rot}union() {`);
      lines.push(tubeScad(part));
      lines.push(`}`);
    } else if (part.shape === 'torus') {
      lines.push(`${open}`);
      lines.push(torusScad(part).trimStart());
    } else if (part.holes && part.holes.length) {
      lines.push(`${open}difference() {`);
      lines.push(solidScad(part));
      for (const hole of part.holes) lines.push(holeScad(hole, through));
      lines.push(`}`);
    } else {
      lines.push(`${open}`);
      lines.push(solidScad(part).trimStart());
    }
    lines.push('');
  }

  return lines.join('\n');
}
