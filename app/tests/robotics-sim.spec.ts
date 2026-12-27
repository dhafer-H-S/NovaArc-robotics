import { describe, expect, it } from 'vitest';
import { parseDiagram, partsOnBoardPin, normalizePin, isPartType, validateDiagram, normalizeDiagramJson } from '~/lib/robotics/diagram';
import { normalizePinName, isValidPin, PART_PINS } from '~/lib/robotics/pin-registry';
import { loadHex } from '~/lib/robotics/avr-runtime';

const SAMPLE = JSON.stringify({
  version: 1,
  parts: [
    { type: 'wokwi-arduino-nano', id: 'nano', top: 150, left: 200, attrs: {} },
    { type: 'wokwi-led', id: 'led1', top: 0, left: 0, attrs: { color: 'red' } },
    { type: 'wokwi-resistor', id: 'r1', top: 320, left: 80, attrs: { value: '220' } },
  ],
  connections: [
    ['nano:D13', 'r1:1', 'green', []],
    ['r1:2', 'led1:A', 'green', []],
    ['nano:GND.1', 'led1:C', 'black', []],
  ],
});

describe('parseDiagram', () => {
  it('parses parts, connections and identifies the board', () => {
    const d = parseDiagram(SAMPLE);
    expect(d.parts).toHaveLength(3);
    expect(d.board?.id).toBe('nano');
    expect(d.connections).toHaveLength(3);
    // Board pin "D13" is normalized to the real Wokwi pin name "13".
    expect(d.connections[0].from).toEqual({ part: 'nano', pin: '13' });
    expect(d.connections[0].to).toEqual({ part: 'r1', pin: '1' });
  });

  it('accepts a pre-parsed object', () => {
    const d = parseDiagram(JSON.parse(SAMPLE));
    expect(d.parts).toHaveLength(3);
  });

  it('is resilient to malformed input', () => {
    expect(parseDiagram('not json').parts).toEqual([]);
    expect(parseDiagram(null).connections).toEqual([]);
    expect(parseDiagram({ parts: [{ id: 'x' }], connections: [['bad']] }).parts).toEqual([]);
  });

  it('drops connection endpoints without a pin', () => {
    const d = parseDiagram({ parts: [], connections: [['nano', 'led1:A', 'red', []]] });
    expect(d.connections).toHaveLength(0);
  });
});

describe('partsOnBoardPin', () => {
  it('finds parts wired to a given board pin (normalized name)', () => {
    const d = parseDiagram(SAMPLE);
    expect(partsOnBoardPin(d, '13')).toEqual([{ part: 'r1', pin: '1' }]);
  });

  it('matches GND.1 for the LED cathode', () => {
    const d = parseDiagram(SAMPLE);
    expect(partsOnBoardPin(d, 'GND.1')).toEqual([{ part: 'led1', pin: 'C' }]);
  });
});

describe('pin normalization', () => {
  it('maps board digital variants to bare numbers', () => {
    expect(normalizePinName('wokwi-arduino-uno', 'D13')).toBe('13');
    expect(normalizePinName('wokwi-arduino-nano', 'DIGITAL7')).toBe('7');
    expect(normalizePinName('wokwi-arduino-uno', '13')).toBe('13');
  });
  it('keeps/repairs analog and power names', () => {
    expect(normalizePinName('wokwi-arduino-uno', 'A0')).toBe('A0');
    expect(normalizePinName('wokwi-arduino-uno', 'ANALOG3')).toBe('A3');
    expect(normalizePinName('wokwi-arduino-uno', 'VCC')).toBe('5V');
    expect(normalizePinName('wokwi-arduino-uno', 'GND')).toBe('GND.1');
    expect(normalizePinName('wokwi-arduino-uno', '3V3')).toBe('3.3V');
  });
  it('leaves valid part pins unchanged', () => {
    expect(normalizePinName('wokwi-led', 'A')).toBe('A');
    expect(normalizePinName('wokwi-resistor', '2')).toBe('2');
  });
});

