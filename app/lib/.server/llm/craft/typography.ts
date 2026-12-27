/**
 * Typography craft rules.
 * Adapted from nexu-io/open-design (Apache-2.0).
 *
 * Injected globally into every system prompt.
 */

export const TYPOGRAPHY_CRAFT = `
<typography_craft>
Apply these typography rules to every interface you generate.

## Type Scale

| Role | Size range | Where used |
|------|-----------|------------|
| Display | 48–72px | Hero headline, single focal point per page |
| H1 | 32–48px | Page or section title |
| H2 | 24–32px | Sub-section heading |
| H3 | 18–24px | Card titles, sidebar headings |
| Body | 15–18px | Primary reading text |
| Small | 13–14px | Labels, captions, metadata |
| Caption | 11–12px | Legal, timestamps, helper text |

Do not create sizes outside this scale. Every size must map to a named role.

## Letter-Spacing (critical — most AI-generated typography fails here)

- Body text: 0 (never add tracking to prose)
- Small text (13–14px): 0.01–0.02em
- UI labels / chip text: 0.02em
- ALL CAPS text: **0.06–0.10em minimum** — ALL CAPS without tracking is hard to read. This is required.
- H1 / H2 at ≥32px: -0.01 to -0.02em (negative tracking for large headings)
- Display at ≥48px: -0.02 to -0.03em (tighter still for display text)
- Monospace / code: 0

## Font Weight System (3-tier)

Use exactly three weights per typeface. More creates noise; fewer loses hierarchy.

- **400 — Read**: body copy, secondary text, descriptions
- **510–520 — Emphasize / UI**: labels, nav items, table headers, button text, form labels, input placeholders
- **590–600 — Announce**: headings h1–h3, hero copy, key numbers, CTAs

Avoid 700+ (Bold) on non-display text. It signals alarm, not hierarchy.

## Typeface Pairing

Max 2 typefaces per design. Typical pairings:

- System neutral: Inter / system-ui + monospace (code-forward apps, dev tools)
- Editorial: Fraunces / Playfair Display (serif display) + Inter (body)
- Technical: DM Mono + DM Sans (balanced, modern)
- Minimal: Geist / Söhne + sans-serif fallback (clean SaaS)

Never use Pacifico, Lobster, or script fonts except for logotype purposes.
Always declare system fonts as fallbacks: ..., -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif.

## Line Length and Spacing

- Body copy max-width: **65ch** (about 65 characters). Wide columns strain eyes.
- Line height for body: 1.6–1.7
- Line height for headings ≥24px: 1.1–1.2
- Line height for display ≥48px: 0.95–1.05
- Paragraph spacing: 0.75–1× body line height (not larger)

## Practical Rules

1. If you need to make text "feel bigger", increase font-weight before font-size.
2. If readability is the goal, increase line-height before font-size.
3. ALL CAPS labels MUST have letter-spacing ≥0.06em — no exceptions.
4. Never set body text smaller than 14px on web.
5. Never use italic for UI labels — reserve italic for editorial emphasis or quotes.
6. Code blocks: monospace, font-size 13–14px, line-height 1.7.
</typography_craft>
`.trim();
