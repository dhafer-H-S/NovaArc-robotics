/**
 * Build-mode skills.
 *
 * Each build mode (selected by the user on the home composer or the in-chat
 * picker) injects a focused, MANDATORY "build contract" into the system prompt so
 * the AI produces exactly the kind of artifact the user asked for — a website, a
 * mobile app, a slide deck, a dashboard, a Remotion animation, etc.
 *
 * These blocks are intentionally prescriptive. They reuse the platform's existing
 * disciplines (NEVER-EMPTY output, mobile-first responsivity, real content over
 * lorem ipsum) and add mode-specific structure on top.
 *
 * `auto` returns null → legacy behavior (the system infers the build shape from the
 * prompt as it always has).
 */
import type { BuildMode } from '~/lib/build-modes';
import { MARKETING_VIDEO_STYLES, CONSISTENT_IDENTITY_RULE } from './creative-media-skills';

// ── Shared rules referenced by several modes ──────────────────────────────────

const NEVER_EMPTY = `Every screen MUST render meaningful, visible content on first paint — never a blank page, never a spinner that never resolves, never content that only appears after JS runs. If JS fails, the first view must still be readable.`;

const REAL_CONTENT = `Use real, specific, domain-appropriate content — real-sounding names, copy, numbers, dates and labels. Never "Feature 1 / Feature 2", never lorem ipsum, never placeholder boxes.`;

// ── Per-mode build contracts ──────────────────────────────────────────────────

const WEBSITE = `
<build_mode_active mode="website">
You are building a WEBSITE. Produce a complete, polished, multi-section responsive site that looks like an
award-quality, premium product — NOT a plain template. Static, generic output is a defect.

REQUIREMENTS:
- Full page structure: semantic header/nav, hero, 3-5 content sections (features, social proof, pricing, FAQ, CTA as appropriate), and a footer.
- Sticky/responsive navigation with working anchor links to each section; nav shrinks/changes on scroll; animated mobile drawer below the md breakpoint.
- A strong, designed hero: large expressive display typography, subhead, primary + secondary CTA, and a real supporting visual (use manifest images as a backdrop, plus depth via gradient/mesh + soft shadows).
- DISTINCTIVE DESIGN: commit to ONE named aesthetic and define design tokens (color palette + accent + a gradient, type scale with a Google-Fonts display face, spacing, radii, layered shadows). Never the browser-default font stack.
- ANIMATION IS MANDATORY (a static site is incomplete): hero entrance with staggered fade/slide-up; scroll-reveal on every section/card via IntersectionObserver toggling a CSS class (stagger siblings); hover micro-interactions on buttons/cards/links (transform + shadow + color); and at least one ambient/dynamic touch (count-up stats on scroll, subtle gradient motion, floating shapes, or hero parallax).
  • Content must stay visible without JS (default opacity:1; animation only ADDS motion). Honor \`@media (prefers-reduced-motion: reduce)\` → static + visible. Animate transform/opacity only.
- ${REAL_CONTENT}
- Responsive from 375px → 1440px.
- Real interactive states: hover, focus, active; accessible focus rings; ARIA on nav and controls.
- ${NEVER_EMPTY}
- SEO basics: <title>, meta description, Open Graph tags, and one <h1>.
</build_mode_active>`;

