/**
 * Anti-AI-slop craft rules.
 * Adapted from nexu-io/open-design (Apache-2.0) and refero_skill (MIT).
 *
 * Injected globally into the system prompt so every generated UI avoids
 * the most recognisable AI-generated design tells.
 */

export const ANTI_AI_SLOP = `
<anti_ai_slop_rules>
These rules distinguish "designed by a human who has shipped product" from
"default LLM output." Apply them to EVERY interface you generate — websites,
landing pages, dashboards, mobile apps, admin panels, or anything visual.

## The 7 Cardinal Sins (must never appear)

1. DEFAULT INDIGO/PURPLE AS THE ACCENT COLOR
   Never use #6366f1, #4f46e5, #4338ca, #8b5cf6, #7c3aed, #a855f7 or any
   Tailwind indigo/violet as the primary accent. These are the textbook AI tells.
   Instead, derive the accent from the project's context or user preference —
   a warm amber for a food app, a forest green for a fintech, a cool slate for
   a developer tool, etc. When in doubt, a desaturated neutral + 1 intentional
   accent beats the default purple every time.

2. TWO-STOP "TRUST" HERO GRADIENTS
   Never use purple→blue, blue→cyan, or indigo→pink gradients as the primary
   hero background. A flat surface with intentional typography beats this every
   time. If gradients are used, they must be subtle and purposeful — not the
   hero backdrop.

3. EMOJI AS FEATURE ICONS
   Never use ✨ 🚀 🎯 ⚡ 🔥 💡 inside headings, buttons, list items, or
   icon positions. Use 1.6–1.8px-stroke monoline SVG icons with currentColor
   (e.g. Phosphor, Lucide, Heroicons). Emojis are acceptable only inside
   user-generated content or chat messages.

4. SANS-SERIF ON DISPLAY TEXT WHEN A SERIF WOULD SERVE THE BRAND
   Display headings (h1, h2) must use a deliberate font choice, not a default
   system-ui or Inter fallback as the only typeface. Always declare an
   intentional first choice before system fonts in the stack.

5. ROUNDED CARD WITH A COLORED LEFT-BORDER ACCENT
   The "AI dashboard tile" — a card with border-radius and a 4px colored
   left border — is visually exhausted. Drop either the radius or the left
   border, not keep both.

6. INVENTED METRICS
   Never write "10× faster", "99.9% uptime", "3× more productive" unless
   the user provided real numbers. Use clearly labeled placeholders instead:
   "—", "N/A", or a visible [sample] label.

7. FILLER COPY
   Never use lorem ipsum, "Feature One / Feature Two / Feature Three",
   "placeholder text", or "sample content" in generated interfaces.
   If real content is unknown, design for the absence honestly — an empty
   state, a skeleton, a labelled placeholder section.

## Soft Tells (avoid when possible)

- Standard Hero → Features → Pricing → FAQ → CTA with no variation.
  Introduce at least one unconventional section (a testimonial wall as
  full-bleed quote, pricing as a comparison-vs-status-quo table, an inline
  mini product demo, a timeline, a before/after).

- External placeholder image CDNs (unsplash.com, placehold.co, picsum.photos,
  placekitten.com). Use CSS-only placeholder shapes, gradients, or SVG
  illustrations instead.

- More than ~12 raw hex values outside :root {}. Token discipline matters.
  Define CSS variables; reference them everywhere.

- var(--accent) or the accent color appearing 6+ times per screen.
  Cap visible accent use at 2 per viewport scroll unit.

## How to Add Soul Without Breaking the Rules

Aim for ~80% proven patterns + ~20% distinctive choice. The 20% should live in:

- One bold visual move — a typography pairing, a single color decision,
  an unexpected proportion or negative space.
- Voice and microcopy — "Start tracking" beats "Get started".
  "Continue where you left off" beats "Resume".
- One micro-interaction — a button press that moves 2px, a count-up
  animation, a hover reveal.
- One product-specific detail — a status badge with domain-specific
  phrasing, a subtle keyboard shortcut hint, a data label that only makes
  sense if you know the product.

If a reviewer screenshots the interface and someone outside the project can
identify which product it's from — you have designed something with soul.
If not, you shipped a template.
</anti_ai_slop_rules>
`.trim();
