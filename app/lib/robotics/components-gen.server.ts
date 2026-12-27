/**
 * Components extraction (server-only) — the Parts tab's safety net.
 *
 * The chat model is supposed to emit a machine-readable <roboticsComponents> block
 * alongside its prose bill of materials, but it sometimes presents the BOM only as
 * prose/markdown. When that happens the Parts tab stays empty, which also blocks the
 * wiring + instructions auto-generation (both gated on components existing).
 *
 * This reads the assistant's own build description and distils it into the structured
 * BOM so the Parts tab is a guaranteed deliverable. Our own original implementation.
 */
import { chatCompleteJson } from '~/lib/.server/llm/providers';
import type { RoboticsComponentSpec } from './types';

const SYSTEM = `You are NovaArc's parts librarian. You are given an assistant's hardware build description (prose).
Extract the complete bill of materials it specifies into ONE JSON object:
{ "components": [ { "name", "category", "quantity", "spec", "purpose", "estPriceUsd" } ] }

Rules:
- Include EVERY physical component the build needs: flight controller/MCU, ESC, each motor, propellers,
  camera, VTX/video unit, receiver, battery, frame, and essential hardware (standoffs, connectors, antennas).
- "category" is one of: board, esc, motor, propeller, camera, vtx, receiver, battery, frame, sensor,
  actuator, power, connector, hardware, other.
- Use the EXACT part names/specs from the description (e.g. "SpeedyBee F405 Mini", "2207 1950KV").
- "quantity" is an integer (4 motors, 4 propellers / or 2 pairs → 4, etc.).
- "spec" = the key rating/size (e.g. "22.2V 1500mAh 6S", "50A 4-in-1 BLHeli_S"). "purpose" = one short phrase.
- "estPriceUsd" = a realistic single-unit price in USD if the description implies one, else omit.
- Do NOT include tools/consumables (soldering iron, charger), radios, or goggles — only the parts that make up the device itself.
- If the description is only a conversation/clarifying questions with no committed parts, return { "components": [] }.
Output ONLY the JSON object.`;

interface ExtractInput {
  idea: string;
  platform: string;
  assistantText: string;
}

/** Distil a structured BOM from the assistant's build prose. Returns [] on failure. */
export async function extractComponents(env: Env, input: ExtractInput): Promise<RoboticsComponentSpec[]> {
  const text = input.assistantText.slice(0, 16_000);
  const user =
    `Build idea: ${input.idea || '(unspecified)'}\nPlatform: ${input.platform || 'unknown'}\n\n` +
    `Assistant build description:\n${text}\n\nExtract the bill of materials now.`;

  const result = await chatCompleteJson<{ components?: unknown }>(env, {
    tier: 'reasoning',
    system: SYSTEM,
    user,
    temperature: 0.1,
    maxTokens: 2500,
    timeoutMs: 60_000,
  }).catch(() => null);

  const raw = Array.isArray(result?.components) ? (result!.components as unknown[]) : [];
  const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
  const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

  return raw
    .filter((c): c is Record<string, unknown> => !!c && typeof c === 'object')
    .map((c) => ({
      name: str(c.name) ?? '',
      category: str(c.category),
      quantity: num(c.quantity),
      spec: str(c.spec),
      purpose: str(c.purpose),
      estPriceUsd: num(c.estPriceUsd),
      buyUrl: str(c.buyUrl),
    }))
    .filter((c) => c.name.length > 0)
    .slice(0, 40);
}
