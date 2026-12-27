/**
 * /projects/import — parent layout for import sub-routes
 * Needed so Remix flat routing can render /projects/import/figma etc.
 */
import { Outlet } from '@remix-run/react';

export default function ProjectsImportLayout() {
  return <Outlet />;
}
