/**
 * Marketing video — Remotion project generator.
 *
 * Produces a self-contained Remotion project (as a { path: source } map) that
 * renders a branded product promo of an EXACT, arbitrary length. Because the
 * composition's `durationInFrames` is baked from `seconds × fps`, any duration the
 * user requests is honored precisely — there is no short AI-clip ceiling.
 *
 * The promo is composited from the store's own scraped product images (Ken Burns
 * motion + cross-fades), the brand palette, and the creative brief copy
 * (headline / subhead / CTA). It depends only on `remotion` + React, so the render
 * container installs and bundles it quickly.
 */

const REMOTION_VERSION = '4.0.290';

/**
 * 24fps (vs 30) renders 20% fewer frames so long clips stay within the container
 * render budget; exact duration is preserved (durationInFrames = seconds * fps).
 */
const FPS = 24;

export interface MarketingVideoBrandColors {
  primary: string | null;
  secondary: string | null;
  accent: string | null;
  background: string | null;
  text: string | null;
}

/** A single product image scene with motion guidance. */
export interface MarketingVideoScene {
  src: string;

  /**
   * When false (flat artwork / posters), the image is shown WHOLE (object-fit
   * contain) with gentle scale-only motion so it is never cropped. When true
   * (photographic / lifestyle), a safe Ken Burns zoom + pan is applied.
   */
  cropSafe: boolean;
}

export interface MarketingVideoSpec {
  /** Structured scenes (preferred). */
  scenes?: MarketingVideoScene[];

  /** Legacy plain image URLs — treated as crop-unsafe (shown whole) for safety. */
  images?: string[];
  headline: string;
  subhead: string;
  cta: string;
  colors: MarketingVideoBrandColors;
  width: number;
  height: number;
  durationSeconds: number;

  /** Optional background music track (baked into the MP4 by the renderer). */
  audioUrl?: string | null;

  /** Scene-by-scene video script (when present, drives the advanced composition). */
  videoScript?: import('./video-script').VideoScene[] | null;

  /** AI-generated hero video clip URL (cheap FAL wan model). */
  heroClipUrl?: string | null;
}

export interface BuiltRemotionProject {
  files: Record<string, string>;
  compositionId: string;
  entry: string;
  fps: number;
  durationInFrames: number;
}

function pickColors(c: MarketingVideoBrandColors) {
  const primary = c.primary || '#111827';
  const background = c.background || '#0b0b10';
  const accent = c.accent || c.secondary || '#A855F7';
  const text = c.text || '#ffffff';

  return { primary, background, accent, text };
}

