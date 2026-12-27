/**
 * Design System Engine.
 * Token vocabulary from nexu-io/open-design `_schema/tokens.schema.ts` (Apache-2.0).
 *
 * NovaArc already supports OPT-IN design systems (a user can pick one per project,
 * stored in `projects.design_system_id`). This engine provides the AUTOMATIC layer:
 * when a project has no design system selected, `selectDesignSystem()` infers a
 * sensible one from the prompt and `buildDesignSystemPrompt()` emits a ready-to-paste
 * `:root` token block using open-design's standard token names. The model then
 * references everything via var(--name), which keeps color/spacing/motion coherent.
 *
 * Craft alignment (open-design):
 *   - Standard token names: --bg --surface --fg --muted --border --accent --accent-on …
 *   - Never pure #000 / #fff for large surfaces (#0f0f0f / #fafafa instead).
 *   - One accent only; semantic naming (not --blue-500).
 */

export interface DesignSystemPreset {
  name: string;
  personality: string[];
  /** Open-design standard color tokens. */
  colors: {
    bg: string;
    surface: string;
    fg: string;
    muted: string;
    border: string;
    accent: string;
    accentOn: string;
    accentHover: string;
  };
  fontDisplay: string;
  fontBody: string;
  /** Google Fonts family names to import (empty = system fonts only). */
  googleFonts: string[];
  radius: { sm: string; md: string; lg: string; pill: string };
  motion: { fast: string; base: string; ease: string };
  /** Tone/voice for copywriting. */
  voice: string;
  /** Patterns to avoid for this aesthetic. */
  antiPatterns: string[];
}

export type DesignSystemKey =
  | 'corporate_tech'
  | 'luxury_premium'
  | 'vibrant_startup'
  | 'health_wellness'
  | 'dark_creative';

export const DESIGN_SYSTEMS: Record<DesignSystemKey, DesignSystemPreset> = {
  corporate_tech: {
    name: 'Corporate Tech',
    personality: ['professional', 'trustworthy', 'precise', 'clean'],
    colors: {
      bg: '#ffffff',
      surface: '#f6f8fb',
      fg: '#0f172a',
      muted: '#5b6573',
      border: '#e2e8f0',
      accent: '#2563eb',
      accentOn: '#ffffff',
      accentHover: '#1d4ed8',
    },
    fontDisplay: "'Inter', system-ui, sans-serif",
    fontBody: "'Inter', system-ui, sans-serif",
    googleFonts: ['Inter:wght@400;500;600;700'],
    radius: { sm: '6px', md: '10px', lg: '14px', pill: '9999px' },
    motion: { fast: '150ms', base: '220ms', ease: 'cubic-bezier(0.2, 0, 0, 1)' },
    voice: 'Professional, clear, data-driven. Short sentences, active voice, no jargon.',
    antiPatterns: ['rainbow gradients', 'playful blobs', 'comic fonts', 'emoji icons'],
  },

  luxury_premium: {
    name: 'Luxury Premium',
    personality: ['exclusive', 'refined', 'elegant', 'timeless'],
    colors: {
      bg: '#0f0f0f',
      surface: '#1a1a1a',
      fg: '#f5f5f0',
      muted: '#a0a09a',
      border: '#2a2a2a',
      accent: '#c9a96e',
      accentOn: '#0f0f0f',
      accentHover: '#d4b97f',
    },
    fontDisplay: "'Playfair Display', Georgia, serif",
    fontBody: "'Cormorant Garamond', Georgia, serif",
    googleFonts: ['Playfair+Display:wght@500;600;700', 'Cormorant+Garamond:wght@400;500;600'],
    radius: { sm: '2px', md: '4px', lg: '8px', pill: '9999px' },
    motion: { fast: '200ms', base: '500ms', ease: 'cubic-bezier(0.22, 1, 0.36, 1)' },
    voice: 'Sophisticated, evocative, minimal. Let silence speak. Avoid superlatives and exclamation marks.',
    antiPatterns: ['bright primary colors', 'rounded bubbles', 'emoji', 'exclamation marks', 'busy gradients'],
  },

  vibrant_startup: {
    name: 'Vibrant Startup',
    personality: ['energetic', 'bold', 'modern', 'friendly'],
    colors: {
      bg: '#ffffff',
      surface: '#fafafa',
      fg: '#111827',
      muted: '#6b7280',
      border: '#e5e7eb',
      accent: '#7c3aed',
      accentOn: '#ffffff',
      accentHover: '#6d28d9',
    },
    fontDisplay: "'Plus Jakarta Sans', system-ui, sans-serif",
    fontBody: "'Plus Jakarta Sans', system-ui, sans-serif",
    googleFonts: ['Plus+Jakarta+Sans:wght@400;500;600;700;800'],
    radius: { sm: '8px', md: '14px', lg: '20px', pill: '9999px' },
    motion: { fast: '120ms', base: '250ms', ease: 'cubic-bezier(0.34, 1.56, 0.64, 1)' },
    voice: 'Energetic, conversational, direct. Use "you". Short punchy sentences, strong verbs.',
    antiPatterns: ['muted corporate grays only', 'formal legalese', 'tiny text', 'zero whitespace'],
  },

  health_wellness: {
    name: 'Health & Wellness',
    personality: ['calm', 'nurturing', 'natural', 'trustworthy'],
    colors: {
      bg: '#f8fdf9',
      surface: '#ffffff',
      fg: '#064e3b',
      muted: '#5b756b',
      border: '#d1fae5',
      accent: '#059669',
      accentOn: '#ffffff',
      accentHover: '#047857',
    },
    fontDisplay: "'DM Serif Display', Georgia, serif",
    fontBody: "'DM Sans', system-ui, sans-serif",
    googleFonts: ['DM+Serif+Display', 'DM+Sans:wght@400;500;600;700'],
    radius: { sm: '10px', md: '18px', lg: '26px', pill: '9999px' },
    motion: { fast: '200ms', base: '400ms', ease: 'cubic-bezier(0.22, 1, 0.36, 1)' },
    voice: 'Warm, supportive, empowering. "We are here for you." Avoid clinical jargon. Human and reassuring.',
    antiPatterns: ['harsh saturated colors', 'aggressive language', 'sharp angular shapes', 'high-contrast strobing'],
  },

  dark_creative: {
    name: 'Dark Creative',
    personality: ['bold', 'artistic', 'dramatic', 'innovative'],
    colors: {
      bg: '#0b0b0e',
      surface: '#17171c',
      fg: '#fafafa',
      muted: '#a1a1aa',
      border: '#27272a',
      accent: '#e879f9',
      accentOn: '#0b0b0e',
      accentHover: '#d946ef',
    },
    fontDisplay: "'Space Grotesk', system-ui, sans-serif",
    fontBody: "'Space Grotesk', system-ui, sans-serif",
    googleFonts: ['Space+Grotesk:wght@400;500;600;700'],
    radius: { sm: '4px', md: '8px', lg: '14px', pill: '9999px' },
    motion: { fast: '150ms', base: '320ms', ease: 'cubic-bezier(0.34, 1.56, 0.64, 1)' },
    voice: 'Bold, provocative, creative. Challenge conventions. Minimal punctuation, high impact.',
    antiPatterns: ['light corporate backgrounds', 'muted safe palettes', 'stock-photo clichés'],
  },
};

