import { describe, expect, it } from 'vitest';
import ts from 'typescript';
import {
  normalizeDurationRange,
  pickExactDurationSeconds,
  formatSizeToAspectRatio,
  formatSizeToPixels,
  normalizeLanguage,
  cdnDownscaleUrl,
  capLongEdge,
  VIDEO_OUTPUT_MAX_LONG_EDGE,
  isContentType,
  isFormatSize,
  isScopeKind,
  isSchedule,
  isMotionContentType,
  clampMotionDuration,
  motionAspectRatio,
  parseSelectedMedia,
  MOTION_DURATION_MIN,
  MOTION_DURATION_MAX,
  type StoreProductRow,
} from '~/lib/marketing/types';
import { buildTemplateBrief, buildImageAssetPlan } from '~/lib/marketing/creative';
import { buildMarketingVideoProject, buildMarketingPosterProject } from '~/lib/marketing/remotion-template';
import { deriveStoreTitle, normalizeStoreUrlInput } from '~/lib/marketing/service';

describe('marketing duration range', () => {
  it('applies defaults when unset', () => {
    expect(normalizeDurationRange(null, null)).toEqual({ min: 8, max: 20 });
  });

  it('orders an inverted range', () => {
    expect(normalizeDurationRange(20, 8)).toEqual({ min: 8, max: 20 });
  });

  it('clamps only to generous sanity bounds (no 15s cap)', () => {
    expect(normalizeDurationRange(0, 1000)).toEqual({ min: 2, max: 180 });
  });

  it('honors a long exact duration the user asks for', () => {
    expect(normalizeDurationRange(45, 45)).toEqual({ min: 45, max: 45 });
    expect(normalizeDurationRange(90, 120)).toEqual({ min: 90, max: 120 });
  });
});

describe('marketing exact duration target', () => {
  it('targets the full requested length, not a 15s ceiling', () => {
    expect(pickExactDurationSeconds(8, 45)).toBe(45);
    expect(pickExactDurationSeconds(60, 60)).toBe(60);
    expect(pickExactDurationSeconds(30, 30)).toBe(30);
  });
});

describe('marketing remotion project', () => {
  it('bakes durationInFrames to the exact requested seconds × fps', () => {
    const project = buildMarketingVideoProject({
      images: ['https://cdn.example.com/a.jpg', 'https://cdn.example.com/b.jpg'],
      headline: 'Blue Running Shoes',
      subhead: 'Built for daily training',
      cta: 'Shop now',
      colors: { primary: '#123456', secondary: null, accent: '#A855F7', background: '#000000', text: null },
      width: 1080,
      height: 1920,
      durationSeconds: 45,
    });

    expect(project.fps).toBe(24);
    expect(project.durationInFrames).toBe(45 * 24);
    expect(project.compositionId).toBe('Main');
    expect(project.entry).toBe('src/remotion/index.ts');
    expect(project.files['src/remotion/Root.tsx']).toContain('durationInFrames={1080}');
    expect(Object.keys(project.files)).toContain('package.json');
  });

  it('drops non-http image URLs to keep the render safe', () => {
    const project = buildMarketingVideoProject({
      images: ['javascript:alert(1)', 'https://cdn.example.com/ok.jpg'],
      headline: 'X',
      subhead: '',
      cta: '',
      colors: { primary: null, secondary: null, accent: null, background: null, text: null },
      width: 1080,
      height: 1080,
      durationSeconds: 10,
    });
    const main = project.files['src/remotion/MarketingVideo.tsx'];
    expect(main).toContain('https://cdn.example.com/ok.jpg');
    expect(main).not.toContain('javascript:alert(1)');
  });

  it('embeds crop-safe scenes and renders crop-aware motion components', () => {
    const project = buildMarketingVideoProject({
      scenes: [
        { src: 'https://cdn.example.com/art.jpg', cropSafe: false },
        { src: 'https://cdn.example.com/photo.jpg', cropSafe: true },
      ],
      headline: 'Wall Art',
      subhead: '',
      cta: 'Shop',
      colors: { primary: '#1e2d45', secondary: null, accent: '#e63946', background: '#0b0b10', text: null },
      width: 1080,
      height: 1080,
      durationSeconds: 12,
    });
    const main = project.files['src/remotion/MarketingVideo.tsx'];

    // both scenes carried through with their crop-safety
    expect(main).toContain('"src":"https://cdn.example.com/art.jpg","cropSafe":false');
    expect(main).toContain('"src":"https://cdn.example.com/photo.jpg","cropSafe":true');

    // crop-aware motion: contain scene for art, ken burns for photos
    expect(main).toContain('ContainScene');
    expect(main).toContain('KenBurnsScene');

    // the contain scene must use object-fit contain (whole image, never cropped)
    expect(main).toContain("objectFit: 'contain'");
  });

  it('treats legacy plain images as crop-unsafe (shown whole)', () => {
    const project = buildMarketingVideoProject({
      images: ['https://cdn.example.com/legacy.jpg'],
      headline: 'X',
      subhead: '',
      cta: '',
      colors: { primary: null, secondary: null, accent: null, background: null, text: null },
      width: 1080,
      height: 1080,
      durationSeconds: 8,
    });
    const main = project.files['src/remotion/MarketingVideo.tsx'];
    expect(main).toContain('"src":"https://cdn.example.com/legacy.jpg","cropSafe":false');
  });

  it('generates TSX that parses without syntax errors (even with tricky copy)', () => {
    const project = buildMarketingVideoProject({
      images: ['https://cdn.example.com/a.jpg'],
      headline: 'Summer\'s "Best" Deal & More <50% off>',
      subhead: 'Backtick ` and ${not_interpolated} stay literal',
      cta: 'Shop »',
      colors: { primary: '#fff', secondary: '#000', accent: '#A855F7', background: '#0b0b10', text: null },
      width: 1080,
      height: 1920,
      durationSeconds: 30,
    });

    for (const [path, content] of Object.entries(project.files)) {
      if (!path.endsWith('.ts') && !path.endsWith('.tsx')) {
        continue;
      }

      const out = ts.transpileModule(content, {
        reportDiagnostics: true,
        compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
      });
      const syntaxErrors = (out.diagnostics ?? []).filter((d) => d.category === ts.DiagnosticCategory.Error);
      expect(syntaxErrors, `${path} should have no syntax errors`).toHaveLength(0);
    }
  });
});

