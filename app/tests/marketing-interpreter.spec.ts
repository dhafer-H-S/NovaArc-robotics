import { describe, expect, it } from 'vitest';
import {
  normalizePlan,
  fallbackPlan,
  applyConstraints,
  buildConstrainedPlan,
  hasAnyConstraint,
  type StoreProfile,
  type ExecutionPlan,
} from '~/lib/marketing/interpreter';

/**
 * The interpreter's safety net is the normalizer: it clamps any (possibly
 * malformed) model output to real capabilities and always yields a valid,
 * executable plan. These tests drive it with the raw plan objects the model
 * would emit for ~20 different user requests, plus the adversarial edge cases.
 */

const PROFILE: StoreProfile = {
  storeName: 'Art Gallerie',
  brandTone: 'luxury, editorial',
  defaultLanguage: 'English',
  productCount: 416,
  categories: [
    { id: 'cat_wall', title: 'Wall Art', productsCount: 120 },
    { id: 'cat_canvas', title: 'Canvas Prints', productsCount: 90 },
    { id: 'cat_abstract', title: 'Abstract', productsCount: 60 },
    { id: 'cat_portrait', title: 'Portraits', productsCount: 40 },
    { id: 'cat_landscape', title: 'Landscapes', productsCount: 50 },
    { id: 'cat_bw', title: 'Black & White', productsCount: 30 },
    { id: 'cat_modern', title: 'Modern', productsCount: 26 },
  ],
  products: [
    { id: 'prod_ali', title: "Ali's Triumph", productType: 'Portraits', price: 120 },
    { id: 'prod_coast', title: 'Coastal Serenity', productType: 'Landscapes', price: 95 },
    { id: 'prod_dawn', title: 'Mountain Dawn', productType: 'Landscapes', price: 110 },
    { id: 'prod_pulse', title: 'Urban Pulse', productType: 'Modern', price: 140 },
    { id: 'prod_bloom', title: 'Wild Bloom', productType: 'Abstract', price: 80 },
  ],
};

/** Find the task whose human label matches, for readable assertions. */
function task(plan: ExecutionPlan, index = 0) {
  return plan.tasks[index];
}

describe('interpreter fallback plan', () => {
  it('is always a valid square-poster-for-all plan', () => {
    const plan = fallbackPlan(PROFILE, 'do something');
    expect(plan.tasks).toHaveLength(1);
    expect(task(plan)).toMatchObject({ type: 'poster', format: '1:1', scopeKind: 'all', scopeRef: null });
    expect(plan.estimatedAssets).toBe(416);
    expect(task(plan).successCriteria.length).toBeGreaterThan(0);
  });

  it('clamps estimated assets to the safety ceiling', () => {
    const plan = fallbackPlan({ ...PROFILE, productCount: 99999 }, 'x');
    expect(plan.estimatedAssets).toBe(500);
  });
});

