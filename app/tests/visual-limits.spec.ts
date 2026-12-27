import { describe, expect, it } from 'vitest';
import { getPlannerRichnessInstruction, getVisualPlanLimits } from '~/lib/visual-limits';

describe('visual limits', () => {
  it('enforces demo caps', () => {
    const limits = getVisualPlanLimits('demo');

    expect(limits.maxImagesPerBuild).toBe(1);
    expect(limits.maxVideosPerBuild).toBe(0);
    expect(limits.imagesPerMonth).toBe(3);
    expect(limits.videosPerMonth).toBe(0);
  });

  it('falls back unknown tiers to free', () => {
    const limits = getVisualPlanLimits('unknown-tier');

    expect(limits.maxImagesPerBuild).toBe(2);
    expect(limits.maxVideosPerBuild).toBe(0);
    expect(limits.imagesPerMonth).toBe(15);
  });

  it('returns richness guidance', () => {
    const demo = getPlannerRichnessInstruction('demo');
    const enterprise = getPlannerRichnessInstruction('enterprise');

    expect(demo.length).toBeGreaterThan(10);
    expect(enterprise.length).toBeGreaterThan(10);
    expect(enterprise).not.toEqual(demo);
  });
});
