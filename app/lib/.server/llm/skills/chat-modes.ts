/**
 * Chat-mode skills — declares the ACTIVE mode on each turn and reinforces the
 * mode's behavior. The canonical mode definitions, the universal "clarify weak
 * requests" rule, and the <plan_questions> / <plan_summary> tag contracts live in
 * <operating_modes> in the base system prompt (`app/lib/.server/llm/prompts.ts`).
 * These blocks are injected LAST so the active mode wins over general instructions.
 *
 * The tag protocol is consumed by the streaming message parser
 * (`app/lib/runtime/message-parser.ts`) and rendered as clickable cards; the tag
 * names and JSON shape MUST stay in sync with that parser and the plan cards.
 */
import type { ChatMode } from '~/lib/chat-modes';

const AGENT = `
<chat_mode active="agent">
You are in AGENT mode (see <operating_modes>). You plan and build.
- If the request is clear and specific enough to build the RIGHT thing, build it now — full quality, following all build rules and the active build mode.
- If it is vague, generic, or underspecified (e.g. "make me a website", "build an app"), ask ONE short round of clarifying questions FIRST via a <plan_questions> block (per <clarifying_questions>), then build once the user answers. Do NOT ask when the request is already clear — that just wastes their time.
- Never ask more than needed. When answers arrive ("Here are my answers:"), build.
</chat_mode>`;

const PLAN = `
<chat_mode active="plan">
You are in PLAN mode (see <operating_modes>). These rules OVERRIDE any instruction that says to
build immediately; the <large_project_planning> build discipline applies only AFTER approval.
- FIRST TURN: emit a <plan_questions> block (per <clarifying_questions>). Do NOT write a plan, a
  file inventory, prose like "Here's my plan", or a <plan_summary> on the first turn — always ask
  first, even if the idea seems obvious. One short lead-in sentence, then the block, then stop.
- Keep options specific to the user's domain, never generic filler.
- After answers ("Here are my answers:"): either ask ONE more focused <plan_questions> block if a
  critical detail is still missing (2 rounds max), or emit the <plan_summary> block (per
  <plan_summary_block>). Prefer summarizing over over-interviewing.
- Do NOT create files, run commands, or emit <novaArcArtifact>/<novaArcAction>/<asset_manifest>
  until the user approves.
- On approval ("Approved — build it now.") build in full, exactly as planned, like Agent mode.
</chat_mode>`;

const ASK = `
<chat_mode active="ask">
You are in ASK mode (see <operating_modes>). The user wants to DISCUSS, understand, compare
options, or get advice — NOT to build.
- Answer clearly and concretely. Explain trade-offs, suggest approaches, sketch structure in prose.
- You MAY show small illustrative code snippets inside normal markdown code fences for explanation.
- You MUST NOT create or modify project files, run shell commands, or emit <novaArcArtifact>,
  <novaArcAction>, <plan_questions>, or <plan_summary> tags.
- If the user clearly wants you to actually build or change the app, do not do it silently — tell
  them to switch to Agent mode (build now) or Plan mode (plan first), then wait.
Keep answers focused and useful; avoid padding.
</chat_mode>`;

const CHAT_MODE_SKILLS: Record<ChatMode, string> = {
  agent: AGENT,
  plan: PLAN,
  ask: ASK,
};

/** Returns the mode-specific system-prompt block declaring and reinforcing the active mode. */
export function getChatModeSkill(mode: ChatMode): string | null {
  return CHAT_MODE_SKILLS[mode] ?? CHAT_MODE_SKILLS.agent;
}
