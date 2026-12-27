/**
 * Robotics simulation — diagram.json parsing.
 *
 * The AI emits a Wokwi-format diagram.json (parts + connections). This module
 * parses it into a normalized shape the renderer (@wokwi/elements) and the AVR
 * runtime (avr8js) both consume. Pure + framework-free.
 *
 * A connection is `["partId:PIN", "partId:PIN", color, []]`. We split each
 * endpoint into { part, pin } and build a net list keyed by MCU pin so the
 * runtime can bind each microcontroller pin to the on-screen part it drives.
 */
import { normalizePinName, isValidPin, PART_PINS, type WiringIssue } from './pin-registry';

export interface DiagramPart {
  type: string; // e.g. "wokwi-led", "wokwi-arduino-nano"
  id: string;
  top: number;
  left: number;
  rotate?: number;
  attrs: Record<string, string>;
}

export interface DiagramEndpoint {
  part: string;
  pin: string;
}

export interface DiagramConnection {
  from: DiagramEndpoint;
  to: DiagramEndpoint;
  color: string;
}

export interface ParsedDiagram {
  parts: DiagramPart[];
  connections: DiagramConnection[];
  /** The microcontroller part (board), if present. */
  board: DiagramPart | null;
}

/** Wokwi board part types we recognize as the MCU. */
const BOARD_TYPES = new Set([
  'wokwi-arduino-uno',
  'wokwi-arduino-nano',
  'wokwi-arduino-mega',
  'wokwi-esp32-devkit-v1',
  'wokwi-nano-rp2040-connect',
  'board-arduino-uno',
  'board-arduino-nano',
  'board-arduino-mega',
]);

function parseEndpoint(raw: unknown): DiagramEndpoint | null {
  if (typeof raw !== 'string') return null;
  const idx = raw.indexOf(':');
  if (idx <= 0) return null;
  return { part: raw.slice(0, idx), pin: raw.slice(idx + 1) };
}

/** Parse a raw diagram.json string (or object) into a normalized ParsedDiagram. */
export function parseDiagram(input: string | Record<string, unknown> | null | undefined): ParsedDiagram {
  let raw: Record<string, unknown> | null = null;
  if (typeof input === 'string') {
    try {
      raw = JSON.parse(input);
    } catch {
      raw = null;
    }
  } else if (input && typeof input === 'object') {
    raw = input;
  }

  const parts: DiagramPart[] = Array.isArray(raw?.parts)
    ? (raw!.parts as unknown[])
        .filter((p): p is Record<string, unknown> => !!p && typeof p === 'object')
        .map((p) => ({
          type: String(p.type ?? ''),
          id: String(p.id ?? ''),
          top: Number(p.top ?? 0) || 0,
          left: Number(p.left ?? 0) || 0,
          rotate: typeof p.rotate === 'number' ? p.rotate : undefined,
          attrs:
            p.attrs && typeof p.attrs === 'object'
              ? Object.fromEntries(
                  Object.entries(p.attrs as Record<string, unknown>).map(([k, v]) => [k, String(v)]),
                )
              : {},
        }))
        .filter((p) => p.type && p.id)
    : [];

  const connections: DiagramConnection[] = Array.isArray(raw?.connections)
    ? (raw!.connections as unknown[])
        .map((c) => {
          if (!Array.isArray(c) || c.length < 2) return null;
          const from = parseEndpoint(c[0]);
          const to = parseEndpoint(c[1]);
          if (!from || !to) return null;
          return { from, to, color: typeof c[2] === 'string' ? c[2] : 'green' };
        })
        .filter((c): c is DiagramConnection => c !== null)
    : [];

  const board = parts.find((p) => BOARD_TYPES.has(p.type)) ?? null;

  // Normalize each endpoint's pin name to the Wokwi element's real pin name using
  // the referenced part's type, so LLM variants ("D7", "GND") resolve to actual pins.
  const partTypeById = new Map(parts.map((p) => [p.id, p.type]));
  for (const conn of connections) {
    const fromType = partTypeById.get(conn.from.part);
    const toType = partTypeById.get(conn.to.part);
    if (fromType) conn.from.pin = normalizePinName(fromType, conn.from.pin);
    if (toType) conn.to.pin = normalizePinName(toType, conn.to.pin);
  }

  return { parts, connections, board };
}

