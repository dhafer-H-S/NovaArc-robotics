import { describe, expect, it } from 'vitest';
import { selectAssets, collectProductImageUrls } from '~/lib/marketing/asset-prep';
import { normalizePromptPackage, buildFallbackPromptPackage } from '~/lib/marketing/prompt-writer';
import { normalizeAudioConfig, fallbackAudioConfig, musicPromptFromConfig } from '~/lib/marketing/audio-direction';
import type { ImageAssetMeta, StoreProductRow, BrandRow, PromptPackage } from '~/lib/marketing/types';
import type { CreativeBrief } from '~/lib/marketing/creative';

/**
 * The autonomous input-preparation agents are creative; the normalizers are the
 * safety net. These tests drive the PURE selection/normalization logic so a
 * malformed agent output can never break the handoff to the generation engine.
 */

function meta(over: Partial<ImageAssetMeta>): ImageAssetMeta {
  return {
    url: 'https://cdn.example.com/x.jpg',
    type: 'hero',
    qualityScore: 5,
    hasCleanBackground: false,
    width: null,
    height: null,
    ...over,
  };
}

const BRIEF: CreativeBrief = {
  headline: 'Carry it differently',
  subhead: 'Everyday luxury',
  cta: 'Shop now',
  keyMessage: 'A structured navy leather bag for daily wear',
  visualDescription: 'The bag alone in perfect light',
};

const PRODUCT = { id: 'sp_1', title: 'Navy Leather Bag', product_type: 'Bags' } as unknown as StoreProductRow;
const BRAND = { primary_color: '#1A3A5C', accent_color: '#F4E8D0', tone: 'luxury' } as unknown as BrandRow;

describe('asset-prep — collectProductImageUrls', () => {
  it('puts the primary first and de-dupes, http-only', () => {
    const p = {
      primary_image_url: 'https://cdn/x/a.jpg',
      images_json: JSON.stringify(['https://cdn/x/a.jpg', 'https://cdn/x/b.jpg', 'data:image/png;base64,zz']),
    } as unknown as StoreProductRow;
    expect(collectProductImageUrls(p)).toEqual(['https://cdn/x/a.jpg', 'https://cdn/x/b.jpg']);
  });

  it('handles a missing images_json', () => {
    const p = { primary_image_url: 'https://cdn/x/a.jpg', images_json: null } as unknown as StoreProductRow;
    expect(collectProductImageUrls(p)).toEqual(['https://cdn/x/a.jpg']);
  });
});

describe('asset-prep — selectAssets', () => {
  it('poster picks the highest-quality hero, no supporting', () => {
    const metas = [
      meta({ url: 'a', type: 'hero', qualityScore: 6 }),
      meta({ url: 'b', type: 'hero', qualityScore: 9 }),
      meta({ url: 'c', type: 'detail', qualityScore: 10 }),
    ];
    const out = selectAssets(metas, 'poster');
    expect(out.hero?.url).toBe('b');
    expect(out.supporting).toHaveLength(0);
  });

  it('story prefers a lifestyle image as hero', () => {
    const metas = [
      meta({ url: 'a', type: 'hero', qualityScore: 9 }),
      meta({ url: 'b', type: 'lifestyle', qualityScore: 6 }),
    ];
    expect(selectAssets(metas, 'story').hero?.url).toBe('b');
  });

  it('video returns hero + up to 3 supporting angles', () => {
    const metas = [
      meta({ url: 'a', type: 'hero', qualityScore: 9 }),
      meta({ url: 'b', type: 'detail', qualityScore: 8 }),
      meta({ url: 'c', type: 'detail', qualityScore: 7 }),
      meta({ url: 'd', type: 'variant', qualityScore: 6 }),
      meta({ url: 'e', type: 'variant', qualityScore: 5 }),
    ];
    const out = selectAssets(metas, 'video');
    expect(out.hero?.url).toBe('a');
    expect(out.supporting.map((m) => m.url)).toEqual(['b', 'c', 'd']);
  });

  it('falls back to the best image when no hero type exists', () => {
    const metas = [
      meta({ url: 'a', type: 'detail', qualityScore: 4 }),
      meta({ url: 'b', type: 'detail', qualityScore: 8 }),
    ];
    expect(selectAssets(metas, 'poster').hero?.url).toBe('b');
  });

  it('returns null hero for an empty set', () => {
    expect(selectAssets([], 'poster').hero).toBeNull();
  });
});

