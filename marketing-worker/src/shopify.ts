/**
 * Shopify store scraper.
 *
 * Uses the public, ToS-friendly JSON endpoints every Shopify storefront exposes:
 *   - /products.json?limit=250&page=N    (paginated product catalogue)
 *   - /collections.json?limit=250&page=N (collections = categories)
 *
 * No headless browser is needed for product data — these endpoints return clean,
 * structured JSON. Brand DNA (colours/tone/logo) is handled separately via
 * Browser Rendering in brand-dna.ts.
 */
import type { NormalizedProduct, NormalizedCategory } from './types';

const MAX_PAGES = 20; // politeness cap: up to 250 * 20 = 5000 products
const FETCH_TIMEOUT_MS = 20_000;
const USER_AGENT = 'NovaArcMarketingBot/1.0 (+https://novaarc.dev)';

export interface NormalizedStoreUrl {
  baseUrl: string; // e.g. https://mystore.com
  domain: string; // e.g. mystore.com
}

/** Normalize arbitrary user input into a clean store base URL + domain. */
export function normalizeStoreUrl(input: string): NormalizedStoreUrl {
  let raw = (input || '').trim();
  if (!raw) throw new Error('Store URL is required.');
  if (!/^https?:\/\//i.test(raw)) raw = `https://${raw}`;

  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error('Invalid store URL.');
  }

  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  if (!host.includes('.')) throw new Error('Invalid store domain.');

  return { baseUrl: `https://${host}`, domain: host };
}

async function fetchJson(url: string): Promise<any> {
  const ctrl = new AbortController();
  const to = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      headers: { Accept: 'application/json', 'User-Agent': USER_AGENT },
      signal: ctrl.signal,
      cf: { cacheTtl: 300, cacheEverything: true },
    } as RequestInit);
    if (!res.ok) {
      throw new Error(`Request to ${url} failed with ${res.status}`);
    }
    return await res.json();
  } finally {
    clearTimeout(to);
  }
}

/** Strip HTML tags and decode a handful of common entities to plain text. */
export function stripHtml(html: string | null | undefined): string {
  if (!html) return '';
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function toTags(tags: unknown): string {
  if (Array.isArray(tags)) return tags.map((t) => String(t)).join(', ');
  if (typeof tags === 'string') return tags;
  return '';
}

function pickPrice(raw: any): number | null {
  const variant = Array.isArray(raw?.variants) ? raw.variants[0] : null;
  const priceStr = variant?.price ?? raw?.price ?? null;
  if (priceStr == null) return null;
  const n = Number(priceStr);
  return Number.isFinite(n) ? n : null;
}

function pickImages(raw: any): { primary: string | null; all: string[] } {
  const images: string[] = Array.isArray(raw?.images)
    ? raw.images.map((img: any) => String(img?.src ?? '')).filter(Boolean)
    : [];
  const primary = raw?.image?.src ? String(raw.image.src) : images[0] ?? null;
  return { primary, all: images };
}

function normalizeProduct(raw: any, baseUrl: string): NormalizedProduct {
  const handle = String(raw?.handle ?? '');
  const { primary, all } = pickImages(raw);
  return {
    externalId: String(raw?.id ?? ''),
    handle,
    title: String(raw?.title ?? 'Untitled product'),
    description: stripHtml(raw?.body_html).slice(0, 4000),
    vendor: raw?.vendor ? String(raw.vendor) : null,
    productType: raw?.product_type ? String(raw.product_type) : null,
    tags: toTags(raw?.tags),
    price: pickPrice(raw),
    currency: null,
    primaryImageUrl: primary,
    images: all,
    productUrl: handle ? `${baseUrl}/products/${handle}` : baseUrl,
  };
}

function normalizeCollection(raw: any): NormalizedCategory {
  return {
    externalId: String(raw?.id ?? ''),
    handle: String(raw?.handle ?? ''),
    title: String(raw?.title ?? 'Untitled collection'),
    description: stripHtml(raw?.body_html).slice(0, 2000),
    imageUrl: raw?.image?.src ? String(raw.image.src) : null,
    productsCount: Number(raw?.products_count ?? 0) || 0,
  };
}

/** Fetch and normalize the full product catalogue (paginated). */
export async function scrapeProducts(baseUrl: string): Promise<NormalizedProduct[]> {
  const out: NormalizedProduct[] = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const data = await fetchJson(`${baseUrl}/products.json?limit=250&page=${page}`);
    const products = Array.isArray(data?.products) ? data.products : [];
    if (products.length === 0) break;
    for (const p of products) {
      const normalized = normalizeProduct(p, baseUrl);
      if (normalized.externalId) out.push(normalized);
    }
    if (products.length < 250) break;
  }
  return out;
}

/** Fetch and normalize collections (categories). Best-effort — never throws. */
export async function scrapeCollections(baseUrl: string): Promise<NormalizedCategory[]> {
  const out: NormalizedCategory[] = [];
  try {
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const data = await fetchJson(`${baseUrl}/collections.json?limit=250&page=${page}`);
      const collections = Array.isArray(data?.collections) ? data.collections : [];
      if (collections.length === 0) break;
      for (const c of collections) {
        const normalized = normalizeCollection(c);
        if (normalized.externalId) out.push(normalized);
      }
      if (collections.length < 250) break;
    }
  } catch (err) {
    console.warn('[shopify] collections scrape failed (non-fatal):', err);
  }
  return out;
}

/** Stable content hash of the product id set, used to detect catalogue changes. */
export async function computeProductsHash(externalIds: string[]): Promise<string> {
  const joined = [...externalIds].sort().join('|');
  const bytes = new TextEncoder().encode(joined);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
