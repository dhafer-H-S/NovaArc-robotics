import { describe, expect, it } from 'vitest';
import {
  buildAnimationInjection,
  detectAnimationNeeds,
  REDUCED_MOTION_GUARD,
} from '~/lib/.server/llm/skills/animation-skill';
import {
  buildDesignSystemPrompt,
  selectDesignSystem,
} from '~/lib/.server/llm/skills/design-system-engine';
import { COLOR_INTELLIGENCE_RULES } from '~/lib/.server/llm/skills/color-intelligence';

describe('design system engine — auto selection', () => {
  it('selects luxury for hotel/fashion prompts', () => {
    expect(selectDesignSystem('Build a luxury hotel website').key).toBe('luxury_premium');
    expect(selectDesignSystem('a haute couture fashion boutique').key).toBe('luxury_premium');
  });

  it('selects health for wellness prompts', () => {
    expect(selectDesignSystem('Build a health app landing page').key).toBe('health_wellness');
    expect(selectDesignSystem('a yoga and meditation studio site').key).toBe('health_wellness');
  });

  it('selects vibrant startup for saas/tech prompts', () => {
    expect(selectDesignSystem('Build a startup SaaS page').key).toBe('vibrant_startup');
  });

  it('selects dark creative for portfolio/artist prompts', () => {
    expect(selectDesignSystem('Build a creative portfolio for a musician').key).toBe('dark_creative');
  });

  it('defaults to corporate tech', () => {
    expect(selectDesignSystem('a website for my accounting firm').key).toBe('corporate_tech');
  });

  it('emits a :root token block with open-design token names and no indigo slop', () => {
    const { preset } = selectDesignSystem('Build a startup SaaS page');
    const block = buildDesignSystemPrompt(preset);

    expect(block).toContain('--bg:');
    expect(block).toContain('--surface:');
    expect(block).toContain('--accent:');
    expect(block).toContain('--font-display:');
    expect(block).toContain('var(--name)');
    // never the banned tailwind indigo as accent
    expect(block).not.toContain('#6366f1');
  });
});

describe('animation skill — detection + injection', () => {
  it('always includes scroll_reveal for multi-section pages', () => {
    expect(detectAnimationNeeds('a simple landing page')).toContain('scroll_reveal');
  });

  it('detects particles for tech/ai prompts', () => {
    expect(detectAnimationNeeds('an AI data network platform')).toContain('floating_particles');
  });

  it('detects counters for metrics prompts', () => {
    expect(detectAnimationNeeds('show our growth metrics and customer numbers')).toContain('counter_up');
  });

  it('detects cinematic intro for luxury/launch prompts', () => {
    expect(detectAnimationNeeds('a cinematic premium product launch')).toContain('cinematic_intro');
  });

  it('builds an injection block with real code + reduced-motion guard', () => {
    const block = buildAnimationInjection(detectAnimationNeeds('AI startup with growth metrics'));

    expect(block).toContain('IntersectionObserver');
    expect(block).toContain('prefers-reduced-motion');
    expect(block).toContain(REDUCED_MOTION_GUARD);
    // the particle skill must resolve accent from CSS tokens, not a hardcoded color
    expect(block).toContain("getPropertyValue('--accent')");
    // indigo may only appear inside the explicit "never hardcode indigo" prohibition,
    // never as an actual color value (e.g. fill:#6366f1 or background:#6366f1)
    expect(block).not.toMatch(/(?:fill|background|color)\s*[:=]\s*['"]?#6366f1/i);
  });

  it('returns empty string when no animations apply', () => {
    expect(buildAnimationInjection([])).toBe('');
  });
});

describe('color intelligence rules', () => {
  it('encodes the hard contrast + overlay gates', () => {
    expect(COLOR_INTELLIGENCE_RULES).toContain('4.5:1');
    expect(COLOR_INTELLIGENCE_RULES).toMatch(/scrim|overlay/i);
    expect(COLOR_INTELLIGENCE_RULES).toMatch(/NEVER white text/i);
    expect(COLOR_INTELLIGENCE_RULES).toContain('#6366f1'); // listed as banned
  });
});
