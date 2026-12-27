/**
 * admin.content.tsx — Layout shell for /admin/content/* routes.
 *
 * This file is the Remix layout parent for all admin content sub-routes.
 * The actual hub page is admin.content._index.tsx.
 * Sub-pages (blog, changelog, docs, case-studies, careers) render via <Outlet />.
 */
import { Outlet } from '@remix-run/react';

export default function AdminContentLayout() {
  return <Outlet />;
}
