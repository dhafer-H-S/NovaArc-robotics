/**
 * Robotics — shared types, enums, and small pure helpers used across the
 * Pages routes, service layer, and UI. Framework-free so it can be imported
 * anywhere (client or server).
 */

// ── Enums ─────────────────────────────────────────────────────────────────────

export const ROBOTICS_ORIGINS = ['scratch', 'improve'] as const;
export type RoboticsOrigin = (typeof ROBOTICS_ORIGINS)[number];

/**
 * Target hardware platforms.
 * - Microcontrollers (arduino/esp32/esp8266/pico/microbit) are simulatable via Wokwi.
 * - `raspberrypi` is a full-Linux SBC (code-only, no in-browser simulation).
 * - `jetson` is an NVIDIA Jetson AI edge computer (Linux + GPU/CUDA) used as the
 *   compute brain of intelligent/autonomous systems (drones, robots). Code-only,
 *   integration-wired (USB/CSI/Ethernet/UART/CAN), not breadboard-simulatable.
 */
export const ROBOTICS_PLATFORMS = [
  'arduino',
  'esp32',
  'esp8266',
  'pico',
  'raspberrypi',
  'jetson',
  'microbit',
  'unknown',
] as const;
export type RoboticsPlatform = (typeof ROBOTICS_PLATFORMS)[number];

/** Platforms that can be simulated in-browser (Wokwi). */
const SIMULATABLE_PLATFORMS: readonly RoboticsPlatform[] = ['arduino', 'esp32', 'esp8266', 'pico', 'microbit'];
export function isSimulatablePlatform(p: RoboticsPlatform): boolean {
  return SIMULATABLE_PLATFORMS.includes(p);
}

/**
 * Linux "compute brain" platforms (Jetson, Raspberry Pi). These run a full OS,
 * AI/ML models and frameworks like ROS2 — the build is a SOFTWARE STACK plus a
 * system CONNECTION MAP (USB3/CSI/Ethernet/UART/I2C/CAN/power), not a breadboard.
 */
const AI_COMPUTE_PLATFORMS: readonly RoboticsPlatform[] = ['jetson', 'raspberrypi'];
export function isAiComputePlatform(p: RoboticsPlatform): boolean {
  return AI_COMPUTE_PLATFORMS.includes(p);
}

/**
 * Platforms whose "wiring" is a module-level connection map (labeled boxes joined
 * by interface links) rather than a Wokwi breadboard the AVR runtime can execute.
 */
export function isConnectionMapPlatform(p: RoboticsPlatform): boolean {
  return isAiComputePlatform(p);
}

export const ROBOTICS_PHASES = [
  'intake',
  'brainstorm',
  'visual',
  'components',
  'wiring',
  'firmware',
  'package',
] as const;
export type RoboticsPhase = (typeof ROBOTICS_PHASES)[number];

export type RoboticsPhaseStatus = 'pending' | 'active' | 'done' | 'failed';
export type RoboticsProjectStatus = 'active' | 'archived' | 'deleted';

// ── Display labels ────────────────────────────────────────────────────────────

export const ROBOTICS_PLATFORM_LABELS: Record<RoboticsPlatform, string> = {
  arduino: 'Arduino (Uno / Nano / Mega)',
  esp32: 'ESP32',
  esp8266: 'ESP8266',
  pico: 'Raspberry Pi Pico',
  raspberrypi: 'Raspberry Pi (Linux)',
  jetson: 'NVIDIA Jetson (AI / Autonomous)',
  microbit: 'micro:bit',
  unknown: 'Not sure yet',
};

export const ROBOTICS_PHASE_LABELS: Record<RoboticsPhase, string> = {
  intake: 'Intake',
  brainstorm: 'Brainstorm',
  visual: 'Product Visual',
  components: 'Components',
  wiring: 'Wiring',
  firmware: 'Firmware',
  package: 'Package',
};

/** Canonical phase order used to seed the timeline and compute progress. */
export const ROBOTICS_PHASE_ORDER: RoboticsPhase[] = [...ROBOTICS_PHASES];

