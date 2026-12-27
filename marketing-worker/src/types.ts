/**
 * Shared types for the nova-arc-marketing worker.
 */

export interface MarketingEnv {
  // ── Storage ────────────────────────────────────────────────────
  DB: D1Database;
  R2: R2Bucket;

  // ── Durable Objects ──────────────────────────────────────────
  STORE_INGEST: DurableObjectNamespace;
  MARKETING_JOBS: DurableObjectNamespace;

  // ── Browser Rendering (Brand DNA homepage capture) ─────────────────────
  BROWSER: Fetcher;

  // ── AI providers ───────────────────────────────────────────────────────
  /** OpenRouter — Claude Vision (Brand DNA) + creative brief synthesis. */
  OPENROUTER_API_KEY?: string;
  OPENROUTER_HTTP_REFERER?: string;
  OPENROUTER_APP_TITLE?: string;

  // ── Config ─────────────────────────────────────────────────────────────
  CLOUDFLARE_ACCOUNT_ID?: string;
  CLOUDFLARE_AI_GATEWAY_ID?: string;
  /** Base URL of the Pages app for HMAC-signed generation callbacks. */
  PUBLIC_APP_URL: string;
  /** Shared HMAC secret for signing internal generation callbacks. */
  MARKETING_HMAC_SECRET?: string;
}

/** Payload sent to a StoreIngestRoom to (re-)scrape a store. */
export interface IngestJob {
  projectId: string;
  userId: string;
  storeUrl: string;
  platform: 'shopify';
  /** When true, this is a scheduled re-scrape that should diff new products. */
  isRescrape?: boolean;
  attempt?: number;
}

/** Payload sent to a MarketingJobRoom to generate one piece of content. */
export interface GenerationJob {
  jobId: string;
  projectId: string;
  campaignId: string;
  userId: string;
  productId: string;
  contentType: 'poster' | 'video' | 'animated_post' | 'story';
  formatSize: string;
  language?: string | null;
  videoMinSeconds?: number | null;
  videoMaxSeconds?: number | null;
  attempt?: number;
  /** Video render continuation state (set after the render has started). */
  assetId?: string | null;
  renderJobId?: string | null;
  /** Number of render status polls so far (bounds the wait). */
  pollCount?: number;
  /** Transient start-phase retries used so far (bounds soft retries before a hard fail). */
  startRetries?: number;
}

/** Normalized product shape produced by the Shopify scraper. */
export interface NormalizedProduct {
  externalId: string;
  handle: string;
  title: string;
  description: string;
  vendor: string | null;
  productType: string | null;
  tags: string;
  price: number | null;
  currency: string | null;
  primaryImageUrl: string | null;
  images: string[];
  productUrl: string;
}

/** Normalized collection (category) shape. */
export interface NormalizedCategory {
  externalId: string;
  handle: string;
  title: string;
  description: string;
  imageUrl: string | null;
  productsCount: number;
}

/** Logo analysis derived from a dedicated vision pass on the scraped logo. */
export interface LogoAnalysis {
  /** Stable R2 key where the logo bytes are persisted. */
  storageKey: string | null;
  /** Dominant colours read from the logo. */
  colors: string[];
  /** wordmark | lettermark | symbol | combination | emblem */
  logoType: string | null;
  /** Short description of the logo (symbol, wordmark text, motifs). */
  description: string | null;
  /** True when the logo appears to sit on a transparent / non-solid background. */
  hasTransparency: boolean | null;
}

/** Brand DNA extracted from the store homepage. */
export interface BrandDna {
  primaryColor: string | null;
  secondaryColor: string | null;
  accentColor: string | null;
  backgroundColor: string | null;
  logoUrl: string | null;
  tone: string | null;
  typographyStyle: string | null;
  visualStyle: string | null;
  targetDemographic: string | null;
  logo: LogoAnalysis | null;
  raw: Record<string, unknown>;
}