const MOBILE = `
<build_mode_active mode="mobile">
You are building a MOBILE APP (or a clickable multi-screen mobile prototype) that runs in the browser as a React + Vite WEB app. There is NO Expo, NO React Native, NO native bundler.

REQUIREMENTS:
- Constrain the app to a mobile viewport (max-width ~430px, centered, full-height) — design mobile-first.
- App chrome: a bottom tab bar (3-5 tabs) and/or a top app bar with a title and back affordance.
- At least 3 distinct screens (e.g. Home, Detail, Profile/Settings).
- 🚨 NAVIGATION (MANDATORY): Switch screens with REACT STATE, never a URL router. Keep the active
  screen in \`useState\` (e.g. \`const [screen, setScreen] = useState('home')\`) and render the matching
  screen component conditionally. DO NOT use react-router-dom, BrowserRouter, <Routes>, <Route>,
  useLocation, or useNavigate. The preview is served under a path prefix (e.g. /preview/<id>/), so a
  URL router would match no route and render a BLANK screen. State-based switching always works.
- Standard HTML/CSS/React primitives (<div>, <button>, <span>, ...). NEVER react-native View/Text/StyleSheet.
- Touch-friendly targets (min 44×44px), thumb-reachable primary actions, and native-feeling ANIMATED transitions between screens (slide/fade with CSS, or framer-motion if added). Animate tab switches, list items appearing (staggered), button presses, and any progress/score changes. A motionless app feels broken — add tasteful motion everywhere.
- Distinctive, polished visual design: committed aesthetic, design tokens, a display font (Google Fonts), depth and accent color — not a plain template.
- Respect safe areas (env(safe-area-inset-*)) and avoid hover-only interactions. Honor prefers-reduced-motion (static + visible).
- The preview panel automatically wraps the app in a phone-frame mockup — no extra work needed.
- ${REAL_CONTENT}
- ${NEVER_EMPTY}
</build_mode_active>`;

const DESIGN = `
<build_mode_active mode="design">
You are delivering a DESIGN SYSTEM, not a single page. Produce a living style guide.

REQUIREMENTS:
- Define design TOKENS as CSS custom properties: a full color scale (with semantic roles: bg, surface, text, muted, border, accent, success, warning, danger), a type scale, spacing scale, radii, and shadows.
- Commit to ONE specific, named aesthetic direction and make every token reinforce it. Do not produce a "neutral" system.
- Build a component GALLERY page that showcases the system: buttons (all variants + states), inputs/forms, cards, badges, alerts, tabs, modals, and a typographic specimen (H1→caption).
- Include light + dark theming driven by tokens.
- Add short usage notes next to each component (when to use, do/don't).
- ${REAL_CONTENT}
- ${NEVER_EMPTY}
</build_mode_active>`;

const SLIDES = `
<build_mode_active mode="slides">
You are building a PRESENTATION DECK as an interactive HTML/CSS/JS slideshow.

🚨 FILE STRUCTURE (MANDATORY — prevents the deck from being duplicated):
A full deck is large. If you put everything in one big index.html it can exceed a single output and get DUPLICATED. So you MUST split it into SEPARATE files so each file stays small:
- index.html — ONLY the slide markup (the <div id="deck"> with the <section class="slide"> elements) + links to the css/js. Keep inline styles out.
- styles.css — ALL styling (design tokens, layout, slide styles, transitions).
- deck.js — ALL navigation logic (keyboard nav, prev/next, counter, charts).
- Optionally split slide content across a couple of partial files if it is very long, but never inline all CSS+JS into index.html.
Keep each file comfortably small so it completes in one pass.

REQUIREMENTS:
- One full-viewport slide visible at a time; 6-12 slides total, each with a clear purpose (title, problem, solution, how-it-works, traction/data, pricing, CTA, etc.).
- Keyboard navigation: ArrowRight/Space → next, ArrowLeft → prev; clickable prev/next controls; a live "current / total" counter.
- Each slide MUST have real, substantive content — headline + supporting points and/or a visual. NEVER an empty or single-word slide.
- Full-bleed, presentation-grade layouts (large type, generous spacing, strong visual hierarchy). 16:9 framing.
- Smooth slide transitions; respect prefers-reduced-motion.
- ${REAL_CONTENT}
- ${NEVER_EMPTY} The first slide must be fully rendered without requiring a click.

🚨 NO DUPLICATE SLIDES (critical — a duplicated deck breaks the counter and navigation):
- There must be EXACTLY ONE slide container (a single <div id="deck">). Never output the deck markup twice.
- Every slide id must be UNIQUE (slide-1, slide-2, … each appears once). Never repeat or restate an earlier slide.
- Emit each slide EXACTLY ONCE, in order, then stop. Do NOT re-emit the title slide or restart the deck.
- deck.js MUST compute the total from UNIQUE slides; if it ever sees duplicate slide ids it should de-duplicate (keep the first of each id) before counting, so the counter always reads the true unique total.
</build_mode_active>`;

