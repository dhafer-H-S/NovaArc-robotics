/**
 * Robotics simulation — pin registry & normalization.
 *
 * The AI emits Wokwi-format diagram.json, but LLMs commonly use human pin labels
 * ("D7", "GND", "VCC") that don't match the Wokwi element's actual pin names
 * (digital pins are bare numbers "7"; ground is "GND.1"). A wire whose endpoint
 * name doesn't exist on the element renders to nowhere and can't be simulated.
 *
 * This module is the single source of truth for canonical pin names per part type
 * and a deterministic normalizer that repairs the common LLM variants, so wiring is
 * correct even when the model slips. Pure + framework-free (used client + server).
 */

/** Canonical pin names for each supported Wokwi part type. */
export const PART_PINS: Record<string, string[]> = {
  'wokwi-arduino-uno': [
    'A5.2', 'A4.2', 'AREF', 'GND.1', '13', '12', '11', '10', '9', '8', '7', '6', '5', '4', '3', '2', '1', '0',
    'IOREF', 'RESET', '3.3V', '5V', 'GND.2', 'GND.3', 'VIN', 'A0', 'A1', 'A2', 'A3', 'A4', 'A5',
  ],
  'wokwi-arduino-nano': [
    '13', '12', '11', '10', '9', '8', '7', '6', '5', '4', '3', '2', '1', '0', 'GND.1', 'GND.2', 'GND.3',
    'RESET', 'AREF', '3.3V', '5V', 'VIN', 'A0', 'A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7',
  ],
  'wokwi-arduino-mega': [
    'SCL', 'SDA', 'AREF', 'GND.1', 'GND.2', 'GND.3', 'GND.4', 'GND.5', 'IOREF', 'RESET', '3.3V', '5V', '5V.1',
    '5V.2', 'VIN',
    ...Array.from({ length: 54 }, (_, i) => String(i)), // 0..53
    ...Array.from({ length: 16 }, (_, i) => `A${i}`), // A0..A15
  ],
  // ESP32 DevKit v1 — digital GPIOs are D-prefixed ("D21"), power is "3V3" (no "5V" pin, use VIN).
  'wokwi-esp32-devkit-v1': [
    'VIN', 'GND.2', 'D13', 'D12', 'D14', 'D27', 'D26', 'D25', 'D33', 'D32', 'D35', 'D34', 'VN', 'VP', 'EN',
    '3V3', 'GND.1', 'D15', 'D2', 'D4', 'RX2', 'TX2', 'D5', 'D18', 'D19', 'D21', 'RX0', 'TX0', 'D22', 'D23',
  ],
  // Raspberry Pi Pico class (Arduino Nano RP2040 Connect footprint) — D-prefixed digital pins, "3.3V" power.
  'wokwi-nano-rp2040-connect': [
    'D12', 'D11', 'D10', 'D9', 'D8', 'D7', 'D6', 'D5', 'D4', 'D3', 'D2', 'GND.1', 'RESET', 'RX', 'TX', 'D13',
    '3.3V', 'AREF', 'A0', 'A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', '5V', 'RESET.2', 'GND.2', 'VIN',
  ],
  'wokwi-led': ['A', 'C'],
  'wokwi-resistor': ['1', '2'],
  'wokwi-pushbutton': ['1.l', '2.l', '1.r', '2.r'],
  'wokwi-buzzer': ['1', '2'],
  'wokwi-potentiometer': ['GND', 'SIG', 'VCC'],
  'wokwi-servo': ['GND', 'V+', 'PWM'],
  'wokwi-hc-sr04': ['VCC', 'TRIG', 'ECHO', 'GND'],
  'wokwi-neopixel': ['VDD', 'DOUT', 'VSS', 'DIN'],
  'wokwi-7segment': ['COM.1', 'COM.2', 'A', 'B', 'C', 'D', 'E', 'F', 'G', 'DP'],
  // Common I2C parts default to the standard 4-pin header; exact pins vary by element.
  'wokwi-ssd1306': ['GND', 'VCC', 'SCL', 'SDA', 'DATA', 'CLK'],
};

