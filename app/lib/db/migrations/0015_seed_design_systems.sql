-- Migration 0015: Seed 20 curated design systems
-- content_agent = compressed brand contract (~600 tokens each).
-- Derived from open-design project (Apache-2.0) and public brand guidelines.

INSERT OR IGNORE INTO design_systems (id, slug, name, category, thumbnail_color, content_agent) VALUES

-- 1. Linear
('ds_linear', 'linear', 'Linear', 'brand', '#5E6AD2',
'<design_system name="Linear">
Aesthetic: Dense, precision-engineered dark UI. Every pixel earns its place.
Colors: Base #08090a, surface #111214, raised #1a1c20. Border rgba(255,255,255,0.08). Accent #5E6AD2 (electric violet) — used sparingly, max 2 visible uses per screen. Text: primary #F2F2F3, secondary #9A9AAF, muted #6B6B7B.
Typography: Inter. Display -0.03em tracking, negative. H1 -0.02em. Body 0. Labels 0.02em. ALL CAPS 0.08em minimum. Weights: 400 read / 510 UI / 590 headings.
Components: Cards = no border-radius, 1px border rgba(255,255,255,0.08), no shadows. Buttons = flat, 4px radius, 28-32px height, 0.02em label tracking. Icons: 1.5px stroke, Phosphor or Lucide. No filled icons.
Layout: Grid-based. Generous negative space. No decorative dividers. Sidebar 240px, content area 100% minus sidebar.
Motion: 100-150ms ease-out. No bouncy springs. Subtle translate-y on hover (-1px). Focus rings: 2px offset, accent color.
Do: Dense information density. Keyboard-first. Real data in demos. Tight spacing on interactive elements.
Don''t: Rounded cards. Colored left-border tiles. Emoji. Purple→blue gradients. More than 2 accent touches per screen.
</design_system>'),

-- 2. Stripe
('ds_stripe', 'stripe', 'Stripe', 'brand', '#635BFF',
'<design_system name="Stripe">
Aesthetic: Clean, trustworthy fintech. Light by default, extremely refined detail work.
Colors: Base #ffffff, surface #f6f9fc, raised #eef2f7. Border #e3e8ee. Accent #635BFF (indigo-violet, unique Stripe purple — allowed here because it IS the brand). Text: primary #0a2540, secondary #425466, muted #8898aa.
Typography: -apple-system / system-ui primary. Headings: 600 weight, -0.02em tracking. Body: 400 / 16px / 1.6 line-height. Labels: 500 weight, 0.02em tracking. ALL CAPS: 0.1em.
Components: Cards = 8px radius, 1px border #e3e8ee, box-shadow 0 2px 8px rgba(0,0,0,0.05). Buttons = 6px radius, 500 weight, 36-40px height. Form inputs = 6px radius, 1px border #cfd7df, focus border #635BFF + 0 0 0 3px rgba(99,91,255,0.15). Badges = pill shape, colored bg at 12% opacity.
Layout: Max content width 1140px. Clean columns. Generous padding 24-48px. No full-bleed dark sections on light pages.
Motion: 200ms ease. Hover: box-shadow increase. Button press: scale(0.98).
Do: Real pricing numbers. Real API examples. Consistent form layouts. Proper error messages.
Don''t: Default indigo (use the specific Stripe purple). Lorem ipsum. Random hero gradients. Misleading metrics.
</design_system>'),

-- 3. Vercel
('ds_vercel', 'vercel', 'Vercel', 'brand', '#000000',
'<design_system name="Vercel">
Aesthetic: Monochromatic minimal. Black and white as the only palette. Accent as pure white-on-black or inverted.
Colors: Dark mode (primary): Base #000, surface #111, raised #222. Border rgba(255,255,255,0.1). Text: primary #fff, secondary #888, muted #444. Accent = white (for CTAs on black bg). Light mode: exact inverse.
Typography: Geist (--font-geist-sans) primary. Geist Mono for code. Display: 56-72px, -0.04em tracking, 600-700 weight. H1: -0.03em, 36-48px. Body: 16px, 0 tracking, 400 weight. No third typeface.
Components: Cards = no visible border on same-tone bg, use depth via bg-surface. Buttons = black bg / white text or white bg / black text. 0px radius (square) or 6px (soft). Never pill-shaped for primary actions. Code blocks = bg #111, monospace, 13px.
Layout: Extreme whitespace. 80px+ section padding. Single-column content paths. Grid only for feature showcases.
Motion: 150ms ease. Hover: opacity shift 0.6→1 or scale 0.98→1. No color transitions. No rotation. Deployment timeline: sequential step reveal.
Do: Monochrome palette discipline. Real deploy logs, real terminal output. Keyboard shortcuts shown. Precise microcopy.
Don''t: Any color accent. Gradients (unless brand black→gray). Stock photos. Rounded pill buttons. Emoji feature bullets.
</design_system>'),

-- 4. Notion
('ds_notion', 'notion', 'Notion', 'brand', '#000000',
'<design_system name="Notion">
Aesthetic: Document-first, calm productivity. Feels like a well-designed notebook.
Colors: Base #ffffff (light) / #191919 (dark). Surface #f7f7f7 / #252525. Border #e9e9e7 / #373737. Text: primary #37352f / #fffffe, secondary #787774 / #9b9b97. Accent: red #eb5757 for urgent, blue #2383e2 for links, no general accent color.
Typography: ui-sans-serif, system stack primary. Headings: 600 weight. Specific Notion H1: 1.875rem, H2: 1.5rem, H3: 1.25rem. Body: 1rem / 1.6 line-height. Inline code: monospace 0.875em, bg rgba(135,131,120,0.15), 3px radius.
Components: Sidebar = 240px, icon + label items, 4px radius on hover. Database views = table (rows 34px), board (card 200px), calendar. Toggles = chevron + indent on open. Callout blocks = icon + colored bg. Tags/badges = pill, very light tint.
Layout: Content max-width 900px centered with 96px side gutters. Nested blocks indented 24px/level. Full-width toggle available. Header optional.
Do: Real document content. Consistent icon weight (24px, 1.5px stroke). Block-based structure. Clean empty states.
Don''t: Hero gradients. Colored sidebar backgrounds. Large CTA buttons everywhere. Heavy shadows.
</design_system>'),

-- 5. Anthropic / Claude
('ds_anthropic', 'anthropic', 'Anthropic', 'brand', '#D97757',
'<design_system name="Anthropic">
Aesthetic: Warm, humanistic AI. Earthy tones convey trust and approachability. Minimal chrome, maximum content.
Colors: Base #f5f0e8 (warm cream), surface #ede8de, border rgba(0,0,0,0.08). Dark version: #1a1814, #252320. Accent #D97757 (warm terra cotta) — 1 primary touch max. Text: primary #1a1814, secondary #5a5650, muted #9a9590.
Typography: Tiempos Text (serif) for body/prose. Söhne (or system-ui) for UI chrome and labels. Display: Tiempos, 600 weight, -0.02em. Body prose: 18px, 1.7 line-height. UI labels: Söhne 400, 0.02em tracking.
Components: Chat interface = full-height, left sidebar 260px with conversation list. Message bubbles = no bubble shape; flat left-aligned blocks. Code blocks = #2d2d2d bg, monospace, 13px. CTAs = solid warm-dark button, 8px radius. No floating elements.
Layout: Single-column focused content. 720px max prose width. Conversation = 80% of viewport. Side panel collapsible.
Do: Prose-quality writing in UI labels. Real conversation examples. Warm colors throughout. Humanistic language ("Claude thinks" vs "AI is processing").
Don''t: Default blue/purple accent. Robotic copy. Heavy chrome. Gradient backgrounds. Tech-bro dashboard aesthetic.
</design_system>'),

-- 6. Cursor
('ds_cursor', 'cursor', 'Cursor', 'brand', '#6C6C6C',
'<design_system name="Cursor">
Aesthetic: Code-editor dark. Precise, functional. No ornamentation.
Colors: Base #1c1c1c, surface #252525, raised #2d2d2d. Border rgba(255,255,255,0.07). Accent #a0a0a0 (neutral mid-gray) for interactive states; avoid color accents. Text: primary #d4d4d4, secondary #858585, muted #545454.
Typography: Monospace (Geist Mono / SF Mono / Fira Code) for all code and file paths. Sans-serif for menus and labels only. Label size: 12-13px. 0.02em tracking on labels. No large display text.
Components: File tree = 24px row height, 12px icons, hover bg-raised. Editor panels = 0px border-radius, clean tab bar. Inline diff = green/red bg at 15% opacity. Command palette = full-width overlay, 10px radius, heavy blur backdrop. Status bar = 22px height, tiny labels.
Layout: IDE layout. Sidebar 220px. Editor fills remaining. Panel (terminal/output) bottom third. Everything keyboard-navigable.
Motion: Instant or 80ms. No animation in the editor area. Overlay panels: 100ms fade. No springs.
Do: Keyboard shortcuts everywhere. Monospace throughout. Real code snippets. Status indicators. File path breadcrumbs.
Don''t: Colorful accent. Decorative illustrations. Hero sections. Non-monospace headings. Any rounded panel cards.
</design_system>'),

-- 7. Supabase
('ds_supabase', 'supabase', 'Supabase', 'brand', '#3ECF8E',
'<design_system name="Supabase">
Aesthetic: Developer-friendly dark with a green signature. Technical but approachable.
Colors: Base #1c1c1c, surface #282828, raised #333. Border rgba(255,255,255,0.08). Accent #3ECF8E (bright green) — used for success states, CTAs, connection indicators. Text: primary #ededed, secondary #a0a0a0, muted #666.
Typography: Custom Stack: "Circular", -apple-system, sans-serif. Headings 600 weight, -0.01em tracking. Body 400 / 16px / 1.6. Code: Fira Code / monospace, 14px.
Components: Dashboard sidebar = 256px, icons + labels, active item = green bg at 15% + green text. Data table = dense, 36px rows, sticky header, hover bg-raised. CLI blocks = dark terminal style, green prompt symbol. Connection badges = green pill "Connected" / red "Error". Form inputs = 6px radius, 1px border rgba(255,255,255,0.1), focus border #3ECF8E.
Layout: Dashboard layout. Sidebar + main content. Tables take full available width. SQL editor = two-pane (query | results).
Do: Real SQL. Real API keys (masked). Terminal aesthetics. Green for all "success/connected/running" states.
Don''t: Use green for decorative purposes. Purple/indigo as accent. Colorful hero gradients. Non-technical stock photos.
</design_system>'),

-- 8. GitHub
('ds_github', 'github', 'GitHub', 'brand', '#238636',
'<design_system name="GitHub">
Aesthetic: Utilitarian. Trusted, familiar, dense information architecture.
Colors: Dark: Base #0d1117, surface #161b22, raised #21262d. Border rgba(240,246,252,0.1). Accent #238636 (green for actions/success) and #1f6feb (blue for links). Text: primary #e6edf3, secondary #8b949e, muted #6e7681.
Typography: system-ui, -apple-system, sans-serif. Headings: 600. Body: 14px / 1.5. Code: SFMono, Consolas, monospace, 12px. Diff: monospace, additions green bg, deletions red bg.
Components: PR card = 1px border, 6px radius, status badge (open=green, merged=purple, closed=red). File tree = compact 28px rows. Code blocks = dark bg, line numbers. Buttons = solid primary (green), outline secondary. Tabs = underline style, no box. Labels = pill chips 12px, colored bg.
Layout: Max 1280px, two-column (tree + content). Repository header full width. Sidebar 296px fixed. Dense vertical rhythm.
Do: Real filenames. Real commit messages. Status chips with real states. Monospace for all code. Line numbers in code blocks.
Don''t: Large hero sections. Colorful gradients. Stock photos. Emoji in UI chrome. Wide line-height on dense tables.
</design_system>'),

-- 9. Shadcn/ui
('ds_shadcn', 'shadcn-ui', 'shadcn/ui', 'brand', '#18181b',
'<design_system name="shadcn/ui">
Aesthetic: Neutral, composable, nothing gets in the way. System for building systems.
Colors (using CSS vars): --background: 0 0% 100% / --foreground: 240 10% 3.9%. Card: --card: 0 0% 100% / --card-foreground: 240 10% 3.9%. Primary: --primary: 240 5.9% 10%. Accent: --accent: 240 4.8% 95.9%. Muted: --muted: 240 4.8% 95.9% / --muted-foreground: 240 3.8% 46.1%. Border: --border: 240 5.9% 90%. All as HSL values.
Typography: Inter (primary), system-ui fallback. H1 2.25rem / 2.5rem line-height / 700. H2 1.875rem / 700. H3 1.5rem / 600. Body 14px / 1.5. Small 13px. Labels 12px / 500 / 0.02em.
Components: All use Radix UI primitives. Button: 8px radius, variants = default/secondary/outline/ghost/destructive. Input: 8px radius, 36px height, focus ring 2px offset accent. Card: border + 8px radius + padding 24px. Dialog: 16px radius overlay. Badge: pill / 4px radius. Dropdown: 8px radius popover.
Do: Use CSS vars. Follow Radix semantic. Consistent 8px radius. Real component props. Accessible by default.
Don''t: Override with raw colors. Mix radius values. Skip focus states. Use colored left-border cards (classic AI slop).
</design_system>'),

-- 10. Apple HIG
('ds_apple', 'apple-hig', 'Apple HIG', 'brand', '#0071e3',
'<design_system name="Apple HIG">
Aesthetic: Calm, layered, translucent. Human-centered. Feels native to the OS.
Colors: systemBlue #0071e3, systemGreen #34c759, systemRed #ff3b30, systemOrange #ff9500, systemYellow #ffcc00. Background primary: rgba(28,28,30,0.9) dark, rgba(242,242,247,0.9) light. Materials: ultraThinMaterial (blur 40px, bg 20% opacity), regularMaterial, thickMaterial.
Typography: SF Pro Display (headings) / SF Pro Text (body) / SF Mono (code). iOS: Title 1 = 28px/700, Title 2 = 22px/700, Headline = 17px/600, Body = 17px/400, Caption 1 = 12px/400. Letter-spacing: Display -0.5px, Body +0.2px. Never exceed 2 typefaces.
Components: Navigation Bar = 44px tall, blur bg, title centered or left. Tab Bar = 49px, icon + 10px label below. Sheets = bottom-sheet 30px top radius, handle indicator. Cards = 16px radius, shadow or border. Buttons = 44px min touch target, filled/tinted/plain/bordered variants. Alerts = centered modal, system font. Toggle/Switch = native appearance.
Layout: 16px side margins on 375px width. 8px base grid. Grouped table insets 16px. Safe area: bottom 34px iPhone, top 44px.
Do: 44px minimum touch targets. System colors. Translucent materials. VoiceOver semantics. Native-feeling motion (400ms spring).
Don''t: Web-style borders everywhere. Custom alert dialogs. Tiny tap targets. Non-system fonts on mobile. Flat card grids without depth.
</design_system>'),

-- 11. Figma
('ds_figma', 'figma', 'Figma', 'brand', '#1ABCFE',
'<design_system name="Figma">
Aesthetic: Tool-chrome dark UI. Precise, pixel-dense, brand colors used purposefully.
Colors: Base #2c2c2c, surface #383838, panel #1e1e1e. Accent: Figma gradient (#1ABCFE blue, #0ACF83 green, #FF7262 red, #F24E1E orange) — use only one at a time as highlight. Border rgba(255,255,255,0.1). Text: primary #e5e5e5, secondary #a0a0a0.
Typography: Inter throughout. UI: 11-12px / 500 weight / 0.02em tracking. Labels: 11px uppercase 0.06em. Input values: 12px monospace. No display type needed.
Components: Inspector panels = right sidebar, 256px, collapsible sections. Toolbar icons = 16px, 1.5px stroke. Selection handles = blue 8px square. Property inputs = 30px height, 4px radius. Context menus = 200px min width, 28px rows. Color swatches = 24px circles. Layers panel = tree, 24px rows.
Layout: Tool application layout. Toolbar top 40px. Left panel 240px (layers). Right panel 240px (properties). Canvas = remaining. No max-width.
Do: Tool-density information. Icon-heavy UI. Real property values. Keyboard shortcut hints. Panel section headers in UPPERCASE 0.08em.
Don''t: Marketing aesthetics in tool chrome. Large rounded cards. Colorful hero sections inside the tool. Decorative gradients in panels.
</design_system>'),

-- 12. Tailwind / Tailwind UI
('ds_tailwind', 'tailwind', 'Tailwind UI', 'brand', '#38BDF8',
'<design_system name="Tailwind UI">
Aesthetic: Clean, modern utility-first. Flexible aesthetic anchored by the Tailwind color system — but thoughtfully chosen, not defaulted.
Colors: Use slate as the neutral (not zinc, not gray). Primary text: slate-900 (dark) / slate-100 (light). Secondary: slate-500. Border: slate-200 / slate-700. Background: white / slate-950. Accent: pick ONE intentional color from Tailwind palette — sky-500, emerald-500, violet-600, rose-500. NOT indigo (too overused).
Typography: Inter or system-ui. Headings: font-semibold (600) or font-bold (700). Body: font-normal (400), text-base (16px). Labels: font-medium (500), text-sm (14px). Tracking: normal for body, tight (-0.025em) for large headings, wider (0.05em) for uppercase labels.
Components: Stack layout (py-12 sections). Cards: bg-white dark:bg-slate-800, rounded-xl, ring-1 ring-slate-200 dark:ring-slate-700, shadow-sm. Buttons: rounded-md, font-semibold, px-3.5 py-2.5. Form inputs: rounded-md, ring-1 ring-inset ring-slate-300, focus ring-2 ring-accent.
Layout: Container max-w-7xl mx-auto px-4 sm:px-6 lg:px-8. Grid cols-1→2→3. Section gaps: space-y-16 or space-y-24.
Do: Consistent spacing scale. Real component props. Dark mode support. Responsive breakpoints. Semantic HTML.
Don''t: Default indigo. Emoji icons. 12 different shades of gray. Box-shadow instead of ring. Mixing Tailwind color families.
</design_system>'),

-- 13. Spotify
('ds_spotify', 'spotify', 'Spotify', 'brand', '#1DB954',
'<design_system name="Spotify">
Aesthetic: Bold, dark, music-energy. Vivid green accent against deep black. Playful but premium.
Colors: Base #121212, surface #181818, raised #282828. Accent #1DB954 (Spotify green — the brand anchor). Text: primary #FFFFFF, secondary #B3B3B3, muted #535353. Warning/error: #EB1E32. Card hover: lighten raised by 10%.
Typography: Circular (custom) primary, fallback to system-ui. Headlines: 700 weight, tight. Body: 400 / 14-16px. Small: 12px. Track titles: 400 truncated. Artist names: lighter weight, #B3B3B3. ALL CAPS section labels (e.g. "FEATURED PLAYLISTS"): 0.08em tracking, 11px, 700 weight, muted color.
Components: Now playing bar = fixed bottom, 90px, three-column (track | controls | volume). Playlist cards = square cover art 160-200px, title below. Queue list = left panel, compact rows. Play button = round, 56px, white bg on hover over card. Progress bar = 4px track, green fill. Volume slider = 12% green.
Layout: App shell: top nav 64px, left sidebar 240px, main scrollable, bottom player 90px fixed. Grid of cards: gap-6, responsive cols.
Do: Square album art. All-caps section labels with tracking. Progress bars. Hover states revealing play buttons. Dark depth layers.
Don''t: Light mode (unless feature-specific). Rounded images (they''re square). Default purple accent. Small tap targets on mobile.
</design_system>'),

-- 14. Arc Browser
('ds_arc', 'arc-browser', 'Arc Browser', 'brand', '#7B68EE',
'<design_system name="Arc Browser">
Aesthetic: Personality-driven, expressive, color-rich but refined. Playful gradients used with intent, not as filler.
Colors: Boosts (custom themes per-site) vary, but the default sidebar: gradient bg from user-set color (typically #7B68EE to #4BC0C8). Surface: rgba(255,255,255,0.12) on gradient. Favicon-driven color extraction for tab accents. Base tab strip: 260px wide sidebar.
Typography: SF Pro / system-ui. Clean, functional. No special display typeface. Tab titles 13px / 500. URL bar 14px. Sidebar sections 11px / 600 / 0.04em / uppercase.
Components: Sidebar tabs = rounded 8px, icon + favicon + title. Pinned tabs = icon-only row. Space switcher = dot indicators. Command bar = centered overlay, glass morphism (blur 40px, rgba bg). Boosts = CSS injection UI, color picker, toggle switches.
Layout: 260px sidebar left, main browser viewport right. Split view divides viewport. Little Arc = 400px floating window.
Motion: 250ms springs for sidebar expand/collapse. Tab hover: subtle bg reveal. Space switch: gentle cross-fade.
Do: Sidebar personality via color. Favicon integration. Smooth spring animations. Command bar glass effect.
Don''t: Traditional browser chrome. Dense toolbar rows. Color-free monotone. Hard edges on overlay panels.
</design_system>'),

-- 15. Framer
('ds_framer', 'framer', 'Framer', 'brand', '#0099FF',
'<design_system name="Framer">
Aesthetic: Creative, energetic, proto-to-production. Dark canvas with vivid accent. Motion-first.
Colors: Base #1a1a1a, surface #252525, raised #2f2f2f. Accent #0099FF (electric blue). On canvas: transparent bg, component outlines only when selected. Text: primary #f2f2f2, secondary #888, muted #555.
Typography: Inter primary. Headings in canvas tool: 14px/500. Property labels: 11px/500/0.04em. Frame labels: 12px/monospace-like, center-aligned above frame. Real site typography: matches user-defined in design.
Components: Canvas toolbar = top 44px, center-aligned icon groups. Layer panel = 240px left, tree view, 24px rows. Properties = right 240px, collapsible. Component library = grid, 120px card tiles. Preview bar = fixed bottom right, device selector. Motion timeline = horizontal scrub at canvas bottom.
Do: On-canvas frame outlines. Real component names. Motion handles visible. Grid/guide overlays. Preview device frame.
Don''t: Solid background canvas (show grid). Static-only examples (include motion reference). Light UI for dark-mode tool.
</design_system>'),

-- 16. Raycast
('ds_raycast', 'raycast', 'Raycast', 'brand', '#FF6363',
'<design_system name="Raycast">
Aesthetic: Launchers should feel fast. Minimal chrome, immediate feedback, command-first.
Colors: Base #1e1e1e, surface #252525, raised #2e2e2e. Border rgba(255,255,255,0.08). Accent #FF6363 (salmon-red) for focus and active. Text: primary #fffefe, secondary #8e8e93, muted #636366. Blur material: bg rgba(30,30,30,0.85), backdrop-filter blur(20px).
Typography: System-ui / SF Pro primary. All UI at 14-15px. Item titles: 14px/400. Subtitles: 12px/#8e8e93. Section headers: 12px/600/uppercase/0.06em. Command hints: monospace 12px, kbd-style bg.
Components: Main window = 680px wide, blur glass bg, 16px radius, centered on screen. Search bar = 48px height, full width, large placeholder "Search for apps and commands…". Result list = 44px rows, icon 20px + title + subtitle + shortcut right-aligned. Section separators = 1px rgba line + 11px uppercase label. Preview pane = right half, 1px border left, scroll.
Motion: Open: scale(0.95)→scale(1) 100ms spring. Dismiss: opposite. Result highlight: instant, no transition.
Do: Single search input dominates. Keyboard shortcuts displayed. Monospace kbd labels. Instant hover/focus response.
Don''t: Mouse-heavy interactions. Multiple input fields. Rounded pill search bar. Marketing aesthetics.
</design_system>'),

-- 17. Loom
('ds_loom', 'loom', 'Loom', 'brand', '#625DF5',
'<design_system name="Loom">
Aesthetic: Async-video product. Friendly, warm, not enterprise-stuffy. Purple brand with approachable feel.
Colors: Base #0f0f0f (dark record mode) / #ffffff (library/watch). Accent #625DF5 (Loom purple — distinct violet). Surface in dark: #1a1a1a, raised #252525. Text dark: primary #fff, secondary #999. Text light: primary #111, secondary #666.
Typography: Graphik / Inter / system-ui. Headings 600. Body 400 / 16px. Labels 14px / 500. Timestamps monospace 13px.
Components: Record toolbar = pill-shaped floating HUD, dark bg, 64px height. Video card = 16:9 ratio thumbnail, 8px radius, play button overlay on hover, duration badge bottom-right. Viewer = full-width video, comment thread right sidebar 320px. Reactions = floating emoji reactions on video timeline. CTA buttons = pill-shaped, 44px height, Loom purple.
Layout: Library = grid 3-4 columns. Video viewer = full-viewport with collapsible sidebar. Record mode = minimal chrome, green dot indicator.
Do: Friendly microcopy. Video thumbnail previews. Reaction/comment systems. Green "recording" status.
Don''t: Dense enterprise UI. Small video thumbnails. Text-heavy interfaces. Formal/corporate language.
</design_system>'),

-- 18. Google Material 3
('ds_material', 'google-material', 'Material Design 3', 'material', '#6750A4',
'<design_system name="Material Design 3">
Aesthetic: Adaptive, system-native Android/web. Color roles derived from a single source color. Elevation through tint.
Colors: Use Material You color scheme — derive primary, secondary, tertiary from seed color. Roles: primary #6750A4, onPrimary #fff, primaryContainer #EADDFF, surface #FFFBFE, surfaceVariant #E7E0EC, outline #79747E. Dark: surface #1C1B1F, onSurface #E6E1E5, surfaceVariant #49454F.
Typography: Roboto (or user''s system font if specified). Scale: Display Large 57/64/-0.25px, Headline Large 32/40/0, Title Large 22/28/0, Body Large 16/24/0.5px, Label Large 14/20/0.1px, Body Small 12/16/0.4px.
Components: FAB = 56px, 16px radius, primary container color. Chips = 8px radius, outlined or filled. Cards = 12px radius, surface color, no border. Dialogs = 28px radius. Navigation bar = bottom 80px, icon+label. Top app bar = 64px, scrolls away.  Buttons: filled (primary), tonal (primaryContainer), outlined, text.
Layout: 8dp grid, 16dp margins, responsive breakpoints 600/840/1200. Navigation rail at 840px+.
Do: Use color roles (not raw hex). State layer overlays (hover 8%, pressed 12%, focused 12%, dragged 16%). Elevation through surface tint.
Don''t: Use shadows instead of tint for elevation. Mix Material 2 and 3 patterns. Override color roles with raw hex.
</design_system>'),

-- 19. Monochrome Minimal
('ds_mono_minimal', 'monochrome-minimal', 'Monochrome Minimal', 'minimal', '#111111',
'<design_system name="Monochrome Minimal">
Aesthetic: Pure grayscale discipline. Typography and whitespace do all the work. Any color addition must be earned.
Colors: Exactly 5 values: #000000 (black, headings, borders), #111111 (body text), #555555 (secondary text), #AAAAAA (muted, disabled), #F5F5F5 (background). Surface: #FAFAFA. No accent color. If one accent must exist, it must be a single mid-tone — never vibrant.
Typography: Single typeface. Serif for editorial (Playfair, GT Sectra, or similar). Or geometric sans (Futura, Circular) for modern. Never both. Headings: 600-700 weight, -0.02em tracking. Body: 400 / 18px / 1.7 line-height. Small: 13px / 0.01em. Ample negative space between sections.
Components: Buttons = no fill, 1px black border, square or 2px radius, tight padding. No hover color change — use font-weight shift or underline instead. Cards = no border, no shadow, separation by whitespace only. Dividers = 1px solid #111 full width. Links = underline only. Icons = only if essential, 1.5px stroke.
Layout: Single column. Generous padding 64px+ side gutters on desktop. Section breaks via spacing alone, not dividers. No sidebar unless strictly necessary. Max content width 720px.
Do: Let typography breathe. Use scale to create hierarchy, not color. Spacing as the primary design tool.
Don''t: Add any color "to spice it up". Use decorative icons. Add hover animations beyond subtle opacity. Break the 5-color rule.
</design_system>'),

-- 20. Airbnb
('ds_airbnb', 'airbnb', 'Airbnb', 'brand', '#FF385C',
'<design_system name="Airbnb">
Aesthetic: Warm, hospitable, aspirational travel. Real photography central. Brand red as the single accent.
Colors: Accent #FF385C (Rausch red — the Airbnb brand color). Base #FFFFFF, surface #F7F7F7. Border #DDDDDD. Text: primary #222222, secondary #717171, muted #B0B0B0. Success #008A05. Dark panels (rare): #222222.
Typography: Circular (custom), fallback system-ui. Headings: 700, -0.02em. Body: 400 / 16px / 1.5. Labels/captions: 12px / 400 / normal. Price display: 600 / inline. Search bar input: 18px / 400.
Components: Search bar = pill-shape, 66px height, shadow-lg, internal dividers. Property cards = 300px image (4:3), 8px radius, price + rating below. Map marker = red pill with price. Date picker = clean popover, 40px day cells. Rating = star + decimal number (no bar). Booking form = sticky right sidebar 380px. Host avatar = 56px circle.
Layout: Homepage = fullscreen search hero. Results = left map (50%) + right card list. Detail = full-width image grid, content below. Max 1760px container.
Do: Real photography (no stock CDN). Neighborhood context. Price transparency. Star + review count. Clear availability calendar.
Don''t: Purple/blue accent. Generic hero gradients. Small property images. Missing price breakdowns. Corporate-heavy language.
</design_system>');