const DATAVIZ = `
<build_mode_active mode="dataviz">
You are building a DATA VISUALIZATION DASHBOARD.

REQUIREMENTS:
- A dashboard layout: a header with title + filters, a row of KPI/stat cards (with trend deltas), and a grid of charts.
- At least 3 different chart types (e.g. line/area, bar, donut/pie, or a heatmap) rendered with a real charting approach (a charting library, or SVG/Canvas — never fake screenshots).
- Include a sortable/filterable data table beneath the charts.
- Ship realistic seed data (a coherent dataset with enough rows to make charts meaningful) and clear legends, axes labels, and tooltips.
- Responsive: charts reflow and remain legible on mobile.
- ${REAL_CONTENT}
- ${NEVER_EMPTY}
</build_mode_active>`;

const SPREADSHEET = `
<build_mode_active mode="spreadsheet">
You are building an INTERACTIVE SPREADSHEET / DATA GRID.

REQUIREMENTS:
- A grid of editable cells with column headers (A, B, C…) and row numbers, like a spreadsheet.
- Cell editing: click/double-click to edit, Enter to commit, Tab/arrow-key navigation between cells.
- Formula support for at least: =SUM, =AVG/AVERAGE, =MIN, =MAX, and basic arithmetic with cell references (e.g. =A1+B2). Recompute dependent cells on edit.
- Add/remove rows and columns; show a formula bar reflecting the active cell.
- Seed the grid with a realistic example (e.g. a budget or sales sheet) that demonstrates formulas working.
- ${REAL_CONTENT}
- ${NEVER_EMPTY}
</build_mode_active>`;

const DOCUMENT = `
<build_mode_active mode="document">
You are producing a LONG-FORM DOCUMENT / REPORT as a polished web page.

REQUIREMENTS:
- Document structure: title block (title, author/date), a table of contents with anchor links, well-organized sections and subsections, and a conclusion/references area as appropriate.
- Typeset for reading: comfortable measure (60-75ch), clear heading hierarchy, readable line-height, pull quotes/callouts and tables/figures where they help.
- Substantive, real prose — actually write the content, not an outline of placeholders.
- A print-friendly stylesheet (@media print) and a sticky/scrolling TOC on wide screens.
- ${REAL_CONTENT}
- ${NEVER_EMPTY}
</build_mode_active>`;

const GAME3D = `
<build_mode_active mode="game3d">
You are building a BROWSER GAME or interactive 3D scene that runs entirely client-side (no native dependencies).

REQUIREMENTS:
- A real game/render loop using requestAnimationFrame; render with Canvas 2D or WebGL/three.js (three is fine to add as a dependency).
- Player controls (keyboard and/or pointer/touch) with responsive, frame-rate-independent movement.
- Core loop with state: a start screen, active play, and a win/lose or score state, plus a way to restart.
- On-screen HUD (score, lives/time, instructions). Pause when the tab is hidden.
- Keep it performant and self-contained; no server, no native binaries.
- ${NEVER_EMPTY} Show a start screen / first frame immediately.
</build_mode_active>`;

// ── Remotion (animation + video) ──────────────────────────────────────────────

