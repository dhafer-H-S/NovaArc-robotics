/**
 * Brand DNA extraction.
 *
 * Captures the store homepage with Cloudflare Browser Rendering, then asks a
 * vision model (Claude via OpenRouter) to read the brand's colours, tone,
 * typography, visual style, and target demographic. Falls back to lightweight
 * HTML/meta parsing when Browser Rendering or the vision model is unavailable.
 */
import puppeteer from '@cloudflare/puppeteer';
import type { MarketingEnv, BrandDna, LogoAnalysis } from './types';

const VISION_MODEL = 'anthropic/claude-opus-4.8';
const NAV_TIMEOUT_MS = 25_000;
const LOGO_FETCH_TIMEOUT_MS = 15_000;
const MAX_LOGO_BYTES = 3 * 1024 * 1024; // 3MB cap for the logo we embed for vision

const BRAND_DNA_PROMPT = `Analyze this online store homepage screenshot. Extract the brand identity.
Return ONLY minified JSON (no markdown) with exactly these keys:
{
  "primary_color": "#hex or null",
  "secondary_color": "#hex or null",
  "accent_color": "#hex or null",
  "background_color": "#hex or null",
  "tone": "one of: luxury | minimal | playful | bold | warm | null",
  "typography_style": "short phrase e.g. 'clean sans-serif, modern' or null",
  "visual_style": "one of: clean | vibrant | dark | editorial | lifestyle | null",
  "target_demographic": "short phrase or null"
}`;

const LOGO_PROMPT = `This image is a brand's LOGO. Analyze it precisely.
Return ONLY minified JSON (no markdown) with exactly these keys:
{
  "logo_colors": ["#hex", ...] (1-4 dominant colours in the logo, most prominent first),
  "logo_type": "one of: wordmark | lettermark | symbol | combination | emblem",
  "logo_description": "one concise sentence: the symbol/icon, any wordmark text, and notable motifs",
  "has_transparency": true | false (true if the logo sits on a transparent or non-solid background),
  "primary_color": "#hex or null (the single most brand-defining colour)",
  "tone": "one of: luxury | minimal | playful | bold | warm | null",
  "typography_style": "short phrase describing the lettering, or null"
}`;

function emptyBrandDna(): BrandDna {
  return {
    primaryColor: null,
    secondaryColor: null,
    accentColor: null,
    backgroundColor: null,
    logoUrl: null,
    tone: null,
    typographyStyle: null,
    visualStyle: null,
    targetDemographic: null,
    logo: null,
    raw: {},
  };
}

interface HomepageCapture {
  screenshotBase64: string | null;
  logoUrl: string | null;
  themeColor: string | null;
  ogImage: string | null;
}

/** Resolve a possibly-relative/protocol-relative URL against the store base. */
function resolveUrl(src: string | null | undefined, baseUrl: string): string | null {
  if (!src || typeof src !== 'string') return null;
  const s = src.trim();
  if (!s || s.startsWith('data:')) return null;
  try {
    return new URL(s, baseUrl).toString();
  } catch {
    return null;
  }
}

