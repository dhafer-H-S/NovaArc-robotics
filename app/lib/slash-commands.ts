/**
 * Slash-command shortcuts for the in-project chat composer.
 *
 * A user can type a quick command like `/fix` or `/upgrade-design` and it
 * expands into a full, high-quality instruction sent to the build agent. This
 * lowers the effort for the most common follow-up requests and makes them
 * reliable (the agent always receives a complete, well-formed instruction).
 *
 * Usage:
 *  - `matchSlashCommands(input)` → commands matching the current input (for an
 *    autocomplete menu shown while typing the command word).
 *  - `expandSlashCommand(input)` → if the input starts with a known command,
 *    returns the expanded instruction (plus any free text typed after it).
 *    Returns null when there is no command to expand.
 */

export interface SlashCommand {
  /** The trigger, including the leading slash, e.g. "/fix". */
  command: string;
  /** Short label for the menu. */
  label: string;
  /** One-line description shown in the menu. */
  description: string;
  /** Phosphor icon class. */
  icon: string;
  /**
   * Expands the command into the full instruction. `rest` is any free text the
   * user typed after the command (e.g. "/fix the login button is misaligned").
   */
  expand: (rest: string) => string;
}

const withRest = (base: string, rest: string) =>
  rest.trim() ? `${base}\n\nSpecific focus from the user: ${rest.trim()}` : base;

export const SLASH_COMMANDS: SlashCommand[] = [
  {
    command: '/fix',
    label: '/fix',
    description: 'Find and fix bugs, errors, and broken behavior',
    icon: 'i-ph:wrench',
    expand: (rest) =>
      withRest(
        'Carefully review the current project for bugs, runtime errors, broken links, console errors, layout glitches, and anything that does not work as intended. Reproduce the issue, find the root cause, and FIX it directly in the code. Do not regenerate the whole project — make targeted fixes. After fixing, re-verify the affected screens render and work correctly.',
        rest,
      ),
  },
  {
    command: '/upgrade-design',
    label: '/upgrade-design',
    description: 'Make the design more premium, modern, and polished',
    icon: 'i-ph:paint-brush-broad',
    expand: (rest) =>
      withRest(
        'Significantly upgrade the visual design to look premium, modern, and award-quality WITHOUT changing the core functionality or content. Commit to a refined aesthetic: cohesive design tokens (color palette + accent + gradients), a characterful display font, a clear type scale, generous spacing, depth via layered shadows, and polished components with proper hover/focus states. Improve visual hierarchy and whitespace. Keep all existing features working.',
        rest,
      ),
  },
  {
    command: '/add-animations',
    label: '/add-animations',
    description: 'Add tasteful motion: scroll reveals, transitions, micro-interactions',
    icon: 'i-ph:sparkle',
    expand: (rest) =>
      withRest(
        'Add tasteful, performant motion throughout the app without breaking anything: scroll-reveal (fade-and-rise) on sections/cards via IntersectionObserver, a staggered hero/entrance animation on load, smooth hover micro-interactions on buttons/cards/links, and at least one ambient touch (count-up stats, subtle gradient motion, or hero parallax). Content MUST stay visible without JS (default opacity:1) and honor @media (prefers-reduced-motion: reduce). Animate only transform/opacity for 60fps smoothness.',
        rest,
      ),
  },
  {
    command: '/make-responsive',
    label: '/make-responsive',
    description: 'Fix mobile/tablet layout and responsiveness',
    icon: 'i-ph:devices',
    expand: (rest) =>
      withRest(
        'Audit and fix responsiveness across mobile (375px), tablet (768px), and desktop (1440px). Ensure no horizontal overflow, readable font sizes, tap-friendly targets (min 44×44px), a working mobile navigation (hamburger/drawer), fluid grids that reflow, and images/SVGs that scale within bounds. Fix any broken layout at each breakpoint.',
        rest,
      ),
  },
  {
    command: '/improve-content',
    label: '/improve-content',
    description: 'Replace placeholder text with real, polished copy',
    icon: 'i-ph:text-aa',
    expand: (rest) =>
      withRest(
        'Replace any placeholder, lorem-ipsum, or generic "Feature 1/Feature 2" content with real, specific, professionally-written domain-appropriate copy — compelling headlines, benefit-driven body text, realistic names/numbers/labels, and clear calls to action. Keep the layout and design intact; only improve the content quality.',
        rest,
      ),
  },
  {
    command: '/add-dark-mode',
    label: '/add-dark-mode',
    description: 'Add a polished light/dark theme toggle',
    icon: 'i-ph:moon-stars',
    expand: (rest) =>
      withRest(
        'Add a polished light/dark mode with a visible toggle. Drive all colors from CSS custom properties / tokens so BOTH themes look intentional (not just inverted). Persist the choice to localStorage, respect prefers-color-scheme on first load, and animate the transition smoothly. Ensure contrast/readability in both themes.',
        rest,
      ),
  },
  {
    command: '/explain',
    label: '/explain',
    description: 'Explain how the current project works (no code changes)',
    icon: 'i-ph:question',
    expand: (rest) =>
      withRest(
        'Explain how the current project is structured and how it works: the main files and their responsibilities, the data/state flow, and how the key features are implemented. Be concise and clear. Do NOT change any code for this request.',
        rest,
      ),
  },
];

/** Find the leading "/word" token in the input (only at the very start). */
function leadingCommandToken(input: string): { token: string; rest: string } | null {
  const m = /^\s*(\/[a-z][a-z-]*)\b\s*([\s\S]*)$/i.exec(input);
  if (!m) {
    return null;
  }
  return { token: m[1].toLowerCase(), rest: m[2] ?? '' };
}

/**
 * Commands whose trigger starts with the input's leading slash token — for an
 * autocomplete menu. Only matches while the user is still typing the command
 * word (input starts with "/" and has no following space yet).
 */
export function matchSlashCommands(input: string): SlashCommand[] {
  const trimmed = input.trimStart();
  if (!trimmed.startsWith('/')) {
    return [];
  }

  const firstWord = trimmed.split(/\s/, 1)[0].toLowerCase();

  // Once there's a space after the command word, it's "committed" → hide menu.
  if (trimmed.length > firstWord.length) {
    return [];
  }

  if (firstWord === '/') {
    return SLASH_COMMANDS;
  }

  return SLASH_COMMANDS.filter((c) => c.command.startsWith(firstWord));
}

/**
 * If the input begins with a known slash command, returns the expanded
 * instruction. Otherwise returns null (send the input unchanged).
 */
export function expandSlashCommand(input: string): string | null {
  const parsed = leadingCommandToken(input);
  if (!parsed) {
    return null;
  }

  const cmd = SLASH_COMMANDS.find((c) => c.command === parsed.token);
  if (!cmd) {
    return null;
  }

  return cmd.expand(parsed.rest);
}
