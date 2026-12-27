-- ============================================================
-- NovaArc D1 Schema — Migration 0029: Per-product visual analysis
-- Each product's primary image is analyzed by a vision model so the
-- system can (a) write a product-specific generation prompt and
-- (b) choose video motion that never crops the product badly.
-- ============================================================

-- Subject classification: 'flat_art' (posters/framed art/2D prints — must NOT be
-- cropped), 'apparel', 'object', 'lifestyle', or null. Drives contain-vs-cover motion.
ALTER TABLE store_products ADD COLUMN visual_subject TEXT;

-- How the product sits in its primary image: 'full_bleed' | 'centered' | 'with_margins'.
ALTER TABLE store_products ADD COLUMN visual_composition TEXT;

-- Dominant colours in the product image, JSON array of hex.
ALTER TABLE store_products ADD COLUMN visual_colors_json TEXT;

-- Primary image aspect ratio (width / height) so motion respects orientation.
ALTER TABLE store_products ADD COLUMN visual_aspect REAL;

-- A concise, product-specific creative direction (what the visual should convey).
ALTER TABLE store_products ADD COLUMN visual_prompt TEXT;

-- 1 when cropping is safe ('cover' Ken Burns), 0 when the image must be shown whole ('contain').
ALTER TABLE store_products ADD COLUMN visual_crop_safe INTEGER;

-- When the analysis last ran.
ALTER TABLE store_products ADD COLUMN visual_analyzed_at TEXT;
