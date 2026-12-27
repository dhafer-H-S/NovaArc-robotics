/**
 * _app.marketing.$projectId.tsx — Marketing Org workspace layout.
 *
 * Back link + store name header + Overview / Store / Campaigns / Vault tabs + Outlet.
 * Enforces access; child routes own their data.
 */
import { json, redirect } from '@remix-run/cloudflare';
import type { LoaderFunctionArgs } from '@remix-run/cloudflare';
import { Link, NavLink, Outlet, useLoaderData } from '@remix-run/react';
import { nanoid } from 'nanoid';
import { requireAuth } from '~/lib/middleware/auth';
import { getMarketingOrg } from '~/lib/marketing/service';
import { classNames } from '~/utils/classNames';

export async function loader({ request, context, params }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const projectId = params.projectId;

  if (!projectId) {
    throw redirect('/marketing');
  }

  let user;

  try {
    user = await requireAuth(request, env, context.requestId ?? nanoid(12));
  } catch {
    throw redirect('/login');
  }

  const org = await getMarketingOrg(env, projectId, user.id);

  if (!org) {
    throw new Response('Marketing org not found', { status: 404 });
  }

  return json({
    org: {
      projectId: org.project_id,
      title: org.title ?? org.store_name ?? org.store_domain ?? 'Store',
      storeDomain: org.store_domain,
      ingestStatus: org.ingest_status,
    },
  });
}

const TAB_LINK = 'px-4 py-2.5 text-sm font-medium border-b-2 transition-colors whitespace-nowrap';

function tabClass({ isActive }: { isActive: boolean }) {
  return classNames(
    TAB_LINK,
    isActive
      ? 'border-accent text-novaArc-elements-textPrimary'
      : 'border-transparent text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary hover:border-novaArc-elements-borderColor',
  );
}

export default function MarketingOrgLayout() {
  const { org } = useLoaderData<typeof loader>();

  return (
    <div className="flex flex-col h-full">
      <div className="flex-shrink-0 flex items-center gap-3 px-6 py-4 border-b border-novaArc-elements-borderColor">
        <Link
          to="/marketing"
          className="text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary transition-colors"
          aria-label="Back to Marketing"
        >
          <div className="i-ph:arrow-left-bold w-4 h-4" />
        </Link>
        <div className="i-ph:storefront-bold w-5 h-5 text-accent" />
        <div className="min-w-0">
          <h1 className="text-base font-semibold text-novaArc-elements-textPrimary truncate leading-tight">
            {org.title}
          </h1>
          {org.storeDomain && (
            <p className="text-xs text-novaArc-elements-textTertiary truncate leading-tight">{org.storeDomain}</p>
          )}
        </div>
      </div>

      <div className="flex-shrink-0 border-b border-novaArc-elements-borderColor px-6">
        <nav className="flex gap-1 -mb-px" aria-label="Marketing org tabs">
          <NavLink to={`/marketing/${org.projectId}`} end className={tabClass}>
            Overview
          </NavLink>
          <NavLink to={`/marketing/${org.projectId}/store`} className={tabClass}>
            Store
          </NavLink>
          <NavLink to={`/marketing/${org.projectId}/create`} className={tabClass}>
            Create
          </NavLink>
          <NavLink to={`/marketing/${org.projectId}/vault`} className={tabClass}>
            Vault
          </NavLink>
        </nav>
      </div>

      <div className="flex-1 overflow-y-auto">
        <Outlet />
      </div>
    </div>
  );
}