/** Arduino-style boards: digital pins are BARE numbers ("13"), so "D13" → "13". */
const BOARD_TYPES = new Set(['wokwi-arduino-uno', 'wokwi-arduino-nano', 'wokwi-arduino-mega']);

/** Modern boards whose real pin names KEEP the "D" prefix ("D21") and use GPIO numbering. */
const DPIN_BOARD_TYPES = new Set(['wokwi-esp32-devkit-v1', 'wokwi-nano-rp2040-connect']);

/**
 * Normalize a pin name to the Wokwi element's actual name for the given part type.
 * Fixes the frequent LLM variants; returns the input unchanged when no rule applies
 * (the caller can then validate against PART_PINS).
 */
export function normalizePinName(partType: string, pin: string): string {
  let p = pin.trim();

  if (BOARD_TYPES.has(partType)) {
    // Digital pins: "D7" → "7", "DIGITAL7" → "7".
    const dMatch = /^D(?:IGITAL)?\s*(\d{1,2})$/i.exec(p);
    if (dMatch) return dMatch[1];
    // Analog pins are already "A0".."A15"; "ANALOG0" → "A0".
    const aMatch = /^A(?:NALOG)?\s*(\d{1,2})$/i.exec(p);
    if (aMatch) return `A${aMatch[1]}`;
    // Power / ground aliases → the first canonical variant that exists.
    const up = p.toUpperCase();
    if (up === 'GND' || up === 'GROUND') return firstExisting(partType, ['GND.1', 'GND.2', 'GND.3', 'GND']);
    if (up === 'VCC' || up === '+5V' || up === '5 V') return '5V';
    if (up === '3V3' || up === '3.3' || up === '+3.3V' || up === '3V') return '3.3V';
    if (up === 'RST') return 'RESET';
    return p;
  }

  if (DPIN_BOARD_TYPES.has(partType)) {
    // GPIO numbering keeps the "D" prefix: "GPIO21"/"IO21"/"21"/"D21" → "D21".
    const gMatch = /^(?:D|GPIO|IO)?\s*(\d{1,2})$/i.exec(p);
    if (gMatch && !/^A/i.test(p)) {
      const cand = `D${gMatch[1]}`;
      if (partExists(partType, cand)) return cand;
    }
    const aMatch = /^A(?:NALOG)?\s*(\d{1,2})$/i.exec(p);
    if (aMatch && partExists(partType, `A${aMatch[1]}`)) return `A${aMatch[1]}`;
    const up = p.toUpperCase();
    if (up === 'GND' || up === 'GROUND') return firstExisting(partType, ['GND.1', 'GND.2', 'GND']);
    if (up === '3V3' || up === '3.3V' || up === '3.3' || up === '+3.3V' || up === '3V')
      return firstExisting(partType, ['3V3', '3.3V']);
    if (up === '5V' || up === 'VCC' || up === '+5V' || up === 'VBUS')
      return firstExisting(partType, ['5V', 'VIN', '3V3', '3.3V']);
    if (up === 'RST') return 'RESET';
    return p;
  }

  // Generic parts: strip a leading pin-number index like "led:A" is fine; normalize
  // a couple of universal aliases.
  const up = p.toUpperCase();
  if (up === 'GROUND') return 'GND';
  if (up === '+5V' || up === 'VDD') {
    // Prefer the part's real power pin name.
    if (partExists(partType, 'VCC')) return 'VCC';
    if (partExists(partType, 'V+')) return 'V+';
    if (partExists(partType, 'VDD')) return 'VDD';
  }
  return p;
}

function partExists(partType: string, pin: string): boolean {
  return (PART_PINS[partType] ?? []).includes(pin);
}

function firstExisting(partType: string, candidates: string[]): string {
  const pins = PART_PINS[partType] ?? [];
  return candidates.find((c) => pins.includes(c)) ?? candidates[candidates.length - 1];
}

/** Is `pin` a valid pin for `partType`? Unknown part types are treated as valid (no registry). */
export function isValidPin(partType: string, pin: string): boolean {
  const pins = PART_PINS[partType];
  if (!pins) return true; // no registry → can't disprove
  return pins.includes(pin);
}

export interface WiringIssue {
  kind: 'unknown_part' | 'unknown_pin' | 'no_board';
  detail: string;
}
