import { describe, expect, it } from 'vitest';
import { interpretRequest, type StoreProfile, type ExecutionPlan } from '~/lib/marketing/interpreter';
import {
  CONTENT_TYPES,
  FORMAT_SIZES,
  SCOPE_KINDS,
  VIDEO_DURATION_MIN,
  VIDEO_DURATION_MAX,
} from '~/lib/marketing/types';

/**
 * LIVE interpreter test: drives the real model with 20 different free-form user
 * requests and asserts every returned plan is valid and executable. Skipped
 * unless RUN_LIVE_INTERPRETER=1 and OPENROUTER_API_KEY are set, so it never runs
 * in normal CI (it makes 20 network calls). Run it with the dev vars sourced:
 * `set -a && . ./.dev.vars && set +a && RUN_LIVE_INTERPRETER=1 npx vitest run
 * app/tests/marketing-interpreter.live.spec.ts`.
 */

const PROFILE: StoreProfile = {
  storeName: 'Art Gallerie',
  brandTone: 'luxury, editorial, refined',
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

const REQUESTS: string[] = [
  'Make content for my whole store',
  'Launch a summer sale campaign',
  'I just added 5 new products',
  'Make everything in 9:16',
  'Create a Black Friday bundle',
  'Make a video ad for my best seller',
  'Refresh my content',
  'Make French posters for all my wall art',
  "I need a 30 second video for Ali's Triumph",
  'Create Instagram stories for my abstract collection',
  'Make a poster and a video for Coastal Serenity',
  'Generate landscape format ads for the whole catalog',
  'Promote my portraits category with vertical videos',
  'Make print-ready A4 posters for my top landscapes',
  'Create content in Arabic for the modern collection',
  'Make 5 different posters for my best products',
  'I want a teaser video, 10 seconds, for the whole store',
  'Design square social posts for everything',
  'Make a luxury campaign for Black & White prints',
  'Create a quick reel for Urban Pulse in 9:16',
];

function assertValidPlan(plan: ExecutionPlan) {
  expect(plan.tasks.length).toBeGreaterThan(0);
  expect(plan.tasks.length).toBeLessThanOrEqual(12);
  expect(plan.goal.length).toBeGreaterThan(0);
  expect(plan.stopCondition.length).toBeGreaterThan(0);
  expect(['sequential', 'parallel']).toContain(plan.priority);
  expect(plan.maxRetries).toBeGreaterThanOrEqual(1);
  expect(plan.maxRetries).toBeLessThanOrEqual(5);
  expect(plan.estimatedAssets).toBeGreaterThan(0);
  expect(plan.estimatedAssets).toBeLessThanOrEqual(500);

  for (const t of plan.tasks) {
    expect(CONTENT_TYPES).toContain(t.type);
    expect(FORMAT_SIZES).toContain(t.format);
    expect(SCOPE_KINDS).toContain(t.scopeKind);
    expect(t.language.length).toBeGreaterThan(0);
    expect(t.successCriteria.length).toBeGreaterThan(0);

    if (t.scopeKind === 'category') {
      expect(PROFILE.categories.some((c) => c.id === t.scopeRef)).toBe(true);
    } else if (t.scopeKind === 'single') {
      expect(PROFILE.products.some((p) => p.id === t.scopeRef)).toBe(true);
    } else {
      expect(t.scopeRef).toBeNull();
    }

    if (t.type === 'video') {
      expect(t.videoMinSeconds).not.toBeNull();
      expect(t.videoMaxSeconds).not.toBeNull();
      expect(t.videoMinSeconds as number).toBeGreaterThanOrEqual(VIDEO_DURATION_MIN);
      expect(t.videoMaxSeconds as number).toBeLessThanOrEqual(VIDEO_DURATION_MAX);
    } else {
      expect(t.videoMinSeconds).toBeNull();
      expect(t.videoMaxSeconds).toBeNull();
    }
  }
}

const live = process.env.RUN_LIVE_INTERPRETER === '1' && !!process.env.OPENROUTER_API_KEY;

describe.skipIf(!live)('interpreter — LIVE 20 requests', () => {
  const env = {
    OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY,
    OPENROUTER_MODEL: process.env.OPENROUTER_MODEL,
  } as unknown as Env;

  it('produces a valid, executable plan for every request', async () => {
    // fire all 20 in parallel so the suite finishes well within the timeout
    const results = await Promise.all(
      REQUESTS.map(async (request) => ({ request, ...(await interpretRequest(env, request, PROFILE)) })),
    );

    let llmCount = 0;

    for (const { request, plan, source } of results) {
      if (source === 'llm') {
        llmCount += 1;
      }

      assertValidPlan(plan);

      const summary = plan.tasks
        .map(
          (t) =>
            `${t.type}/${t.format}/${t.scopeLabel}${t.type === 'video' ? `/${t.videoMinSeconds}-${t.videoMaxSeconds}s` : ''}/${t.language}`,
        )
        .join('  |  ');

      console.log(
        `\n[${source}] "${request}"\n  goal: ${plan.goal}\n  assets≈${plan.estimatedAssets} priority=${plan.priority} retries=${plan.maxRetries}\n  tasks: ${summary}`,
      );
    }

    // the whole point is that the model path works for the large majority
    expect(llmCount).toBeGreaterThanOrEqual(Math.ceil(REQUESTS.length * 0.8));
  }, 120_000);
});
