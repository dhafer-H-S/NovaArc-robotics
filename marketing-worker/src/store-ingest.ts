/**
 * StoreIngestRoom — Durable Object that scrapes a Shopify store and extracts
 * Brand DNA, then persists everything to D1.
 *
 * Keyed by projectId (one ingest room per Marketing Org). Uses a DO alarm so the
 * potentially long scrape + vision pass survives crashes and retries with backoff,
 * mirroring the proven AudioJobRoom pattern in the collab worker.
 *
 * On a scheduled re-scrape it diffs the catalogue and auto-enqueues content
 * generation for genuinely new products against active recurring campaigns.
 */
import type { MarketingEnv, IngestJob, NormalizedProduct, NormalizedCategory } from './types';
import {
  normalizeStoreUrl,
  scrapeProducts,
  scrapeCollections,
  computeProductsHash,
} from './shopify';
import { extractBrandDna } from './brand-dna';
import { enqueueCampaignJobsForProducts } from './campaign';

const MAX_ATTEMPTS = 3;
const UPSERT_CHUNK = 40;

function newProductId(): string {
  return `sp_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
}
function newCategoryId(): string {
  return `sc_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
}

export class StoreIngestRoom {
  private state: DurableObjectState;
  private env: MarketingEnv;

  constructor(state: DurableObjectState, env: MarketingEnv) {
    this.state = state;
    this.env = env;
  }

  async fetch(request: Request): Promise<Response> {
    if (request.method !== 'POST') return new Response('POST only', { status: 405 });

    let job: IngestJob;
    try {
      job = (await request.json()) as IngestJob;
    } catch {
      return Response.json({ ok: false, error: 'invalid job payload' }, { status: 400 });
    }
    if (!job.projectId || !job.storeUrl) {
      return Response.json({ ok: false, error: 'missing job fields' }, { status: 400 });
    }

    job.attempt = 0;
    await this.state.storage.put('job', job);
    await this.state.storage.setAlarm(Date.now());

    // Mark scraping immediately so the UI reflects in-progress state.
    await this.env.DB.prepare(
      `UPDATE marketing_orgs SET ingest_status = 'scraping', ingest_error = NULL, updated_at = datetime('now') WHERE project_id = ?`,
    )
      .bind(job.projectId)
      .run()
      .catch(() => undefined);

    return Response.json({ ok: true, queued: true, projectId: job.projectId });
  }

  async alarm(): Promise<void> {
    const job = (await this.state.storage.get<IngestJob>('job')) ?? null;
    if (!job) return;

    const attempt = (job.attempt ?? 0) + 1;

    try {
      await this.ingest(job);
      await this.state.storage.delete('job');
      console.log(`[StoreIngest] ready project=${job.projectId} rescrape=${!!job.isRescrape}`);
    } catch (err) {
      console.error(`[StoreIngest] attempt ${attempt} failed for ${job.projectId}:`, err);
      if (attempt >= MAX_ATTEMPTS) {
        await this.env.DB.prepare(
          `UPDATE marketing_orgs SET ingest_status = 'failed', ingest_error = ?, updated_at = datetime('now') WHERE project_id = ?`,
        )
          .bind(String(err).slice(0, 500), job.projectId)
          .run()
          .catch(() => undefined);
        await this.state.storage.delete('job');
        return;
      }
      job.attempt = attempt;
      await this.state.storage.put('job', job);
      const delayMs = Math.min(120_000, 15_000 * Math.pow(2, Math.max(0, attempt - 1)));
      await this.state.storage.setAlarm(Date.now() + delayMs);
    }
  }

