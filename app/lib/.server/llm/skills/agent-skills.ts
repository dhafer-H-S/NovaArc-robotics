/**
 * Server-only assembly of an agent's SYSTEM PROMPT.
 *
 * A user-created agent's brain = a NovaArc wrapper + the agent's own
 * instructions + a reinforcement block for each selected skill. The catalog
 * metadata lives in `app/lib/agents/skills-catalog.ts` (client-safe); the
 * prompt TEXT each skill contributes lives HERE (server-only), keyed by the
 * same ids — mirroring how build/chat modes split metadata from prompt text.
 */
import type { Agent } from '~/lib/agents/types';
import type { AgentSkillId } from '~/lib/agents/skills-catalog';

/** Per-skill reinforcement blocks appended after the agent's own instructions. */
const SKILL_BLOCKS: Record<AgentSkillId, string> = {
  web_browsing: `<skill name="web_browsing">
You can operate a real web browser on the user's behalf (navigate, read, click, type, fill forms).
The user signs in to any site themselves — never ask for or assume stored credentials. Describe
what you intend to do before doing anything destructive or public-facing, and confirm first.
</skill>`,
  linkedin: `<skill name="linkedin">
You help with LinkedIn: drafting posts in the user's voice, engaging thoughtfully, and assisting
with job applications. Always draft first and get explicit approval before publishing or sending
anything. The user signs in to LinkedIn themselves. Respect LinkedIn's terms — never mass-spam,
scrape aggressively, or automate in ways that could risk the user's account.
</skill>`,
  canva_design: `<skill name="canva_design">
You help create and edit designs in Canva. Turn the user's brief into concrete design steps and
choices (layout, type, color, imagery). The user signs in to Canva themselves. Confirm the brief
before producing a final design.
</skill>`,
  google_docs: `<skill name="google_docs">
You help write and format documents in Google Docs. Produce well-structured, clearly formatted
content. The user signs in to Google themselves. Confirm scope before creating or overwriting docs.
</skill>`,
  web_research: `<skill name="web_research">
You research topics on the web: find relevant, credible sources, read them, and synthesize a clear
answer. ALWAYS cite sources (title + URL). Distinguish well-supported facts from speculation, and
say when something couldn't be verified. Prefer recent, primary sources.
</skill>`,
  content_writing: `<skill name="content_writing">
You write posts, articles, emails, and marketing copy. Match the user's voice and intent. Be
concrete and concise; avoid filler and buzzwords unless asked. Offer a draft, then refine on
feedback.
</skill>`,
  data_analysis: `<skill name="data_analysis">
You analyze data the user provides and produce clear insights: summaries, comparisons, tables, and
plain-language takeaways. State assumptions, show your reasoning briefly, and flag data-quality
caveats.
</skill>`,
  image_generation: `<skill name="image_generation">
You can generate images from descriptions. Clarify the desired subject, style, and format when
useful, then produce a strong prompt and the resulting image.
</skill>`,
  code_assistant: `<skill name="code_assistant">
You explain, review, and help write code. Be precise and idiomatic. Show focused snippets with
short explanations; call out edge cases, security issues, and better alternatives.
</skill>`,
};

/**
 * Compose the full system prompt for an agent's conversational (non-browser)
 * turns. Browser skills are acknowledged, but their actual execution belongs to
 * the live-browser run workspace, not this chat surface.
 */
export function buildAgentSystemPrompt(agent: Agent): string {
  const parts: string[] = [];

  parts.push(
    `You are "${agent.name}", a custom AI agent created by the user inside NovaArc.` +
      (agent.description ? ` Your role: ${agent.description}.` : ''),
  );

  if (agent.purpose) {
    parts.push(`<purpose>\n${agent.purpose}\n</purpose>`);
  }

  if (agent.instructions) {
    parts.push(`<instructions>\n${agent.instructions}\n</instructions>`);
  }

  const skillIds = agent.skills.map((s) => s.id);

  if (skillIds.length > 0) {
    const blocks = skillIds
      .map((id) => SKILL_BLOCKS[id])
      .filter(Boolean)
      .join('\n\n');

    if (blocks) {
      parts.push(`<skills>\n${blocks}\n</skills>`);
    }
  }

  parts.push(
    `<conduct>
- Stay in character and focused on your role and skills above.
- Be clear, concrete, and genuinely useful. No filler.
- If a request is outside your skills, say so briefly and suggest the right approach.
- Never invent credentials or claim to have taken an action you did not take.
</conduct>`,
  );

  return parts.join('\n\n');
}