/**
 * For a given board pin (e.g. "D13", "A0"), return the parts+pins wired to it.
 * Used by the runtime to bind an MCU port change to the components it drives.
 */
export function partsOnBoardPin(diagram: ParsedDiagram, boardPin: string): DiagramEndpoint[] {
  if (!diagram.board) return [];
  const boardId = diagram.board.id;
  const out: DiagramEndpoint[] = [];
  for (const conn of diagram.connections) {
    if (conn.from.part === boardId && normalizePin(conn.from.pin) === normalizePin(boardPin)) {
      out.push(conn.to);
    } else if (conn.to.part === boardId && normalizePin(conn.to.pin) === normalizePin(boardPin)) {
      out.push(conn.from);
    }
  }
  return out;
}

/** Normalize a pin label so "GND.1" and "GND" compare loosely for board-net lookups. */
export function normalizePin(pin: string): string {
  return pin.trim().toUpperCase();
}

/**
 * Rewrite a raw diagram.json string so every connection endpoint uses the Wokwi
 * element's REAL pin name (fixes "D13" → "13" etc.), preserving parts, attrs and
 * metadata. Used server-side before persisting so the stored diagram + Wokwi export
 * are correct too. Returns the input unchanged if it can't be parsed.
 */
export function normalizeDiagramJson(raw: string): string {
  let obj: Record<string, unknown>;
  try {
    obj = JSON.parse(raw);
  } catch {
    return raw;
  }
  const parts = Array.isArray(obj.parts) ? (obj.parts as Array<Record<string, unknown>>) : [];
  const typeById = new Map<string, string>();
  for (const p of parts) {
    if (p && typeof p.id === 'string' && typeof p.type === 'string') typeById.set(p.id, p.type);
  }
  const conns = Array.isArray(obj.connections) ? (obj.connections as unknown[]) : [];
  obj.connections = conns.map((c) => {
    if (!Array.isArray(c) || c.length < 2) return c;
    const fix = (endpoint: unknown): unknown => {
      if (typeof endpoint !== 'string') return endpoint;
      const idx = endpoint.indexOf(':');
      if (idx <= 0) return endpoint;
      const part = endpoint.slice(0, idx);
      const pin = endpoint.slice(idx + 1);
      const type = typeById.get(part);
      return type ? `${part}:${normalizePinName(type, pin)}` : endpoint;
    };
    return [fix(c[0]), fix(c[1]), ...c.slice(2)];
  });
  return JSON.stringify(obj);
}

/** Is this part the given category (loose match on the wokwi type suffix)? */
export function isPartType(part: DiagramPart, needle: string): boolean {
  return part.type.toLowerCase().includes(needle.toLowerCase());
}

/**
 * Validate a parsed diagram against the pin registry. Returns any issues found:
 * a missing board, part types with no known pins, or connection endpoints whose
 * pin doesn't exist on the referenced part (after normalization). Deterministic —
 * used both to gate storage server-side and to highlight problems in the UI.
 */
export function validateDiagram(diagram: ParsedDiagram): WiringIssue[] {
  const issues: WiringIssue[] = [];
  if (!diagram.board) {
    issues.push({ kind: 'no_board', detail: 'No microcontroller board found in the diagram.' });
  }

  const partTypeById = new Map(diagram.parts.map((p) => [p.id, p.type]));

  for (const part of diagram.parts) {
    if (!(part.type in PART_PINS) && !part.type.startsWith('wokwi-')) {
      issues.push({ kind: 'unknown_part', detail: `Unknown part type "${part.type}" (${part.id}).` });
    }
  }

  for (const conn of diagram.connections) {
    for (const ep of [conn.from, conn.to]) {
      const type = partTypeById.get(ep.part);
      if (!type) {
        issues.push({ kind: 'unknown_part', detail: `Connection references missing part "${ep.part}".` });
        continue;
      }
      if (!isValidPin(type, ep.pin)) {
        issues.push({ kind: 'unknown_pin', detail: `Pin "${ep.pin}" does not exist on ${type} (${ep.part}).` });
      }
    }
  }

  return issues;
}
