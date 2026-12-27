-- ============================================================
-- NovaArc D1 Schema — Migration 0031: product-authenticity QA
--
-- Layer 6 of the marketing engine: after a piece is generated, a vision pass
-- compares it against the REAL product image and scores authenticity. A low
-- score forces a different generation approach (never a same-approach retry).
-- These columns persist the verdict so the vault + supervisor can surface it.
-- ============================================================

ALTER TABLE marketing_jobs ADD COLUMN qa_score INTEGER;          -- product-authenticity score 1-10 (NULL = not checked)
ALTER TABLE marketing_jobs ADD COLUMN qa_verdict TEXT;           -- pass | reject | skipped
ALTER TABLE marketing_jobs ADD COLUMN qa_reason TEXT;            -- specific diagnosis when rejected
ALTER TABLE marketing_jobs ADD COLUMN qa_approach TEXT;          -- final placement approach that shipped (composite | img2img)