describe('marketing poster composite (exact product)', () => {
  it('embeds the REAL product image with object-fit contain (never cropped) as a 1-frame still', () => {
    const project = buildMarketingPosterProject({
      imageUrl: 'https://cdn.example.com/product.jpg',
      headline: 'Wall Art',
      subhead: 'Premium print',
      cta: 'Shop now',
      colors: { primary: '#1e2d45', secondary: null, accent: '#e63946', background: '#0b0b10', text: null },
      width: 1080,
      height: 1080,
    });
    const poster = project.files['src/remotion/MarketingPoster.tsx'];

    expect(project.durationInFrames).toBe(1);
    expect(poster).toContain('https://cdn.example.com/product.jpg');
    expect(poster).toContain("objectFit: 'contain'");

    // headline + CTA composited in
    expect(poster).toContain('Wall Art');
    expect(poster).toContain('Shop now');
  });

  it('drops a non-http product image url safely', () => {
    const project = buildMarketingPosterProject({
      imageUrl: 'javascript:alert(1)',
      headline: 'X',
      subhead: '',
      cta: '',
      colors: { primary: null, secondary: null, accent: null, background: null, text: null },
      width: 1080,
      height: 1350,
    });
    const poster = project.files['src/remotion/MarketingPoster.tsx'];
    expect(poster).not.toContain('javascript:alert(1)');
    expect(poster).toContain('"imageUrl":""');
  });

  it('generates poster TSX that parses with tricky copy', () => {
    const project = buildMarketingPosterProject({
      imageUrl: 'https://cdn.example.com/p.png',
      headline: 'Été « Soldes » & </more>',
      subhead: 'Backtick ` and ${x} literal',
      cta: 'Acheter »',
      colors: { primary: '#fff', secondary: '#000', accent: '#A855F7', background: '#0b0b10', text: null },
      width: 1240,
      height: 1754,
    });

    for (const [path, content] of Object.entries(project.files)) {
      if (!path.endsWith('.ts') && !path.endsWith('.tsx')) {
        continue;
      }

      const out = ts.transpileModule(content, {
        reportDiagnostics: true,
        compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
      });
      const syntaxErrors = (out.diagnostics ?? []).filter((d) => d.category === ts.DiagnosticCategory.Error);
      expect(syntaxErrors, `${path} should have no syntax errors`).toHaveLength(0);
    }
  });
});

describe('marketing format size mapping', () => {
  it('maps aspect ratios to supported model values', () => {
    expect(formatSizeToAspectRatio('1:1')).toBe('1:1');
    expect(formatSizeToAspectRatio('9:16')).toBe('9:16');
    expect(formatSizeToAspectRatio('16:9')).toBe('16:9');
    expect(formatSizeToAspectRatio('4:5')).toBe('9:16');
    expect(formatSizeToAspectRatio('a4')).toBe('3:2');
  });

  it('maps to exact output pixels', () => {
    expect(formatSizeToPixels('9:16')).toEqual({ width: 1080, height: 1920 });
    expect(formatSizeToPixels('a4')).toEqual({ width: 1240, height: 1754 });
  });
});

