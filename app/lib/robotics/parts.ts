/**
 * NovaArc Universal Parts library.
 *
 * Wokwi ships a fixed ~50-part catalog, which cannot express advanced builds
 * (Jetson, Pixhawk, depth cameras, LiDAR, industrial modules, …). This module is
 * NovaArc's OWN parts registry: a growing catalog of module/part definitions the
 * workspace can render and wire. It ships with advanced built-in modules and is
 * extended at runtime by the agentic Part Foundry (see part-foundry.server.ts),
 * which synthesizes a definition for any part a build needs and persists it here.
 *
 * Framework-free except for the D1 client (server-side). The renderer consumes
 * plain PartDefinition objects handed to it by the loader.
 */
import { execute, newId, queryMany, queryOne } from '~/lib/db/client';

export interface PartRenderHints {
  /** Box fill colour (hex or css) for the module in the connection map. */
  color?: string;
  /** Optional short icon/emoji shown on the box. */
  icon?: string;
  width?: number;
  height?: number;
}

export interface PartDefinition {
  type: string; // canonical kebab id, e.g. 'mod-jetson-orin-nx'
  label: string;
  category: string;
  /** Named pins / interfaces exposed by the module (e.g. USB3, UART, PWR, GND). */
  pins: string[];
  /** Optional map pinName -> interface family (USB3, CSI, UART, CAN, PWR, ...). */
  interfaces?: Record<string, string>;
  render?: PartRenderHints;
  description?: string;
  datasheetUrl?: string;
  sourceUrl?: string;
  imageAssetId?: string | null;
  aliases?: string[];
  source: 'builtin' | 'ai' | 'web';
}

export interface RoboticsPartRow {
  id: string;
  type: string;
  label: string;
  category: string | null;
  pins_json: string | null;
  interfaces_json: string | null;
  render_json: string | null;
  description: string | null;
  datasheet_url: string | null;
  source_url: string | null;
  image_asset_id: string | null;
  aliases_json: string | null;
  source: string;
  created_at: string;
  updated_at: string;
}

