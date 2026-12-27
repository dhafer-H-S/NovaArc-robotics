/**
 * Agentic Part Foundry (server-only).
 *
 * When a build references a part NovaArc's library doesn't know yet, this module
 * "brings what is missing": it asks the LLM to synthesize a precise part
 * definition, GROUNDS it against the internet (fetches a real product/datasheet
 * page the model proposes), and persists it to the parts library so it is learned
 * once and reused forever. This is what lets the workspace render/wire ANY build —
 * Jetson, Pixhawk, industrial modules, or a part nobody has asked for yet.
 */
import { parseDiagram } from './diagram';
import { PART_PINS } from './pin-registry';
import {
  getBuiltinPart,
  getPartByType,
  normalizePartType,
  upsertPart,
  type PartDefinition,
} from './parts';
import { chatCompleteJson } from '~/lib/.server/llm/providers';

const PART_CATEGORIES = [
  'compute',
  'ai-accelerator',
  'board',
  'camera',
  'lidar',
  'sensor',
  'flight-controller',
  'esc',
  'motor',
  'gps',
  'power',
  'frame',
  'connectivity',
  'actuator',
  'other',
];

/** JSON completion via OpenRouter (primary) → Hyperfusion (fallback). */
async function openRouterJson(
  env: Env,
  system: string,
  user: string,
  maxTokens = 900,
): Promise<Record<string, unknown> | null> {
  return chatCompleteJson(env, { tier: 'reasoning', system, user, temperature: 0.2, maxTokens, timeoutMs: 60_000 });
}

/**
 * Best-effort internet grounding: fetch a URL the model proposed and return a
 * plain-text snippet. Never throws; returns '' on any failure. This is how the
 * foundry "connects to the internet and brings" real specs into a part definition.
 */