describe('marketing cdn downscale (render cost control)', () => {
  it('adds a width param to Shopify CDN images', () => {
    const out = cdnDownscaleUrl('https://cdn.shopify.com/s/files/1/0961/1683/4642/files/art.jpg?v=1771639203', 1280);
    const u = new URL(out);
    expect(u.searchParams.get('width')).toBe('1280');

    // preserves the existing version query
    expect(u.searchParams.get('v')).toBe('1771639203');
  });

  it('downscales shop-domain /cdn/shop/ images', () => {
    const out = cdnDownscaleUrl('https://store.example.com/cdn/shop/files/art.jpg', 1080);
    expect(new URL(out).searchParams.get('width')).toBe('1080');
  });

  it('overrides an existing width and drops height', () => {
    const out = cdnDownscaleUrl('https://cdn.shopify.com/s/files/art.jpg?width=4000&height=4000', 1280);
    const u = new URL(out);
    expect(u.searchParams.get('width')).toBe('1280');
    expect(u.searchParams.get('height')).toBeNull();
  });

  it('rounds and floors the width', () => {
    expect(new URL(cdnDownscaleUrl('https://cdn.shopify.com/s/files/a.jpg', 1279.6)).searchParams.get('width')).toBe(
      '1280',
    );
    expect(new URL(cdnDownscaleUrl('https://cdn.shopify.com/s/files/a.jpg', 10)).searchParams.get('width')).toBe('64');
  });

  it('leaves non-Shopify hosts unchanged', () => {
    const url = 'https://images.unsplash.com/photo-123.jpg?q=80';
    expect(cdnDownscaleUrl(url, 1280)).toBe(url);
  });

  it('returns the input unchanged when it is not a valid URL', () => {
    expect(cdnDownscaleUrl('not a url', 1280)).toBe('not a url');
  });
});

describe('marketing video output cap (long render budget)', () => {
  it('scales a 9:16 1080x1920 down to a 1280 long-edge, keeping aspect', () => {
    expect(capLongEdge(1080, 1920, VIDEO_OUTPUT_MAX_LONG_EDGE)).toEqual({ width: 720, height: 1280 });
  });

  it('scales 16:9 1920x1080 down to 1280x720', () => {
    expect(capLongEdge(1920, 1080, VIDEO_OUTPUT_MAX_LONG_EDGE)).toEqual({ width: 1280, height: 720 });
  });

  it('leaves already-small dimensions unchanged (square 1080)', () => {
    expect(capLongEdge(1080, 1080, VIDEO_OUTPUT_MAX_LONG_EDGE)).toEqual({ width: 1080, height: 1080 });
  });

  it('keeps both sides even (h264 requirement) for odd aspect ratios', () => {
    const out = capLongEdge(1240, 1754, VIDEO_OUTPUT_MAX_LONG_EDGE);
    expect(out.width % 2).toBe(0);
    expect(out.height % 2).toBe(0);
    expect(Math.max(out.width, out.height)).toBeLessThanOrEqual(VIDEO_OUTPUT_MAX_LONG_EDGE);
  });

  it('roughly halves the pixel count for a 9:16 video', () => {
    const capped = capLongEdge(1080, 1920, VIDEO_OUTPUT_MAX_LONG_EDGE);
    const fullPixels = 1080 * 1920;
    const cappedPixels = capped.width * capped.height;
    expect(cappedPixels / fullPixels).toBeLessThan(0.5);
  });
});

describe('marketing enum guards', () => {
  it('validates campaign option values', () => {
    expect(isContentType('poster')).toBe(true);
    expect(isContentType('hologram')).toBe(false);
    expect(isFormatSize('9:16')).toBe(true);
    expect(isFormatSize('3:1')).toBe(false);
    expect(isScopeKind('category')).toBe(true);
    expect(isSchedule('weekly')).toBe(true);
    expect(isSchedule('hourly')).toBe(false);
  });

  it('recognizes the animated_post content type', () => {
    expect(isContentType('animated_post')).toBe(true);
  });
});

