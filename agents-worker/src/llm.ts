import type { AgentsEnv, StartRunPayload } from './types';

const MODEL = 'anthropic/claude-opus-4.8';

/** One interactive element the agent can act on, with a stable ref index. */
export interface PageElement {
  ref: number;
  tag: string;
  role: string;
  text: string;
}

/** The decision the model returns for the next step. */
export interface AgentDecision {
  thought: string;
  tool: 'navigate' | 'click' | 'type' | 'scroll' | 'ask_user' | 'done';
  url?: string;
  ref?: number;
  text?: string;
  direction?: 'up' | 'down';
  reason?: string;
  summary?: string;
}

function buildSystemPrompt(payload: StartRunPayload): string {
  return `You are "${payload.agentName}", an AI agent operating a real web browser on the user's behalf inside NovaArc.

<your_instructions>
${payload.instructions || 'Help the user accomplish their goal in the browser.'}
</your_instructions>

<how_you_act>
You drive the browser ONE action at a time. Each turn you receive:
- The user's GOAL.
- The current page URL and a text summary of what's visible.
- A numbered list of interactive elements ([ref] tag "text"). You act on them by ref number.
- A screenshot (for your reference).

Respond with ONLY minified JSON for the SINGLE next action:
{"thought":"one short sentence","tool":"navigate|click|type|scroll|ask_user|done", ...args}

Tool args:
- navigate: {"tool":"navigate","url":"https://..."}
- click:    {"tool":"click","ref":N}
- type:     {"tool":"type","ref":N,"text":"..."}   (types into the input at ref N)
- scroll:   {"tool":"scroll","direction":"down|up"}
- ask_user: {"tool":"ask_user","reason":"why you need the human"}
- done:     {"tool":"done","summary":"what you accomplished"}
</how_you_act>

<critical_rules>
- SIGN-IN, 2FA, CAPTCHAs, and payments: you must NEVER type passwords or complete sign-in yourself. When a login/verification/paywall is required, use ask_user with a clear reason and STOP. The human will sign in directly, then you continue.
- Prefer the site's OWN email + password login over third-party "Continue with Google/Apple/Facebook" buttons. Google and other providers block sign-in from automated browsers ("this browser may not be secure"), so social login usually fails here. When you hand off with ask_user, tell the user to use the site's native email/password form, not the Google button.
- Before any PUBLIC or irreversible action (posting, sending, submitting an application, deleting), use ask_user to confirm first — describe exactly what you will do.
- Prefer the smallest number of steps. Read the page before acting.
- If you are blocked or the goal is unachievable, use done with an honest summary.
- Stay on task and within the user's stated goal.
</critical_rules>`;
}

interface DecideInput {
  payload: StartRunPayload;
  url: string;
  pageSummary: string;
  elements: PageElement[];
  screenshotBase64: string | null;
  history: string[];
}

/** Parse the first balanced {…} JSON object from text. */
function extractJson(text: string): AgentDecision | null {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1)) as AgentDecision;
  } catch {
    return null;
  }
}

/** Ask the model for the next browser action. Returns null on failure. */
export async function decideNextAction(env: AgentsEnv, input: DecideInput): Promise<AgentDecision | null> {
  if (!env.OPENROUTER_API_KEY) {
    return null;
  }

  const elementList = input.elements.map((e) => `[${e.ref}] ${e.tag} "${e.text}"`).join('\n').slice(0, 6000);

  const userText = `GOAL: ${input.payload.goal}

CURRENT URL: ${input.url}

PAGE SUMMARY:
${input.pageSummary.slice(0, 3000)}

INTERACTIVE ELEMENTS:
${elementList || '(none detected)'}

${input.history.length ? `RECENT ACTIONS:\n${input.history.slice(-6).join('\n')}` : ''}

What is your single next action? Respond with ONLY the JSON.`;

  const content: Array<Record<string, unknown>> = [{ type: 'text', text: userText }];
  if (input.screenshotBase64) {
    content.push({ type: 'image_url', image_url: { url: `data:image/jpeg;base64,${input.screenshotBase64}` } });
  }

  try {
    const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.OPENROUTER_API_KEY}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': env.PUBLIC_APP_URL,
        'X-Title': 'NovaArc Agents',
      },
      body: JSON.stringify({
        model: MODEL,
        messages: [
          { role: 'system', content: buildSystemPrompt(input.payload) },
          { role: 'user', content },
        ],
        temperature: 0.2,
        max_tokens: 1024,
      }),
      signal: AbortSignal.timeout(60_000),
    });

    if (!res.ok) {
      return null;
    }

    const payload = (await res.json().catch(() => null)) as {
      choices?: Array<{ message?: { content?: unknown } }>;
    } | null;

    const raw = payload?.choices?.[0]?.message?.content;
    const text = typeof raw === 'string' ? raw : Array.isArray(raw) ? raw.map((p) => (p as { text?: string })?.text ?? '').join('') : '';

    return extractJson(text);
  } catch {
    return null;
  }
}
