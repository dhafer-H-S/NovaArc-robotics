/**
 * Wiring regeneration (server-only).
 *
 * Powers the WIRING tab's "Enrich" and "Fix all" actions IN PLACE — they call the
 * LLM to produce a corrected/enriched diagram.json from the current wiring +
 * components, persist it, and return it so the wiring window updates without going
 * through the chat conversation. Our own original implementation.
 */
import { normalizeDiagramJson } from './diagram';
import type { PartDefinition } from './parts';
import type { WiringGuide, WiringGuideStep } from './types';
import { classifyConnection, connectorFor } from './wiring-guide';
import { chatCompleteJson } from '~/lib/.server/llm/providers';

/** JSON completion via OpenRouter (primary) → Hyperfusion (fallback). */
async function openRouterJson(
  env: Env,
  system: string,
  user: string,
  maxTokens = 3000,
): Promise<Record<string, unknown> | null> {
  return chatCompleteJson(env, { tier: 'reasoning', system, user, temperature: 0.2, maxTokens, timeoutMs: 60_000 });
}

const SYSTEM = `You are NovaArc's wiring engineer. You are given a hardware build's parts and its current wiring as a
diagram.json (Wokwi-style: parts[] with {type,id,attrs.label}, connections[] as ["partId:PIN","partId:PIN",color,[]]).
Return ONE JSON object: { "diagram": { ...full diagram.json... }, "notes": "markdown connection table + power budget" }.

Rules:
- Keep EXISTING part ids/types; you may add missing parts if a connection needs one.
- Every module MUST have BOTH a power connection and a ground connection (unless it is powered over a bus
  cable like USB/Ethernet, which carries both).
- Label each connection by putting the interface/voltage in the PIN names (e.g. "esp:D21","oled:SDA" for I2C;
  power pins named 5V/3V3/12V/VBAT/VIN; ground pins named GND/GND.1). Colour: green data, "gold" power, "gray" ground.
- Do NOT invent nonsense pins. Use realistic connector/interface names for each module.
- "notes" = a markdown table (From | To | Interface | Notes) plus a one-line power budget.
Output ONLY the JSON object.`;

interface RegenInput {
  idea: string;
  platform: string;
  components: Array<{ name: string; category: string | null; purpose: string | null }>;
  diagramJson: string;
  partDefs: Record<string, PartDefinition>;
  mode: 'enrich' | 'fix';
  issues?: string[];
}

/** Returns the new (normalized) diagram.json string + notes, or null on failure. */
export async function regenerateWiring(
  env: Env,
  input: RegenInput,
): Promise<{ diagramJson: string; notes: string | null } | null> {
  const bom = input.components
    .map((c) => `- ${c.name}${c.category ? ` [${c.category}]` : ''}${c.purpose ? `: ${c.purpose}` : ''}`)
    .join('\n');
  // Give the model each part's real interface pins so it wires to valid endpoints.
  const pinHints = Object.values(input.partDefs)
    .map((d) => `- ${d.label} (${d.type}): pins ${d.pins.join(', ')}`)
    .join('\n');

  const task =
    input.mode === 'fix'
      ? `Fix these wiring issues:\n- ${(input.issues ?? []).slice(0, 20).join('\n- ')}`
      : `Enrich the wiring: add every missing power and ground connection, label every connection with its ` +
        `protocol or voltage, and ensure a clean, complete harness.`;

  const user =
    `Build: ${input.idea}\nPlatform: ${input.platform}\n\nBill of materials:\n${bom}\n\n` +
    `Module pins:\n${pinHints || '(none)'}\n\nCurrent diagram.json:\n${input.diagramJson}\n\n${task}\n\nReturn the JSON now.`;

  const raw = await openRouterJson(env, SYSTEM, user);
  const diagram = raw?.diagram;
  if (!diagram || typeof diagram !== 'object') return null;

  // Basic shape guard: must have a parts array.
  const parts = (diagram as { parts?: unknown }).parts;
  if (!Array.isArray(parts) || parts.length === 0) return null;

  const diagramJson = normalizeDiagramJson(JSON.stringify(diagram));
  const notes = typeof raw?.notes === 'string' ? raw.notes : null;
  return { diagramJson, notes };
}

// ── Generate wiring FROM SCRATCH (from the BOM only) ──────────────────────────
// Used to guarantee the WIRING tab is never empty: a dedicated, single-purpose
// call that produces a complete, valid diagram.json straight from the components
// list — far more reliable than hoping the main chat emits the wiring block.

const BOARD_FOR_PLATFORM: Record<string, string> = {
  arduino: 'wokwi-arduino-uno',
  esp32: 'wokwi-esp32-devkit-v1',
  esp8266: 'wokwi-esp32-devkit-v1',
  pico: 'wokwi-nano-rp2040-connect',
  microbit: 'wokwi-arduino-uno',
};