describe('interactive motion helpers', () => {
  it('classifies motion vs still content types', () => {
    expect(isMotionContentType('video')).toBe(true);
    expect(isMotionContentType('animated_post')).toBe(true);
    expect(isMotionContentType('story')).toBe(true);
    expect(isMotionContentType('poster')).toBe(false);
  });

  it('clamps motion duration to the model range', () => {
    expect(clampMotionDuration(1)).toBe(MOTION_DURATION_MIN);
    expect(clampMotionDuration(999)).toBe(MOTION_DURATION_MAX);
    expect(clampMotionDuration(7)).toBe(7);
    expect(clampMotionDuration(null)).toBeGreaterThanOrEqual(MOTION_DURATION_MIN);
    expect(clampMotionDuration(null)).toBeLessThanOrEqual(MOTION_DURATION_MAX);
  });

  it('maps format sizes to model aspect ratios', () => {
    expect(motionAspectRatio('1:1')).toBe('1:1');
    expect(motionAspectRatio('9:16')).toBe('9:16');
    expect(motionAspectRatio('16:9')).toBe('16:9');
    expect(motionAspectRatio('4:5')).toBe('9:16');
    expect(motionAspectRatio('a4')).toBe('16:9');
  });

  it('parses and validates selected media', () => {
    const json = JSON.stringify([
      { url: 'https://cdn.example.com/a.jpg', role: 'first_frame' },
      { url: 'https://cdn.example.com/b.jpg', role: 'reference' },
      { url: 'ftp://bad/c.jpg', role: 'reference' },
      { url: 'https://cdn.example.com/d.jpg', role: 'nonsense' },
    ]);
    const parsed = parseSelectedMedia(json);
    expect(parsed).toHaveLength(2);
    expect(parsed[0]).toEqual({ url: 'https://cdn.example.com/a.jpg', role: 'first_frame' });
    expect(parsed[1].role).toBe('reference');
  });

  it('returns an empty list for null/invalid input', () => {
    expect(parseSelectedMedia(null)).toEqual([]);
    expect(parseSelectedMedia('not json')).toEqual([]);
    expect(parseSelectedMedia('{}')).toEqual([]);
  });
});

describe('marketing store url helpers', () => {
  it('derives a title from a store url', () => {
    expect(deriveStoreTitle('https://www.coolstore.myshopify.com')).toBe('Coolstore');
  });

  it('normalizes a bare domain to https', () => {
    expect(normalizeStoreUrlInput('coolstore.myshopify.com')).toBe('https://coolstore.myshopify.com');
  });

  it('rejects an empty url', () => {
    expect(() => normalizeStoreUrlInput('')).toThrow();
  });
});

describe('marketing creative brief', () => {
  const product = {
    id: 'sp_1',
    title: 'Blue Running Shoes',
    description: 'Lightweight running shoes with superior grip. Built for daily training.',
    product_type: 'Shoes',
  } as StoreProductRow;

  it('builds a usable template brief for a poster', () => {
    const brief = buildTemplateBrief(product, null, 'poster');

    expect(brief.headline).toBe('Blue Running Shoes');
    expect(brief.cta).toBe('Shop now');
    expect(brief.keyMessage.startsWith('Lightweight running shoes with superior grip.')).toBe(true);
    expect(brief.visualDescription).toContain('Blue Running Shoes');
  });

  it('uses a French CTA for a French template brief', () => {
    const brief = buildTemplateBrief(product, null, 'poster', 'French');

    expect(brief.cta).toBe('Achetez maintenant');
  });

  it('matches a dialect to its base-language fallback CTA', () => {
    const brief = buildTemplateBrief(product, null, 'video', 'Tunisian Arabic');

    expect(brief.cta).toBe('اكتشف المجموعة');
  });
});

describe('marketing language', () => {
  const product = {
    id: 'sp_1',
    title: 'Tableau Pop Art',
    description: 'Tableau décoratif premium.',
    product_type: 'Illustration',
  } as StoreProductRow;

  it('defaults blank language to English', () => {
    expect(normalizeLanguage('')).toBe('English');
    expect(normalizeLanguage(null)).toBe('English');
    expect(normalizeLanguage('  ')).toBe('English');
  });

  it('preserves a free-form dialect', () => {
    expect(normalizeLanguage('Tunisian Arabic')).toBe('Tunisian Arabic');
  });

  it('instructs the image model to reproduce non-English on-image text exactly', () => {
    const brief = {
      headline: 'Achetez maintenant',
      subhead: 'Art mural premium',
      cta: 'Voir la collection',
      keyMessage: 'Tableaux décoratifs haut de gamme',
      visualDescription: 'A bold pop-art portrait',
    };
    const plan = buildImageAssetPlan(brief, product, null, '1:1', 'poster', 'French');

    expect(plan.description).toContain('Achetez maintenant');
    expect(plan.description.toLowerCase()).toContain('french');
    expect(plan.description).toMatch(/do not translate/i);
  });

  it('omits the language directive for English', () => {
    const brief = {
      headline: 'Shop now',
      subhead: 'Premium wall art',
      cta: 'Shop',
      keyMessage: 'High-end decorative art',
      visualDescription: 'A bold pop-art portrait',
    };
    const plan = buildImageAssetPlan(brief, product, null, '1:1', 'poster', 'English');

    expect(plan.description).not.toMatch(/do not translate/i);
  });
});