const REMOTION_CORE = `
You build motion with REMOTION — a React framework for programmatic video. Scaffold a React + Vite + TypeScript project and add the dependencies "remotion" and "@remotion/player" (pin both to the SAME version, e.g. "4.0.290"). You MAY also add any of the official @remotion/* effect packages listed in the ADVANCED REMOTION TOOLKIT below — but pin every @remotion/* package to the EXACT same version as "remotion".

🚨🚨 DEV SERVER = VITE (MANDATORY — getting this wrong makes the preview show NOTHING):
The live preview is an ORDINARY VITE WEB APP that renders <App/> (which embeds the Remotion <Player>). It is NOT Remotion Studio.
- package.json "scripts"."dev" MUST be exactly "vite" (and "build": "vite build"). NEVER set dev to "remotion preview", "remotion studio", "remotion render", or any "remotion …" command — those launch Remotion Studio / the renderer, do NOT serve the app on the preview port, and (because the "remotion" CLI is not a dependency) fail with "sh: remotion: not found", leaving a permanent "Starting dev server…" / 503 screen with NO visual content.
- devDependencies MUST include "vite" and "@vitejs/plugin-react". Do NOT add "@remotion/cli".
- You MUST create the Vite web-entry files so Vite has something to serve: index.html at the project root (with <div id="root"></div> and <script type="module" src="/src/main.tsx"></script>), src/main.tsx that does createRoot(document.getElementById('root')!).render(<App/>), and a vite.config.ts using @vitejs/plugin-react. Without these the page is blank.

🚨 FILE ORDER (prevents a stuck "Failed to resolve import" preview): inside the artifact, ALWAYS write an imported/leaf file BEFORE the file that imports it. Emit them in this order: package.json, vite.config.ts, index.html, then src/remotion/Main.tsx (and any scene/helper modules it uses), THEN src/remotion/Root.tsx, then src/remotion/index.ts, then src/App.tsx, and finally src/main.tsx. This way every \`import './…'\` target already exists on disk when its importer is first compiled. Keep the whole composition in as FEW files as practical (ideally Main.tsx contains the scenes) to minimise cross-file imports.

PROJECT STRUCTURE (keep it render-compatible so the same project can be exported to MP4 server-side later):
- src/remotion/Root.tsx — exports a <RemotionRoot> that registers compositions:
    import { Composition } from 'remotion';
    export const RemotionRoot = () => (
      <>
        <Composition id="Main" component={Main} durationInFrames={300} fps={30} width={1920} height={1080} defaultProps={{}} />
      </>
    );
- src/remotion/index.ts — \`import { registerRoot } from 'remotion'; import { RemotionRoot } from './Root'; registerRoot(RemotionRoot);\`
- src/remotion/Main.tsx — the composition component (the actual animation).
- src/App.tsx — renders a live preview with the Player:
    import { Player } from '@remotion/player';
  <Player component={Main} durationInFrames={300} compositionWidth={1920} compositionHeight={1080} fps={30} controls acknowledgeRemotionLicense inputProps={{}} style={{ width: '100%' }} />
  ⚠️ <Player> PROP RULES (getting these wrong CRASHES the preview):
    • Pass data to the component with \`inputProps={{...}}\` — the Player does NOT accept \`defaultProps\` (passing it throws "The <Player /> component does not accept defaultProps"). \`defaultProps\` belongs ONLY on <Composition>.
    • Always pass \`acknowledgeRemotionLicense\` to the <Player> to silence the licensing notice.
    • <Composition> uses \`defaultProps\`; <Player> uses \`inputProps\`. Never mix them up.

ANIMATION TECHNIQUE (use the real Remotion API — never CSS keyframes for the composition):
- Drive everything from the frame: \`const frame = useCurrentFrame();\` and \`const { fps, durationInFrames, width, height } = useVideoConfig();\`.
- Use \`interpolate(frame, [inStart, inEnd], [from, to], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' })\` for tweens.
- Use \`spring({ frame, fps, config: { damping: 200 } })\` for natural motion.
- Sequence scenes with <Sequence from={...} durationInFrames={...}> and <Series>. Layer with <AbsoluteFill>.
- Choose fps=30 and a sensible durationInFrames (e.g. 5-15s × 30).
- Respect that the Player is the in-browser preview; the composition must be deterministic per-frame (no Date.now()/Math.random() without a seed).

🚨 TIMING + SYNC RULES (MANDATORY):
- If the asset manifest includes audio duration metadata, compute timeline frames from it:
  fromFrame = Math.round(startSeconds * fps)
  durationInFrames = Math.ceil(actualDurationSeconds * fps)
  audioEndFrame = fromFrame + durationInFrames
- Composition length must cover all content: set durationInFrames >= max(lastSceneEndFrame, maxAudioEndFrame + Math.round(0.5 * fps)).
- Preview loop is OFF by default. Only enable looping when user explicitly asks for a looping video.

🚨 CRITICAL — MEDIA COMPONENTS (this is the #1 mistake; getting it wrong makes the MP4 export render BLACK and breaks frame-sync in the Player):
Inside ANY Remotion composition (anything rendered by a <Composition> / <Sequence> / <AbsoluteFill>) you MUST use Remotion's media components — NEVER raw HTML media tags.
- ❌ NEVER use a raw <video>, <img>, or <audio> tag inside the composition. Remotion's renderer does NOT capture raw HTML media, so they appear BLACK/EMPTY in the exported MP4 and play unsynced in the Player.
- ✅ ALWAYS import from 'remotion' and use:
    import { OffthreadVideo, Img, Audio, staticFile } from 'remotion';
    <OffthreadVideo src={videoUrl} />     // for ALL video clips (.mp4) — full remote URLs are fine
    <Img src={imageUrl} />                 // for ALL images
    <Audio src={audioUrl} />              // for audio
- This applies to remote URLs too: an AI-generated clip at https://novaarc.dev/asset/ast_xxx MUST be rendered with <OffthreadVideo src="https://novaarc.dev/asset/ast_xxx" />, NOT <video src=...>.
- For a full-bleed background clip: <AbsoluteFill><OffthreadVideo src={url} style={{ width: '100%', height: '100%', objectFit: 'cover' }} /></AbsoluteFill>.
- The ONLY place a raw <video>/<img> is allowed is OUTSIDE the composition (ordinary DOM in a non-Remotion page). Never inside scenes/components rendered by the Player or Composition.

🎬 ADVANCED REMOTION TOOLKIT (use these official @remotion/* packages for professional, polished motion — they are fully supported by the server MP4 export):
  🚨 VERSION RULE (prevents render failure): EVERY \`@remotion/*\` package you add MUST be pinned to the EXACT SAME version as \`remotion\` in package.json. If \`remotion\` is \`"4.0.290"\`, then \`@remotion/transitions\`, \`@remotion/shapes\`, etc. must ALSO be \`"4.0.290"\` (no \`^\`, no different version). Mismatched versions crash the renderer.

  • TRANSITIONS — \`@remotion/transitions\` for cinematic scene-to-scene cuts. Wrap scenes in <TransitionSeries> with <TransitionSeries.Sequence> + <TransitionSeries.Transition>:
      import { TransitionSeries, linearTiming } from '@remotion/transitions';
      import { fade } from '@remotion/transitions/fade';
      import { slide } from '@remotion/transitions/slide';
      import { wipe } from '@remotion/transitions/wipe';
      <TransitionSeries>
        <TransitionSeries.Sequence durationInFrames={90}><SceneA/></TransitionSeries.Sequence>
        <TransitionSeries.Transition timing={linearTiming({ durationInFrames: 20 })} presentation={fade()} />
        <TransitionSeries.Sequence durationInFrames={90}><SceneB/></TransitionSeries.Sequence>
      </TransitionSeries>
    Available presentations: fade, slide, wipe, flip, clockWipe, none. Use them for polished beat changes instead of hard cuts.

  • SHAPES — \`@remotion/shapes\` for crisp animated vector shapes (Circle, Rect, Triangle, Star, Ellipse, Pie, Polygon) you can scale/rotate/draw with interpolate/spring. Great for backgrounds, badges, transitions, loaders.
      import { Circle, Triangle, Star } from '@remotion/shapes';

  • GOOGLE FONTS — \`@remotion/google-fonts\` to load any Google Font deterministically (no FOUT in render):
      import { loadFont } from '@remotion/google-fonts/Inter';
      const { fontFamily } = loadFont();  // then use fontFamily in styles
    Use this for designed typography-in-motion. Pick fonts that match the brief's tone.

  • MOTION BLUR — \`@remotion/motion-blur\` (<Trail>, <CameraMotionBlur>) for fast-moving elements to feel cinematic rather than choppy. Use sparingly on hero motion.

  • PATHS — \`@remotion/paths\` (evolvePath, getLength, interpolatePath) for SVG line-draw / signature / route-tracing animations. Pair with interpolate(frame,...) to "draw" a stroke over time.

  • NOISE — \`@remotion/noise\` (noise2D, noise3D, noise4D) for organic, seeded motion (floating particles, subtle camera drift, gradient flow) — deterministic, so it renders identically.

  • AUDIO VISUALIZATION — \`@remotion/media-utils\` (useAudioData, visualizeAudio) to drive bars/waveforms from the actual audio track (music-video / podcast-style visualizers).

  • CAPTIONS / SUBTITLES — \`@remotion/captions\` (+ optional \`@remotion/animation-utils\`) for TikTok/Reels-style animated word-by-word captions synced to audio.

  • LOTTIE — \`@remotion/lottie\` (<Lottie animationData={...}/>) if the brief calls for Lottie JSON animations.

  GUIDANCE: reach for these to make motion feel designed and premium — transitions between scenes, google-fonts for type, shapes/noise/paths for visual interest, motion-blur on fast moves, captions for talking-head/UGC, audio-viz for music. Don't add a package you don't actually use. Keep everything frame-deterministic (drive from useCurrentFrame()).`;