// ── Row shapes (D1) ────────────────────────────────────────────────────────────

export interface RoboticsProjectRow {
  id: string;
  project_id: string;
  user_id: string;
  title: string;
  origin: RoboticsOrigin;
  target_platform: RoboticsPlatform;
  current_phase: RoboticsPhase;
  status: RoboticsProjectStatus;
  spec_json: string | null;
  reference_asset_id: string | null;
  summary: string | null;
  created_at: string;
  updated_at: string;
}

export interface RoboticsComponentRow {
  id: string;
  robotics_id: string;
  name: string;
  category: string | null;
  quantity: number;
  spec: string | null;
  purpose: string | null;
  est_price_usd: number | null;
  buy_url: string | null;
  sort_order: number;
  created_at: string;
}

export interface RoboticsWiringRow {
  id: string;
  robotics_id: string;
  diagram_json: string | null;
  notes: string | null;
  image_asset_id: string | null;
  revision: number;
  created_at: string;
  updated_at: string;
}

export interface RoboticsPhaseRow {
  id: string;
  robotics_id: string;
  phase: RoboticsPhase;
  status: RoboticsPhaseStatus;
  summary: string | null;
  sort_order: number;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

// ── Structured spec (persisted as spec_json) ──────────────────────────────────

export interface RoboticsComponentSpec {
  name: string;
  category?: string;
  quantity?: number;
  spec?: string;
  purpose?: string;
  estPriceUsd?: number;
  buyUrl?: string;
}

export interface RoboticsSpec {
  idea?: string;
  requirements?: string[];
  constraints?: string[];
  platform?: RoboticsPlatform;
  brainstormNotes?: string;
  /** Editable INFO-tab fields. */
  tags?: string[];
  summary?: string;
  imagePrompt?: string;
  notes?: string;
  /** Generated assembly checklist (INSTRUCTIONS tab). */
  instructions?: InstructionsDoc;
  /** Generated mechanical layout (MECH tab). */
  mech?: MechLayout;
  /** AI-authored parametric 3D model of the finished product (3D Model tab). */
  cad?: CadModel;
  /** AI-authored CAD-kernel (Replicad/OpenCASCADE) source — the advanced 3D path. */
  cadCode?: string;
  /** Vision analysis of the concept image, used to ground the 3D model on it. */
  imageAnalysis?: ConceptImageAnalysisLite;
  /** Beginner-friendly, plain-language wiring guide (WIRING tab → Simple view). */
  wiringGuide?: WiringGuide;
}

/** Stored summary of the concept-image vision analysis (mirrors image-analysis.server). */
export interface ConceptImageAnalysisLite {
  subject: string;
  geometry: string;
  shapes: string[];
  proportions: string;
  features: string[];
  colors: string[];
  singlePart: boolean;
  analyzedAt: string;
}

/** A single checkable assembly step. */
export interface InstructionStep {
  id: string;
  text: string;
  tools?: string[];
  parts?: string[];
  details?: string;
  done?: boolean;
}

export interface InstructionPhase {
  title: string;
  icon?: string;
  steps: InstructionStep[];
}

export interface InstructionsDoc {
  tools: string[];
  assumptions: string[];
  phases: InstructionPhase[];
  generatedAt?: string;
}

/** A placed component box in the mechanical layout (mm). */
export interface MechPart {
  id: string;
  label: string;
  category: string;
  /** size in mm */
  w: number;
  h: number;
  d: number;
  /** position in mm (centre) */
  x: number;
  y: number;
  z: number;
  /** whether a printable mount/housing is generated for it */
  mount?: boolean;
}

export interface MechLayout {
  /** overall envelope in mm */
  envelope: { w: number; h: number; d: number };
  parts: MechPart[];
  generatedAt?: string;
}

// ── Parametric 3D model (CAD tab) ─────────────────────────────────────────────
//
// A CadModel is a real, orbitable 3D assembly of the finished physical product:
// an enclosure/chassis plus placed component blocks and printable mounting
// features. It is emitted by the AI as a <roboticsCad> block and rendered with
// three.js; it exports to STL / GLB / OpenSCAD. When the AI hasn't produced one,
// the viewer derives a fallback model from the component list.
//
// Coordinate convention: right-handed, **Y-up**, millimetres. The origin sits at
// the centre of the base plate (XZ plane is the floor; +Y is up). This matches
// three.js natively; the OpenSCAD exporter remaps Y-up → Z-up.

export type CadShape = 'box' | 'cylinder' | 'sphere' | 'tube' | 'torus';
export type CadRole = 'enclosure' | 'plate' | 'bracket' | 'component' | 'structural' | 'other';

/** A cylindrical or rectangular subtraction (through-hole, slot, cutout). */
export interface CadHole {
  shape: 'cylinder' | 'box';
  /** cylinder: radius (mm) */
  r?: number;
  /** box: [w, h, d] in mm */
  size?: [number, number, number];
  /** centre offset relative to the parent part centre, in mm */
  pos: [number, number, number];
  /** axis the cylindrical hole runs along (default 'y', i.e. vertical) */
  axis?: 'x' | 'y' | 'z';
}

/** One solid body in the assembly. */
export interface CadPart {
  id: string;
  label: string;
  /** BOM category or free tag, used for colour + grouping. */
  category?: string;
  role?: CadRole;
  shape: CadShape;
  /** box: [w, h, d] in mm (w=X, h=Y, d=Z) */
  size?: [number, number, number];
  /** cylinder/sphere radius (mm) */
  r?: number;
  /** cylinder height along Y (mm) */
  h?: number;
  /** box corner/edge fillet radius in mm (rounds a box for a printed-product look) */
  radius?: number;
  /**
   * tube: a smooth solid tube swept along a path — for propeller blades, looped
   * toroidal blades, pipes, cables, curved arms. Points are [x,y,z] in mm, RELATIVE
   * to this part's `pos`. `r` is the tube radius; `closed` loops the path end→start.
   */
  path?: Array<[number, number, number]>;
  /** tube: whether the swept path is a closed loop (e.g. a toroidal blade). */
  closed?: boolean;
  /**
   * torus: a ring/donut. `r` is the ring (centre-line) radius, `tube` is the tube
   * (cross-section) radius. `arc` optionally limits it to a partial ring (degrees).
   */
  tube?: number;
  arc?: number;
  /** centre position in mm (Y-up) */
  pos: [number, number, number];
  /** euler rotation in degrees [x, y, z] */
  rot?: [number, number, number];
  /** hex colour (e.g. "#38bdf8"); falls back to a category colour */
  color?: string;
  /** surface finish hint for the renderer (printed plastic, metal, glass screen, pcb) */
  finish?: 'plastic' | 'matte' | 'metal' | 'glass' | 'pcb' | 'rubber';
  /** whether the body is rendered semi-transparent (e.g. an outer shell) */
  transparent?: boolean;
  /** cut-outs subtracted from this body */
  holes?: CadHole[];
  /** id of the BOM component this body represents, if any */
  componentRef?: string;
}

export interface CadModel {
  units: 'mm';
  /** overall bounding envelope in mm (informational) */
  envelope?: { w: number; h: number; d: number };
  parts: CadPart[];
  /** short human note about the model / print orientation */
  notes?: string;
  generatedAt?: string;
}

// ── Beginner-friendly wiring guide ────────────────────────────────────────────
//
// A plain-language, step-by-step "plug this into that" guide derived alongside
// the technical diagram, so a non-engineer can actually follow the wiring.

export interface WiringGuideStep {
  /** friendly source, e.g. "DHT22 Sensor" */
  fromPart: string;
  /** friendly source pin, e.g. "+ (VCC)" */
  fromPin: string;
  /** friendly destination, e.g. "Arduino Uno" */
  toPart: string;
  /** friendly destination pin, e.g. "5V" */
  toPin: string;
  /** wire colour to use, plain word: red | black | green | blue | yellow | orange | white */
  wireColor: string;
  /** what this connection does, in one plain sentence */
  purpose: string;
  /** net class for grouping/colour: power | ground | data */
  kind: 'power' | 'ground' | 'data';
  /** physical connector/cable to use, e.g. "XT60 lead", "USB-C cable", "UART cable", "jumper wire" */
  connector?: string;
}

export interface WiringGuide {
  /** one-line friendly summary ("You'll make 7 connections with jumper wires.") */
  intro?: string;
  steps: WiringGuideStep[];
  /** plain-language tips/warnings (polarity, don't swap power & ground, etc.) */
  tips?: string[];
  generatedAt?: string;
}

// ── Pure helpers ──────────────────────────────────────────────────────────────

export function normalizeOrigin(value: string | null | undefined): RoboticsOrigin {
  return value === 'improve' ? 'improve' : 'scratch';
}

export function normalizePlatform(value: string | null | undefined): RoboticsPlatform {
  if (value && (ROBOTICS_PLATFORMS as readonly string[]).includes(value)) {
    return value as RoboticsPlatform;
  }
  return 'unknown';
}

export function normalizePhase(value: string | null | undefined): RoboticsPhase {
  if (value && (ROBOTICS_PHASES as readonly string[]).includes(value)) {
    return value as RoboticsPhase;
  }
  return 'intake';
}

/** Best-effort platform detection from free text (e.g. a board component name). */
export function inferPlatformFromText(text: string | null | undefined): RoboticsPlatform {
  if (!text) return 'unknown';
  const t = text.toLowerCase();
  // NVIDIA Jetson / AI edge compute first — these keywords are unambiguous and must
  // win over "nano" (Jetson *Orin Nano*) which would otherwise look like an Arduino Nano.
  if (/jetson|\borin\b|xavier\b|\bagx\b|tegra|jetpack|deepstream|\bcuda\b|tensorrt/.test(t)) return 'jetson';
  if (/esp32/.test(t)) return 'esp32';
  if (/esp8266|nodemcu|wemos/.test(t)) return 'esp8266';
  if (/\bpico\b|rp2040/.test(t)) return 'pico';
  if (/micro:?bit/.test(t)) return 'microbit';
  if (/raspberry\s*pi(?!\s*pico)|\brpi\b/.test(t)) return 'raspberrypi';
  if (/arduino|atmega|nano|uno|mega/.test(t)) return 'arduino';
  return 'unknown';
}

/** 0..1 progress fraction based on how many phases are done. */
export function phaseProgress(phases: Pick<RoboticsPhaseRow, 'status'>[]): number {
  if (phases.length === 0) {
    return 0;
  }
  const done = phases.filter((p) => p.status === 'done').length;
  return done / phases.length;
}

/**
 * "Furthest-done-wins": any phase ordered BEFORE the last completed phase is forced
 * to 'done'. The model sometimes marks a later phase done while leaving an earlier
 * one stuck 'active' (e.g. Components spinning after Wiring/Firmware finished). This
 * keeps the timeline consistent. Pure — used in the loader (display) and on write.
 */
export function resolvePhaseStatuses<T extends { phase: RoboticsPhase; status: RoboticsPhaseStatus }>(
  phases: T[],
): T[] {
  let lastDoneIdx = -1;
  for (const p of phases) {
    if (p.status === 'done') {
      const idx = ROBOTICS_PHASE_ORDER.indexOf(p.phase);
      if (idx > lastDoneIdx) lastDoneIdx = idx;
    }
  }
  if (lastDoneIdx < 0) return phases;
  return phases.map((p) => {
    const idx = ROBOTICS_PHASE_ORDER.indexOf(p.phase);
    return idx >= 0 && idx < lastDoneIdx && p.status !== 'done' ? { ...p, status: 'done' as RoboticsPhaseStatus } : p;
  });
}
