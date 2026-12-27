/**
 * GET /api/robotics/:projectId/bom.csv — export the bill of materials as CSV.
 * :projectId here is the robotics project id (rob_*).
 */
import type { LoaderFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { requireAuth } from '~/lib/middleware/auth';
import { getRoboticsProject, listComponents } from '~/lib/robotics/service';

function csvCell(value: string | number | null | undefined): string {
  const s = value == null ? '' : String(value);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export async function loader({ request, context, params }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const roboticsId = params.projectId ?? '';

  let user;
  try {
    user = await requireAuth(request, env, context.requestId ?? nanoid(12));
  } catch (r) {
    return r as Response;
  }

  const robotics = await getRoboticsProject(env.DB, roboticsId);
  if (!robotics || robotics.user_id !== user.id) {
    return new Response('Not found', { status: 404 });
  }

  const components = await listComponents(env.DB, roboticsId);
  const header = ['Quantity', 'Name', 'Category', 'Spec', 'Purpose', 'Est. price (USD)', 'Buy link'];
  const rows = components.map((c) =>
    [c.quantity, c.name, c.category, c.spec, c.purpose, c.est_price_usd, c.buy_url].map(csvCell).join(','),
  );
  const csv = [header.join(','), ...rows].join('\n');

  const safeTitle = robotics.title.replace(/[^a-z0-9-_]+/gi, '_').slice(0, 60) || 'bom';

  return new Response(csv, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${safeTitle}_bom.csv"`,
    },
  });
}
