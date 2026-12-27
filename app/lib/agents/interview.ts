/**
 * Agent creation interview.
 *
 * Turns a free-form purpose ("keep my LinkedIn active…") into a structured
 * suggestion: which curated skills fit, a drafted set of instructions, a name,
 * and an avatar. The model is creative; `normalizeInterview` is the safety net —
 * it clamps skills to the real catalog and always returns a usable suggestion,
 * so the wizard can pre-fill without ever trusting raw model output.
 */
import { chatCompleteJson } from '~/lib/.server/llm/providers';
import { AGENT_SKILLS, isValidSkillId, type AgentSkillId } from './skills-catalog';

export interface AgentInterviewSuggestion {
  /** A short, human agent name. */
  name: string;
  /** An emoji avatar. */
  avatar: string;
  /** One-line description for the list. */
  description: string;
  /** Curated skill ids that fit the purpose. */
  skills: AgentSkillId[];
  /** Drafted system prompt / personality. */
  instructions: string;
}

const EMOJI_RE = /\p{Extended_Pictographic}/u;

function pickAvatar(raw: unknown): string {
  const s = typeof raw === 'string' ? raw.trim() : '';
  // Keep only if it's a single emoji-ish token; else default.
  return s.length > 0 && s.length <= 4 && EMOJI_RE.test(s) ? s : '🤖';
}

/**
 * Pure, exhaustively testable clamp of raw model output into a valid suggestion.
 * Never throws; always returns something the wizard can use.
 */
export function normalizeInterview(raw: unknown, purpose: string): AgentInterviewSuggestion {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;

  // Skills — keep only real catalog ids, de-duplicated, capped.
  const rawSkills = Array.isArray(obj.skills) ? obj.skills : [];
  const seen = new Set<string>();
  const skills: AgentSkillId[] = [];

  for (const entry of rawSkills) {
    const id = typeof entry === 'string' ? entry : (entry as { id?: unknown })?.id;

    if (typeof id === 'string' && isValidSkillId(id) && !seen.has(id)) {
      seen.add(id);
      skills.push(id);
    }

    if (skills.length >= 6) {
      break;
    }
  }

  const name =
    typeof obj.name === 'string' && obj.name.trim().length > 0
      ? obj.name.trim().replace(/\s+/g, ' ').slice(0, 80)
      : deriveNameFromPurpose(purpose);

  const description =
    typeof obj.description === 'string' ? obj.description.trim().replace(/\s+/g, ' ').slice(0, 280) : '';

  const instructions = typeof obj.instructions === 'string' ? obj.instructions.trim().slice(0, 20000) : '';

  return {
    name,
    avatar: pickAvatar(obj.avatar),
    description,
    skills,
    instructions,
  };
}

/** Deterministic fallback name when the model gives none. */
function deriveNameFromPurpose(purpose: string): string {
  const words = purpose.trim().split(/\s+/).slice(0, 4).join(' ');
  return (words || 'New agent').slice(0, 80);
}

const SKILL_LINE = AGENT_SKILLS.map((s) => `- ${s.id}: ${s.label} — ${s.description}`).join('\n');

const SYSTEM_PROMPT = `You are NovaArc's agent architect. A user describes what they want a custom AI agent to do. Design that agent.

Return STRICT JSON with this exact shape:
{
  "name": "short human name (max 6 words)",
  "avatar": "a single emoji that fits",
  "description": "one concise sentence for a list (max 20 words)",
  "skills": ["skill_id", ...],
  "instructions": "the agent's system prompt: its role, tone, rules, and how it should behave. Write in second person ('You are…'). Be specific and practical."
}

Choose "skills" ONLY from this catalog (use the exact ids):
${SKILL_LINE}

Rules:
- Pick the smallest set of skills that truly fits the purpose (usually 1-4).
- Only include a browser skill (web_browsing, linkedin, canva_design, google_docs) when the task genuinely requires acting on a website. The user always signs in themselves; never assume stored credentials.
- The instructions must be immediately usable as a system prompt. Include any safety rule the user implied (e.g. "always ask before publishing").
- Output JSON only. No prose, no markdown fences.`;

/**
 * Ask the model to design an agent from the user's purpose. Returns a normalized
 * suggestion, or a deterministic fallback if the model is unavailable/unusable.
 */
export async function runAgentInterview(env: Env, purpose: string): Promise<AgentInterviewSuggestion> {
  const trimmed = (purpose || '').trim();

  if (!trimmed) {
    return normalizeInterview({}, trimmed);
  }

  const raw = await chatCompleteJson(env, {
    tier: 'reasoning',
    system: SYSTEM_PROMPT,
    user: `The user wants an agent for:\n\n"${trimmed}"\n\nDesign it.`,
    temperature: 0.4,
    maxTokens: 1200,
  }).catch(() => null);

  return normalizeInterview(raw, trimmed);
}