describe('prompt-writer — normalizePromptPackage', () => {
  const fallback: PromptPackage = buildFallbackPromptPackage(BRIEF, PRODUCT, BRAND, 'poster');

  it('fallback is always valid and ends with the technical spec', () => {
    expect(fallback.mainPrompt).toContain('Navy Leather Bag');
    expect(fallback.mainPrompt).toMatch(/no watermarks, no text unless specified\.?$/);
    expect(fallback.referenceStrength).toBeGreaterThanOrEqual(0.3);
    expect(fallback.referenceStrength).toBeLessThanOrEqual(0.5);
    expect(fallback.motionPrompt).toBe('');
  });

  it('clamps reference_strength into 0.3-0.5', () => {
    expect(normalizePromptPackage({ reference_strength: 0.9 }, fallback, 'poster').referenceStrength).toBe(0.5);
    expect(normalizePromptPackage({ reference_strength: 0.1 }, fallback, 'poster').referenceStrength).toBe(0.3);
    expect(normalizePromptPackage({ reference_strength: 'x' }, fallback, 'poster').referenceStrength).toBe(0.4);
  });

  it('coerces an invalid style preset to the fallback', () => {
    expect(normalizePromptPackage({ style_preset: 'neon' }, fallback, 'poster').stylePreset).toBe('photorealistic');
    expect(normalizePromptPackage({ style_preset: 'editorial' }, fallback, 'poster').stylePreset).toBe('editorial');
  });

  it('drops motion for stills but keeps it for video', () => {
    expect(normalizePromptPackage({ motion_prompt: 'dolly in' }, fallback, 'poster').motionPrompt).toBe('');

    const videoFallback = buildFallbackPromptPackage(BRIEF, PRODUCT, BRAND, 'video');
    expect(normalizePromptPackage({ motion_prompt: 'slow dolly push' }, videoFallback, 'video').motionPrompt).toBe(
      'slow dolly push',
    );
  });

  it('uses the model main/negative prompt when present, else falls back', () => {
    const out = normalizePromptPackage({ main_prompt: 'A bag', negative_prompt: 'blurry' }, fallback, 'poster');
    expect(out.mainPrompt).toBe('A bag');
    expect(out.negativePrompt).toBe('blurry');
    expect(normalizePromptPackage({}, fallback, 'poster').mainPrompt).toBe(fallback.mainPrompt);
  });

  it('passes through for null/garbage input', () => {
    expect(normalizePromptPackage(null, fallback, 'poster').mainPrompt).toBe(fallback.mainPrompt);
    expect(normalizePromptPackage('nope', fallback, 'poster').negativePrompt).toBe(fallback.negativePrompt);
  });
});

describe('audio-direction — normalizeAudioConfig + fallback', () => {
  it('luxury brand → sparse piano, low bpm', () => {
    const cfg = fallbackAudioConfig({ tone: 'luxury elegant' } as unknown as BrandRow);
    expect(cfg.musicStyle).toMatch(/piano/i);
    expect(cfg.bpm).toBeLessThan(90);
  });

  it('energetic brand → uptempo electronic', () => {
    const cfg = fallbackAudioConfig({ tone: 'bold energetic sport' } as unknown as BrandRow);
    expect(cfg.musicStyle).toMatch(/electronic/i);
    expect(cfg.bpm).toBeGreaterThanOrEqual(120);
  });

  it('clamps bpm into 60-160', () => {
    const fb = fallbackAudioConfig(null);
    expect(normalizeAudioConfig({ bpm: 999 }, fb).bpm).toBe(160);
    expect(normalizeAudioConfig({ bpm: 10 }, fb).bpm).toBe(60);
    expect(normalizeAudioConfig({ bpm: 'x' }, fb).bpm).toBe(fb.bpm);
  });

  it('only keeps a voiceover script when voiceover is true', () => {
    const fb = fallbackAudioConfig(null);
    expect(normalizeAudioConfig({ voiceover: false, voiceover_script: 'hi' }, fb).voiceoverScript).toBeNull();
    expect(normalizeAudioConfig({ voiceover: true, voiceover_script: 'buy now' }, fb).voiceoverScript).toBe('buy now');
  });

  it('filters malformed sound-design moments', () => {
    const fb = fallbackAudioConfig(null);
    const out = normalizeAudioConfig(
      { sound_design_moments: [{ timecode: '00:01', event: 'tone' }, { event: 'no timecode' }, 'junk'] },
      fb,
    );
    expect(out.soundDesignMoments).toEqual([{ timecode: '00:01', event: 'tone' }]);
  });

  it('builds an instrumental music prompt from a config', () => {
    const prompt = musicPromptFromConfig(fallbackAudioConfig({ tone: 'warm natural' } as unknown as BrandRow));
    expect(prompt).toMatch(/instrumental/);
    expect(prompt).toMatch(/BPM/);
  });
});