async function fetchWebText(url: string): Promise<string> {
  try {
    if (!/^https?:\/\//i.test(url)) return '';
    const res = await fetch(url, {
      headers: { 'User-Agent': 'NovaArc-PartFoundry/1.0', Accept: 'text/html,text/plain' },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return '';
    const ct = res.headers.get('content-type') ?? '';
    if (!/text\/html|text\/plain|application\/xhtml/i.test(ct)) return '';
    const html = await res.text();
    return html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&[a-z]+;/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 4000);
  } catch {
    return '';
  }
}

function coerceDefinition(
  raw: Record<string, unknown>,
  fallbackType: string,
  source: PartDefinition['source'],
): PartDefinition | null {
  const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
  const label = str(raw.label) ?? str(raw.name);
  if (!label) return null;

  const pins = Array.isArray(raw.pins)
    ? (raw.pins as unknown[]).map((p) => String(p).trim()).filter(Boolean).slice(0, 40)
    : [];

  let interfaces: Record<string, string> | undefined;
  if (raw.interfaces && typeof raw.interfaces === 'object' && !Array.isArray(raw.interfaces)) {
    interfaces = {};
    for (const [k, v] of Object.entries(raw.interfaces as Record<string, unknown>)) {
      interfaces[k] = String(v);
    }
  }

  const categoryRaw = str(raw.category)?.toLowerCase();
  const category = categoryRaw && PART_CATEGORIES.includes(categoryRaw) ? categoryRaw : 'other';

  const render =
    raw.render && typeof raw.render === 'object'
      ? {
          color: str((raw.render as Record<string, unknown>).color),
          icon: str((raw.render as Record<string, unknown>).icon),
        }
      : undefined;

  return {
    type: str(raw.type) ? normalizePartType(String(raw.type)) : fallbackType,
    label,
    category,
    pins: pins.length > 0 ? pins : ['PWR', 'GND'],
    interfaces,
    render,
    description: str(raw.description),
    datasheetUrl: str(raw.datasheetUrl) ?? str(raw.datasheet_url),
    sourceUrl: str(raw.sourceUrl) ?? str(raw.source_url),
    aliases: Array.isArray(raw.aliases) ? (raw.aliases as unknown[]).map(String).slice(0, 6) : undefined,
    source,
  };
}

const FOUNDRY_SYSTEM = `You are NovaArc's hardware Part Foundry: a precise electronics/robotics parts librarian.
Given a part name (and optional build context), output ONE JSON object describing the real module so it can be
rendered as a labeled block and wired by interface. Use REAL, current specs and connector/pin names.

Return EXACTLY this JSON shape (no prose):
{
  "type": "mod-...",                      // canonical kebab id, prefixed mod- (or keep a real wokwi-* id)
  "label": "Human Name",                  // short name shown on the module box
  "category": "compute|ai-accelerator|board|camera|lidar|sensor|flight-controller|esc|motor|gps|power|frame|connectivity|actuator|other",
  "pins": ["USB3","UART","I2C","5V","GND"],   // the REAL connectors/interfaces/pins exposed (concise names)
  "interfaces": { "USB3":"USB3", "UART":"UART", "5V":"PWR", "GND":"GND" }, // pin -> interface family
  "description": "one-line what-it-is + key spec",
  "datasheetUrl": "https://manufacturer product or datasheet page",
  "render": { "color": "#hex", "icon": "emoji" }
}
Rules: pins are electrical/data interfaces a wire attaches to (USB3, CSI, ETH, UART, I2C, SPI, CAN, PWM, SBUS,
PWR/5V/12V/VBAT, GND, phase A/B/C for motors), NOT marketing features. Keep pins concise (<=16). Prefer the
manufacturer's real product/datasheet URL. Output only the JSON object.`;

/**
 * Resolve a single part: registry first, else synthesize (LLM) + ground (web) +
 * persist. Returns the definition, or null only if the LLM is unavailable.
 */
export async function resolvePart(
  env: Env,
  input: { type?: string; name: string; context?: string },
): Promise<PartDefinition | null> {
  const canonical = normalizePartType(input.type || input.name);

  // 1) Already known (built-in or previously learned).
  const existing = await getPartByType(env.DB, canonical).catch(() => null);
  if (existing) return existing;

  // 2) Synthesize a first-pass definition from the model's own knowledge.
  const ctx = input.context ? `\nBuild context: ${input.context}` : '';
  const pass1 = await openRouterJson(
    env,
    FOUNDRY_SYSTEM,
    `Part to define: "${input.name}"${input.type ? ` (referenced as type "${input.type}")` : ''}.${ctx}\nReturn the JSON now.`,
  );
  let def = pass1 ? coerceDefinition(pass1, canonical, 'ai') : null;

  // 3) Internet grounding: fetch the proposed source and refine specs/pins from it.
  if (def?.datasheetUrl) {
    const web = await fetchWebText(def.datasheetUrl);
    if (web) {
      const pass2 = await openRouterJson(
        env,
        FOUNDRY_SYSTEM,
        `Part: "${input.name}". Here is text fetched from ${def.datasheetUrl}:\n"""${web}"""\n` +
          `Using this source to ground REAL specs and connector/pin names, return the corrected JSON object now.`,
      );
      const refined = pass2 ? coerceDefinition(pass2, canonical, 'web') : null;
      if (refined) {
        refined.sourceUrl = def.datasheetUrl;
        refined.datasheetUrl = refined.datasheetUrl ?? def.datasheetUrl;
        def = refined;
      }
    }
  }

  if (!def) return null;
  // Keep the type stable with how the diagram referenced it.
  def.type = canonical;
  await upsertPart(env.DB, def).catch(() => undefined);
  return def;
}

/** Does this diagram part type already render natively / is it known? */
function isKnownType(type: string): boolean {
  return type in PART_PINS || !!getBuiltinPart(type);
}

/**
 * Scan a wiring diagram for part types NovaArc can't yet render, and provision each
 * via the foundry (bounded). Returns the newly-resolved definitions. Safe to call
 * fire-and-forget; every resolution is persisted so it's ready on the next load.
 */
export async function resolveMissingParts(
  env: Env,
  diagramJson: string,
  context?: string,
  max = 10,
): Promise<PartDefinition[]> {
  const diagram = parseDiagram(diagramJson);
  const seen = new Set<string>();
  const candidates: Array<{ type: string; label: string }> = [];
  for (const p of diagram.parts) {
    if (!p.type || seen.has(p.type)) continue;
    seen.add(p.type);
    if (isKnownType(p.type)) continue;
    // Already learned?
    // (getPartByType is checked inside resolvePart, but skip DB hit for known-natives above.)
    const label = (p.attrs?.label && String(p.attrs.label)) || p.type.replace(/^mod-/, '').replace(/-/g, ' ');
    candidates.push({ type: p.type, label });
    if (candidates.length >= max) break;
  }

  const resolved: PartDefinition[] = [];
  for (const c of candidates) {
    const def = await resolvePart(env, { type: c.type, name: c.label, context }).catch(() => null);
    if (def) resolved.push(def);
  }
  return resolved;
}