/** Capture the homepage screenshot + a few brand hints from the DOM. */
async function captureHomepage(env: MarketingEnv, baseUrl: string): Promise<HomepageCapture> {
  const result: HomepageCapture = { screenshotBase64: null, logoUrl: null, themeColor: null, ogImage: null };
  let browser: Awaited<ReturnType<typeof puppeteer.launch>> | null = null;
  try {
    browser = await puppeteer.launch(env.BROWSER);
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 900 });
    await page.goto(baseUrl, { waitUntil: 'networkidle0', timeout: NAV_TIMEOUT_MS });

    const hints = await page.evaluate(() => {
      const doc: any = (globalThis as any).document;
      const getMeta = (sel: string) => (doc?.querySelector(sel) as any)?.content ?? null;

      // Prefer the largest, most logo-like image in the site header. Shopify
      // themes vary widely, so try a prioritized list of selectors and also
      // consider the rendered size to avoid picking a tiny payment icon.
      const candidateSelectors = [
        'header .logo img',
        'header [class*="logo" i] img',
        'a[href="/"] img',
        '.site-header__logo-image',
        '.header__heading-logo',
        'img[alt*="logo" i]',
        'header img',
        '[class*="logo" i] img',
      ];

      const seen = new Set<string>();
      let bestSrc: string | null = null;
      let bestArea = 0;
      for (const sel of candidateSelectors) {
        const nodes: any[] = Array.from(doc?.querySelectorAll(sel) ?? []);
        for (const el of nodes) {
          const node: any = el;
          const src: string = node?.currentSrc || node?.src || '';
          if (!src || seen.has(src)) continue;
          seen.add(src);
          const w = node?.naturalWidth || node?.width || node?.clientWidth || 0;
          const h = node?.naturalHeight || node?.height || node?.clientHeight || 0;
          const area = (w || 1) * (h || 1);
          // skip obviously tiny icons (e.g. < 16px on a side) unless nothing else
          if (!bestSrc || area > bestArea) {
            bestSrc = src;
            bestArea = area;
          }
        }
        if (bestSrc && bestArea > 1600) break; // good enough (>40x40)
      }

      // svg logos: capture the <img src> only (inline <svg> can't be fetched)
      const linkLogo =
        (doc?.querySelector('link[rel="apple-touch-icon"]') as any)?.href ??
        (doc?.querySelector('link[rel*="icon"]') as any)?.href ??
        null;

      return {
        themeColor: getMeta('meta[name="theme-color"]'),
        ogImage: getMeta('meta[property="og:image"]'),
        logo: bestSrc ?? linkLogo ?? null,
      };
    });
    result.themeColor = hints.themeColor;
    result.ogImage = resolveUrl(hints.ogImage, baseUrl);
    result.logoUrl = resolveUrl(hints.logo, baseUrl);

    const shot = (await page.screenshot({ type: 'jpeg', quality: 70 })) as unknown as Uint8Array;
    result.screenshotBase64 = bytesToBase64(shot);
  } catch (err) {
    console.warn('[brand-dna] homepage capture failed (non-fatal):', err);
  } finally {
    if (browser) await browser.close().catch(() => undefined);
  }
  return result;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

/** Ask the vision model to read the brand identity from the screenshot. */
async function analyzeWithVision(
  env: MarketingEnv,
  screenshotBase64: string,
): Promise<Partial<BrandDna> & { raw: Record<string, unknown> }> {
  if (!env.OPENROUTER_API_KEY) return { raw: {} };

  const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.OPENROUTER_API_KEY}`,
      'Content-Type': 'application/json',
      'HTTP-Referer': env.OPENROUTER_HTTP_REFERER ?? 'https://novaarc.dev',
      'X-Title': env.OPENROUTER_APP_TITLE ?? 'NovaArc Marketing',
    },
    body: JSON.stringify({
      model: VISION_MODEL,
      temperature: 0.1,
      max_tokens: 500,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: BRAND_DNA_PROMPT },
            { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${screenshotBase64}` } },
          ],
        },
      ],
    }),
  });

  if (!res.ok) {
    console.warn('[brand-dna] vision request failed:', res.status);
    return { raw: {} };
  }

  const payload = (await res.json()) as any;
  const text: string = payload?.choices?.[0]?.message?.content ?? '';
  const parsed = parseJsonLoose(text);
  if (!parsed) return { raw: {} };

  return {
    primaryColor: normHex(parsed.primary_color),
    secondaryColor: normHex(parsed.secondary_color),
    accentColor: normHex(parsed.accent_color),
    backgroundColor: normHex(parsed.background_color),
    tone: nullableStr(parsed.tone),
    typographyStyle: nullableStr(parsed.typography_style),
    visualStyle: nullableStr(parsed.visual_style),
    targetDemographic: nullableStr(parsed.target_demographic),
    raw: parsed,
  };
}

function parseJsonLoose(text: string): Record<string, any> | null {
  if (!text) return null;
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) return null;
  try {
    return JSON.parse(match[0]);
  } catch {
    return null;
  }
}

function normHex(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const v = value.trim();
  return /^#[0-9a-fA-F]{3,8}$/.test(v) ? v : null;
}