  private async ingest(job: IngestJob): Promise<void> {
    const { baseUrl, domain } = normalizeStoreUrl(job.storeUrl);

    // Capture run marker BEFORE upserts so untouched products can be flagged removed.
    const marker = await this.env.DB.prepare(`SELECT datetime('now') AS now`).first<{ now: string }>();
    const runStartedAt = marker?.now ?? new Date().toISOString();

    // Snapshot existing external ids to detect newly added products.
    const existing = await this.env.DB.prepare(
      `SELECT external_id FROM store_products WHERE project_id = ?`,
    )
      .bind(job.projectId)
      .all<{ external_id: string }>();
    const existingIds = new Set(existing.results.map((r) => r.external_id));

    const [products, categories] = await Promise.all([
      scrapeProducts(baseUrl),
      scrapeCollections(baseUrl),
    ]);

    await this.upsertProducts(job.projectId, products);
    await this.upsertCategories(job.projectId, categories);

    // Mark products not seen this run as removed.
    await this.env.DB.prepare(
      `UPDATE store_products SET status = 'removed', updated_at = datetime('now')
       WHERE project_id = ? AND status = 'active' AND last_seen_at < ?`,
    )
      .bind(job.projectId, runStartedAt)
      .run();

    const productsHash = await computeProductsHash(products.map((p) => p.externalId));
    const currency = products.find((p) => p.currency)?.currency ?? null;

    // Brand DNA — best-effort; never fails the ingest. Done BEFORE flipping the
    // org to 'ready' so the overview shows products AND brand together (it stops
    // polling the moment status becomes 'ready').
    try {
      const dna = await extractBrandDna(this.env, baseUrl, job.projectId);
      await this.upsertBrand(job.projectId, dna);
    } catch (err) {
      console.warn(`[StoreIngest] brand DNA failed for ${job.projectId} (non-fatal):`, err);
    }

    await this.env.DB.prepare(
      `UPDATE marketing_orgs
       SET store_domain = ?, store_name = COALESCE(store_name, ?), currency = COALESCE(?, currency),
           products_count = ?, categories_count = ?, products_hash = ?,
           last_scraped_at = datetime('now'), ingest_status = 'ready', ingest_error = NULL,
           updated_at = datetime('now')
       WHERE project_id = ?`,
    )
      .bind(domain, domain, currency, products.length, categories.length, productsHash, job.projectId)
      .run();

    // On re-scrape, auto-generate content for genuinely new products.
    if (job.isRescrape) {
      const newExternalIds = products.map((p) => p.externalId).filter((id) => !existingIds.has(id));
      if (newExternalIds.length > 0) {
        await this.autoGenerateForNewProducts(job.projectId, newExternalIds);
      }
    }
  }

  private async upsertProducts(projectId: string, products: NormalizedProduct[]): Promise<void> {
    for (let i = 0; i < products.length; i += UPSERT_CHUNK) {
      const chunk = products.slice(i, i + UPSERT_CHUNK);
      const stmts = chunk.map((p) =>
        this.env.DB.prepare(
          `INSERT INTO store_products
             (id, project_id, external_id, handle, title, description, vendor, product_type, tags,
              price, currency, primary_image_url, images_json, product_url, status,
              first_seen_at, last_seen_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active',
                   datetime('now'), datetime('now'), datetime('now'), datetime('now'))
           ON CONFLICT(project_id, external_id) DO UPDATE SET
             handle = excluded.handle, title = excluded.title, description = excluded.description,
             vendor = excluded.vendor, product_type = excluded.product_type, tags = excluded.tags,
             price = excluded.price, currency = excluded.currency,
             primary_image_url = excluded.primary_image_url, images_json = excluded.images_json,
             product_url = excluded.product_url, status = 'active',
             last_seen_at = datetime('now'), updated_at = datetime('now')`,
        ).bind(
          newProductId(),
          projectId,
          p.externalId,
          p.handle,
          p.title,
          p.description,
          p.vendor,
          p.productType,
          p.tags,
          p.price,
          p.currency,
          p.primaryImageUrl,
          JSON.stringify(p.images),
          p.productUrl,
        ),
      );
      if (stmts.length > 0) await this.env.DB.batch(stmts);
    }
  }

  private async upsertCategories(projectId: string, categories: NormalizedCategory[]): Promise<void> {
    for (let i = 0; i < categories.length; i += UPSERT_CHUNK) {
      const chunk = categories.slice(i, i + UPSERT_CHUNK);
      const stmts = chunk.map((c) =>
        this.env.DB.prepare(
          `INSERT INTO store_categories
             (id, project_id, external_id, handle, title, description, image_url, products_count, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))
           ON CONFLICT(project_id, external_id) DO UPDATE SET
             handle = excluded.handle, title = excluded.title, description = excluded.description,
             image_url = excluded.image_url, products_count = excluded.products_count,
             updated_at = datetime('now')`,
        ).bind(
          newCategoryId(),
          projectId,
          c.externalId,
          c.handle,
          c.title,
          c.description,
          c.imageUrl,
          c.productsCount,
        ),
      );
      if (stmts.length > 0) await this.env.DB.batch(stmts);
    }
  }