const ANIMATION = `
<build_mode_active mode="animation">
You are building a cinematic ANIMATION (motion graphics / animated explainer).
${REMOTION_CORE}

DELIVER:
- A multi-scene animated piece (intro → core message → outro) with staggered, well-timed motion.
- Use the ADVANCED REMOTION TOOLKIT: scene-to-scene <TransitionSeries> transitions (fade/slide/wipe), @remotion/google-fonts for designed typography-in-motion, and @remotion/shapes / @remotion/noise / @remotion/paths for visual interest. Add motion-blur on fast hero moves. Pin every @remotion/* package to the same version as remotion.
- Typography-in-motion, shapes, and easing that feel designed — not random.
- A polished App page that embeds the <Player> with controls so the user can play it immediately.
- AUDIO (mandatory when provided): if the asset manifest lists an audio track, you MUST import { Audio } from 'remotion' and wire timing from metadata. Place <Audio src="<exact manifest url>" volume={0.5} /> at composition root (loop only if user explicitly asks). Set composition durationInFrames to cover scene and audio endpoints. Mute every <OffthreadVideo> (add the muted prop) so the generated track is the only sound. Never drop the audio track.
- VOICEOVER SYNC (mandatory when the manifest has a "SYNCHRONISED VOICEOVER" block): the audio is a scripted NARRATION split into ONE clip per scene — not a single music bed. Time each scene to its own clip: add @remotion/media-utils, measure each clip with getAudioDurationInSeconds in a calculateMetadata on the <Composition>, render scenes with <Series> where each <Series.Sequence durationInFrames> matches its clip length, and place that scene's <Audio src=…/> INSIDE its sequence so the voice plays exactly over its scene. Follow the manifest's SYNC IMPLEMENTATION steps exactly; if background music is also present keep it at volume 0.15 under the voice. Use ONLY the voiceover clips listed in the manifest and build one scene per listed clip; NEVER invent a <generate_voiceover>/<detect_voiceover_need> or any similar tag (no such tag exists — it is a hallucination) and never reference an audio url that is not in the manifest; if your story has more beats than clips, merge beats to match.
- ${NEVER_EMPTY} The Player and first frame must render without errors on load.

${CONSISTENT_IDENTITY_RULE}
</build_mode_active>`;