describe('interpreter normalizer — the 20 requests', () => {
  it('1. "make content for my whole store"', () => {
    const plan = normalizePlan(
      {
        goal: 'Content for the whole store',
        priority: 'parallel',
        tasks: [{ type: 'poster', format: '1:1', scope: { kind: 'all', ref: null } }],
      },
      PROFILE,
      'make content for my whole store',
    );
    expect(task(plan).scopeKind).toBe('all');
    expect(plan.estimatedAssets).toBe(416);
  });

  it('2. "launch a summer sale campaign" — multi-type', () => {
    const plan = normalizePlan(
      {
        goal: 'Summer sale',
        tasks: [
          { type: 'poster', format: '1:1', scope: { kind: 'all' } },
          { type: 'video', format: '9:16', scope: { kind: 'all' }, video_min_seconds: 10, video_max_seconds: 15 },
        ],
      },
      PROFILE,
      'launch a summer sale campaign',
    );
    expect(plan.tasks).toHaveLength(2);
    expect(task(plan, 1).type).toBe('video');
    expect(task(plan, 1).videoMaxSeconds).toBe(15);
  });

  it('3. "I just added 5 new products" — unmatched singles fall back to all', () => {
    const plan = normalizePlan(
      { tasks: [{ type: 'poster', format: '1:1', scope: { kind: 'single', ref: 'Brand New Sculpture' } }] },
      PROFILE,
      'I just added 5 new products',
    );
    expect(task(plan).scopeKind).toBe('all');
  });

  it('4. "make everything in 9:16"', () => {
    const plan = normalizePlan(
      { tasks: [{ type: 'poster', format: '9:16', scope: { kind: 'all' } }] },
      PROFILE,
      'make everything in 9:16',
    );
    expect(task(plan).format).toBe('9:16');
  });

  it('5. "create a Black Friday bundle" — unknown type coerces to poster', () => {
    const plan = normalizePlan(
      { tasks: [{ type: 'bundle', format: '4:5', scope: { kind: 'all' } }] },
      PROFILE,
      'create a Black Friday bundle',
    );
    expect(task(plan).type).toBe('poster');
    expect(task(plan).format).toBe('4:5');
  });

  it('6. "make a video ad for my best seller" — matched single', () => {
    const plan = normalizePlan(
      {
        tasks: [
          {
            type: 'video',
            format: '9:16',
            scope: { kind: 'single', ref: "Ali's Triumph" },
            video_min_seconds: 12,
            video_max_seconds: 12,
          },
        ],
      },
      PROFILE,
      'make a video ad for my best seller',
    );
    expect(task(plan).scopeKind).toBe('single');
    expect(task(plan).scopeRef).toBe('prod_ali');
    expect(task(plan).videoMinSeconds).toBe(12);
    expect(plan.estimatedAssets).toBe(1);
  });

  it('7. "refresh my content" — sparse plan still valid', () => {
    const plan = normalizePlan({ tasks: [{ type: 'poster' }] }, PROFILE, 'refresh my content');
    expect(task(plan)).toMatchObject({ type: 'poster', format: '1:1', scopeKind: 'all' });
  });

  it('8. tasks not an array → fallback', () => {
    const plan = normalizePlan({ tasks: 'nope' }, PROFILE, 'whatever');
    expect(plan.tasks).toHaveLength(1);
    expect(task(plan).type).toBe('poster');
  });

  it('9. empty object → fallback', () => {
    const plan = normalizePlan({}, PROFILE, 'whatever');
    expect(plan.tasks).toHaveLength(1);
  });

  it('10. null / non-object input → fallback', () => {
    expect(normalizePlan(null, PROFILE, 'x').tasks).toHaveLength(1);
    expect(normalizePlan(42, PROFILE, 'x').tasks).toHaveLength(1);
    expect(normalizePlan('string', PROFILE, 'x').tasks).toHaveLength(1);
  });

  it('11. invalid format → default for the content type', () => {
    const plan = normalizePlan(
      { tasks: [{ type: 'video', format: 'vertical', scope: { kind: 'all' } }] },
      PROFILE,
      'x',
    );
    expect(task(plan).format).toBe('9:16');
  });

  it('12. category matched case-insensitively → category id', () => {
    const plan = normalizePlan(
      { tasks: [{ type: 'poster', format: '1:1', scope: { kind: 'category', ref: 'wall art' } }] },
      PROFILE,
      'posters for wall art',
    );
    expect(task(plan).scopeKind).toBe('category');
    expect(task(plan).scopeRef).toBe('cat_wall');
    expect(plan.estimatedAssets).toBe(120);
  });

  it('13. unmatched category → all', () => {
    const plan = normalizePlan(
      { tasks: [{ type: 'poster', format: '1:1', scope: { kind: 'category', ref: 'Sculptures' } }] },
      PROFILE,
      'x',
    );
    expect(task(plan).scopeKind).toBe('all');
  });

  it('14. category fuzzy match by token overlap', () => {
    const plan = normalizePlan(
      { tasks: [{ type: 'poster', format: '1:1', scope: { kind: 'category', ref: 'black and white prints' } }] },
      PROFILE,
      'x',
    );
    expect(task(plan).scopeRef).toBe('cat_bw');
  });

  it('15. single product fuzzy match', () => {
    const plan = normalizePlan(
      { tasks: [{ type: 'poster', format: '1:1', scope: { kind: 'single', ref: 'coastal' } }] },
      PROFILE,
      'x',
    );
    expect(task(plan).scopeRef).toBe('prod_coast');
  });

  it('16. absurd video duration clamps to 180', () => {
    const plan = normalizePlan(
      {
        tasks: [
          { type: 'video', format: '16:9', scope: { kind: 'all' }, video_min_seconds: 1, video_max_seconds: 5000 },
        ],
      },
      PROFILE,
      'x',
    );
    expect(task(plan).videoMaxSeconds).toBe(180);
    expect(task(plan).videoMinSeconds).toBe(2);
  });

  it('17. video with no duration → default 8-20 range', () => {
    const plan = normalizePlan({ tasks: [{ type: 'video', format: '9:16', scope: { kind: 'all' } }] }, PROFILE, 'x');
    expect(task(plan).videoMinSeconds).toBe(8);
    expect(task(plan).videoMaxSeconds).toBe(20);
  });

  it('18. non-video task never carries video seconds', () => {
    const plan = normalizePlan(
      {
        tasks: [
          { type: 'poster', format: '1:1', scope: { kind: 'all' }, video_min_seconds: 30, video_max_seconds: 60 },
        ],
      },
      PROFILE,
      'x',
    );
    expect(task(plan).videoMinSeconds).toBeNull();
    expect(task(plan).videoMaxSeconds).toBeNull();
  });

  it('19. more than 12 tasks are capped', () => {
    const many = Array.from({ length: 30 }, (_, i) => ({
      type: 'poster',
      format: '1:1',
      scope: { kind: 'single', ref: `${PROFILE.products[i % PROFILE.products.length].title}` },
      language: `lang_${i}`,
    }));
    const plan = normalizePlan({ tasks: many }, PROFILE, 'x');
    expect(plan.tasks.length).toBeLessThanOrEqual(12);
  });

  it('20. duplicate tasks are deduped', () => {
    const plan = normalizePlan(
      {
        tasks: [
          { type: 'poster', format: '1:1', scope: { kind: 'all' }, language: 'English' },
          { type: 'poster', format: '1:1', scope: { kind: 'all' }, language: 'english' },
          { type: 'poster', format: '1:1', scope: { kind: 'all' }, language: 'English' },
        ],
      },
      PROFILE,
      'x',
    );
    expect(plan.tasks).toHaveLength(1);
  });
});