function nullableStr(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const v = value.trim();
  return v && v.toLowerCase() !== 'null' ? v.slice(0, 200) : null;
}

function extFromContentType(ct: string): string {
  const t = ct.toLowerCase();
  if (t.includes('svg')) return 'svg';
  if (t.includes('png')) return 'png';
  if (t.includes('webp')) return 'webp';
  if (t.includes('gif')) return 'gif';
  if (t.includes('jpeg') || t.includes('jpg')) return 'jpg';
  return 'png';
}

interface FetchedLogo {
  bytes: ArrayBuffer;
  contentType: string;
}

/** Download the logo bytes (size + type guarded). Best-effort. */
async function fetchLogo(url: string): Promise<FetchedLogo | null> {
  const ctrl = new AbortController();
  const to = setTimeout(() => ctrl.abort(), LOGO_FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      headers: { Accept: 'image/*', 'User-Agent': 'NovaArcMarketingBot/1.0 (+https://novaarc.dev)' },
      signal: ctrl.signal,
    });
    if (!res.ok) return null;
    const contentType = (res.headers.get('content-type') ?? 'image/png').split(';')[0].trim();
    if (!contentType.startsWith('image/')) return null;
    const bytes = await res.arrayBuffer();
    if (!bytes.byteLength || bytes.byteLength > MAX_LOGO_BYTES) return null;
    return { bytes, contentType };
  } catch {
    return null;
  } finally {
    clearTimeout(to);
  }
}

/** Persist the logo to R2 at a stable per-project key. Returns the key or null. */
async function storeLogo(env: MarketingEnv, projectId: string, logo: FetchedLogo): Promise<string | null> {
  try {
    const key = `projects/${projectId}/brand/logo.${extFromContentType(logo.contentType)}`;
    await env.R2.put(key, logo.bytes, {
      httpMetadata: { contentType: logo.contentType },
      customMetadata: { projectId, kind: 'brand-logo' },
    });
    return key;
  } catch (err) {
    console.warn('[brand-dna] logo R2 store failed (non-fatal):', err);
    return null;
  }
}

function bufferToBase64(bytes: ArrayBuffer): string {
  const arr = new Uint8Array(bytes);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < arr.length; i += chunk) {
    binary += String.fromCharCode.apply(null, Array.from(arr.subarray(i, i + chunk)) as unknown as number[]);
  }
  return btoa(binary);
}

/** Vision pass dedicated to the logo image. SVG is sent as-is to the model. */
async function analyzeLogoWithVision(
  env: MarketingEnv,
  logo: FetchedLogo,
): Promise<{
  colors: string[];
  logoType: string | null;
  description: string | null;
  hasTransparency: boolean | null;
  primaryColor: string | null;
  tone: string | null;
  typographyStyle: string | null;
} | null> {
  if (!env.OPENROUTER_API_KEY) return null;

  // Vision models accept raster data URLs; SVG is sent as PNG-equivalent only if
  // the model supports it, so for SVG we still pass the data URL (Claude reads it).
  const dataUrl = `data:${logo.contentType};base64,${bufferToBase64(logo.bytes)}`;

  try {
    const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.OPENROUTER_API_KEY}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': env.OPENROUTER_HTTP_REFERER ?? 'https://novaarc.dev',
        'X-Title': env.OPENROUTER_APP_TITLE ?? 'NovaArc Marketing',
      },
      body: JSON.stringify({
        model: VISION_MODEL,
        temperature: 0.1,
        max_tokens: 400,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: LOGO_PROMPT },
              { type: 'image_url', image_url: { url: dataUrl } },
            ],
          },
        ],
      }),
    });
    if (!res.ok) {
      console.warn('[brand-dna] logo vision request failed:', res.status);
      return null;
    }
    const payload = (await res.json()) as any;
    const parsed = parseJsonLoose(payload?.choices?.[0]?.message?.content ?? '');
    if (!parsed) return null;

    const colors = Array.isArray(parsed.logo_colors)
      ? (parsed.logo_colors.map(normHex).filter(Boolean) as string[]).slice(0, 4)
      : [];

    return {
      colors,
      logoType: nullableStr(parsed.logo_type),
      description: nullableStr(parsed.logo_description),
      hasTransparency: typeof parsed.has_transparency === 'boolean' ? parsed.has_transparency : null,
      primaryColor: normHex(parsed.primary_color),
      tone: nullableStr(parsed.tone),
      typographyStyle: nullableStr(parsed.typography_style),
    };
  } catch (err) {
    console.warn('[brand-dna] logo vision analysis failed (non-fatal):', err);
    return null;
  }
}