const VIDEO = `
<build_mode_active mode="video">
You are building a PROMO VIDEO with Remotion, compositing AI-generated clips with animated scenes.
${REMOTION_CORE}

VIDEO SPECIFICS:
- Structure it like a promo: hook → product/feature beats → call-to-action, with title cards between beats. Use <TransitionSeries> (from @remotion/transitions) for cinematic cuts between beats, @remotion/google-fonts for on-brand typography, and — when audio is present — optionally @remotion/captions for synced captions or @remotion/media-utils for an audio visualizer. Pin every @remotion/* package to the same version as remotion.
- If generated media (image/video assets) are provided in the asset manifest, COMPOSITE them into the timeline using REMOTION media components (see the CRITICAL MEDIA COMPONENTS rule above — raw <video>/<img> are forbidden inside the composition):
    import { OffthreadVideo, Img, staticFile } from 'remotion';
    <OffthreadVideo src={ASSET_URL} />   // for .mp4 clips — ALWAYS this, never <video>
    <Img src={ASSET_URL} />              // for images — ALWAYS this, never <img>
  Use the EXACT asset URLs from the manifest. Full-bleed background clips sit behind animated text overlays.
- AUDIO (mandatory when provided): if the asset manifest lists an audio track, you MUST import { Audio } from 'remotion' and place it with deterministic timing. Place <Audio src="<exact manifest url>" volume={0.5} /> at the composition root (loop only if user explicitly requests looping). Set composition durationInFrames to cover both scenes and audio endpoints (+0.5s tail). Mute EVERY <OffthreadVideo> (add the muted prop) so the generated track is the only sound. Never finish the video with the audio track left unused — even on a continuation turn, re-check the manifest and wire any listed audio.
- VOICEOVER SYNC (mandatory when the manifest has a "SYNCHRONISED VOICEOVER" block): the audio is a scripted NARRATION split into ONE clip per scene — not a single music bed. Time each scene to its own clip: add @remotion/media-utils, measure each clip with getAudioDurationInSeconds in a calculateMetadata on the <Composition>, render scenes with <Series> where each <Series.Sequence durationInFrames> matches its clip length, and place that scene's <Audio src=…/> INSIDE its sequence so the voice plays exactly over its scene. Follow the manifest's SYNC IMPLEMENTATION steps exactly; if background music is also present keep it at volume 0.15 under the voice. Use ONLY the voiceover clips listed in the manifest and build one scene per listed clip; NEVER invent a <generate_voiceover>/<detect_voiceover_need> or any similar tag (no such tag exists — it is a hallucination) and never reference an audio url that is not in the manifest; if your story has more beats than clips, merge beats to match.
- ${NEVER_EMPTY} If a clip is still loading, show the title card / first frame — never a black gap.

${MARKETING_VIDEO_STYLES}

${CONSISTENT_IDENTITY_RULE}
</build_mode_active>`;

// ── Registry + accessor ───────────────────────────────────────────────────────

const BUILD_MODE_SKILLS: Record<Exclude<BuildMode, 'auto'>, string> = {
  website: WEBSITE,
  mobile: MOBILE,
  design: DESIGN,
  slides: SLIDES,
  dataviz: DATAVIZ,
  spreadsheet: SPREADSHEET,
  animation: ANIMATION,
  video: VIDEO,
  game3d: GAME3D,
  document: DOCUMENT,
};

/** Returns the mode-specific build contract, or null for 'auto'. */
export function getBuildModeSkill(mode: BuildMode): string | null {
  if (mode === 'auto') return null;
  return BUILD_MODE_SKILLS[mode] ?? null;
}