/** Build the Remotion project for a marketing promo of an exact duration. */
export function buildMarketingVideoProject(spec: MarketingVideoSpec): BuiltRemotionProject {
  const fps = FPS;
  const safeDuration = Math.max(1, Math.round(spec.durationSeconds));
  const durationInFrames = Math.max(fps, Math.round(safeDuration * fps));
  const width = Math.max(2, Math.round(spec.width));
  const height = Math.max(2, Math.round(spec.height));
  const colors = pickColors(spec.colors);

  /**
   * Build structured scenes (preferred) or fall back to legacy image URLs. Only
   * keep http(s) URLs; the renderer loads them remotely. Legacy/plain images are
   * treated as crop-unsafe (shown whole) so nothing is ever wrongly cropped.
   */
  const rawScenes: MarketingVideoScene[] =
    spec.scenes && spec.scenes.length > 0 ? spec.scenes : (spec.images || []).map((src) => ({ src, cropSafe: false }));

  const scenes = rawScenes
    .filter((s) => typeof s?.src === 'string' && /^https?:\/\//i.test(s.src))
    .slice(0, 12)
    .map((s) => ({ src: s.src, cropSafe: Boolean(s.cropSafe) }));

  const audioUrl = typeof spec.audioUrl === 'string' && /^https?:\/\//i.test(spec.audioUrl) ? spec.audioUrl : null;

  // build scene-scripted video script entries with resolved image URLs
  const scriptScenes = (spec.videoScript ?? []).map((vs) => ({
    ...vs,
    src: scenes[Math.min(vs.imageIndex, scenes.length - 1)]?.src ?? scenes[0]?.src ?? '',
    cropSafe: scenes[Math.min(vs.imageIndex, scenes.length - 1)]?.cropSafe ?? false,
  }));

  const heroClipUrl =
    typeof spec.heroClipUrl === 'string' && /^https?:\/\//i.test(spec.heroClipUrl) ? spec.heroClipUrl : null;

  const data = {
    scenes,
    scriptScenes,
    headline: spec.headline || '',
    subhead: spec.subhead || '',
    cta: spec.cta || '',
    colors,
    audioUrl,
    heroClipUrl,
  };

  const packageJson = JSON.stringify(
    {
      name: 'novaarc-marketing-video',
      version: '1.0.0',
      private: true,
      dependencies: {
        remotion: REMOTION_VERSION,
        react: '^18.3.1',
        'react-dom': '^18.3.1',
      },
    },
    null,
    2,
  );

  const tsconfig = JSON.stringify(
    {
      compilerOptions: {
        target: 'ES2020',
        module: 'ESNext',
        moduleResolution: 'bundler',
        jsx: 'react-jsx',
        strict: false,
        esModuleInterop: true,
        skipLibCheck: true,
        lib: ['ES2020', 'DOM'],
      },
    },
    null,
    2,
  );

  const indexTs = `import { registerRoot } from 'remotion';
import { RemotionRoot } from './Root';
registerRoot(RemotionRoot);
`;

  const rootTsx = `import React from 'react';
import { Composition } from 'remotion';
import { MarketingVideo } from './MarketingVideo';

export const RemotionRoot: React.FC = () => {
  return (
    <Composition
      id="Main"
      component={MarketingVideo}
      durationInFrames={${durationInFrames}}
      fps={${fps}}
      width={${width}}
      height={${height}}
      defaultProps={{}}
    />
  );
};
`;

  const mainTsx = buildMainComponent(data);

  return {
    files: {
      'package.json': packageJson,
      'tsconfig.json': tsconfig,
      'src/remotion/index.ts': indexTs,
      'src/remotion/Root.tsx': rootTsx,
      'src/remotion/MarketingVideo.tsx': mainTsx,
    },
    compositionId: 'Main',
    entry: 'src/remotion/index.ts',
    fps,
    durationInFrames,
  };
}

export interface MarketingPosterSpec {
  /** The REAL product image — composited verbatim (contain, never cropped). */
  imageUrl: string;
  headline: string;
  subhead: string;
  cta: string;
  colors: MarketingVideoBrandColors;
  width: number;
  height: number;
}

/**
 * Build a single-still Remotion project for a poster that composites the EXACT
 * product image (object-fit contain, never cropped) onto a brand-designed
 * background with headline + CTA typography. Rendered via renderStill → PNG.
 * Guarantees the poster shows the user's real product — no AI re-drawing.
 */
export function buildMarketingPosterProject(spec: MarketingPosterSpec): BuiltRemotionProject {
  const width = Math.max(2, Math.round(spec.width));
  const height = Math.max(2, Math.round(spec.height));
  const colors = pickColors(spec.colors);
  const imageUrl = /^https?:\/\//i.test(spec.imageUrl) ? spec.imageUrl : '';

  const data = {
    imageUrl,
    headline: spec.headline || '',
    subhead: spec.subhead || '',
    cta: spec.cta || '',
    colors,
  };

  const packageJson = JSON.stringify(
    {
      name: 'novaarc-marketing-poster',
      version: '1.0.0',
      private: true,
      dependencies: { remotion: REMOTION_VERSION, react: '^18.3.1', 'react-dom': '^18.3.1' },
    },
    null,
    2,
  );

  const tsconfig = JSON.stringify(
    {
      compilerOptions: {
        target: 'ES2020',
        module: 'ESNext',
        moduleResolution: 'bundler',
        jsx: 'react-jsx',
        strict: false,
        esModuleInterop: true,
        skipLibCheck: true,
        lib: ['ES2020', 'DOM'],
      },
    },
    null,
    2,
  );

  const indexTs = `import { registerRoot } from 'remotion';
import { RemotionRoot } from './Root';
registerRoot(RemotionRoot);
`;

  const rootTsx = `import React from 'react';
import { Composition } from 'remotion';
import { MarketingPoster } from './MarketingPoster';

export const RemotionRoot: React.FC = () => {
  return (
    <Composition
      id="Main"
      component={MarketingPoster}
      durationInFrames={1}
      fps={1}
      width={${width}}
      height={${height}}
      defaultProps={{}}
    />
  );
};
`;

  const posterTsx = buildPosterComponent(data);

  return {
    files: {
      'package.json': packageJson,
      'tsconfig.json': tsconfig,
      'src/remotion/index.ts': indexTs,
      'src/remotion/Root.tsx': rootTsx,
      'src/remotion/MarketingPoster.tsx': posterTsx,
    },
    compositionId: 'Main',
    entry: 'src/remotion/index.ts',
    fps: 1,
    durationInFrames: 1,
  };
}

function buildPosterComponent(data: {
  imageUrl: string;
  headline: string;
  subhead: string;
  cta: string;
  colors: { primary: string; background: string; accent: string; text: string };
}): string {
  /**
   * All dynamic values are injected as JSON literals so user copy / URLs can never
   * break the generated TSX.
   */
  const DATA = JSON.stringify(data);

  return `import React from 'react';
import { AbsoluteFill, Img } from 'remotion';

const DATA = ${DATA} as {
  imageUrl: string;
  headline: string;
  subhead: string;
  cta: string;
  colors: { primary: string; background: string; accent: string; text: string };
};

const FONT_STACK =
  '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';

export const MarketingPoster: React.FC = () => {
  return (
    <AbsoluteFill style={{ backgroundColor: DATA.colors.background }}>
      {/* Brand-tinted backdrop */}
      <AbsoluteFill
        style={{
          background:
            'radial-gradient(circle at 50% 25%, ' + DATA.colors.primary + ' 0%, ' + DATA.colors.background + ' 75%)',
        }}
      />
      {/* Soft blurred fill of the product image so any letterboxing stays on-brand */}
      {DATA.imageUrl ? (
        <Img
          src={DATA.imageUrl}
          style={{
            position: 'absolute',
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            filter: 'blur(60px) brightness(0.4)',
            transform: 'scale(1.15)',
          }}
        />
      ) : null}

      {/* The REAL product, shown whole (contain), never cropped */}
      <AbsoluteFill style={{ justifyContent: 'center', alignItems: 'center', padding: '9% 9% 22% 9%' }}>
        {DATA.imageUrl ? (
          <Img
            src={DATA.imageUrl}
            style={{
              maxWidth: '100%',
              maxHeight: '100%',
              objectFit: 'contain',
              borderRadius: 12,
              boxShadow: '0 30px 90px rgba(0,0,0,0.5)',
            }}
          />
        ) : null}
      </AbsoluteFill>

      {/* Headline (top) */}
      <AbsoluteFill style={{ justifyContent: 'flex-start', alignItems: 'center', padding: '5%' }}>
        <div
          style={{
            fontFamily: FONT_STACK,
            fontWeight: 800,
            fontSize: '5.5vw',
            lineHeight: 1.05,
            color: DATA.colors.text,
            textAlign: 'center',
            textShadow: '0 4px 30px rgba(0,0,0,0.55)',
            letterSpacing: '-0.02em',
            maxWidth: '90%',
          }}
        >
          {DATA.headline}
        </div>
      </AbsoluteFill>

      {/* CTA (bottom) */}
      <AbsoluteFill style={{ justifyContent: 'flex-end', alignItems: 'center', padding: '6%' }}>
        <div style={{ textAlign: 'center' }}>
          {DATA.subhead ? (
            <div
              style={{
                fontFamily: FONT_STACK,
                fontWeight: 500,
                fontSize: '2.4vw',
                color: DATA.colors.text,
                opacity: 0.9,
                marginBottom: '2.5vh',
                textShadow: '0 2px 16px rgba(0,0,0,0.5)',
              }}
            >
              {DATA.subhead}
            </div>
          ) : null}
          {DATA.cta ? (
            <div
              style={{
                fontFamily: FONT_STACK,
                fontWeight: 700,
                fontSize: '2.6vw',
                color: '#ffffff',
                background: DATA.colors.accent,
                padding: '1.6vh 4vw',
                borderRadius: 999,
                display: 'inline-block',
                boxShadow: '0 10px 40px rgba(0,0,0,0.4)',
              }}
            >
              {DATA.cta}
            </div>
          ) : null}
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};
`;
}

function buildMainComponent(data: {
  scenes: { src: string; cropSafe: boolean }[];
  scriptScenes: Array<{
    id: string;
    type: string;
    src: string;
    cropSafe: boolean;
    durationSeconds: number;
    motion: string;
    text: string;
    subtext: string;
    textAnimation: string;
    transition: string;
  }>;
  headline: string;
  subhead: string;
  cta: string;
  colors: { primary: string; background: string; accent: string; text: string };
  audioUrl: string | null;
  heroClipUrl: string | null;
}): string {
  const DATA = JSON.stringify(data);

  return `import React from 'react';
import {
  AbsoluteFill,
  Audio,
  Img,
  Sequence,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';

const DATA = ${DATA} as {
  scenes: { src: string; cropSafe: boolean }[];
  scriptScenes: Array<{
    id: string;
    type: string;
    src: string;
    cropSafe: boolean;
    durationSeconds: number;
    motion: string;
    text: string;
    subtext: string;
    textAnimation: string;
    transition: string;
  }>;
  headline: string;
  subhead: string;
  cta: string;
  colors: { primary: string; background: string; accent: string; text: string };
  audioUrl: string | null;
  heroClipUrl: string | null;
};

const FONT_STACK =
  '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';

// Shared fade in/out for every scene.
const useFade = (frame: number, durationInFrames: number) =>
  Math.min(
    interpolate(frame, [0, 12], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }),
    interpolate(frame, [durationInFrames - 12, durationInFrames], [1, 0], {
      extrapolateLeft: 'clamp',
      extrapolateRight: 'clamp',
    }),
  );

/**
 * Crop-unsafe scene (flat artwork / posters): the WHOLE product is shown via
 * object-fit contain on a brand backdrop, with a gentle scale-only "breath" — no
 * panning and no cover-crop, so the artwork is never cut off.
 */
const ContainScene: React.FC<{ src: string; durationInFrames: number }> = ({ src, durationInFrames }) => {
  const frame = useCurrentFrame();
  const fade = useFade(frame, durationInFrames);
  const scale = interpolate(frame, [0, durationInFrames], [1.0, 1.05], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  return (
    <AbsoluteFill style={{ opacity: fade }}>
      {/* Soft blurred fill of the same image so letterbox bars stay on-brand */}
      <Img
        src={src}
        style={{
          position: 'absolute',
          width: '100%',
          height: '100%',
          objectFit: 'cover',
          filter: 'blur(24px) brightness(0.5)',
          transform: 'scale(1.1)',
        }}
      />
      <AbsoluteFill style={{ justifyContent: 'center', alignItems: 'center', padding: '6%' }}>
        <Img
          src={src}
          style={{
            maxWidth: '100%',
            maxHeight: '100%',
            objectFit: 'contain',
            transform: 'scale(' + scale + ')',
            boxShadow: '0 24px 80px rgba(0,0,0,0.45)',
          }}
        />
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

/**
 * Crop-safe scene (photographic / lifestyle): a safe Ken Burns zoom + gentle pan.
 * Scale stays >= 1 so cover never reveals edges, and the pan amplitude is small.
 */
const KenBurnsScene: React.FC<{ src: string; durationInFrames: number; index: number }> = ({
  src,
  durationInFrames,
  index,
}) => {
  const frame = useCurrentFrame();
  const fade = useFade(frame, durationInFrames);
  const scale = interpolate(frame, [0, durationInFrames], [1.08, 1.18], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  // Alternate pan direction per scene; small amplitude (cover has headroom at scale>1).
  const dir = index % 2 === 0 ? 1 : -1;
  const drift = interpolate(frame, [0, durationInFrames], [-12 * dir, 12 * dir], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  return (
    <AbsoluteFill style={{ opacity: fade }}>
      <Img
        src={src}
        style={{
          width: '100%',
          height: '100%',
          objectFit: 'cover',
          transform: 'scale(' + scale + ') translateX(' + drift + 'px)',
        }}
      />
      <AbsoluteFill
        style={{
          background:
            'linear-gradient(to top, ' + DATA.colors.background + 'cc 0%, transparent 45%, transparent 70%, ' +
            DATA.colors.background + '88 100%)',
        }}
      />
    </AbsoluteFill>
  );
};

const Scene: React.FC<{ scene: { src: string; cropSafe: boolean }; durationInFrames: number; index: number }> = ({
  scene,
  durationInFrames,
  index,
}) =>
  scene.cropSafe ? (
    <KenBurnsScene src={scene.src} durationInFrames={durationInFrames} index={index} />
  ) : (
    <ContainScene src={scene.src} durationInFrames={durationInFrames} />
  );

const TitleCard: React.FC<{ text: string; sub?: string }> = ({ text, sub }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const enter = spring({ frame, fps, config: { damping: 200 } });
  const y = interpolate(enter, [0, 1], [40, 0]);
  return (
    <AbsoluteFill style={{ justifyContent: 'center', alignItems: 'center', padding: '8%' }}>
      <div style={{ transform: 'translateY(' + y + 'px)', opacity: enter, textAlign: 'center' }}>
        <div
          style={{
            fontFamily: FONT_STACK,
            fontWeight: 800,
            fontSize: '5.2vw',
            lineHeight: 1.05,
            color: DATA.colors.text,
            textShadow: '0 4px 30px rgba(0,0,0,0.45)',
            letterSpacing: '-0.02em',
          }}
        >
          {text}
        </div>
        {sub ? (
          <div
            style={{
              fontFamily: FONT_STACK,
              fontWeight: 500,
              fontSize: '2.4vw',
              marginTop: '2.5vh',
              color: DATA.colors.text,
              opacity: 0.85,
            }}
          >
            {sub}
          </div>
        ) : null}
      </div>
    </AbsoluteFill>
  );
};

const CtaCard: React.FC<{ cta: string; brand: string }> = ({ cta, brand }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const pop = spring({ frame, fps, config: { damping: 180 } });
  const scale = interpolate(pop, [0, 1], [0.8, 1]);
  return (
    <AbsoluteFill style={{ justifyContent: 'center', alignItems: 'center' }}>
      <div style={{ transform: 'scale(' + scale + ')', opacity: pop, textAlign: 'center' }}>
        {brand ? (
          <div
            style={{
              fontFamily: FONT_STACK,
              fontWeight: 800,
              fontSize: '4.5vw',
              color: DATA.colors.text,
              marginBottom: '3vh',
              letterSpacing: '-0.02em',
            }}
          >
            {brand}
          </div>
        ) : null}
        <div
          style={{
            fontFamily: FONT_STACK,
            fontWeight: 700,
            fontSize: '2.6vw',
            color: '#ffffff',
            background: DATA.colors.accent,
            padding: '1.6vh 4vw',
            borderRadius: 999,
            display: 'inline-block',
            boxShadow: '0 10px 40px rgba(0,0,0,0.35)',
          }}
        >
          {cta || 'Shop now'}
        </div>
      </div>
    </AbsoluteFill>
  );
};

/**
 * Motion helper — returns a CSS transform for the image based on the scene's
 * motion type, animated over the scene's frame range.
 */
const useMotion = (motion: string, frame: number, dur: number) => {
  switch (motion) {
    case 'zoom_in': {
      const s = interpolate(frame, [0, dur], [1, 1.15], { extrapolateRight: 'clamp' });
      return { transform: 'scale(' + s + ')' };
    }
    case 'zoom_out': {
      const s = interpolate(frame, [0, dur], [1.15, 1], { extrapolateRight: 'clamp' });
      return { transform: 'scale(' + s + ')' };
    }
    case 'pan_left': {
      const x = interpolate(frame, [0, dur], [20, -20], { extrapolateRight: 'clamp' });
      return { transform: 'scale(1.1) translateX(' + x + 'px)' };
    }
    case 'pan_right': {
      const x = interpolate(frame, [0, dur], [-20, 20], { extrapolateRight: 'clamp' });
      return { transform: 'scale(1.1) translateX(' + x + 'px)' };
    }
    case 'ken_burns': {
      const s = interpolate(frame, [0, dur], [1.05, 1.18], { extrapolateRight: 'clamp' });
      const x = interpolate(frame, [0, dur], [-8, 8], { extrapolateRight: 'clamp' });
      return { transform: 'scale(' + s + ') translateX(' + x + 'px)' };
    }
    case 'reveal': {
      const o = interpolate(frame, [0, Math.min(dur, 18)], [0, 1], { extrapolateRight: 'clamp' });
      const s = interpolate(frame, [0, dur], [1.2, 1.05], { extrapolateRight: 'clamp' });
      return { opacity: o, transform: 'scale(' + s + ')' };
    }
    default:
      return {};
  }
};

/**
 * Text animation helper — returns style for the text element based on animation
 * type, driven by spring physics for organic movement.
 */
const useTextAnim = (anim: string, frame: number, fps: number) => {
  const enter = spring({ frame, fps, config: { damping: 120 } });
  switch (anim) {
    case 'fade_up': {
      const y = interpolate(enter, [0, 1], [50, 0]);
      return { opacity: enter, transform: 'translateY(' + y + 'px)' };
    }
    case 'slide_left': {
      const x = interpolate(enter, [0, 1], [120, 0]);
      return { opacity: enter, transform: 'translateX(' + x + 'px)' };
    }
    case 'slide_right': {
      const x = interpolate(enter, [0, 1], [-120, 0]);
      return { opacity: enter, transform: 'translateX(' + x + 'px)' };
    }
    case 'pop': {
      const popSpring = spring({ frame, fps, config: { damping: 80, mass: 0.6 } });
      const s = interpolate(popSpring, [0, 1], [0.4, 1]);
      return { opacity: popSpring, transform: 'scale(' + s + ')' };
    }
    case 'typewriter': {
      const pct = interpolate(frame, [4, Math.max(8, frame + 12)], [0, 100], { extrapolateRight: 'clamp' });
      return { opacity: 1, clipPath: 'inset(0 ' + (100 - pct) + '% 0 0)' };
    }
    default:
      return { opacity: 1 };
  }
};

/**
 * Transition overlay — renders a fade/wipe layer at the start of a scene based
 * on the transition type.
 */
const TransitionOverlay: React.FC<{ type: string; dur: number }> = ({ type, dur }) => {
  const frame = useCurrentFrame();
  const transFrames = Math.min(dur, 12);
  if (type === 'fade_black') {
    const o = interpolate(frame, [0, transFrames], [1, 0], { extrapolateRight: 'clamp' });
    return <AbsoluteFill style={{ backgroundColor: '#000', opacity: o, zIndex: 50 }} />;
  }
  if (type === 'wipe_left') {
    const pct = interpolate(frame, [0, transFrames], [100, 0], { extrapolateRight: 'clamp' });
    return (
      <AbsoluteFill
        style={{
          backgroundColor: DATA.colors.background,
          clipPath: 'inset(0 0 0 ' + (100 - pct) + '%)',
          zIndex: 50,
        }}
      />
    );
  }
  if (type === 'zoom_through') {
    const o = interpolate(frame, [0, transFrames], [0.6, 0], { extrapolateRight: 'clamp' });
    const s = interpolate(frame, [0, transFrames], [1.5, 1], { extrapolateRight: 'clamp' });
    return (
      <AbsoluteFill
        style={{
          backgroundColor: DATA.colors.background,
          opacity: o,
          transform: 'scale(' + s + ')',
          zIndex: 50,
        }}
      />
    );
  }
  return null;
};

/**
 * A single scripted scene — renders the product image with the scripted motion,
 * text overlays with animation, and a transition overlay.
 */
const ScriptedScene: React.FC<{
  scene: (typeof DATA.scriptScenes)[0];
  durationInFrames: number;
}> = ({ scene, durationInFrames }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const motionStyle = useMotion(scene.motion, frame, durationInFrames);
  const textStyle = useTextAnim(scene.textAnimation, frame, fps);

  const imgFit = scene.cropSafe ? 'cover' : 'contain';
  const fadeOut = interpolate(frame, [durationInFrames - 8, durationInFrames], [1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  return (
    <AbsoluteFill style={{ opacity: fadeOut }}>
      <TransitionOverlay type={scene.transition} dur={durationInFrames} />

      {/* Blurred background fill for contain-fit images */}
      {!scene.cropSafe && (
        <Img
          src={scene.src}
          style={{
            position: 'absolute',
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            filter: 'blur(24px) brightness(0.4)',
            transform: 'scale(1.1)',
          }}
        />
      )}

      {/* Product image with scripted motion */}
      <AbsoluteFill style={{ justifyContent: 'center', alignItems: 'center' }}>
        <Img
          src={scene.src}
          style={{
            width: '100%',
            height: '100%',
            objectFit: imgFit,
            ...motionStyle,
          }}
        />
      </AbsoluteFill>

      {/* Vignette for cinematic depth (lightweight — static gradient, no per-frame computation) */}
      <AbsoluteFill
        style={{
          background: 'radial-gradient(ellipse at center, transparent 50%, ' + DATA.colors.background + '99 100%)',
          pointerEvents: 'none',
        }}
      />

      {/* Gradient overlay for text readability */}
      {(scene.text || scene.subtext) && (
        <AbsoluteFill
          style={{
            background:
              'linear-gradient(to top, ' +
              DATA.colors.background +
              'dd 0%, transparent 50%, transparent 70%, ' +
              DATA.colors.background +
              '66 100%)',
          }}
        />
      )}

      {/* Text overlays with animated entrance */}
      {(scene.text || scene.subtext) && (
        <AbsoluteFill
          style={{
            justifyContent: scene.type === 'cta' ? 'center' : 'flex-end',
            alignItems: 'center',
            padding: '8%',
          }}
        >
          <div style={{ textAlign: 'center', ...textStyle }}>
            {scene.text && (
              <div
                style={{
                  fontFamily: FONT_STACK,
                  fontWeight: 800,
                  fontSize: scene.type === 'cta' ? '5vw' : '4.5vw',
                  color: DATA.colors.text,
                  textShadow: '0 4px 30px rgba(0,0,0,0.5)',
                  letterSpacing: '-0.02em',
                  lineHeight: 1.1,
                  marginBottom: scene.type === 'cta' ? '3vh' : '1.5vh',
                }}
              >
                {scene.text}
              </div>
            )}
            {scene.subtext && (
              <div
                style={{
                  fontFamily: FONT_STACK,
                  fontWeight: 500,
                  fontSize: '2.2vw',
                  color: DATA.colors.text,
                  opacity: 0.85,
                }}
              >
                {scene.subtext}
              </div>
            )}
            {scene.type === 'cta' && (
              <div
                style={{
                  marginTop: '2.5vh',
                  fontFamily: FONT_STACK,
                  fontWeight: 700,
                  fontSize: '2.4vw',
                  color: '#fff',
                  background: DATA.colors.accent,
                  padding: '1.4vh 3.5vw',
                  borderRadius: 999,
                  display: 'inline-block',
                  boxShadow: '0 8px 30px rgba(0,0,0,0.35)',
                }}
              >
                {scene.text || 'Shop now'}
              </div>
            )}
          </div>
        </AbsoluteFill>
      )}
    </AbsoluteFill>
  );
};

export const MarketingVideo: React.FC = () => {
  const { durationInFrames, fps } = useVideoConfig();
  const hasScript = DATA.scriptScenes && DATA.scriptScenes.length > 0;

  if (hasScript) {
    let offset = 0;
    return (
      <AbsoluteFill style={{ backgroundColor: DATA.colors.background }}>
        {DATA.audioUrl ? <Audio src={DATA.audioUrl} /> : null}
        <AbsoluteFill
          style={{
            background:
              'radial-gradient(circle at 50% 30%, ' +
              DATA.colors.primary +
              ' 0%, ' +
              DATA.colors.background +
              ' 70%)',
          }}
        />
        {DATA.scriptScenes.map((scene, i) => {
          const sceneDur = Math.round(scene.durationSeconds * fps);
          const from = offset;
          offset += sceneDur;
          const overlap = i < DATA.scriptScenes.length - 1 ? 8 : 0;
          return (
            <Sequence key={scene.id} from={from} durationInFrames={sceneDur + overlap}>
              <ScriptedScene scene={scene} durationInFrames={sceneDur + overlap} />
            </Sequence>
          );
        })}
      </AbsoluteFill>
    );
  }

  /* Legacy fallback — basic Ken Burns when no script is provided. */
  const intro = Math.round(fps * 1.6);
  const outro = Math.round(fps * 2.0);
  const scenes = DATA.scenes.length > 0 ? DATA.scenes : [];
  const bodyFrames = Math.max(fps, durationInFrames - intro - outro);
  const count = Math.max(1, scenes.length);
  const per = Math.max(Math.round(fps * 0.8), Math.floor(bodyFrames / count));

  return (
    <AbsoluteFill style={{ backgroundColor: DATA.colors.background }}>
      {DATA.audioUrl ? <Audio src={DATA.audioUrl} /> : null}
      <AbsoluteFill
        style={{
          background:
            'radial-gradient(circle at 50% 30%, ' +
            DATA.colors.primary +
            ' 0%, ' +
            DATA.colors.background +
            ' 70%)',
        }}
      />
      {scenes.map((scene, i) => (
        <Sequence key={i} from={intro + i * per} durationInFrames={per + 14}>
          <Scene scene={scene} durationInFrames={per + 14} index={i} />
        </Sequence>
      ))}
      <Sequence from={0} durationInFrames={intro + Math.round(fps * 0.8)}>
        <TitleCard text={DATA.headline} sub={DATA.subhead} />
      </Sequence>
      <Sequence from={durationInFrames - outro} durationInFrames={outro}>
        <CtaCard cta={DATA.cta} brand={DATA.headline} />
      </Sequence>
    </AbsoluteFill>
  );
};
`;
}

// ── Video stitch project (concatenate AI-generated video chunks + audio) ────

export interface VideoStitchSpec {
  clipUrls: string[];
  clipDurations: number[];
  audioUrl: string | null;
  width: number;
  height: number;
  fps: number;
}

/**
 * Build a minimal Remotion project that plays AI-generated video clips in
 * sequence with optional background music. Used to stitch multiple ≤15s AI video
 * chunks into a single long marketing video. The renderer only needs to
 * transcode (no complex scene composition), so it's fast.
 */
export function buildVideoStitchProject(spec: VideoStitchSpec): BuiltRemotionProject {
  const fps = spec.fps || 24;
  const width = Math.max(2, Math.round(spec.width));
  const height = Math.max(2, Math.round(spec.height));
  const totalDuration = spec.clipDurations.reduce((a, b) => a + b, 0);
  const durationInFrames = Math.max(fps, Math.round(totalDuration * fps));

  const data = {
    clips: spec.clipUrls.map((url, i) => ({
      url,
      durationFrames: Math.round(spec.clipDurations[i] * fps),
    })),
    audioUrl: spec.audioUrl,
  };

  const packageJson = JSON.stringify(
    {
      name: 'novaarc-video-stitch',
      version: '1.0.0',
      private: true,
      dependencies: {
        remotion: REMOTION_VERSION,
        react: '^18.3.1',
        'react-dom': '^18.3.1',
      },
    },
    null,
    2,
  );

  const tsconfig = JSON.stringify(
    {
      compilerOptions: {
        target: 'ES2020',
        module: 'ESNext',
        moduleResolution: 'bundler',
        jsx: 'react-jsx',
        strict: false,
        esModuleInterop: true,
        skipLibCheck: true,
        lib: ['ES2020', 'DOM'],
      },
    },
    null,
    2,
  );

  const indexTs = `import { registerRoot } from 'remotion';
import { StitchRoot } from './StitchRoot';
registerRoot(StitchRoot);
`;

  const rootTsx = `import React from 'react';
import { Composition } from 'remotion';
import { StitchedVideo } from './StitchedVideo';

export const StitchRoot: React.FC = () => {
  return (
    <Composition
      id="Main"
      component={StitchedVideo}
      durationInFrames={${durationInFrames}}
      fps={${fps}}
      width={${width}}
      height={${height}}
      defaultProps={{}}
    />
  );
};
`;

  const DATA = JSON.stringify(data);

  const mainTsx = `import React from 'react';
import { AbsoluteFill, Audio, OffthreadVideo, Sequence } from 'remotion';

const DATA = ${DATA} as {
  clips: { url: string; durationFrames: number }[];
  audioUrl: string | null;
};

export const StitchedVideo: React.FC = () => {
  let offset = 0;
  return (
    <AbsoluteFill style={{ backgroundColor: '#000' }}>
      {DATA.audioUrl ? <Audio src={DATA.audioUrl} /> : null}
      {DATA.clips.map((clip, i) => {
        const from = offset;
        offset += clip.durationFrames;
        return (
          <Sequence key={i} from={from} durationInFrames={clip.durationFrames}>
            <OffthreadVideo
              src={clip.url}
              style={{ width: '100%', height: '100%', objectFit: 'cover' }}
            />
          </Sequence>
        );
      })}
    </AbsoluteFill>
  );
};
`;

  return {
    files: {
      'package.json': packageJson,
      'tsconfig.json': tsconfig,
      'src/remotion/index.ts': indexTs,
      'src/remotion/StitchRoot.tsx': rootTsx,
      'src/remotion/StitchedVideo.tsx': mainTsx,
    },
    compositionId: 'Main',
    entry: 'src/remotion/index.ts',
    fps,
    durationInFrames,
  };
}
