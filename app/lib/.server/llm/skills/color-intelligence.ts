/**
 * Color Intelligence skill.
 * Adapted from nexu-io/open-design `craft/color.md` + `craft/anti-ai-slop.md` (Apache-2.0).
 *
 * This is a HARD, non-negotiable system-prompt block injected into EVERY build.
 * The pre-existing FRONTEND_DESIGN_SKILL only mentions contrast as soft step-5
 * guidance, which let the model ship white-text-on-light-background sections.
 * This block makes contrast a gate, not a goal, and forces a dark scrim on every
 * image/video background that sits behind text.
 *
 * Open-design craft sources distilled below:
 *   - Contrast minimums: body ≤16px → 4.5:1; large >18px (or 14px bold) → 3:1;
 *     UI components vs adjacent surface → 3:1.
 *   - Never pure black/white (vibration + eye strain): use #0f0f0f / #fafafa.
 *   - One accent, 5–10% of pixels, ≤2 visible uses per screen.
 *   - Indigo #6366f1 family is the #1 AI-slop tell — never use as a hardcoded accent.
 */

export const COLOR_INTELLIGENCE_RULES = `
=== COLOR INTELLIGENCE — NON-NEGOTIABLE — APPLIES TO ALL GENERATED CODE ===

CONTRAST IS A GATE, NOT A GOAL. Before you write any text color, verify it against
the background it sits on. If you are unsure, you have already failed — switch the
text color or darken the background until you are sure.

PERCEIVED-LIGHTNESS RULE (the white-on-white killer):
- Compute the background's perceived lightness. A quick mental model:
  light = #fff, cream, beige, pastel, light gray, any tint above ~50% lightness.
  dark  = navy, charcoal, black, deep brand colors, any shade below ~50% lightness.
- WHITE / near-white text (#ffffff, #fafafa, #f5f5f0) ONLY on DARK backgrounds.
- DARK text (#111111, #1a1a1a, #0f172a) ONLY on LIGHT backgrounds.
- NEVER white text on: white, cream, light gray, beige, pastel, or any tint.
- NEVER dark text on: navy, charcoal, black, or any deep shade.

WCAG MINIMUMS (run as gates):
- Body text (≤16px) on its background: ≥ 4.5:1.
- Large text (>18px, or 14px bold) and UI component edges: ≥ 3:1.
- If the brand accent is too light for text on a light bg (common with indigo/sky),
  darken it to a ~600-level shade for TEXT; reserve the bright variant for FILLS only.

IMAGE / VIDEO BACKGROUNDS BEHIND TEXT — MANDATORY SCRIM:
- Any image or video used as a background with text on top MUST have a dark overlay.
- A Pexels/stock or AI image can be ANY color — you cannot assume it is dark.
- Use one of these patterns on EVERY media-background section that carries text:
  1. Pseudo-element scrim:
     .hero { position: relative; }
     .hero::before { content:""; position:absolute; inset:0;
       background: linear-gradient(180deg, rgba(0,0,0,.55), rgba(0,0,0,.45)); z-index:0; }
     .hero > * { position: relative; z-index: 1; }
  2. Inline blend on the element with the background-image:
     background-image: url(...); background-color: rgba(0,0,0,.45);
     background-blend-mode: multiply;
- After adding the scrim, the foreground text is on a dark surface → use light text.

NEUTRAL-FIRST PALETTE (open-design discipline):
- 70–90% of pixels are neutrals (bg / surface / text / muted / border).
- ONE accent only, 5–10% of pixels, at most 2 visible uses per screen
  (e.g. one chip/eyebrow + one primary CTA). Links and focus rings count as accent.
- Never invent a second accent. Semantic colors (success/warn/danger) ≤5%.

NEVER (auto-flagged AI-slop):
- Indigo as a hardcoded accent: #6366f1, #4f46e5, #4338ca, #7c3aed, #8b5cf6, #a855f7.
  Use the project's design-system --accent token instead.
- The two-stop "trust" gradient (purple→blue / blue→cyan / indigo→pink) on a hero.
- Pure #000 or #fff for large surfaces — use #0f0f0f (dark) / #fafafa (light).

SELF-VERIFY BEFORE OUTPUT — for every text/background pair ask:
  "Is [text color] readable on [background color] at 4.5:1?"
  If any doubt → add a dark scrim or flip the text color. No exceptions.
===
`.trim();
