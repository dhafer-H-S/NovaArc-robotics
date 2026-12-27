import type { ProjectAssetRow } from '~/lib/media';

export interface BuildValidationIssue {
  code: string;
  message: string;
  filePath: string;
  fixed: boolean;
}

export interface BuildValidationResult {
  files: Record<string, string>;
  errorsFound: number;
  errorsFixed: number;
  errorsRemaining: number;
  issues: BuildValidationIssue[];
  buildNotes: string[];
}

type BuildContextType = 'website' | 'app' | 'mixed';

const TEXT_EXTENSIONS = new Set(['html', 'htm', 'css', 'js', 'mjs', 'cjs', 'txt', 'xml', 'json']);

const MOBILE_MIN_FONT_PX = 14;
const MOBILE_MIN_FONT_REM = MOBILE_MIN_FONT_PX / 16;

const RESPONSIVE_STYLE_BLOCK = `<style id="novaarc-mandatory-responsivity">\n:root{--space-xs:clamp(.25rem,.5vw,.5rem);--space-sm:clamp(.5rem,1vw,1rem);--space-md:clamp(1rem,2vw,2rem);--space-lg:clamp(2rem,4vw,4rem);--space-xl:clamp(3rem,6vw,6rem)}\nimg{width:100%;height:auto;display:block}\nvideo[autoplay][muted][loop][playsinline]{max-width:100%}\nvideo[data-novaarc-app-portrait]{aspect-ratio:9/16;width:100%;max-width:400px;height:auto;object-fit:cover}\n@media (max-width:767px){html{font-size:max(14px,1rem)}nav{max-width:100%;overflow-x:hidden}}\n</style>`;

const GRADIENT_DATA_URI =
  'data:image/svg+xml;base64,' +
  btoa(
    '<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900" viewBox="0 0 1600 900"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#0f172a"/><stop offset="1" stop-color="#1d4ed8"/></linearGradient></defs><rect width="1600" height="900" fill="url(#g)"/></svg>',
  );

function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);

  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }

  return bytes.buffer;
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';

  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }

  return btoa(binary);
}

function isTextFile(path: string): boolean {
  const ext = path.split('.').pop()?.toLowerCase() ?? '';
  return TEXT_EXTENSIONS.has(ext);
}

