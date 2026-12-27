/**
 * admin.content.blog.tsx — Admin page for managing Blog articles.
 * Protected: admin only.
 */
import type { ActionFunctionArgs, LoaderFunctionArgs } from '@remix-run/cloudflare';
import { Form, Link, useActionData, useLoaderData, useNavigation } from '@remix-run/react';
import { useState } from 'react';
import { nanoid } from 'nanoid';
import { execute, newId, queryMany } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';
import { requireAdmin } from '~/lib/middleware/requireAdmin';
import { getClientIp } from '~/lib/middleware/rateLimit';

const TYPE = 'blog';

interface Article {
  id: string;
  title: string;
  slug: string;
  summary: string;
  content: string;
  author: string;
  tags: string;
  status: string;
  display_order: number;
  published_at: string | null;
  created_at: string;
  updated_at: string;
}

interface LoaderData { admin: { email: string }; articles: Article[]; }
type ActionData = { ok: true; intent: string } | { error: string; intent?: string };

async function assertAdmin(request: Request, env: Env, requestId: string) {
  const ip = getClientIp(request);
  const user = await requireAuth(request, env, requestId);
  await requireAdmin(user, env.DB, requestId, ip);
  return user;
}

function slugify(s: string) {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80);
}

// ── Loader ────────────────────────────────────────────────────────────────────

export async function loader({ request, context }: LoaderFunctionArgs): Promise<LoaderData | Response> {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  let user;
  try {
    user = await assertAdmin(request, env, requestId);
  } catch (r) {
    if (r instanceof Response) {
      return r.status === 401
        ? new Response(null, { status: 302, headers: { Location: '/login' } }) as any
        : (r as any);
    }
    throw r;
  }

  const url = new URL(request.url);
  const showArchived = url.searchParams.get('archived') === '1';

  const articles = await queryMany<Article>(
    env.DB,
    `SELECT id, title, slug, summary, content, author, tags, status, display_order, published_at, created_at, updated_at
     FROM cms_articles WHERE type = ?${showArchived ? '' : " AND status != 'archived'"}
     ORDER BY display_order DESC, created_at DESC`,
    TYPE,
  );

  return { admin: { email: user.email }, articles };
}

// ── Action ────────────────────────────────────────────────────────────────────