/** Scrape, store, and analyze the brand logo. Best-effort; never throws. */
async function processLogo(
  env: MarketingEnv,
  projectId: string,
  logoUrl: string | null,
): Promise<{ analysis: LogoAnalysis | null; signals: Awaited<ReturnType<typeof analyzeLogoWithVision>> }> {
  if (!logoUrl) return { analysis: null, signals: null };

  const fetched = await fetchLogo(logoUrl);
  if (!fetched) return { analysis: null, signals: null };

  const [storageKey, signals] = await Promise.all([
    storeLogo(env, projectId, fetched),
    analyzeLogoWithVision(env, fetched),
  ]);

  const analysis: LogoAnalysis = {
    storageKey,
    colors: signals?.colors ?? [],
    logoType: signals?.logoType ?? null,
    description: signals?.description ?? null,
    hasTransparency: signals?.hasTransparency ?? null,
  };

  return { analysis, signals };
}

/**
 * Extract Brand DNA for a store homepage. Always resolves (best-effort);
 * returns whatever could be determined, with sensible nulls otherwise.
 *
 * Pipeline: capture homepage (screenshot + logo URL) → vision read of the page →
 * scrape + persist + vision-read the LOGO itself → merge logo signals into the DNA
 * (logo colours/tone/typography reinforce or fill gaps in the page analysis).
 */
export async function extractBrandDna(env: MarketingEnv, baseUrl: string, projectId: string): Promise<BrandDna> {
  const dna = emptyBrandDna();
  const capture = await captureHomepage(env, baseUrl);

  dna.logoUrl = capture.logoUrl ?? capture.ogImage;
  if (capture.themeColor) dna.primaryColor = normHex(capture.themeColor);

  if (capture.screenshotBase64) {
    try {
      const vision = await analyzeWithVision(env, capture.screenshotBase64);
      dna.primaryColor = vision.primaryColor ?? dna.primaryColor;
      dna.secondaryColor = vision.secondaryColor ?? dna.secondaryColor;
      dna.accentColor = vision.accentColor ?? dna.accentColor;
      dna.backgroundColor = vision.backgroundColor ?? dna.backgroundColor;
      dna.tone = vision.tone ?? dna.tone;
      dna.typographyStyle = vision.typographyStyle ?? dna.typographyStyle;
      dna.visualStyle = vision.visualStyle ?? dna.visualStyle;
      dna.targetDemographic = vision.targetDemographic ?? dna.targetDemographic;
      dna.raw = vision.raw ?? {};
    } catch (err) {
      console.warn('[brand-dna] vision analysis failed (non-fatal):', err);
    }
  }

  // Logo scrape + analysis. Logo-derived signals reinforce the brand DNA: the
  // logo's primary colour is the most authoritative brand colour, and its
  // colours fill any gaps the page analysis left.
  const { analysis, signals } = await processLogo(env, projectId, dna.logoUrl);
  if (analysis) {
    dna.logo = analysis;

    if (signals?.primaryColor) dna.primaryColor = signals.primaryColor;
    if (!dna.accentColor && analysis.colors[1]) dna.accentColor = analysis.colors[1];
    if (!dna.secondaryColor && analysis.colors[2]) dna.secondaryColor = analysis.colors[2];
    if (!dna.tone && signals?.tone) dna.tone = signals.tone;
    if (!dna.typographyStyle && signals?.typographyStyle) dna.typographyStyle = signals.typographyStyle;

    dna.raw = { ...(dna.raw ?? {}), logo: { ...analysis, ...(signals ?? {}) } };
  }

  return dna;
}
