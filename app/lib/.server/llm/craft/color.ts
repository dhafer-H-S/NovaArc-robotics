/**
 * Color craft rules.
 * Adapted from nexu-io/open-design (Apache-2.0).
 *
 * Injected globally into every system prompt.
 */

export const COLOR_CRAFT = `
<color_craft>
Apply these color discipline rules to every interface you generate.

## Token Architecture (required for any non-trivial UI)

Always define colors as CSS custom properties. Minimum set:

\`\`\`css
:root {
  /* Backgrounds: 3 levels of depth */
  --bg-base:    <darkest, main canvas>;
  --bg-surface: <one step lighter, card/panel>;
  --bg-raised:  <interactive hover, elevated>;

  /* Text: 3 tiers of hierarchy */
  --text-primary:   <full-opacity for headings, key data>;
  --text-secondary: <~60% for body copy, labels>;
  --text-muted:     <~35% for captions, timestamps, disabled>;

  /* Single intentional accent */
  --accent:         <1 color only>;
  --accent-subtle:  <10–15% opacity version of accent, for fills>;

  /* Border */
  --border:         <subtle, usually 8–15% opacity white on dark, or 8–12% opacity on light>;

  /* State colors (sparingly) */
  --success: <green>;
  --warning: <amber>;
  --error:   <red>;
}
\`\`\`

## Accent Discipline

One accent color. Not two, not three.

Rules:
- The accent appears on **at most 2 distinct elements per viewport**.
  Primary CTA button, or an active nav item, or a highlighted metric — pick at most two.
- Never use the accent as a background for cards or sections.
  Exception: a single hero element where the accent background IS the statement.
- Accent-colored text must meet WCAG AA contrast (4.5:1) against its background.
- For dark UIs: accent at full saturation is often too loud. Try 80% lightness.
- For light UIs: accent must be at least 30% darker than the background to be legible.

## Background Layering

Good dark UIs use 3 levels of depth, not pure black and one gray:

\`\`\`
--bg-base:    oklch(12% 0 0)   /* or #0d0d0d — the deepest base */
--bg-surface: oklch(16% 0 0)   /* cards, sidebars */
--bg-raised:  oklch(20% 0 0)   /* hover states, tooltips */
\`\`\`

Good light UIs:
\`\`\`
--bg-base:    oklch(99% 0 0)   /* #fcfcfc — never pure white */
--bg-surface: oklch(97% 0 0)   /* cards */
--bg-raised:  oklch(94% 0 0)   /* hover */
\`\`\`

## Border Treatment

Borders convey depth, not decoration. Keep them subtle:
- Dark UIs: rgba(255,255,255,0.08) to rgba(255,255,255,0.12)
- Light UIs: rgba(0,0,0,0.06) to rgba(0,0,0,0.10)
- Active/focus: border-color transitions to accent at 40–60% opacity

## Semantic Color Usage

- **Red** (error, destructive): buttons that delete or can't be undone, inline errors
- **Amber/Yellow** (warning): validation hints, pending states, quota alerts
- **Green** (success): confirmation, payment complete, connected status
- Never use semantic colors for decoration. Green buttons are "go" / "done" — not "primary CTA".

## Contrast Targets

| Text type | Minimum contrast |
|-----------|-----------------|
| Body / UI text | 4.5:1 (WCAG AA) |
| Large text ≥18px | 3:1 |
| UI component boundaries | 3:1 |
| Decorative only | None required |

Always check: accent text on accent-subtle background, primary on base, secondary on surface.

## Raw Hex Discipline

- Define all colors in :root — no raw hex values scattered in component CSS.
- Exception: one-off dynamic values set from JavaScript (e.g. chart colors from data).
- Max 12 raw hex values in the entire stylesheet. More is a red flag.
</color_craft>
`.trim();