export async function action({ request, context }: ActionFunctionArgs): Promise<ActionData | Response> {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  try {
    await assertAdmin(request, env, requestId);
  } catch (r) {
    if (r instanceof Response) {
      return r.status === 401
        ? new Response(null, { status: 302, headers: { Location: '/login' } }) as any
        : (r as any);
    }
    throw r;
  }

  const fd = await request.formData();
  const intent = String(fd.get('intent') ?? '');

  try {
    if (intent === 'create') {
      const title = String(fd.get('title') ?? '').trim();
      if (!title) return { error: 'Title is required.', intent };
      const slug = String(fd.get('slug') ?? '').trim() || slugify(title);
      const summary = String(fd.get('summary') ?? '').trim();
      const content = String(fd.get('content') ?? '').trim();
      const author = String(fd.get('author') ?? '').trim();
      const tags = String(fd.get('tags') ?? '').trim();
      const status = String(fd.get('status') ?? 'draft').trim();
      const id = newId('art');
      const now = new Date().toISOString();
      await execute(
        env.DB,
        `INSERT INTO cms_articles (id, type, title, slug, summary, content, author, tags, status, published_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id, TYPE, title, slug, summary, content, author, tags, status, status === 'published' ? now : null, now, now,
      );
      return { ok: true, intent };
    }

    if (intent === 'update') {
      const id = String(fd.get('id') ?? '').trim();
      const title = String(fd.get('title') ?? '').trim();
      if (!id || !title) return { error: 'ID and title are required.', intent };
      const slug = String(fd.get('slug') ?? '').trim() || slugify(title);
      const summary = String(fd.get('summary') ?? '').trim();
      const content = String(fd.get('content') ?? '').trim();
      const author = String(fd.get('author') ?? '').trim();
      const tags = String(fd.get('tags') ?? '').trim();
      const status = String(fd.get('status') ?? 'draft').trim();
      const displayOrder = parseInt(String(fd.get('displayOrder') ?? '0'), 10);
      const publishedAt = status === 'published' ? new Date().toISOString() : null;
      await execute(
        env.DB,
        `UPDATE cms_articles SET title=?, slug=?, summary=?, content=?, author=?, tags=?, status=?,
         display_order=?, published_at=CASE WHEN ?1 IS NOT NULL THEN ?1 ELSE published_at END,
         updated_at=datetime('now') WHERE id=? AND type=?`,
        title, slug, summary, content, author, tags, status, displayOrder, publishedAt, publishedAt, id, TYPE,
      );
      return { ok: true, intent };
    }

    if (intent === 'archive') {
      const id = String(fd.get('id') ?? '').trim();
      if (!id) return { error: 'ID is required.', intent };
      await execute(env.DB, `UPDATE cms_articles SET status='archived', updated_at=datetime('now') WHERE id=? AND type=?`, id, TYPE);
      return { ok: true, intent };
    }

    if (intent === 'publish') {
      const id = String(fd.get('id') ?? '').trim();
      if (!id) return { error: 'ID is required.', intent };
      await execute(env.DB, `UPDATE cms_articles SET status='published', published_at=datetime('now'), updated_at=datetime('now') WHERE id=? AND type=?`, id, TYPE);
      return { ok: true, intent };
    }

    return { error: `Unknown intent: ${intent}`, intent };
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'Unknown error', intent };
  }
}

// ── Components ────────────────────────────────────────────────────────────────

const INPUT_CLS = 'w-full bg-novaArc-elements-background-depth-1 border border-novaArc-elements-borderColor rounded-lg px-3 py-2 text-sm text-novaArc-elements-textPrimary placeholder:text-novaArc-elements-textSecondary focus:outline-none focus:border-accent/60 transition-colors';

function ArticleForm({ article, intent, onCancel }: { article?: Article; intent: 'create' | 'update'; onCancel: () => void }) {
  const navigation = useNavigation();
  const submitting = navigation.state === 'submitting';

  return (
    <Form method="post" className="space-y-4 bg-novaArc-elements-background-depth-2 border border-novaArc-elements-borderColor rounded-xl p-5">
      <input type="hidden" name="intent" value={intent} />
      {article && <input type="hidden" name="id" value={article.id} />}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="sm:col-span-2">
          <label className="block text-xs font-medium text-novaArc-elements-textSecondary mb-1">Title *</label>
          <input type="text" name="title" defaultValue={article?.title ?? ''} required placeholder="Article title…" className={INPUT_CLS} />
        </div>
        <div>
          <label className="block text-xs font-medium text-novaArc-elements-textSecondary mb-1">Slug</label>
          <input type="text" name="slug" defaultValue={article?.slug ?? ''} placeholder="auto-generated-from-title" className={INPUT_CLS} />
        </div>
        <div>
          <label className="block text-xs font-medium text-novaArc-elements-textSecondary mb-1">Author</label>
          <input type="text" name="author" defaultValue={article?.author ?? ''} placeholder="Jane Doe" className={INPUT_CLS} />
        </div>
        <div className="sm:col-span-2">
          <label className="block text-xs font-medium text-novaArc-elements-textSecondary mb-1">Summary</label>
          <input type="text" name="summary" defaultValue={article?.summary ?? ''} placeholder="Short excerpt shown in listings…" className={INPUT_CLS} />
        </div>
        <div className="sm:col-span-2">
          <label className="block text-xs font-medium text-novaArc-elements-textSecondary mb-1">Content (Markdown)</label>
          <textarea name="content" defaultValue={article?.content ?? ''} rows={8} placeholder="# Heading&#10;&#10;Body content in Markdown…" className={`${INPUT_CLS} resize-y`} />
        </div>
        <div>
          <label className="block text-xs font-medium text-novaArc-elements-textSecondary mb-1">Tags (comma-separated)</label>
          <input type="text" name="tags" defaultValue={article?.tags ?? ''} placeholder="engineering, product, design" className={INPUT_CLS} />
        </div>
        <div>
          <label className="block text-xs font-medium text-novaArc-elements-textSecondary mb-1">Status</label>
          <select name="status" defaultValue={article?.status ?? 'draft'} className={INPUT_CLS}>
            <option value="draft">Draft</option>
            <option value="published">Published</option>
            <option value="archived">Archived</option>
          </select>
        </div>
        {article && (
          <div>
            <label className="block text-xs font-medium text-novaArc-elements-textSecondary mb-1">Display order</label>
            <input type="number" name="displayOrder" defaultValue={article.display_order} min={0} className={INPUT_CLS} />
          </div>
        )}
      </div>

      <div className="flex items-center gap-3">
        <button type="submit" disabled={submitting} className="px-4 py-2 rounded-lg bg-accent text-white text-sm font-medium hover:bg-accent/90 transition-colors disabled:opacity-50">
          {submitting ? 'Saving…' : intent === 'create' ? 'Create article' : 'Save changes'}
        </button>
        <button type="button" onClick={onCancel} className="px-4 py-2 rounded-lg border border-novaArc-elements-borderColor text-novaArc-elements-textSecondary text-sm hover:bg-novaArc-elements-background-depth-3 transition-colors">
          Cancel
        </button>
      </div>
    </Form>
  );
}

const STATUS_COLORS: Record<string, string> = {
  published: 'bg-green-500/15 text-green-400',
  draft: 'bg-yellow-500/15 text-yellow-500',
  archived: 'bg-novaArc-elements-background-depth-3 text-novaArc-elements-textSecondary',
};

// ── Page ──────────────────────────────────────────────────────────────────────

export default function AdminContentBlog() {
  const { admin, articles } = useLoaderData<typeof loader>() as LoaderData;
  const actionData = useActionData<typeof action>() as ActionData | undefined;
  const [showCreate, setShowCreate] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);

  const succeeded = actionData && 'ok' in actionData;
  if (succeeded && showCreate && (actionData as any).intent === 'create') setShowCreate(false);
  if (succeeded && editingId && (actionData as any).intent === 'update') setEditingId(null);

  return (
    <div className="min-h-screen bg-novaArc-elements-background-depth-1 text-novaArc-elements-textPrimary">
      <header className="border-b border-novaArc-elements-borderColor px-6 py-4 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Link to="/admin/content" className="text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary text-sm transition-colors">← Content</Link>
          <span className="text-novaArc-elements-borderColor">/</span>
          <span className="text-sm font-semibold">Blog</span>
        </div>
        <div className="flex items-center gap-4">
          <span className="text-sm text-novaArc-elements-textSecondary">{admin.email}</span>
          <button
            onClick={() => { setShowCreate(true); setEditingId(null); }}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-accent text-white text-sm hover:bg-accent/90 transition-colors"
          >
            <div className="i-ph:plus" />
            New article
          </button>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-6 py-8 space-y-6">
        <div>
          <h1 className="text-2xl font-bold">Blog</h1>
          <p className="text-novaArc-elements-textSecondary text-sm mt-1">{articles.length} articles</p>
        </div>

        {actionData && 'error' in actionData && (
          <div className="px-4 py-3 rounded-lg bg-red-500/10 border border-red-500/30 text-red-400 text-sm">{actionData.error}</div>
        )}

        {showCreate && (
          <ArticleForm intent="create" onCancel={() => setShowCreate(false)} />
        )}

        <div className="space-y-3">
          {articles.length === 0 && !showCreate && (
            <p className="text-novaArc-elements-textSecondary text-sm">No articles yet. Create the first one.</p>
          )}
          {articles.map((article) => (
            <div key={article.id} className="rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2">
              {editingId === article.id ? (
                <div className="p-5">
                  <ArticleForm article={article} intent="update" onCancel={() => setEditingId(null)} />
                </div>
              ) : (
                <div className="px-5 py-4 flex items-start justify-between gap-4">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium ${STATUS_COLORS[article.status] ?? ''}`}>
                        {article.status}
                      </span>
                      <h3 className="font-semibold text-novaArc-elements-textPrimary truncate">{article.title}</h3>
                    </div>
                    {article.summary && (
                      <p className="text-xs text-novaArc-elements-textSecondary mt-1 line-clamp-2">{article.summary}</p>
                    )}
                    <div className="flex items-center gap-3 mt-1.5 text-xs text-novaArc-elements-textSecondary">
                      {article.author && <span>By {article.author}</span>}
                      <span>/{article.slug}</span>
                      {article.tags && <span>{article.tags}</span>}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      onClick={() => setEditingId(article.id)}
                      className="px-3 py-1.5 rounded-lg text-xs border border-novaArc-elements-borderColor text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary hover:bg-novaArc-elements-background-depth-3 transition-colors"
                    >
                      Edit
                    </button>
                    {article.status !== 'published' && (
                      <Form method="post" className="inline">
                        <input type="hidden" name="intent" value="publish" />
                        <input type="hidden" name="id" value={article.id} />
                        <button type="submit" className="px-3 py-1.5 rounded-lg text-xs bg-green-500/15 text-green-400 hover:bg-green-500/25 transition-colors">Publish</button>
                      </Form>
                    )}
                    {article.status !== 'archived' && (
                      <Form method="post" className="inline">
                        <input type="hidden" name="intent" value="archive" />
                        <input type="hidden" name="id" value={article.id} />
                        <button type="submit" className="px-3 py-1.5 rounded-lg text-xs text-novaArc-elements-textSecondary border border-novaArc-elements-borderColor hover:bg-red-500/10 hover:text-red-400 hover:border-red-500/30 transition-colors">Archive</button>
                      </Form>
                    )}
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      </main>
    </div>
  );
}
