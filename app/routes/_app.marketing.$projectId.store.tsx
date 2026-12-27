/**
 * _app.marketing.$projectId.store.tsx — Store intelligence (products + categories)
 */
import { json, redirect } from '@remix-run/cloudflare';
import type { LoaderFunctionArgs } from '@remix-run/cloudflare';
import { Link, useLoaderData } from '@remix-run/react';
import { nanoid } from 'nanoid';
import { requireAuth } from '~/lib/middleware/auth';
import { assertOrgAccess, listProducts, listCategories } from '~/lib/marketing/service';

export async function loader({ request, context, params }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const projectId = params.projectId!;
  let user;

  try {
    user = await requireAuth(request, env, context.requestId ?? nanoid(12));
  } catch {
    throw redirect('/login');
  }
  await assertOrgAccess(env, projectId, user.id);

  const [products, categories] = await Promise.all([
    listProducts(env, projectId, { status: 'active', limit: 1000 }),
    listCategories(env, projectId),
  ]);

  return json({
    projectId,
    categories: categories.map((c) => ({ id: c.id, title: c.title, productsCount: c.products_count })),
    products: products.map((p) => ({
      id: p.id,
      title: p.title,
      price: p.price,
      currency: p.currency,
      image: p.primary_image_url,
      productType: p.product_type,
    })),
  });
}

export default function MarketingStore() {
  const { projectId, products, categories } = useLoaderData<typeof loader>();

  return (
    <div className="px-6 py-6">
      {categories.length > 0 && (
        <div className="mb-6">
          <h2 className="text-sm font-semibold text-novaArc-elements-textPrimary mb-3">Categories</h2>
          <div className="flex flex-wrap gap-2">
            {categories.map((c) => (
              <span
                key={c.id}
                className="text-xs px-3 py-1.5 rounded-full bg-novaArc-elements-background-depth-3 text-novaArc-elements-textSecondary"
              >
                {c.title}
                <span className="text-novaArc-elements-textTertiary ml-1.5">{c.productsCount}</span>
              </span>
            ))}
          </div>
        </div>
      )}

      <div className="flex items-center justify-between mb-3">
        <h2 className="text-sm font-semibold text-novaArc-elements-textPrimary">
          Products <span className="text-novaArc-elements-textTertiary">({products.length})</span>
        </h2>
        <Link to={`/marketing/${projectId}/create`} className="text-xs font-medium text-accent hover:underline">
          Create content →
        </Link>
      </div>

      {products.length === 0 ? (
        <div className="rounded-xl border border-dashed border-novaArc-elements-borderColor py-12 text-center">
          <p className="text-sm text-novaArc-elements-textSecondary">No products found yet.</p>
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
          {products.map((p) => (
            <div
              key={p.id}
              className="rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 overflow-hidden"
            >
              <div className="aspect-square bg-novaArc-elements-background-depth-3 flex items-center justify-center overflow-hidden">
                {p.image ? (
                  <img src={p.image} alt={p.title} className="w-full h-full object-cover" loading="lazy" />
                ) : (
                  <div className="i-ph:image-bold w-8 h-8 text-novaArc-elements-textTertiary" />
                )}
              </div>
              <div className="p-3">
                <h3 className="text-sm font-medium text-novaArc-elements-textPrimary truncate">{p.title}</h3>
                <div className="flex items-center justify-between mt-1">
                  <span className="text-xs text-novaArc-elements-textSecondary">
                    {p.price != null ? `${p.currency ?? ''} ${p.price}`.trim() : '—'}
                  </span>
                  <Link
                    to={`/marketing/${projectId}/create?product=${encodeURIComponent(p.id)}`}
                    className="text-xs font-medium text-accent hover:underline"
                  >
                    Create
                  </Link>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
