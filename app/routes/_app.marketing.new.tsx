/**
 * _app.marketing.new.tsx — Connect a new store (/marketing/new)
 *
 * GET  — paste-your-store-link form
 * POST — creates a marketing org + triggers the first store ingest, then
 *        redirects to the org workspace.
 */
import { json, redirect } from '@remix-run/cloudflare';
import type { ActionFunctionArgs, LoaderFunctionArgs } from '@remix-run/cloudflare';
import { Form, Link, useActionData, useNavigation } from '@remix-run/react';
import { nanoid } from 'nanoid';
import { requireAuth } from '~/lib/middleware/auth';
import { getClientIp } from '~/lib/middleware/rateLimit';
import { createMarketingOrg } from '~/lib/marketing/service';

export async function loader({ request, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;

  try {
    await requireAuth(request, env, context.requestId ?? nanoid(12));
  } catch {
    throw redirect('/login');
  }

  return null;
}

export async function action({ request, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  let user;

  try {
    user = await requireAuth(request, env, requestId);
  } catch {
    throw redirect('/login');
  }

  const formData = await request.formData();
  const storeUrl = String(formData.get('storeUrl') ?? '').trim();

  if (!storeUrl) {
    return json({ error: 'Please paste your store link.' }, { status: 400 });
  }

  try {
    const { projectId } = await createMarketingOrg({
      env,
      userId: user.id,
      planTier: user.planTier,
      storeUrl,
      ip: getClientIp(request),
    });
    throw redirect(`/marketing/${projectId}`);
  } catch (err) {
    if (err instanceof Response) {
      // redirect (success) — rethrow so Remix handles it
      if (err.status >= 300 && err.status < 400) {
        throw err;
      }

      const text = await err.text().catch(() => 'Could not connect this store.');

      return json({ error: text || 'Could not connect this store.' }, { status: err.status });
    }

    return json({ error: err instanceof Error ? err.message : 'Could not connect this store.' }, { status: 400 });
  }
}

export default function NewMarketingOrg() {
  const actionData = useActionData<typeof action>();
  const navigation = useNavigation();
  const isSubmitting = navigation.state === 'submitting';

  return (
    <div className="min-h-screen bg-novaArc-elements-background-depth-1 px-4 py-12">
      <div className="max-w-xl mx-auto">
        <Link
          to="/marketing"
          className="inline-flex items-center gap-1.5 text-sm text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary transition-colors mb-6"
        >
          <div className="i-ph:arrow-left-bold w-4 h-4" />
          Back to Marketing
        </Link>

        <div className="rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 p-8">
          <div className="i-ph:storefront-bold w-10 h-10 text-accent mb-4" />
          <h1 className="text-xl font-semibold text-novaArc-elements-textPrimary">Connect your store</h1>
          <p className="text-sm text-novaArc-elements-textSecondary mt-1.5 mb-6">
            Paste your Shopify store link. NovaArc will scan your products, categories, and brand — then you choose what
            content to create.
          </p>

          <Form method="post" className="space-y-4">
            <div>
              <label htmlFor="storeUrl" className="block text-sm font-medium text-novaArc-elements-textPrimary mb-1.5">
                Store URL
              </label>
              <input
                id="storeUrl"
                name="storeUrl"
                type="text"
                inputMode="url"
                autoFocus
                placeholder="yourstore.myshopify.com"
                className="w-full px-3.5 py-2.5 rounded-lg bg-novaArc-elements-background-depth-1 border border-novaArc-elements-borderColor text-sm text-novaArc-elements-textPrimary placeholder:text-novaArc-elements-textTertiary focus:outline-none focus:border-accent transition-colors"
              />
              <p className="text-xs text-novaArc-elements-textTertiary mt-1.5">
                Works with any public Shopify storefront.
              </p>
            </div>

            {actionData?.error && (
              <div className="text-sm text-red-400 bg-red-500/10 border border-red-500/20 rounded-lg px-3 py-2">
                {actionData.error}
              </div>
            )}

            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-accent text-white text-sm font-medium hover:bg-accent/90 disabled:opacity-60 transition-colors"
            >
              {isSubmitting ? (
                <>
                  <div className="i-ph:spinner-bold w-4 h-4 animate-spin" />
                  Connecting…
                </>
              ) : (
                <>
                  <div className="i-ph:magic-wand-bold w-4 h-4" />
                  Connect & analyze store
                </>
              )}
            </button>
          </Form>
        </div>
      </div>
    </div>
  );
}