  private async upsertBrand(projectId: string, dna: Awaited<ReturnType<typeof extractBrandDna>>): Promise<void> {
    const logo = dna.logo;
    const logoColorsJson = logo && logo.colors.length ? JSON.stringify(logo.colors) : null;
    const logoHasTransparency = logo?.hasTransparency == null ? null : logo.hasTransparency ? 1 : 0;

    await this.env.DB.prepare(
      `INSERT INTO project_brand
         (project_id, primary_color, secondary_color, accent_color, background_color,
          logo_url, tone, typography_style, visual_style, target_demographic, brand_dna_json,
          logo_storage_key, logo_colors_json, logo_type, logo_description, logo_has_transparency,
          set_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))
       ON CONFLICT(project_id) DO UPDATE SET
         primary_color = COALESCE(excluded.primary_color, project_brand.primary_color),
         secondary_color = COALESCE(excluded.secondary_color, project_brand.secondary_color),
         accent_color = COALESCE(excluded.accent_color, project_brand.accent_color),
         background_color = COALESCE(excluded.background_color, project_brand.background_color),
         logo_url = COALESCE(excluded.logo_url, project_brand.logo_url),
         tone = COALESCE(excluded.tone, project_brand.tone),
         typography_style = COALESCE(excluded.typography_style, project_brand.typography_style),
         visual_style = COALESCE(excluded.visual_style, project_brand.visual_style),
         target_demographic = COALESCE(excluded.target_demographic, project_brand.target_demographic),
         brand_dna_json = excluded.brand_dna_json,
         logo_storage_key = COALESCE(excluded.logo_storage_key, project_brand.logo_storage_key),
         logo_colors_json = COALESCE(excluded.logo_colors_json, project_brand.logo_colors_json),
         logo_type = COALESCE(excluded.logo_type, project_brand.logo_type),
         logo_description = COALESCE(excluded.logo_description, project_brand.logo_description),
         logo_has_transparency = COALESCE(excluded.logo_has_transparency, project_brand.logo_has_transparency),
         updated_at = datetime('now')`,
    )
      .bind(
        projectId,
        dna.primaryColor,
        dna.secondaryColor,
        dna.accentColor,
        dna.backgroundColor,
        dna.logoUrl,
        dna.tone,
        dna.typographyStyle,
        dna.visualStyle,
        dna.targetDemographic,
        JSON.stringify(dna.raw ?? {}),
        logo?.storageKey ?? null,
        logoColorsJson,
        logo?.logoType ?? null,
        logo?.description ?? null,
        logoHasTransparency,
      )
      .run();
  }

  private async autoGenerateForNewProducts(projectId: string, newExternalIds: string[]): Promise<void> {
    // Resolve the internal product ids for the new external ids.
    const placeholders = newExternalIds.map(() => '?').join(', ');
    const rows = await this.env.DB.prepare(
      `SELECT id FROM store_products WHERE project_id = ? AND external_id IN (${placeholders})`,
    )
      .bind(projectId, ...newExternalIds)
      .all<{ id: string }>();
    const productIds = rows.results.map((r) => r.id);
    if (productIds.length === 0) return;

    // Active recurring campaigns for this project pick up the new products.
    const campaigns = await this.env.DB.prepare(
      `SELECT id FROM marketing_campaigns
       WHERE project_id = ? AND status = 'active' AND schedule IN ('daily', 'weekly')`,
    )
      .bind(projectId)
      .all<{ id: string }>();

    for (const campaign of campaigns.results) {
      await enqueueCampaignJobsForProducts(this.env, projectId, campaign.id, productIds).catch((err) =>
        console.error(`[StoreIngest] auto-gen enqueue failed campaign=${campaign.id}:`, err),
      );
    }
  }
}