const GEN_SYSTEM = `You are NovaArc's wiring engineer. Given a hardware build's platform and Bill of Materials, design a
COMPLETE, correct wiring diagram and ALSO a beginner-friendly plain-language guide. Return ONE JSON object:
{ "diagram": { "version":1, "author":"NovaArc", "editor":"wokwi", "parts":[...], "connections":[...] },
  "notes": "markdown connection table (From | To | Interface | Notes) + a one-line power budget",
  "guide": {
    "intro": "one friendly sentence, e.g. You'll make 7 connections with jumper wires.",
    "steps": [ { "fromPart":"DHT22 Sensor","fromPin":"+ (VCC)","toPart":"Arduino Uno","toPin":"5V",
                 "wireColor":"red","kind":"power","connector":"jumper wire","purpose":"Gives the sensor power." } ],
    "tips": [ "Red wires are always + (power); black wires are always − (ground). Don't swap them." ]
  } }

The "guide" is for someone with ZERO electronics knowledge. Rules for it:
- One step PER physical connection, in the order you'd make them (do power/battery first, then ground, then data).
- "fromPart"/"toPart" use the friendly BOM names (not part ids). "fromPin"/"toPin" use human labels, e.g.
  "+ (VCC)", "− (GND)", "5V", "Data", "Pin 7", "XT60", "USB-C", "UART (TELEM2)".
- "kind" is "power" | "ground" | "data" and MUST match what the wire carries (a battery/XT60/VBAT/VIN/5V/12V
  line is "power"; a GND/BAT−/V− line is "ground"; everything else is "data").
- "connector" is the REAL physical thing you plug in — pick the right one, DO NOT call everything a jumper wire:
  simple microcontroller pins → "jumper wire"; a battery → "XT60 lead"; USB → "USB cable"/"USB-C cable";
  telemetry/GPS serial → "UART cable"; I²C module → "I²C (JST) cable"; a motor ESC signal → "servo / signal
  lead"; NVMe/M.2 → "M.2 / internal slot"; a camera → "ribbon (CSI) cable"; Ethernet → "Ethernet cable".
- "wireColor" is a plain colour word (red/black/green/blue/yellow/orange/white). Use red for power, black for
  ground, green/blue/yellow for data.
- "purpose" is ONE short, plain sentence a beginner understands ("Lets the Jetson talk to the flight controller").
- For an ADVANCED build (Raspberry Pi / Jetson / drone / autonomous): this is a SYSTEM wiring harness of real
  cables and connectors, NOT a breadboard — never say "jumper wire" for a battery lead, USB cable or telemetry
  cable; use the real connector names above.
- 3-6 short "tips" covering polarity, not swapping power/ground, connector keying, and any resistor/LED orientation.

HARD RULES for the diagram (a wrong pin name = a broken, unwired diagram):
- Include EXACTLY ONE board matching the platform. Board "type" MUST be one of:
  wokwi-arduino-uno, wokwi-arduino-nano, wokwi-arduino-mega, wokwi-esp32-devkit-v1, wokwi-nano-rp2040-connect.
- Peripheral "type" MUST be a real Wokwi element id: wokwi-led, wokwi-resistor, wokwi-pushbutton, wokwi-buzzer,
  wokwi-potentiometer, wokwi-servo, wokwi-hc-sr04, wokwi-neopixel, wokwi-7segment, wokwi-ssd1306, wokwi-dht22.
  If a BOM part has no matching element (e.g. a GPS, an RTC, an ESC), represent its signal with the closest
  part (a wokwi-servo for a PWM/ESC line) and explain the stand-in in "notes" — keep the pin assignments real.
- Each part: {"type","id","top":0,"left":0,"attrs":{}} (and for LEDs attrs {"color":"red"}, resistors {"value":"220"}).
- Pin names by board:
  • Arduino Uno/Nano/Mega: DIGITAL pins are BARE NUMBERS "13","7","2" (NEVER "D13"); ANALOG "A0".."A5";
    power "5V"/"3.3V"/"VIN"; ground "GND.1"/"GND.2".
  • ESP32 (wokwi-esp32-devkit-v1): GPIO keep "D" prefix "D21","D22","D25"; I2C default SDA="D21" SCL="D22";
    power "3V3" (no 5V pin; use "VIN"); ground "GND.1".
  • Pico (wokwi-nano-rp2040-connect): digital "D2".."D13", analog "A0".."A7", power "3.3V"/"5V"/"VIN".
- Part pins: LED = A (anode), C (cathode). Resistor = 1,2. Pushbutton = 1.l,2.l,1.r,2.r. Buzzer = 1,2.
  Potentiometer = GND,SIG,VCC. Servo = GND,V+,PWM. HC-SR04 = VCC,TRIG,ECHO,GND. SSD1306 = GND,VCC,SCL,SDA.
  DHT22 = VCC,SDA,NC,GND. NeoPixel = VDD,DIN,DOUT,VSS. 7-segment = A..G,DP,COM.1,COM.2.
- Every LED needs a series current-limiting resistor between the digital pin and the LED anode.
- Every peripheral MUST have power AND ground. Every connection endpoint MUST reference an id in "parts".
- Connections are ["partId:PIN","partId:PIN","color",[]]: color green data, "gold" power, "black"/"gray" ground.
Output ONLY the JSON object.`;

