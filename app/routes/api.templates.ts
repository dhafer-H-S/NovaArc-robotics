/**
 * GET /api/templates — returns list of starter templates
 *
 * POST /api/templates/:id/fork — forks a template into a new project
 *   Copies the template's files.json from R2 into a new project row + R2 object.
 *
 * Templates are seeded as R2 objects at `templates/{id}/files.json`.
 * Public GET, auth required for POST fork.
 */
import { type ActionFunctionArgs, type LoaderFunctionArgs } from '@remix-run/cloudflare';

/** Static template catalog — no DB needed */
export const TEMPLATES = [
  // ── Framework templates ──────────────────────────────────────────────────
  {
    id: 'react-vite',
    name: 'React + Vite',
    description: 'Fast React SPA with Vite, TypeScript, and HMR',
    icon: 'i-ph:atom-bold',
    tags: ['react', 'vite', 'typescript'],
    color: '#61DAFB',
    category: 'framework' as const,
  },
  {
    id: 'nextjs',
    name: 'Next.js',
    description: 'Full-stack React with App Router and Server Components',
    icon: 'i-ph:triangle-bold',
    tags: ['react', 'next.js', 'fullstack'],
    color: '#ffffff',
    category: 'framework' as const,
  },
  {
    id: 'vue-vite',
    name: 'Vue 3 + Vite',
    description: 'Vue 3 with Composition API, Vite, and TypeScript',
    icon: 'i-ph:hexagon-bold',
    tags: ['vue', 'vite', 'typescript'],
    color: '#42B883',
    category: 'framework' as const,
  },
  {
    id: 'svelte-kit',
    name: 'SvelteKit',
    description: 'Full-stack Svelte with file-based routing',
    icon: 'i-ph:lightning-bold',
    tags: ['svelte', 'sveltekit', 'fullstack'],
    color: '#FF3E00',
    category: 'framework' as const,
  },
  {
    id: 'astro',
    name: 'Astro',
    description: 'Content-focused site with zero JS by default',
    icon: 'i-ph:star-bold',
    tags: ['astro', 'static', 'ssg'],
    color: '#FF5D01',
    category: 'framework' as const,
  },
  {
    id: 'tailwind-html',
    name: 'Tailwind HTML',
    description: 'Plain HTML + Tailwind CSS — no build step needed',
    icon: 'i-ph:paint-brush-bold',
    tags: ['html', 'tailwind', 'css'],
    color: '#38BDF8',
    category: 'framework' as const,
  },
  {
    id: 'express-api',
    name: 'Express API',
    description: 'Node.js REST API with Express and TypeScript',
    icon: 'i-ph:gear-bold',
    tags: ['node', 'express', 'api', 'typescript'],
    color: '#68D391',
    category: 'framework' as const,
  },
  {
    id: 'landing-page',
    name: 'Landing Page',
    description: 'Polished marketing landing page with animations',
    icon: 'i-ph:globe-bold',
    tags: ['html', 'css', 'animation'],
    color: '#A78BFA',
    category: 'framework' as const,
  },

  // ── Design-first templates ───────────────────────────────────────────────
  {
    id: 'design-saas-landing',
    name: 'SaaS Landing Page',
    description: 'Production-grade landing with real content structure, pricing, and social proof',
    icon: 'i-ph:rocket-launch-bold',
    tags: ['html', 'tailwind', 'landing', 'design'],
    color: '#5E6AD2',
    category: 'design' as const,
    starterPrompt: 'Build a production SaaS landing page. Include: a hero section with a clear value proposition and primary CTA, a "how it works" or features section with at least 3 real feature descriptions (not lorem ipsum), a social proof section (testimonials or logo wall), a pricing table with 3 tiers, and a footer with links. Use a dark, refined aesthetic with one intentional accent color. No emoji icons, no purple-blue gradient heroes, no lorem ipsum. Every section should have real, specific copy.',
    recommendedDesignSystemSlug: 'linear',
  },
  {
    id: 'design-dashboard',
    name: 'Analytics Dashboard',
    description: 'Dense, functional analytics UI with sidebar nav, KPI cards, and data tables',
    icon: 'i-ph:chart-line-up-bold',
    tags: ['react', 'vite', 'dashboard', 'design'],
    color: '#3ECF8E',
    category: 'design' as const,
    starterPrompt: 'Build an analytics dashboard web app (React + Vite). Include: a 240px collapsible sidebar with navigation items (Dashboard, Analytics, Reports, Settings), a top header with page title and user avatar, a KPI card row (4 cards: revenue, users, conversions, churn — with real numbers), a line chart area, a data table with sortable columns and pagination. Use a dark-surface design, dense information layout, and neutral/gray color palette with a single green accent for positive metrics.',
    recommendedDesignSystemSlug: 'supabase',
  },
  {
    id: 'design-mobile-app',
    name: 'Mobile App UI',
    description: 'Pixel-perfect 390px mobile app with tab bar, proper touch targets, and native feel',
    icon: 'i-ph:device-mobile-bold',
    tags: ['react', 'vite', 'mobile', 'design'],
    color: '#0099FF',
    category: 'design' as const,
    starterPrompt: 'Build a mobile-first React + Vite app at 390px viewport width. Include: a fixed bottom tab bar with 4 tabs (Home, Search, Activity, Profile), a main screen with a header and scrollable content list, and a detail view when tapping a list item. Use 44px minimum touch targets, iOS-style visual language, and bottom safe area padding. No emoji in UI chrome. Smooth transitions between screens using React Router.',
    recommendedDesignSystemSlug: 'apple-hig',
  },
  {
    id: 'design-ecommerce',
    name: 'E-commerce Product Page',
    description: 'Conversion-optimized product page with gallery, variants, reviews, and upsells',
    icon: 'i-ph:shopping-bag-bold',
    tags: ['react', 'vite', 'ecommerce', 'design'],
    color: '#FF385C',
    category: 'design' as const,
    starterPrompt: 'Build an e-commerce product page (React + Vite). Include: an image gallery with thumbnails on the left and large preview on the right, product title + price + rating in a clear hierarchy, a variant selector (size/color options), quantity selector, add-to-cart button (prominent, full-width on mobile), a collapsible "Description" section with real product copy, a "Reviews" section with 3 review cards (rating, name, date, text), and a "You may also like" row with 4 product cards. Clean, conversion-focused design.',
    recommendedDesignSystemSlug: 'airbnb',
  },
  {
    id: 'design-portfolio',
    name: 'Portfolio / Agency',
    description: 'Editorial, distinctive portfolio site — not a generic agency template',
    icon: 'i-ph:briefcase-bold',
    tags: ['html', 'tailwind', 'portfolio', 'design'],
    color: '#111111',
    category: 'design' as const,
    starterPrompt: 'Build an editorial portfolio site. Include: a distinctive hero (strong typographic statement, no generic gradient background), a work grid with 6 project cards (each with an image area, project name, and 1-line description), an "About" section with real bio copy, a "Services" or "Expertise" section, and a contact section. Make one bold visual choice: an unconventional layout, a strong serif typeface pairing, or a surprising color moment. Do NOT follow the standard hero-features-CTA pattern.',
    recommendedDesignSystemSlug: 'monochrome-minimal',
  },
  {
    id: 'design-blog',
    name: 'Blog / Magazine',
    description: 'Editorial content site with article feeds, featured hero, and pull quotes',
    icon: 'i-ph:newspaper-bold',
    tags: ['html', 'tailwind', 'blog', 'design'],
    color: '#D97757',
    category: 'design' as const,
    starterPrompt: 'Build a blog/magazine layout. Include: a full-width featured article hero with title, author, date, and a large image area, a category filter nav (All, Design, Technology, Culture), an article card grid with 6 articles (image, category tag, title, excerpt, author, read time), and an article detail page view with typographic pull quote, table of contents, and "Related articles" section. Use a warm, editorial color palette. Body text must be 18px, 65ch max-width, 1.7 line-height.',
    recommendedDesignSystemSlug: 'anthropic',
  },
  {
    id: 'design-admin',
    name: 'Admin Panel',
    description: 'Dense admin panel with data table, filters, sidebar nav, and management forms',
    icon: 'i-ph:sliders-bold',
    tags: ['react', 'vite', 'admin', 'design'],
    color: '#6B7280',
    category: 'design' as const,
    starterPrompt: 'Build an admin panel (React + Vite). Include: a left sidebar with navigation (Users, Content, Orders, Reports, Settings), a main content area with a page header and breadcrumbs, a data table with columns (ID, Name, Status, Date, Actions), filter row above the table (search input, status dropdown, date range), row selection checkboxes with bulk action bar, pagination below, and a slide-in detail drawer when clicking a row. Dense layout, 14px base font, compact row heights.',
    recommendedDesignSystemSlug: 'github',
  },
  {
    id: 'design-waitlist',
    name: 'Waitlist / Launch Page',
    description: 'High-converting waitlist page with email capture, social proof, and countdown',
    icon: 'i-ph:envelope-bold',
    tags: ['html', 'tailwind', 'landing', 'design'],
    color: '#625DF5',
    category: 'design' as const,
    starterPrompt: 'Build a waitlist/coming-soon page. Include: a full-viewport hero with the product name in a bold display typeface, a single punchy value proposition (1-2 sentences max), an email capture form with a prominent submit button, a social proof element (e.g. "Join 2,400+ designers already signed up"), 3 teaser feature previews below the fold, and a footer. Make one memorable visual move — an interesting typography choice, an unusual layout asymmetry, or a subtle animation. No generic purple-to-blue gradients.',
    recommendedDesignSystemSlug: 'loom',
  },
] as const;

export type Template = (typeof TEMPLATES)[number];
export type TemplateCategory = 'framework' | 'design';

// ── GET — list templates ──────────────────────────────────────────────────────

export async function loader({ request }: LoaderFunctionArgs) {
  const url = new URL(request.url);
  const tag = url.searchParams.get('tag');
  const category = url.searchParams.get('category') as TemplateCategory | null;

  let filtered = [...TEMPLATES] as typeof TEMPLATES[number][];

  if (tag) {
    filtered = filtered.filter((t) => (t.tags as readonly string[]).includes(tag));
  }
  if (category) {
    filtered = filtered.filter((t) => t.category === category);
  }

  return Response.json({ templates: filtered });
}

// ── POST — (handled via api.templates.$id.fork.ts) ───────────────────────────
// This route only handles GET
export async function action(_: ActionFunctionArgs) {
  return new Response('method not allowed', { status: 405 });
}