describe('interpreter normalizer — fields & languages', () => {
  it('preserves a requested non-default language', () => {
    const plan = normalizePlan(
      { tasks: [{ type: 'poster', format: '1:1', scope: { kind: 'all' }, language: 'French' }] },
      PROFILE,
      'make French posters',
    );
    expect(task(plan).language).toBe('French');
  });

  it('defaults language to the store default', () => {
    const plan = normalizePlan(
      { tasks: [{ type: 'poster', format: '1:1', scope: { kind: 'all' } }] },
      { ...PROFILE, defaultLanguage: 'Spanish' },
      'x',
    );
    expect(task(plan).language).toBe('Spanish');
  });

  it('clamps max_retries to 1-5', () => {
    expect(normalizePlan({ max_retries: 99, tasks: [{ type: 'poster' }] }, PROFILE, 'x').maxRetries).toBe(5);
    expect(normalizePlan({ max_retries: 0, tasks: [{ type: 'poster' }] }, PROFILE, 'x').maxRetries).toBe(1);
    expect(normalizePlan({ max_retries: 'bad', tasks: [{ type: 'poster' }] }, PROFILE, 'x').maxRetries).toBe(3);
  });

  it('defaults priority to parallel, preserves sequential', () => {
    expect(normalizePlan({ tasks: [{ type: 'poster' }] }, PROFILE, 'x').priority).toBe('parallel');
    expect(normalizePlan({ priority: 'sequential', tasks: [{ type: 'poster' }] }, PROFILE, 'x').priority).toBe(
      'sequential',
    );
    expect(normalizePlan({ priority: 'nonsense', tasks: [{ type: 'poster' }] }, PROFILE, 'x').priority).toBe(
      'parallel',
    );
  });

  it('injects default success criteria when missing', () => {
    const plan = normalizePlan({ tasks: [{ type: 'poster', scope: { kind: 'all' } }] }, PROFILE, 'x');
    expect(task(plan).successCriteria.length).toBeGreaterThanOrEqual(2);
  });

  it('keeps model-provided success criteria', () => {
    const plan = normalizePlan(
      {
        tasks: [
          {
            type: 'poster',
            scope: { kind: 'all' },
            success_criteria: ['shows the real artwork', 'gold luxury accent'],
          },
        ],
      },
      PROFILE,
      'x',
    );
    expect(task(plan).successCriteria).toContain('shows the real artwork');
  });

  it('synthesizes goal and stop_condition when absent', () => {
    const plan = normalizePlan({ tasks: [{ type: 'poster', scope: { kind: 'all' } }] }, PROFILE, 'make me stuff');
    expect(plan.goal).toContain('make me stuff');
    expect(plan.stopCondition.length).toBeGreaterThan(0);
  });

  it('re-ids tasks sequentially after dedupe/cap', () => {
    const plan = normalizePlan(
      {
        tasks: [
          { type: 'video', format: '9:16', scope: { kind: 'all' } },
          { type: 'poster', format: '1:1', scope: { kind: 'all' } },
        ],
      },
      PROFILE,
      'x',
    );
    expect(plan.tasks.map((t) => t.id)).toEqual(['task_1', 'task_2']);
  });

  it('caps estimated assets across many large tasks', () => {
    const plan = normalizePlan(
      {
        tasks: [
          { type: 'poster', format: '1:1', scope: { kind: 'all' } },
          { type: 'video', format: '9:16', scope: { kind: 'all' } },
        ],
      },
      PROFILE,
      'x',
    );
    expect(plan.estimatedAssets).toBeLessThanOrEqual(500);
  });
});