interface GenWiringInput {
  idea: string;
  platform: string;
  platformKey: string;
  components: Array<{ name: string; category: string | null; purpose: string | null }>;
  /** true for connection-map builds (Jetson/Pi/autonomous) — a cable harness, not a breadboard. */
  connectionMap?: boolean;
}

const WIRE_COLORS = new Set(['red', 'black', 'green', 'blue', 'yellow', 'orange', 'white', 'gray', 'purple', 'brown']);

/** Coerce a raw "guide" payload into a safe WiringGuide, or null. */
function coerceGuide(raw: unknown, connectionMap: boolean): WiringGuide | null {
  if (!raw || typeof raw !== 'object') return null;
  const g = raw as Record<string, unknown>;
  const stepsRaw = Array.isArray(g.steps) ? g.steps : [];
  const str = (v: unknown, fb = ''): string => (typeof v === 'string' && v.trim() ? v.trim() : fb);
  const steps: WiringGuideStep[] = stepsRaw
    .slice(0, 60)
    .map((s) => {
      const so = (s ?? {}) as Record<string, unknown>;
      const fromPin = str(so.fromPin, '—');
      const toPin = str(so.toPin, '—');
      const kindRaw = str(so.kind).toLowerCase();
      // Trust the model's kind only if valid; otherwise classify from the pins.
      const kind: WiringGuideStep['kind'] =
        kindRaw === 'power' || kindRaw === 'ground' || kindRaw === 'data'
          ? kindRaw
          : classifyConnection(fromPin, toPin);
      const color = str(so.wireColor).toLowerCase();
      const connector = str(so.connector) || connectorFor(fromPin, toPin, kind, connectionMap);
      return {
        fromPart: str(so.fromPart, 'Part'),
        fromPin,
        toPart: str(so.toPart, 'Board'),
        toPin,
        wireColor: WIRE_COLORS.has(color) ? color : kind === 'power' ? 'red' : kind === 'ground' ? 'black' : 'green',
        purpose: str(so.purpose),
        kind,
        connector,
      };
    })
    .filter((s) => s.fromPart && s.toPart);
  if (steps.length === 0) return null;
  return {
    intro: str(g.intro) || undefined,
    steps,
    tips: Array.isArray(g.tips) ? g.tips.map((t) => String(t).trim()).filter(Boolean).slice(0, 8) : undefined,
    generatedAt: new Date().toISOString(),
  };
}

/** Produce a full diagram.json + notes + beginner guide from the BOM alone. */
export async function generateWiring(
  env: Env,
  input: GenWiringInput,
): Promise<{ diagramJson: string; notes: string | null; guide: WiringGuide | null } | null> {
  const bom = input.components
    .map((c) => `- ${c.name}${c.category ? ` [${c.category}]` : ''}${c.purpose ? `: ${c.purpose}` : ''}`)
    .join('\n');
  const boardType = BOARD_FOR_PLATFORM[input.platformKey] ?? 'wokwi-arduino-uno';
  const connectionMap = !!input.connectionMap;

  const harnessNote = connectionMap
    ? `\nThis is an ADVANCED build: the wiring is a SYSTEM HARNESS of real cables and connectors (battery leads, ` +
      `USB, UART/telemetry, servo signal, M.2, CSI, Ethernet), NOT a breadboard. In the guide use the real ` +
      `connector names and never call a battery lead or USB cable a "jumper wire".`
    : '';

  const user =
    `Build: ${input.idea}\nPlatform: ${input.platform}\nBoard element to use: ${boardType}\n\n` +
    `Bill of materials:\n${bom || '(none)'}\n\n` +
    `Design the complete wiring now: place the board + every peripheral it needs, wire all data, power and ` +
    `ground lines with correct pin names, add series resistors for any LEDs, and write the beginner guide ` +
    `with the correct physical connector for each connection.${harnessNote}\n\nReturn the JSON now.`;

  const raw = await openRouterJson(env, GEN_SYSTEM, user, 4000);
  const diagram = raw?.diagram;
  if (!diagram || typeof diagram !== 'object') return null;

  const parts = (diagram as { parts?: unknown }).parts;
  if (!Array.isArray(parts) || parts.length === 0) return null;

  const diagramJson = normalizeDiagramJson(JSON.stringify(diagram));
  const notes = typeof raw?.notes === 'string' ? raw.notes : null;
  const guide = coerceGuide(raw?.guide, connectionMap);
  return { diagramJson, notes, guide };
}