/**
 * Infer a design system from the user's prompt. Defaults to corporate_tech.
 */
export function selectDesignSystem(userPrompt: string): { key: DesignSystemKey; preset: DesignSystemPreset } {
  const p = userPrompt.toLowerCase();

  if (/\b(luxury|premium|hotel|fashion|jewel(?:ry|lery)|haute|couture|exclusive|high.?end|boutique|villa|yacht)\b/.test(p)) {
    return { key: 'luxury_premium', preset: DESIGN_SYSTEMS.luxury_premium };
  }
  if (/\b(health|wellness|medical|clinic|fitness|yoga|therapy|spa|nutrition|natural|organic|mindful|care)\b/.test(p)) {
    return { key: 'health_wellness', preset: DESIGN_SYSTEMS.health_wellness };
  }
  if (/\b(portfolio|artist|musician|music|film|cinema|gaming|game|creative|studio|photographer|nft|night ?club)\b/.test(p)) {
    return { key: 'dark_creative', preset: DESIGN_SYSTEMS.dark_creative };
  }
  if (/\b(startup|saas|app|tech|ai|software|platform|product|launch|dashboard|developer|api)\b/.test(p)) {
    return { key: 'vibrant_startup', preset: DESIGN_SYSTEMS.vibrant_startup };
  }

  return { key: 'corporate_tech', preset: DESIGN_SYSTEMS.corporate_tech };
}

function buildGoogleFontsLink(families: string[]): string {
  if (families.length === 0) {
    return '(system fonts — no import needed)';
  }

  const query = families.map((f) => `family=${f}`).join('&');
  return `<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link href="https://fonts.googleapis.com/css2?${query}&display=swap" rel="stylesheet">`;
}

/**
 * Emit a ready-to-paste design-system system-prompt block: a `:root` token block
 * in open-design's standard names plus voice/anti-pattern guidance.
 */
export function buildDesignSystemPrompt(preset: DesignSystemPreset): string {
  const c = preset.colors;

  return `
=== AUTO-SELECTED DESIGN SYSTEM: ${preset.name.toUpperCase()} ===

PERSONALITY: ${preset.personality.join(', ')}
VOICE: ${preset.voice}

Paste this :root token block into the first <style> and reference everything via var(--name).
Do NOT hardcode raw hex outside :root (max ~12 exceptions). One accent only, ≤2 visible uses per screen.

:root {
  --bg: ${c.bg};
  --surface: ${c.surface};
  --fg: ${c.fg};
  --muted: ${c.muted};
  --border: ${c.border};
  --accent: ${c.accent};
  --accent-on: ${c.accentOn};
  --accent-hover: ${c.accentHover};

  --font-display: ${preset.fontDisplay};
  --font-body: ${preset.fontBody};

  --radius-sm: ${preset.radius.sm};
  --radius-md: ${preset.radius.md};
  --radius-lg: ${preset.radius.lg};
  --radius-pill: ${preset.radius.pill};

  --motion-fast: ${preset.motion.fast};
  --motion-base: ${preset.motion.base};
  --ease-standard: ${preset.motion.ease};
}

body { background: var(--bg); color: var(--fg); font-family: var(--font-body); }
h1, h2, h3, h4, h5, h6 { font-family: var(--font-display); color: var(--fg); }

GOOGLE FONTS — add to <head>:
${buildGoogleFontsLink(preset.googleFonts)}

ANTI-PATTERNS — never do these for ${preset.name}:
${preset.antiPatterns.map((a) => `- ${a}`).join('\n')}
===
`.trim();
}