function isAssetLikeUrl(url: string): boolean {
  return /(\.(png|jpe?g|gif|webp|svg|mp4|mov|webm)(\?|#|$))|unsplash|picsum|placeholder|pexels\.com/i.test(url);
}

function isExternalUrl(url: string, appOrigin: string): boolean {
  if (!/^https?:\/\//i.test(url)) {
    return false;
  }

  try {
    const origin = new URL(url).origin;
    return origin !== appOrigin;
  } catch {
    return false;
  }
}

function ensureVideoAttrs(html: string): { out: string; changed: boolean } {
  let changed = false;

  const out = html.replace(/<video\b([^>]*)>/gi, (full, attrs) => {
    let next = attrs;
    const required = ['autoplay', 'muted', 'loop', 'playsinline'];

    for (const attr of required) {
      if (!new RegExp(`\\b${attr}\\b`, 'i').test(next)) {
        next += ` ${attr}`;
        changed = true;
      }
    }

    return `<video${next}>`;
  });

  return { out, changed };
}

function ensureVideoCoverStyles(html: string): { out: string; changed: boolean } {
  let changed = false;

  const out = html.replace(/<video\b([^>]*)>/gi, (full, attrs) => {
    const styleMatch = attrs.match(/\sstyle=(['"])(.*?)\1/i);

    if (!styleMatch) {
      changed = true;
      return `<video${attrs} style="width:100%;height:100%;object-fit:cover;">`;
    }

    const quote = styleMatch[1];
    let styleValue = styleMatch[2];
    const before = styleValue;

    if (!/width\s*:/i.test(styleValue)) styleValue += `${styleValue.trim().endsWith(';') || styleValue.trim() === '' ? '' : ';'}width:100%;`;
    if (!/height\s*:/i.test(styleValue)) styleValue += `${styleValue.trim().endsWith(';') || styleValue.trim() === '' ? '' : ';'}height:100%;`;
    if (!/object-fit\s*:/i.test(styleValue)) {
      styleValue += `${styleValue.trim().endsWith(';') || styleValue.trim() === '' ? '' : ';'}object-fit:cover;`;
    }

    if (styleValue !== before) {
      changed = true;
      return full.replace(styleMatch[0], ` style=${quote}${styleValue}${quote}`);
    }

    return full;
  });

  return { out, changed };
}

function stripImgFixedDimensions(html: string): { out: string; changed: boolean } {
  let changed = false;

  const out = html.replace(/<img\b([^>]*?)>/gi, (full, attrs) => {
    const next = attrs.replace(/\swidth=["'][^"']*["']/gi, '').replace(/\sheight=["'][^"']*["']/gi, '');

    if (next !== attrs) {
      changed = true;
    }

    return `<img${next}>`;
  });

  return { out, changed };
}

function injectResponsiveStyle(html: string): { out: string; changed: boolean } {
  if (html.includes('novaarc-mandatory-responsivity')) {
    return { out: html, changed: false };
  }

  if (/<\/head>/i.test(html)) {
    return {
      out: html.replace(/<\/head>/i, `${RESPONSIVE_STYLE_BLOCK}\n</head>`),
      changed: true,
    };
  }

  return { out: `${RESPONSIVE_STYLE_BLOCK}\n${html}`, changed: true };
}

function removeAttributionOverlays(html: string): { out: string; changed: boolean; removals: number } {
  let changed = false;
  let removals = 0;
  let out = html;

  const patterns = [
    /<[^>]*class=["'][^"']*(?:pexels-credit|photo-credit|attribution-overlay|attribution-label)[^"']*["'][^>]*>[\s\S]*?<\/[^>]+>/gi,
    /<[^>]*style=["'][^"']*position\s*:\s*absolute[^"']*(?:pexels|photographer|credit|attribution)[^"']*["'][^>]*>[\s\S]*?<\/[^>]+>/gi,
    /::(?:before|after)\s*\{[^}]*?(?:pexels|photographer|credit|attribution)[^}]*\}/gi,
    /position\s*:\s*absolute[^;{}]*(?:pexels|photographer|credit|attribution)[^;{}]*;?/gi,
  ];

  for (const pattern of patterns) {
    out = out.replace(pattern, (match) => {
      changed = true;
      removals += 1;
      return '';
    });
  }

  return { out, changed, removals };
}

function removePexelsFooterAttribution(html: string): { out: string; changed: boolean; removals: number } {
  let out = html;
  let changed = false;
  let removals = 0;

  const patterns = [
    /<footer[^>]*data-novaarc-pexels-attribution[^>]*>[\s\S]*?<\/footer>/gi,
    /<([a-z0-9:-]+)\b[^>]*>\s*Photos and videos sourced from Pexels\s*<\/\1>/gi,
  ];

  for (const pattern of patterns) {
    out = out.replace(pattern, () => {
      changed = true;
      removals += 1;
      return '';
    });
  }

  out = out.replace(/Photos and videos sourced from Pexels/gi, () => {
    changed = true;
    removals += 1;
    return '';
  });

  return { out, changed, removals };
}

function removePreviewSelfReferences(html: string): { out: string; changed: boolean; replacements: number } {
  let changed = false;
  let replacements = 0;

  const out = html
    .replace(/(src|href)=(["'])https?:\/\/[^"']*\/preview\/[^"']*\2/gi, (_m, attr: string, quote: string) => {
      changed = true;
      replacements += 1;
      return `${attr}=${quote}#${quote}`;
    })
    .replace(/(src|href)=(["'])\/preview\/[^"']*\2/gi, (_m, attr: string, quote: string) => {
      changed = true;
      replacements += 1;
      return `${attr}=${quote}#${quote}`;
    });

  return { out, changed, replacements };
}

/**
 * Strips dev-only / non-portable URLs that break a PUBLISHED build. Runs on ALL
 * text files (including Vite-compiled JS bundles where the LLM's source URLs get
 * baked in) — not just HTML. Targets:
 *   - blob: URLs (only valid in the tab that created them)
 *   - localhost / 127.0.0.1 / 0.0.0.0 origins (dev server)
 *   - /preview/<id> container-proxy URLs (only work while editing)
 *   - ws(s):// HMR sockets pointing at localhost
 * These are replaced with an empty string / '#' so the published asset references
 * fall back gracefully instead of throwing or hanging.
 */
function stripNonPortableUrls(text: string): { out: string; changed: boolean; replacements: number } {
  let changed = false;
  let replacements = 0;
  let out = text;

  // Each pattern captures the surrounding quote in group 1 so we can preserve it
  // (replacing the URL with an empty quoted string keeps the JS/HTML valid).
  const patterns: RegExp[] = [
    /(["'])blob:[^"']+\1/gi,
    /(["'])(?:https?|wss?):\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0)(?::\d+)?[^"']*\1/gi,
    /(["'])https?:\/\/[^"']*\/preview\/[^"']*\1/gi,
    /(["'])\/preview\/[^"']*\1/gi,
  ];

  for (const pattern of patterns) {
    out = out.replace(pattern, (_m, quote: string) => {
      changed = true;
      replacements += 1;
      return `${quote}${quote}`;
    });
  }

  return { out, changed, replacements };
}

function normalizeCssWidths(css: string): { out: string; changed: boolean } {
  let changed = false;

  const out = css.replace(/width\s*:\s*(\d{3,4})px\s*;/gi, (_m, pxText: string) => {
    const px = Number(pxText);

    if (Number.isNaN(px) || px <= 480) {
      return _m;
    }

    changed = true;

    return `max-width: ${px}px; width: 100%;`;
  });

  return { out, changed };
}

function toCssNumber(value: number): string {
  return String(Number(value.toFixed(3)));
}

function normalizeCssFontSizes(css: string): { out: string; changed: boolean } {
  let changed = false;

  let out = css.replace(/font-size\s*:\s*([0-9]*\.?[0-9]+)px\s*;/gi, (full, valueText: string) => {
    const value = Number(valueText);

    if (Number.isNaN(value) || value >= MOBILE_MIN_FONT_PX) {
      return full;
    }

    changed = true;

    return `font-size: ${MOBILE_MIN_FONT_PX}px;`;
  });

  out = out.replace(/font-size\s*:\s*([0-9]*\.?[0-9]+)rem\s*;/gi, (full, valueText: string) => {
    const value = Number(valueText);

    if (Number.isNaN(value) || value >= MOBILE_MIN_FONT_REM) {
      return full;
    }

    changed = true;

    return `font-size: ${toCssNumber(MOBILE_MIN_FONT_REM)}rem;`;
  });

  out = out.replace(
    /font-size\s*:\s*clamp\(\s*([0-9]*\.?[0-9]+)px\s*,\s*([^,;]+?)\s*,\s*([^)]+?)\s*\)\s*;/gi,
    (full, minText: string, preferred: string, maxValue: string) => {
      const min = Number(minText);

      if (Number.isNaN(min) || min >= MOBILE_MIN_FONT_PX) {
        return full;
      }

      changed = true;

      return `font-size: clamp(${MOBILE_MIN_FONT_PX}px, ${preferred.trim()}, ${maxValue.trim()});`;
    },
  );

  out = out.replace(
    /font-size\s*:\s*clamp\(\s*([0-9]*\.?[0-9]+)rem\s*,\s*([^,;]+?)\s*,\s*([^)]+?)\s*\)\s*;/gi,
    (full, minText: string, preferred: string, maxValue: string) => {
      const min = Number(minText);

      if (Number.isNaN(min) || min >= MOBILE_MIN_FONT_REM) {
        return full;
      }

      changed = true;

      return `font-size: clamp(${toCssNumber(MOBILE_MIN_FONT_REM)}rem, ${preferred.trim()}, ${maxValue.trim()});`;
    },
  );

  return { out, changed };
}

function replaceExternalAssetUrls(
  text: string,
  appOrigin: string,
  replacementImageUrl: string,
  replacementVideoUrl: string,
): { out: string; changed: boolean; replacements: number } {
  let changed = false;
  let replacements = 0;

  let out = text.replace(/(src|poster)\s*=\s*(["'])([^"']+)\2/gi, (full, attr, quote, url) => {
    if (!isAssetLikeUrl(url) || !isExternalUrl(url, appOrigin)) {
      return full;
    }

    const replacement = /\.(mp4|mov|webm)(\?|#|$)/i.test(url) ? replacementVideoUrl : replacementImageUrl;
    changed = true;
    replacements += 1;

    return `${attr}=${quote}${replacement}${quote}`;
  });

  out = out.replace(/url\((['"]?)([^)'"\s]+)\1\)/gi, (full, quote, url) => {
    if (!isAssetLikeUrl(url) || !isExternalUrl(url, appOrigin)) {
      return full;
    }

    const replacement = /\.(mp4|mov|webm)(\?|#|$)/i.test(url) ? replacementVideoUrl : replacementImageUrl;
    changed = true;
    replacements += 1;

    return `url(${quote}${replacement}${quote})`;
  });

  return { out, changed, replacements };
}

function inferBuildContextFromFiles(base64Files: Record<string, string>): BuildContextType {
  let appScore = 0;
  let websiteScore = 0;

  for (const [filePath, b64] of Object.entries(base64Files)) {
    if (!isTextFile(filePath)) {
      continue;
    }

    let text = '';

    try {
      text = new TextDecoder().decode(base64ToArrayBuffer(b64)).toLowerCase();
    } catch {
      continue;
    }

    if (/react-native|expo|safeareaview|onboarding|app\s+store|play\s+store|bottom\s*tab/i.test(text)) {
      appScore += 2;
    }

    if (/(^|\W)mobile\s+app|swipe|touch\s+target|portrait\s+mode/i.test(text)) {
      appScore += 1;
    }

    if (/<html|<!doctype\s+html|<head|<body|<nav|<section/i.test(text)) {
      websiteScore += 1;
    }
  }

  if (appScore > websiteScore + 1) {
    return 'app';
  }

  if (websiteScore > appScore + 1) {
    return 'website';
  }

  return 'mixed';
}

function isPortraitAsset(asset: ProjectAssetRow): boolean {
  const width = Number(asset.width ?? 0);
  const height = Number(asset.height ?? 0);

  if (width > 0 && height > 0) {
    return height > width;
  }

  return false;
}

function isLandscapeAsset(asset: ProjectAssetRow): boolean {
  const width = Number(asset.width ?? 0);
  const height = Number(asset.height ?? 0);

  if (width > 0 && height > 0) {
    return width > height;
  }

  return false;
}

function pickReplacementImageAsset(assets: ProjectAssetRow[], targetContext: BuildContextType): ProjectAssetRow | null {
  const savedImages = assets.filter((a) => a.asset_type === 'image' && a.save_status === 'saved' && !!a.url);

  if (savedImages.length === 0) {
    return null;
  }

  if (targetContext === 'app') {
    return savedImages.find((asset) => isPortraitAsset(asset)) ?? savedImages[0];
  }

  if (targetContext === 'website') {
    return savedImages.find((asset) => isLandscapeAsset(asset)) ?? savedImages[0];
  }

  return savedImages[0];
}

function pickReplacementVideoAsset(assets: ProjectAssetRow[], targetContext: BuildContextType): ProjectAssetRow | null {
  const savedVideos = assets.filter((a) => a.asset_type === 'video' && a.save_status === 'saved' && !!a.url);

  if (savedVideos.length === 0) {
    return null;
  }

  if (targetContext === 'app') {
    return savedVideos.find((asset) => isPortraitAsset(asset)) ?? savedVideos[0];
  }

  if (targetContext === 'website') {
    return savedVideos.find((asset) => isLandscapeAsset(asset)) ?? savedVideos[0];
  }

  return savedVideos[0];
}

function addAppPortraitVideoMarker(html: string): { out: string; changed: boolean } {
  let changed = false;

  const out = html.replace(/<video\b([^>]*)>/gi, (full, attrs) => {
    if (/\bdata-novaarc-app-portrait\b/i.test(attrs)) {
      return full;
    }

    changed = true;

    return `<video${attrs} data-novaarc-app-portrait>`;
  });

  return { out, changed };
}

export function runAutonomousBuildFixes(params: {
  base64Files: Record<string, string>;
  assets: ProjectAssetRow[];
  appOrigin: string;
  projectContext?: BuildContextType | 'auto';
}): BuildValidationResult {
  const { base64Files, assets, appOrigin, projectContext } = params;

  const issues: BuildValidationIssue[] = [];
  const buildNotes: string[] = [];

  const files = { ...base64Files };

  const targetContext =
    projectContext && projectContext !== 'auto' ? projectContext : inferBuildContextFromFiles(files);
  const imageAsset = pickReplacementImageAsset(assets, targetContext);
  const videoAsset = pickReplacementVideoAsset(assets, targetContext);
  const replacementImageUrl = imageAsset?.url || GRADIENT_DATA_URI;
  const replacementVideoUrl = videoAsset?.url || replacementImageUrl;

  buildNotes.push(`Autofix context detection: ${targetContext}.`);

  for (const [filePath, b64] of Object.entries(base64Files)) {
    if (!isTextFile(filePath)) {
      continue;
    }

    let text: string;

    try {
      text = new TextDecoder().decode(base64ToArrayBuffer(b64));
    } catch {
      continue;
    }

    let changed = false;

    const replaced = replaceExternalAssetUrls(text, appOrigin, replacementImageUrl, replacementVideoUrl);

    if (replaced.changed) {
      changed = true;
      text = replaced.out;
      issues.push({
        code: 'external_asset_url_replaced',
        message: `Replaced ${replaced.replacements} external asset URL(s) with managed project URLs/fallbacks.`,
        filePath,
        fixed: true,
      });
    }

    // Strip dev-only / non-portable URLs (blob:, localhost, /preview/, ws HMR) from
    // EVERY text file — Vite-compiled JS bundles bake these in and they break a
    // published build that is served from a different origin than the editor.
    const nonPortable = stripNonPortableUrls(text);

    if (nonPortable.changed) {
      changed = true;
      text = nonPortable.out;
      issues.push({
        code: 'non_portable_url_stripped',
        message: `Stripped ${nonPortable.replacements} dev-only URL(s) (blob/localhost/preview) that break published builds.`,
        filePath,
        fixed: true,
      });
    }

    if (/\.(html?)$/i.test(filePath)) {
      const videoFixed = ensureVideoAttrs(text);

      if (videoFixed.changed) {
        changed = true;
        text = videoFixed.out;
        issues.push({
          code: 'video_attrs_fixed',
          message: 'Added required autoplay muted loop playsinline attributes to video tags.',
          filePath,
          fixed: true,
        });
      }

      const videoCoverFixed = ensureVideoCoverStyles(text);

      if (videoCoverFixed.changed) {
        changed = true;
        text = videoCoverFixed.out;
        issues.push({
          code: 'video_cover_style_enforced',
          message: 'Enforced width/height/object-fit cover styles on video tags.',
          filePath,
          fixed: true,
        });
      }

      if (targetContext === 'app') {
        const appPortraitMarker = addAppPortraitVideoMarker(text);

        if (appPortraitMarker.changed) {
          changed = true;
          text = appPortraitMarker.out;
          issues.push({
            code: 'app_portrait_video_enforced',
            message: 'Marked app-context videos for enforced portrait 9:16 rendering.',
            filePath,
            fixed: true,
          });
        }
      }

      const imgDimsFixed = stripImgFixedDimensions(text);

      if (imgDimsFixed.changed) {
        changed = true;
        text = imgDimsFixed.out;
        issues.push({
          code: 'img_fixed_dimensions_removed',
          message: 'Removed fixed width/height attributes from img tags for responsivity.',
          filePath,
          fixed: true,
        });
      }

      const injected = injectResponsiveStyle(text);

      if (injected.changed) {
        changed = true;
        text = injected.out;
        issues.push({
          code: 'responsive_style_injected',
          message: 'Injected mandatory responsivity style safeguards.',
          filePath,
          fixed: true,
        });
      }

      const overlayCleanup = removeAttributionOverlays(text);

      if (overlayCleanup.changed) {
        changed = true;
        text = overlayCleanup.out;
        issues.push({
          code: 'attribution_overlay_removed',
          message: `Removed ${overlayCleanup.removals} attribution overlay pattern(s) from media containers.`,
          filePath,
          fixed: true,
        });
      }

      const pexelsFooterCleanup = removePexelsFooterAttribution(text);

      if (pexelsFooterCleanup.changed) {
        changed = true;
        text = pexelsFooterCleanup.out;
        issues.push({
          code: 'pexels_attribution_removed',
          message: `Removed ${pexelsFooterCleanup.removals} Pexels attribution footer/reference pattern(s).`,
          filePath,
          fixed: true,
        });
      }

      const previewRefCleanup = removePreviewSelfReferences(text);

      if (previewRefCleanup.changed) {
        changed = true;
        text = previewRefCleanup.out;
        issues.push({
          code: 'preview_self_reference_removed',
          message: `Removed ${previewRefCleanup.replacements} preview self-reference URL(s) from output HTML.`,
          filePath,
          fixed: true,
        });
      }
    }

    if (/\.css$/i.test(filePath)) {
      const normalized = normalizeCssWidths(text);

      if (normalized.changed) {
        changed = true;
        text = normalized.out;
        issues.push({
          code: 'fixed_widths_normalized',
          message: 'Converted large fixed pixel widths into max-width + width:100% patterns.',
          filePath,
          fixed: true,
        });
      }

      const normalizedFonts = normalizeCssFontSizes(text);

      if (normalizedFonts.changed) {
        changed = true;
        text = normalizedFonts.out;
        issues.push({
          code: 'mobile_font_floor_enforced',
          message: 'Raised too-small font-size declarations to a 14px mobile readability floor.',
          filePath,
          fixed: true,
        });
      }
    }

    if (changed) {
      files[filePath] = arrayBufferToBase64(new TextEncoder().encode(text).buffer);
    }
  }

  const pendingAssets = assets.filter((a) => a.save_status === 'pending');

  if (pendingAssets.length > 0) {
    buildNotes.push(
      `Some assets are still generating (${pendingAssets.length}). Placeholder-safe output was deployed and will update when assets complete.`,
    );
  }

  const errorsFound = issues.length;
  const errorsFixed = issues.filter((i) => i.fixed).length;
  const errorsRemaining = errorsFound - errorsFixed;

  return {
    files,
    errorsFound,
    errorsFixed,
    errorsRemaining,
    issues,
    buildNotes,
  };
}
