/**
 * Shared category metadata for the Robotics terminal UI — the label, colour token
 * and icon used consistently for a part/node/mount across the PARTS, WIRING and
 * MECH tabs. Colours mirror the CSS vars in terminal.module.scss so a category
 * reads the same everywhere.
 */

export interface CategoryMeta {
  label: string;
  color: string;
  /** UnoCSS icon class (phosphor). */
  icon: string;
}

const CATEGORY: Record<string, CategoryMeta> = {
  compute: { label: 'COMPUTE', color: '#6366f1', icon: 'i-ph:cpu-bold' },
  'ai-accelerator': { label: 'AI', color: '#8b5cf6', icon: 'i-ph:brain-bold' },
  mcu: { label: 'MCU', color: '#38bdf8', icon: 'i-ph:cpu-bold' },
  board: { label: 'BOARD', color: '#38bdf8', icon: 'i-ph:cpu-bold' },
  sensor: { label: 'SENSOR', color: '#22c55e', icon: 'i-ph:broadcast-bold' },
  camera: { label: 'CAMERA', color: '#06b6d4', icon: 'i-ph:camera-bold' },
  lidar: { label: 'LIDAR', color: '#14b8a6', icon: 'i-ph:scan-bold' },
  module: { label: 'MODULE', color: '#a855f7', icon: 'i-ph:squares-four-bold' },
  'flight-controller': { label: 'FLIGHT CTRL', color: '#f59e0b', icon: 'i-ph:drone-bold' },
  esc: { label: 'ESC', color: '#ef4444', icon: 'i-ph:lightning-bold' },
  motor: { label: 'MOTOR', color: '#f43f5e', icon: 'i-ph:fan-bold' },
  gps: { label: 'GPS', color: '#84cc16', icon: 'i-ph:map-pin-bold' },
  power: { label: 'POWER', color: '#eab308', icon: 'i-ph:battery-charging-bold' },
  frame: { label: 'FRAME', color: '#94a3b8', icon: 'i-ph:cube-bold' },
  structural: { label: 'STRUCTURAL', color: '#38bdf8', icon: 'i-ph:cube-bold' },
  '3d-print': { label: '3D PRINT', color: '#a78bfa', icon: 'i-ph:printer-bold' },
  actuator: { label: 'ACTUATOR', color: '#fb7185', icon: 'i-ph:gear-bold' },
  connectivity: { label: 'COMMS', color: '#a855f7', icon: 'i-ph:wifi-high-bold' },
  passive: { label: 'PASSIVE', color: '#64748b', icon: 'i-ph:resistor-bold' },
  other: { label: 'PART', color: '#64748b', icon: 'i-ph:circuitry-bold' },
};

export function categoryMeta(category: string | null | undefined): CategoryMeta {
  const key = (category ?? 'other').toLowerCase();
  return CATEGORY[key] ?? CATEGORY.other;
}

/** Colour token for an electrical net class. */
export const NET_COLORS = {
  data: '#22c55e',
  power: '#eab308',
  ground: '#94a3b8',
} as const;

export type NetClass = keyof typeof NET_COLORS;

/**
 * Classify a connection into a net (data / power / ground) from the interface
 * family or pin name. Used to colour edges in the wiring graph.
 */
export function classifyNet(interfaceOrPin: string | null | undefined): NetClass {
  const s = (interfaceOrPin ?? '').toUpperCase();
  if (/GND|GROUND/.test(s)) return 'ground';
  if (/PWR|VCC|VIN|VBAT|BAT|5V|3V3|3\.3V|12V|24V|V\+|BEC|PWR|POWER/.test(s)) return 'power';
  return 'data';
}
