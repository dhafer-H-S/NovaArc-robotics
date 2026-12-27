-- Migration 0010: cms_articles table for Blog, Changelog, Docs, and Case Studies content

CREATE TABLE IF NOT EXISTS cms_articles (
  id           TEXT PRIMARY KEY,
  type         TEXT NOT NULL CHECK(type IN ('blog', 'changelog', 'docs', 'case-studies')),
  title        TEXT NOT NULL,
  slug         TEXT NOT NULL,
  summary      TEXT NOT NULL DEFAULT '',
  content      TEXT NOT NULL DEFAULT '',
  author       TEXT NOT NULL DEFAULT '',
  tags         TEXT NOT NULL DEFAULT '',   -- comma-separated
  status       TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft', 'published', 'archived')),
  display_order INTEGER NOT NULL DEFAULT 0,
  published_at TEXT,
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at   TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_cms_articles_type_slug
  ON cms_articles(type, slug);

CREATE INDEX IF NOT EXISTS idx_cms_articles_type_status
  ON cms_articles(type, status, display_order DESC);