/** Default box colour per category so generated + built-in parts read consistently. */
export const CATEGORY_COLORS: Record<string, string> = {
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

export function colorForCategory(category: string | null | undefined): string {
  return (category && CATEGORY_COLORS[category]) || CATEGORY_COLORS.other;
}

/**
 * Canonicalize a free-form part name/type into a stable kebab id. Real Wokwi ids
 * (wokwi-*) are kept as-is; everything else is normalized to a "mod-*" module id.
 */
export function normalizePartType(raw: string): string {
  const s = raw.trim().toLowerCase();
  if (s.startsWith('wokwi-')) return s;
  const kebab = s
    .replace(/^mod-/, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return `mod-${kebab || 'part'}`;
}

function part(def: Omit<PartDefinition, 'source'> & { source?: PartDefinition['source'] }): PartDefinition {
  return { source: 'builtin', ...def };
}

/**
 * Built-in advanced modules — the backbone of intelligent/autonomous builds that
 * Wokwi cannot represent. The agentic foundry adds anything beyond this set.
 */
export const BUILTIN_PARTS: PartDefinition[] = [
  // ── Compute brains ─────────────────────────────────────────────────────────
  part({
    type: 'mod-jetson-orin-nano',
    label: 'Jetson Orin Nano',
    category: 'compute',
    pins: ['USB3', 'USB-C', 'CSI0', 'CSI1', 'ETH', 'UART', 'I2C', 'GPIO', 'CAN', '5V', 'GND'],
    interfaces: { USB3: 'USB3', 'USB-C': 'USB', CSI0: 'CSI', CSI1: 'CSI', ETH: 'ETH', UART: 'UART', I2C: 'I2C', CAN: 'CAN', '5V': 'PWR', GND: 'GND' },
    description: 'NVIDIA Jetson Orin Nano — ~40 TOPS edge AI computer (CUDA/TensorRT).',
    datasheetUrl: 'https://developer.nvidia.com/embedded/jetson-orin',
  }),
  part({
    type: 'mod-jetson-orin-nx',
    label: 'Jetson Orin NX',
    category: 'compute',
    pins: ['USB3', 'USB-C', 'CSI0', 'CSI1', 'ETH', 'UART', 'I2C', 'GPIO', 'CAN', 'NVMe', '5V', 'GND'],
    interfaces: { USB3: 'USB3', 'USB-C': 'USB', CSI0: 'CSI', CSI1: 'CSI', ETH: 'ETH', UART: 'UART', I2C: 'I2C', CAN: 'CAN', NVMe: 'PCIe', '5V': 'PWR', GND: 'GND' },
    description: 'NVIDIA Jetson Orin NX — up to ~100 TOPS edge AI computer (CUDA/TensorRT).',
    datasheetUrl: 'https://developer.nvidia.com/embedded/jetson-orin',
  }),
  part({
    type: 'mod-jetson-agx-orin',
    label: 'Jetson AGX Orin',
    category: 'compute',
    pins: ['USB3', 'USB-C', 'CSI', 'ETH', '10GbE', 'UART', 'I2C', 'CAN', 'NVMe', '5V', 'GND'],
    interfaces: { USB3: 'USB3', CSI: 'CSI', ETH: 'ETH', '10GbE': 'ETH', UART: 'UART', CAN: 'CAN', NVMe: 'PCIe', '5V': 'PWR', GND: 'GND' },
    description: 'NVIDIA Jetson AGX Orin — up to ~275 TOPS edge AI computer.',
    datasheetUrl: 'https://developer.nvidia.com/embedded/jetson-orin',
  }),
  part({
    type: 'mod-raspberry-pi-5',
    label: 'Raspberry Pi 5',
    category: 'compute',
    pins: ['USB3', 'USB2', 'CSI', 'ETH', 'UART', 'I2C', 'SPI', 'GPIO', 'PCIe', '5V', 'GND'],
    interfaces: { USB3: 'USB3', CSI: 'CSI', ETH: 'ETH', UART: 'UART', I2C: 'I2C', SPI: 'SPI', PCIe: 'PCIe', '5V': 'PWR', GND: 'GND' },
    description: 'Raspberry Pi 5 — quad-core Linux SBC for robotics/vision.',
    datasheetUrl: 'https://www.raspberrypi.com/products/raspberry-pi-5/',
  }),
  // ── Flight / motion controllers ───────────────────────────────────────────
  part({
    type: 'mod-pixhawk-6c',
    label: 'Pixhawk 6C',
    category: 'flight-controller',
    pins: ['TELEM1', 'TELEM2', 'GPS1', 'I2C', 'CAN1', 'CAN2', 'MAIN1', 'MAIN2', 'MAIN3', 'MAIN4', 'PPM', 'PWR', 'GND'],
    interfaces: { TELEM1: 'UART', TELEM2: 'UART', GPS1: 'UART', I2C: 'I2C', CAN1: 'CAN', CAN2: 'CAN', MAIN1: 'PWM', MAIN2: 'PWM', MAIN3: 'PWM', MAIN4: 'PWM', PPM: 'PPM', PWR: 'PWR', GND: 'GND' },
    description: 'Holybro Pixhawk 6C — PX4/ArduPilot flight controller.',
    datasheetUrl: 'https://holybro.com/products/pixhawk-6c',
  }),
  part({
    type: 'mod-cube-orange',
    label: 'Cube Orange+',
    category: 'flight-controller',
    pins: ['TELEM1', 'TELEM2', 'GPS1', 'GPS2', 'CAN1', 'CAN2', 'MAIN1', 'MAIN2', 'MAIN3', 'MAIN4', 'PWR', 'GND'],
    interfaces: { TELEM1: 'UART', TELEM2: 'UART', GPS1: 'UART', CAN1: 'CAN', CAN2: 'CAN', MAIN1: 'PWM', MAIN2: 'PWM', PWR: 'PWR', GND: 'GND' },
    description: 'CubePilot Cube Orange+ — triple-redundant IMU flight controller.',
    datasheetUrl: 'https://www.cubepilot.org/',
  }),
  // ── Perception sensors ────────────────────────────────────────────────────
  part({
    type: 'mod-realsense-d435i',
    label: 'RealSense D435i',
    category: 'camera',
    pins: ['USB-C', 'DATA', 'GND'],
    interfaces: { 'USB-C': 'USB3', DATA: 'USB3', GND: 'GND' },
    description: 'Intel RealSense D435i — stereo depth camera with IMU.',
    datasheetUrl: 'https://www.intelrealsense.com/depth-camera-d435i/',
  }),
  part({
    type: 'mod-oak-d',
    label: 'OAK-D',
    category: 'camera',
    pins: ['USB-C', 'GND'],
    interfaces: { 'USB-C': 'USB3', GND: 'GND' },
    description: 'Luxonis OAK-D — stereo depth + on-camera AI (Myriad X).',
    datasheetUrl: 'https://shop.luxonis.com/',
  }),
  part({
    type: 'mod-zed-2i',
    label: 'ZED 2i',
    category: 'camera',
    pins: ['USB-C', 'GND'],
    interfaces: { 'USB-C': 'USB3', GND: 'GND' },
    description: 'Stereolabs ZED 2i — stereo depth camera with neural depth.',
    datasheetUrl: 'https://www.stereolabs.com/zed-2i',
  }),
  part({
    type: 'mod-csi-camera',
    label: 'CSI Camera',
    category: 'camera',
    pins: ['CSI', 'GND'],
    interfaces: { CSI: 'CSI', GND: 'GND' },
    description: 'MIPI CSI-2 camera module (e.g. IMX219/IMX477).',
  }),
  part({
    type: 'mod-rplidar-a3',
    label: 'RPLiDAR A3',
    category: 'lidar',
    pins: ['USB', 'TX', 'RX', 'MOTOCTL', '5V', 'GND'],
    interfaces: { USB: 'USB', TX: 'UART', RX: 'UART', '5V': 'PWR', GND: 'GND' },
    description: 'Slamtec RPLiDAR A3 — 360° 2D laser scanner (25m).',
    datasheetUrl: 'https://www.slamtec.com/en/Lidar/A3',
  }),
  part({
    type: 'mod-livox-mid360',
    label: 'Livox Mid-360',
    category: 'lidar',
    pins: ['ETH', 'PWR', 'GND'],
    interfaces: { ETH: 'ETH', PWR: 'PWR', GND: 'GND' },
    description: 'Livox Mid-360 — 360° 3D LiDAR for mobile robots.',
    datasheetUrl: 'https://www.livoxtech.com/mid-360',
  }),
  part({
    type: 'mod-imu-9dof',
    label: '9-DoF IMU',
    category: 'sensor',
    pins: ['SDA', 'SCL', 'INT', 'VCC', 'GND'],
    interfaces: { SDA: 'I2C', SCL: 'I2C', INT: 'GPIO', VCC: 'PWR', GND: 'GND' },
    description: '9-axis IMU (accel + gyro + mag), e.g. BNO055/ICM-20948.',
  }),
  part({
    type: 'mod-gps-m9n',
    label: 'M9N GPS + Compass',
    category: 'gps',
    pins: ['UART', 'I2C', 'PWR', 'GND'],
    interfaces: { UART: 'UART', I2C: 'I2C', PWR: 'PWR', GND: 'GND' },
    description: 'u-blox M9N GNSS + magnetometer module.',
    datasheetUrl: 'https://www.u-blox.com/en/product/neo-m9n-module',
  }),
  part({
    type: 'mod-rtk-gps',
    label: 'RTK GPS (F9P)',
    category: 'gps',
    pins: ['UART', 'I2C', 'PWR', 'GND'],
    interfaces: { UART: 'UART', I2C: 'I2C', PWR: 'PWR', GND: 'GND' },
    description: 'u-blox ZED-F9P RTK GNSS — centimetre positioning.',
    datasheetUrl: 'https://www.u-blox.com/en/product/zed-f9p-module',
  }),
  // ── Propulsion & power ────────────────────────────────────────────────────
  part({
    type: 'mod-esc-4in1',
    label: '4-in-1 ESC',
    category: 'esc',
    pins: ['SIG1', 'SIG2', 'SIG3', 'SIG4', 'M1', 'M2', 'M3', 'M4', 'VBAT', 'GND'],
    interfaces: { SIG1: 'PWM', SIG2: 'PWM', SIG3: 'PWM', SIG4: 'PWM', M1: 'PHASE', M2: 'PHASE', M3: 'PHASE', M4: 'PHASE', VBAT: 'PWR', GND: 'GND' },
    description: '4-in-1 BLHeli32/AM32 ESC (DShot/PWM) for quad motors.',
  }),
  part({
    type: 'mod-esc',
    label: 'Brushless ESC',
    category: 'esc',
    pins: ['SIG', 'A', 'B', 'C', 'VBAT', 'GND', 'BEC'],
    interfaces: { SIG: 'PWM', A: 'PHASE', B: 'PHASE', C: 'PHASE', VBAT: 'PWR', GND: 'GND', BEC: 'PWR' },
    description: 'Single brushless ESC with signal + 3-phase motor output.',
  }),
  part({
    type: 'mod-brushless-motor',
    label: 'Brushless Motor',
    category: 'motor',
    pins: ['A', 'B', 'C'],
    interfaces: { A: 'PHASE', B: 'PHASE', C: 'PHASE' },
    description: 'Brushless DC motor (3-phase), e.g. 2306 2400KV.',
  }),
  part({
    type: 'mod-pdb',
    label: 'Power Distribution Board',
    category: 'power',
    pins: ['BATT', '12V', '5V', 'VBAT', 'GND'],
    interfaces: { BATT: 'PWR', '12V': 'PWR', '5V': 'PWR', VBAT: 'PWR', GND: 'GND' },
    description: 'PDB with regulated 5V/12V rails for compute + peripherals.',
  }),
  part({
    type: 'mod-bec',
    label: '5V/12V BEC',
    category: 'power',
    pins: ['VIN', 'VOUT', 'GND'],
    interfaces: { VIN: 'PWR', VOUT: 'PWR', GND: 'GND' },
    description: 'Step-down regulator (UBEC) for stable compute power.',
  }),
  part({
    type: 'mod-lipo-4s',
    label: '4S LiPo',
    category: 'power',
    pins: ['XT60', 'BAL', 'GND'],
    interfaces: { XT60: 'PWR', BAL: 'PWR', GND: 'GND' },
    description: '4S (14.8V) LiPo flight battery.',
  }),
  part({
    type: 'mod-lipo-6s',
    label: '6S LiPo',
    category: 'power',
    pins: ['XT60', 'BAL', 'GND'],
    interfaces: { XT60: 'PWR', BAL: 'PWR', GND: 'GND' },
    description: '6S (22.2V) LiPo flight battery.',
  }),
  // ── Structure & comms ──────────────────────────────────────────────────────
  part({
    type: 'mod-quad-frame',
    label: 'Quad Frame',
    category: 'frame',
    pins: ['ARM1', 'ARM2', 'ARM3', 'ARM4', 'MOUNT'],
    description: 'Multirotor airframe (motor arms + electronics stack mount).',
  }),
  part({
    type: 'mod-telemetry-radio',
    label: 'Telemetry Radio',
    category: 'connectivity',
    pins: ['UART', 'PWR', 'GND'],
    interfaces: { UART: 'UART', PWR: 'PWR', GND: 'GND' },
    description: '915/433 MHz telemetry radio (SiK) for ground station link.',
  }),
  part({
    type: 'mod-rc-receiver',
    label: 'RC Receiver',
    category: 'connectivity',
    pins: ['SBUS', 'PWR', 'GND'],
    interfaces: { SBUS: 'SBUS', PWR: 'PWR', GND: 'GND' },
    description: 'SBUS/CRSF RC receiver for manual override.',
  }),
];

const BUILTIN_BY_TYPE = new Map(BUILTIN_PARTS.map((p) => [p.type, p]));

/** Is this a known built-in module (no DB lookup needed)? */
export function getBuiltinPart(type: string): PartDefinition | null {
  return BUILTIN_BY_TYPE.get(type) ?? null;
}

function rowToPart(row: RoboticsPartRow): PartDefinition {
  const parseArr = (s: string | null): string[] => {
    if (!s) return [];
    try {
      const v = JSON.parse(s);
      return Array.isArray(v) ? v.map(String) : [];
    } catch {
      return [];
    }
  };
  const parseObj = (s: string | null): Record<string, string> | undefined => {
    if (!s) return undefined;
    try {
      const v = JSON.parse(s);
      return v && typeof v === 'object' ? (v as Record<string, string>) : undefined;
    } catch {
      return undefined;
    }
  };
  return {
    type: row.type,
    label: row.label,
    category: row.category ?? 'other',
    pins: parseArr(row.pins_json),
    interfaces: parseObj(row.interfaces_json),
    render: parseObj(row.render_json) as PartRenderHints | undefined,
    description: row.description ?? undefined,
    datasheetUrl: row.datasheet_url ?? undefined,
    sourceUrl: row.source_url ?? undefined,
    imageAssetId: row.image_asset_id,
    aliases: parseArr(row.aliases_json),
    source: (row.source as PartDefinition['source']) ?? 'ai',
  };
}

/** Fetch a persisted part by canonical type (DB first, then built-in fallback). */
export async function getPartByType(db: D1Database, type: string): Promise<PartDefinition | null> {
  const row = await queryOne<RoboticsPartRow>(db, `SELECT * FROM robotics_parts WHERE type = ? LIMIT 1`, type);
  if (row) return rowToPart(row);
  return getBuiltinPart(type);
}

/** Fetch many parts by type, merging DB rows with built-in fallbacks. */
export async function getPartsByTypes(db: D1Database, types: string[]): Promise<Record<string, PartDefinition>> {
  const out: Record<string, PartDefinition> = {};
  const unique = [...new Set(types.filter(Boolean))];
  if (unique.length === 0) return out;

  const placeholders = unique.map(() => '?').join(',');
  const rows = await queryMany<RoboticsPartRow>(
    db,
    `SELECT * FROM robotics_parts WHERE type IN (${placeholders})`,
    ...unique,
  );
  for (const row of rows) out[row.type] = rowToPart(row);
  // Fill any gaps from the built-in catalog.
  for (const t of unique) {
    if (!out[t]) {
      const b = getBuiltinPart(t);
      if (b) out[t] = b;
    }
  }
  return out;
}

/** Insert or update a part definition (upsert on the unique `type`). */
export async function upsertPart(db: D1Database, def: PartDefinition): Promise<void> {
  await execute(
    db,
    `INSERT INTO robotics_parts
       (id, type, label, category, pins_json, interfaces_json, render_json, description, datasheet_url, source_url, image_asset_id, aliases_json, source, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))
     ON CONFLICT(type) DO UPDATE SET
       label = excluded.label,
       category = excluded.category,
       pins_json = excluded.pins_json,
       interfaces_json = excluded.interfaces_json,
       render_json = excluded.render_json,
       description = excluded.description,
       datasheet_url = COALESCE(excluded.datasheet_url, robotics_parts.datasheet_url),
       source_url = COALESCE(excluded.source_url, robotics_parts.source_url),
       image_asset_id = COALESCE(excluded.image_asset_id, robotics_parts.image_asset_id),
       aliases_json = excluded.aliases_json,
       source = excluded.source,
       updated_at = datetime('now')`,
    newId('rpart'),
    def.type,
    def.label,
    def.category ?? 'other',
    JSON.stringify(def.pins ?? []),
    def.interfaces ? JSON.stringify(def.interfaces) : null,
    def.render ? JSON.stringify(def.render) : null,
    def.description ?? null,
    def.datasheetUrl ?? null,
    def.sourceUrl ?? null,
    def.imageAssetId ?? null,
    def.aliases ? JSON.stringify(def.aliases) : null,
    def.source ?? 'ai',
  );
}

/** Idempotently seed the built-in advanced modules into the library. */
export async function ensureBuiltinPartsSeeded(db: D1Database): Promise<void> {
  for (const def of BUILTIN_PARTS) {
    await upsertPart(db, def).catch(() => undefined);
  }
}
