/**
 * Build Mode registry — the catalogue of project types a user can pick from the
 * home composer and the in-chat picker (Website, Mobile, Design, Slides, Data
 * Visualization, Spreadsheet, Animation, Video, 3D Game, Document).
 *
 * This file is intentionally framework- and server-free so it can be imported by
 * BOTH the client (to render the chip selector / picker) and the server (to look
 * up labels and validate the selected mode). The heavy, server-only per-mode
 * SYSTEM PROMPTS live in `app/lib/.server/llm/skills/build-modes.ts`, keyed by the
 * same ids.
 */

export type BuildMode =
  | 'auto'
  | 'website'
  | 'mobile'
  | 'design'
  | 'slides'
  | 'dataviz'
  | 'spreadsheet'
  | 'animation'
  | 'video'
  | 'game3d'
  | 'document';

export interface BuildModeMeta {
  id: BuildMode;
  /** Short label shown on the chip. */
  label: string;
  /** Phosphor icon class (UnoCSS `i-ph:*`). */
  icon: string;
  /** One-line description shown in tooltips / menus. */
  description: string;
  /** Placeholder text for the composer when this mode is active. */
  placeholder: string;
  /** Accent colour (hex) used for the launcher tile / chip. */
  color: string;
}

/**
 * The selectable modes, in display order. `auto` is the implicit default (no chip
 * selected) and is therefore NOT part of this list — the system decides the build
 * shape from the prompt as it does today.
 */
export const BUILD_MODES: BuildModeMeta[] = [
  {
    id: 'website',
    label: 'Website',
    icon: 'i-ph:browser-bold',
    description: 'Marketing site, landing page, or multi-section web app.',
    placeholder: 'Describe the website you want to build…',
    color: '#0ea5e9',
  },
  {
    id: 'mobile',
    label: 'Mobile',
    icon: 'i-ph:device-mobile-bold',
    description: 'Mobile app or clickable multi-screen mobile prototype.',
    placeholder: 'Describe the mobile app you want to build…',
    color: '#22c55e',
  },
  {
    id: 'design',
    label: 'Design',
    icon: 'i-ph:pen-nib-bold',
    description: 'A complete brand design system: colors, type, components.',
    placeholder: 'Describe the brand or design system you want…',
    color: '#ec4899',
  },
  {
    id: 'slides',
    label: 'Slides',
    icon: 'i-ph:cards-bold',
    description: 'A presentation deck rendered as interactive HTML slides.',
    placeholder: 'Describe the presentation or pitch deck you want…',
    color: '#f97316',
  },
  {
    id: 'dataviz',
    label: 'Data Visualization',
    icon: 'i-ph:chart-bar-bold',
    description: 'A dashboard with charts, KPIs, and data tables.',
    placeholder: 'Describe the dashboard or data viz you want…',
    color: '#14b8a6',
  },
  {
    id: 'spreadsheet',
    label: 'Spreadsheet',
    icon: 'i-ph:table-bold',
    description: 'An interactive spreadsheet / grid with formulas.',
    placeholder: 'Describe the spreadsheet or data grid you want…',
    color: '#84cc16',
  },
  {
    id: 'animation',
    label: 'Animation',
    icon: 'i-ph:play-circle-bold',
    description: 'A motion-graphics / cinematic animated experience.',
    placeholder: 'Animate a story, explainer, or demo…',
    color: '#a855f7',
  },
  {
    id: 'video',
    label: 'Video',
    icon: 'i-ph:film-slate-bold',
    description: 'A promo video — AI-generated clips + animated scenes.',
    placeholder: 'Describe the promo video you want…',
    color: '#ef4444',
  },
  {
    id: 'game3d',
    label: '3D Game',
    icon: 'i-ph:game-controller-bold',
    description: 'A browser game or interactive 3D scene.',
    placeholder: 'Describe the game or 3D experience you want…',
    color: '#6366f1',
  },
  {
    id: 'document',
    label: 'Document',
    icon: 'i-ph:file-text-bold',
    description: 'A long-form document, report, or article page.',
    placeholder: 'Describe the document or report you want…',
    color: '#64748b',
  },
];

const BUILD_MODE_IDS = new Set<BuildMode>(['auto', ...BUILD_MODES.map((m) => m.id)]);

/**
 * Direct-start launchers shown alongside the build modes on the home composer.
 * Unlike build modes (which set the composer mode and need a prompt), these route
 * the user straight into a specialised workspace's own intake flow.
 */
export interface LauncherMeta {
  id: string;
  label: string;
  icon: string;
  description: string;
  color: string;
  /** Where clicking the tile takes the user. */
  href: string;
}

export const PROJECT_LAUNCHERS: LauncherMeta[] = [
  {
    id: 'robotics',
    label: 'Robotics',
    icon: 'i-ph:robot-bold',
    description: 'Design a hardware build: parts, wiring, mechanics, firmware.',
    color: '#f59e0b',
    href: '/robotics/new',
  },
  {
    id: 'marketing',
    label: 'Marketing',
    icon: 'i-ph:megaphone-bold',
    description: 'Connect a store URL and spin up a marketing org.',
    color: '#d946ef',
    href: '/marketing/new',
  },
];

/** Narrow an arbitrary string to a valid BuildMode, defaulting to 'auto'. */
export function normalizeBuildMode(value: string | null | undefined): BuildMode {
  const v = (value ?? '').trim().toLowerCase();
  return BUILD_MODE_IDS.has(v as BuildMode) ? (v as BuildMode) : 'auto';
}

export function getBuildModeMeta(mode: BuildMode): BuildModeMeta | null {
  return BUILD_MODES.find((m) => m.id === mode) ?? null;
}

/**
 * Build modes that are purely client-side (Remotion videos/animations, slide decks,
 * design systems, documents, canvas games, spreadsheets) and therefore NEVER need a
 * server database. Used to suppress the automatic DB connection + auth/migration
 * instruction that would otherwise derail these builds.
 */
export const NON_DB_BUILD_MODES: readonly BuildMode[] = [
  'video',
  'animation',
  'slides',
  'design',
  'document',
  'game3d',
  'spreadsheet',
];

export function buildModeNeedsNoDatabase(mode: BuildMode): boolean {
  return NON_DB_BUILD_MODES.includes(mode);
}

/**
 * Build modes rendered with Remotion (React-based video compositions). These need
 * audio/video wired via Remotion's <Audio>/<OffthreadVideo> components — NOT raw
 * HTML <audio>/<video> tags — so asset guidance must adapt for them.
 */
export const REMOTION_BUILD_MODES: readonly BuildMode[] = ['video', 'animation'];

export function buildModeUsesRemotion(mode: BuildMode): boolean {
  return REMOTION_BUILD_MODES.includes(mode);
}
