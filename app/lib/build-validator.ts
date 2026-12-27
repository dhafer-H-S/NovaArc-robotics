export interface ValidationResult {
  isValid: boolean;
  score: number;
  issues: string[];
  blockers: string[];
  warnings: string[];
  fixedOutput: string;
}

export function validateBuildOutput(
  html: string,
  buildMode: string,
  assets: { visual: Array<{ url?: string; r2Url?: string; purpose?: string; type?: string }>; audio: Array<{ r2Url?: string; purpose?: string }> },
): ValidationResult {
  const issues: string[] = [];
  const blockers: string[] = [];
  const warnings: string[] = [];
  let fixed = html;
  let score = 100;

  if (!html || html.trim().length === 0) {
    blockers.push('Build output is completely empty');
    return { isValid: false, score: 0, issues: blockers, blockers, warnings, fixedOutput: buildEmergencyFallback(buildMode) };
  }

  if (!/<html[\s>]/i.test(fixed)) {
    fixed = `<!doctype html><html><head><meta charset="UTF-8" /><meta name="viewport" content="width=device-width, initial-scale=1.0" /><title>Project</title></head><body>${fixed}</body></html>`;
    issues.push('Wrapped output in valid HTML document');
    score -= 20;
  }

  const bodyContent = fixed
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .trim();

  const hasVisibleTags = /(img|video|canvas|svg|h1|h2|h3|section|main|article)/i.test(fixed);
  if (bodyContent.length < 20 && !hasVisibleTags) {
    blockers.push('Page has no visible content');
    score -= 40;
  }

  const openDivs = (fixed.match(/<div\b/gi) || []).length;
  const closeDivs = (fixed.match(/<\/div>/gi) || []).length;
  if (openDivs !== closeDivs) {
    blockers.push(`Unbalanced div tags: ${openDivs} open, ${closeDivs} close`);
    score -= 20;
  }

  if (/body\s*{[^}]*display\s*:\s*none/i.test(fixed)) {
    blockers.push('body { display: none } found');
    fixed = fixed.replace(/display\s*:\s*none/gi, 'display: block');
    issues.push('Removed display:none from body');
    score -= 30;
  }
  if (/body\s*{[^}]*visibility\s*:\s*hidden/i.test(fixed)) {
    blockers.push('body { visibility: hidden } found');
    fixed = fixed.replace(/visibility\s*:\s*hidden/gi, 'visibility: visible');
    issues.push('Removed visibility:hidden from body');
    score -= 30;
  }
  if (/body\s*{[^}]*opacity\s*:\s*0/i.test(fixed)) {
    blockers.push('body { opacity: 0 } found');
    fixed = fixed.replace(/opacity\s*:\s*0/gi, 'opacity: 1');
    issues.push('Fixed opacity:0 on body');
    score -= 20;
  }

  for (const asset of assets.visual) {
    const url = asset.r2Url || asset.url;
    if (url && !fixed.includes(url)) {
      warnings.push(`Visual asset missing in output: ${asset.purpose ?? asset.type ?? 'asset'}`);
      score -= 8;
    }
  }
  for (const audio of assets.audio) {
    if (audio.r2Url && !fixed.includes(audio.r2Url)) {
      blockers.push(`Audio asset not embedded: ${audio.purpose ?? 'audio'}`);
      score -= 15;
    }
  }

  fixed = fixed.replace(/<video([^>]*)>/gi, (match, attrs) => {
    let next = attrs;
    if (!/\bautoplay\b/i.test(next)) next += ' autoplay';
    if (!/\bmuted\b/i.test(next)) next += ' muted';
    if (!/\bloop\b/i.test(next)) next += ' loop';
    if (!/\bplaysinline\b/i.test(next)) next += ' playsinline';
    return `<video${next}>`;
  });

  if (!/name=["']viewport["']/i.test(fixed)) {
    fixed = fixed.replace(/<head>/i, '<head><meta name="viewport" content="width=device-width, initial-scale=1.0" />');
    issues.push('Added missing viewport meta tag');
    score -= 5;
  }

  if (!/charset=/i.test(fixed)) {
    fixed = fixed.replace(/<head>/i, '<head><meta charset="UTF-8" />');
    issues.push('Added missing charset meta tag');
  }

  if (/@keyframes/i.test(fixed) && !/prefers-reduced-motion/i.test(fixed)) {
    fixed = fixed.replace(/<style>/i, '<style>@media(prefers-reduced-motion:reduce){*,*::before,*::after{animation-duration:.01ms!important;transition-duration:.01ms!important;}}');
    issues.push('Added prefers-reduced-motion fallback');
  }

  score = Math.max(0, Math.min(100, score));
  const isValid = blockers.length === 0 && score >= 40;
  return { isValid, score, issues, blockers, warnings, fixedOutput: fixed };
}

export function buildEmergencyFallback(buildMode: string): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Building your project...</title>
    <style>
      body{background:#0f0f0f;color:#fff;font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;flex-direction:column;gap:1rem}
      .spinner{width:48px;height:48px;border:3px solid rgba(255,255,255,0.1);border-top-color:#7c3aed;border-radius:50%;animation:spin 1s linear infinite}
      @keyframes spin{to{transform:rotate(360deg)}}
      p{color:rgba(255,255,255,0.7);font-size:.95rem}
    </style>
  </head>
  <body>
    <div class="spinner"></div>
    <h1>Building your ${buildMode} project...</h1>
    <p>The system encountered an issue and is retrying automatically.</p>
    <script>setTimeout(function(){window.location.reload();},8000);</script>
  </body>
</html>`;
}