describe('interpreter — structured constraints', () => {
  it('hasAnyConstraint detects set vs empty', () => {
    expect(hasAnyConstraint(undefined)).toBe(false);
    expect(hasAnyConstraint({})).toBe(false);
    expect(hasAnyConstraint({ language: '   ' })).toBe(false);
    expect(hasAnyConstraint({ contentType: 'video' })).toBe(true);
    expect(hasAnyConstraint({ formatSize: '9:16' })).toBe(true);
    expect(hasAnyConstraint({ schedule: 'weekly' })).toBe(true);
    expect(hasAnyConstraint({ language: 'French' })).toBe(true);
  });

  it('buildConstrainedPlan honors an explicit single-product video with schedule', () => {
    const plan = buildConstrainedPlan(
      {
        contentType: 'video',
        formatSize: '9:16',
        scopeKind: 'single',
        scopeRef: 'prod_ali',
        schedule: 'weekly',
        language: 'French',
        videoMinSeconds: 15,
        videoMaxSeconds: 15,
      },
      PROFILE,
      '',
    );
    expect(plan.tasks).toHaveLength(1);
    expect(task(plan)).toMatchObject({
      type: 'video',
      format: '9:16',
      scopeKind: 'single',
      scopeRef: 'prod_ali',
      language: 'French',
      schedule: 'weekly',
      videoMinSeconds: 15,
      videoMaxSeconds: 15,
    });
    expect(task(plan).scopeLabel).toBe("Ali's Triumph");
    expect(plan.estimatedAssets).toBe(1);
  });

  it('buildConstrainedPlan fills Auto dimensions with sensible defaults', () => {
    const plan = buildConstrainedPlan({ formatSize: '4:5' }, PROFILE, '');
    expect(task(plan)).toMatchObject({ type: 'poster', format: '4:5', scopeKind: 'all', schedule: 'once' });
    expect(task(plan).language).toBe('English');
  });

  it('buildConstrainedPlan resolves category by id', () => {
    const plan = buildConstrainedPlan(
      { contentType: 'poster', scopeKind: 'category', scopeRef: 'cat_wall' },
      PROFILE,
      '',
    );
    expect(task(plan).scopeKind).toBe('category');
    expect(task(plan).scopeLabel).toBe('Category: Wall Art');
    expect(plan.estimatedAssets).toBe(120);
  });

  it('buildConstrainedPlan falls back to all when the id is unknown', () => {
    const plan = buildConstrainedPlan({ scopeKind: 'single', scopeRef: 'nope' }, PROFILE, '');
    expect(task(plan).scopeKind).toBe('all');
  });

  it('applyConstraints forces format onto every task of a multi-task plan', () => {
    const base = normalizePlan(
      {
        tasks: [
          { type: 'poster', format: '1:1', scope: { kind: 'all' } },
          { type: 'video', format: '16:9', scope: { kind: 'all' } },
        ],
      },
      PROFILE,
      'a poster and a video',
    );
    const constrained = applyConstraints(base, { formatSize: '9:16' }, PROFILE);
    expect(constrained.tasks.every((t) => t.format === '9:16')).toBe(true);
    expect(constrained.tasks).toHaveLength(2);
  });

  it('applyConstraints overrides content type and collapses duplicates', () => {
    const base = normalizePlan(
      {
        tasks: [
          { type: 'poster', format: '1:1', scope: { kind: 'all' } },
          { type: 'video', format: '1:1', scope: { kind: 'all' } },
        ],
      },
      PROFILE,
      'x',
    );
    const constrained = applyConstraints(base, { contentType: 'poster' }, PROFILE);

    // both become poster/1:1/all → deduped to one
    expect(constrained.tasks).toHaveLength(1);
    expect(task(constrained).type).toBe('poster');
  });

  it('applyConstraints forces scope + language across tasks', () => {
    const base = normalizePlan({ tasks: [{ type: 'poster', format: '1:1', scope: { kind: 'all' } }] }, PROFILE, 'x');
    const constrained = applyConstraints(
      base,
      { scopeKind: 'single', scopeRef: 'prod_bloom', language: 'Spanish' },
      PROFILE,
    );
    expect(task(constrained)).toMatchObject({ scopeKind: 'single', scopeRef: 'prod_bloom', language: 'Spanish' });
    expect(task(constrained).scopeLabel).toBe('Wild Bloom');
  });

  it('applyConstraints clears video seconds when forced to a still type', () => {
    const base = normalizePlan(
      {
        tasks: [
          { type: 'video', format: '9:16', scope: { kind: 'all' }, video_min_seconds: 20, video_max_seconds: 20 },
        ],
      },
      PROFILE,
      'x',
    );
    const constrained = applyConstraints(base, { contentType: 'poster' }, PROFILE);
    expect(task(constrained).videoMinSeconds).toBeNull();
    expect(task(constrained).videoMaxSeconds).toBeNull();
  });

  it('applyConstraints sets video seconds when forced to video', () => {
    const base = normalizePlan({ tasks: [{ type: 'poster', format: '1:1', scope: { kind: 'all' } }] }, PROFILE, 'x');
    const constrained = applyConstraints(
      base,
      { contentType: 'video', videoMinSeconds: 30, videoMaxSeconds: 30 },
      PROFILE,
    );
    expect(task(constrained).type).toBe('video');
    expect(task(constrained).videoMinSeconds).toBe(30);
    expect(task(constrained).videoMaxSeconds).toBe(30);
  });

  it('applyConstraints with no constraints returns the plan unchanged', () => {
    const base = normalizePlan({ tasks: [{ type: 'poster', format: '1:1', scope: { kind: 'all' } }] }, PROFILE, 'x');
    expect(applyConstraints(base, undefined, PROFILE)).toBe(base);
    expect(applyConstraints(base, {}, PROFILE)).toBe(base);
  });

  it('every task carries a schedule (default once)', () => {
    const plan = normalizePlan({ tasks: [{ type: 'poster', format: '1:1', scope: { kind: 'all' } }] }, PROFILE, 'x');
    expect(task(plan).schedule).toBe('once');
  });
});