describe('ESP32 / RP2040 board support', () => {
  it('recognizes an ESP32 board and normalizes its D-prefixed GPIO pins', () => {
    const diagram = JSON.stringify({
      version: 1,
      parts: [
        { type: 'wokwi-esp32-devkit-v1', id: 'esp', top: 0, left: 0, attrs: {} },
        { type: 'wokwi-led', id: 'led1', top: 0, left: 0, attrs: { color: 'red' } },
      ],
      connections: [
        ['esp:GPIO21', 'led1:A', 'green', []],
        ['esp:GND', 'led1:C', 'black', []],
      ],
    });
    const d = parseDiagram(diagram);
    expect(d.board?.id).toBe('esp');
    // "GPIO21" → real ESP32 pin "D21"; bare "GND" → "GND.1".
    expect(d.connections[0].from).toEqual({ part: 'esp', pin: 'D21' });
    expect(d.connections[1].from).toEqual({ part: 'esp', pin: 'GND.1' });
    expect(validateDiagram(d)).toEqual([]);
  });

  it('keeps the ESP32 D-prefix and maps 3V3 power', () => {
    expect(normalizePinName('wokwi-esp32-devkit-v1', 'D13')).toBe('D13');
    expect(normalizePinName('wokwi-esp32-devkit-v1', '22')).toBe('D22');
    expect(normalizePinName('wokwi-esp32-devkit-v1', 'IO25')).toBe('D25');
    expect(normalizePinName('wokwi-esp32-devkit-v1', '3.3V')).toBe('3V3');
  });

  it('normalizes RP2040 pins and recognizes it as a board', () => {
    expect(normalizePinName('wokwi-nano-rp2040-connect', 'GPIO5')).toBe('D5');
    expect(normalizePinName('wokwi-nano-rp2040-connect', '3V3')).toBe('3.3V');
    expect(PART_PINS['wokwi-nano-rp2040-connect']).toContain('D13');
  });
});

describe('isValidPin', () => {
  it('validates against the registry', () => {
    expect(isValidPin('wokwi-arduino-uno', '13')).toBe(true);
    expect(isValidPin('wokwi-arduino-uno', 'D13')).toBe(false);
    expect(isValidPin('wokwi-led', 'A')).toBe(true);
    expect(isValidPin('wokwi-led', 'X')).toBe(false);
  });
  it('treats unknown part types as valid (no registry)', () => {
    expect(isValidPin('wokwi-mystery', 'FOO')).toBe(true);
  });
  it('registry has bare-number digital pins for the Uno', () => {
    expect(PART_PINS['wokwi-arduino-uno']).toContain('13');
    expect(PART_PINS['wokwi-arduino-uno']).not.toContain('D13');
  });
});

describe('validateDiagram', () => {
  it('reports no issues for a correct, normalized diagram', () => {
    const d = parseDiagram(SAMPLE);
    expect(validateDiagram(d)).toEqual([]);
  });

  it('flags a missing board', () => {
    const d = parseDiagram({ parts: [{ type: 'wokwi-led', id: 'l', top: 0, left: 0, attrs: {} }], connections: [] });
    expect(validateDiagram(d).some((i) => i.kind === 'no_board')).toBe(true);
  });

  it('flags an unknown pin on a known part', () => {
    const d = parseDiagram({
      parts: [
        { type: 'wokwi-arduino-uno', id: 'uno', top: 0, left: 0, attrs: {} },
        { type: 'wokwi-led', id: 'l', top: 0, left: 0, attrs: {} },
      ],
      connections: [['uno:99', 'l:A', 'red', []]],
    });
    expect(validateDiagram(d).some((i) => i.kind === 'unknown_pin')).toBe(true);
  });
});

describe('normalizeDiagramJson', () => {
  it('rewrites board pin names in-place, preserving structure', () => {
    const out = normalizeDiagramJson(SAMPLE);
    const obj = JSON.parse(out);
    expect(obj.parts).toHaveLength(3);
    expect(obj.connections[0][0]).toBe('nano:13'); // was nano:D13
    expect(obj.connections[0][1]).toBe('r1:1');
    expect(obj.connections[2][0]).toBe('nano:GND.1');
  });

  it('returns the input unchanged when unparseable', () => {
    expect(normalizeDiagramJson('nope')).toBe('nope');
  });
});

describe('helpers', () => {
  it('normalizePin uppercases and trims', () => {
    expect(normalizePin(' d13 ')).toBe('D13');
  });
  it('isPartType matches the wokwi suffix loosely', () => {
    const d = parseDiagram(SAMPLE);
    expect(isPartType(d.parts[1], 'led')).toBe(true);
    expect(isPartType(d.parts[1], 'servo')).toBe(false);
  });
});

describe('loadHex', () => {
  it('loads Intel HEX data records into the target buffer', () => {
    // :03 0000 00 0C9434 00  → 3 data bytes 0C 94 34 at address 0x0000
    const hex = ':03000000 0C9434 00'.replace(/ /g, '');
    const buf = new Uint8Array(16);
    loadHex(hex, buf);
    expect([buf[0], buf[1], buf[2]]).toEqual([0x0c, 0x94, 0x34]);
  });

  it('ignores non-data records (EOF)', () => {
    const buf = new Uint8Array(4);
    loadHex(':00000001FF', buf);
    expect([...buf]).toEqual([0, 0, 0, 0]);
  });
});
