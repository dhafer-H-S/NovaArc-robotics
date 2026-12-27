/**
 * Instructions generator (server-only).
 *
 * Produces a structured, checkable assembly checklist (tools, assumptions,
 * numbered phases with sub-steps) for a build from its components + wiring +
 * platform. Persisted into spec_json.instructions so checkbox state survives.
 */
import type { InstructionsDoc, InstructionStep } from './types';
import { newId } from '~/lib/db/client';
import { chatCompleteJson } from '~/lib/.server/llm/providers';

/** JSON completion via OpenRouter (primary) → Hyperfusion (fallback). */
async function openRouterJson(
  env: Env,
  system: string,
  user: string,
  maxTokens = 2200,
): Promise<Record<string, unknown> | null> {
  return chatCompleteJson(env, { tier: 'reasoning', system, user, temperature: 0.3, maxTokens, timeoutMs: 45_000 });
}

const SYSTEM = `You are NovaArc's build-instructions author. Given a hardware build's platform, parts and wiring,
produce a COMPLETE, realistic assembly checklist a maker can follow. Return ONE JSON object:
{
  "tools": ["3D printer (PETG/TPU)", "Soldering iron", "M3 hex driver", ...],   // 5-9 concrete tools
  "assumptions": ["Access to a slicer", "Can solder SMD/through-hole", ...],      // 3-5 assumptions
  "phases": [
    { "title": "Fabricate", "steps": [
        { "text": "3D print the mounts in TPU for vibration damping", "tools": ["3D printer"], "parts": ["FPV Camera Housing"], "details": "one-line extra tip" }
    ]},
    { "title": "Wire & Solder", "steps": [ ... ] },
    { "title": "Assemble", "steps": [ ... ] },
    { "title": "Flash & Configure", "steps": [ ... ] },
    { "title": "Test", "steps": [ ... ] }
  ]
}
Rules: 4-6 phases, 2-5 steps each. Steps are imperative and specific to THIS build's real parts/pins.
Reference real part names from the BOM in "parts". Keep "details" to one short sentence. Output only JSON.`;

interface GenInput {
  idea: string;
  platform: string;
  components: Array<{ name: string; category: string | null; purpose: string | null }>;
  wiringNotes?: string | null;
}

/** Coerce the model's JSON into a safe InstructionsDoc with stable step ids. */
function coerce(raw: Record<string, unknown>): InstructionsDoc {
  const strArr = (v: unknown): string[] =>
    Array.isArray(v) ? v.map((x) => String(x).trim()).filter(Boolean).slice(0, 12) : [];
  const phasesRaw = Array.isArray(raw.phases) ? (raw.phases as unknown[]) : [];
  const phases = phasesRaw.slice(0, 8).map((p) => {
    const obj = (p ?? {}) as Record<string, unknown>;
    const stepsRaw = Array.isArray(obj.steps) ? (obj.steps as unknown[]) : [];
    const steps: InstructionStep[] = stepsRaw.slice(0, 8).map((s) => {
      const so = (s ?? {}) as Record<string, unknown>;
      return {
        id: newId('rstep'),
        text: String(so.text ?? '').trim() || 'Step',
        tools: strArr(so.tools),
        parts: strArr(so.parts),
        details: typeof so.details === 'string' ? so.details.trim() : undefined,
        done: false,
      };
    });
    return { title: String(obj.title ?? 'Phase').trim() || 'Phase', steps };
  });
  return {
    tools: strArr(raw.tools),
    assumptions: strArr(raw.assumptions),
    phases: phases.filter((p) => p.steps.length > 0),
    generatedAt: new Date().toISOString(),
  };
}

export async function generateInstructions(env: Env, input: GenInput): Promise<InstructionsDoc | null> {
  const bom = input.components
    .map((c) => `- ${c.name}${c.category ? ` [${c.category}]` : ''}${c.purpose ? `: ${c.purpose}` : ''}`)
    .join('\n');
  const user =
    `Build: ${input.idea}\nPlatform: ${input.platform}\n\nBill of materials:\n${bom || '(none yet)'}\n\n` +
    `${input.wiringNotes ? `Wiring notes:\n${input.wiringNotes}\n\n` : ''}Return the JSON checklist now.`;
  const raw = await openRouterJson(env, SYSTEM, user);
  if (!raw) return null;
  const doc = coerce(raw);
  return doc.phases.length > 0 ? doc : null;
}
