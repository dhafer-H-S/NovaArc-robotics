import { json, type ActionFunctionArgs } from '@remix-run/cloudflare';
import { requireAuth } from '~/lib/middleware/auth';
import { hasProjectAccess, loadProjectFilesSnapshot, persistProjectFilesSnapshot } from '~/lib/media';
import { execute, newId } from '~/lib/db/client';
import { validateBuildOutput } from '~/lib/build-validator';

export async function action({ request, params, context }: ActionFunctionArgs) {
  if (request.method.toUpperCase() !== 'POST') {
    return json({ error: 'method not allowed' }, { status: 405 });
  }

  const env = context.cloudflare.env;
  const projectId = params.id;

  if (!projectId) {
    return json({ error: 'missing projectId' }, { status: 400 });
  }

  let user;
  try {
    user = await requireAuth(request, env);
  } catch (r) {
    return r as Response;
  }

  const allowed = await hasProjectAccess(env, projectId, user.id, user.role);
  if (!allowed) {
    return json({ error: 'not found' }, { status: 404 });
  }

  const body = await request.json().catch(() => ({})) as { errors?: Array<{ type?: string; context?: Record<string, unknown> }> };
  const errors = Array.isArray(body.errors) ? body.errors : [];

  const files = await loadProjectFilesSnapshot(env, projectId);
  if (!files) {
    return json({ rebuilt: false, reason: 'No project files available' });
  }

  const indexPath = Object.keys(files).find((path) => /(^|\/)index\.html$/i.test(path)) ?? 'index.html';
  const html = files[indexPath] || '';
  if (!html) {
    return json({ rebuilt: false, reason: 'No HTML to repair' });
  }

  // SPA detection: a Vite/React/Vue index.html is just a shell whose real
  // content is rendered by JS into <div id="root">. Static-HTML CSS repairs
  // (display:none → block, etc.) are meaningless and can corrupt such files,
  // so we never mutate them here — we only signal that the AI should rebuild.
  const isSpaShell =
    /<div\s+id=["'](root|app|__next)["']/i.test(html) ||
    /type=["']module["']/i.test(html) ||
    /\/(src|@vite)\//i.test(html);
  if (isSpaShell) {
    return json({ rebuilt: false, needsRebuild: true, reason: 'SPA shell — defer to AI rebuild' });
  }

  let fixed = html;
  let fixCount = 0;
  let needsRebuild = false;

  const blankErrors = errors.filter((e) => e.type === 'blank_screen' || e.type === 'late_blank_screen');

  if (blankErrors.some((e) => String(e.context?.display || '') === 'none')) {
    fixed = fixed.replace(/display\s*:\s*none/gi, 'display: block');
    fixCount++;
  }

  if (blankErrors.some((e) => String(e.context?.visibility || '') === 'hidden')) {
    fixed = fixed.replace(/visibility\s*:\s*hidden/gi, 'visibility: visible');
    fixCount++;
  }

  if (blankErrors.some((e) => Number.parseFloat(String(e.context?.opacity ?? '1')) === 0)) {
    fixed = fixed.replace(/opacity\s*:\s*0/gi, 'opacity: 1');
    fixCount++;
  }

  const validation = validateBuildOutput(fixed, 'website', { visual: [], audio: [] });
  fixed = validation.fixedOutput;

  if (!validation.isValid && fixCount === 0) {
    needsRebuild = true;
  }

  // NEVER destructively replace the user's project with a generic emergency
  // template — that wiped out requested functionality. Only persist when we
  // produced a real, non-empty repair derived from the original HTML.
  if ((fixCount > 0 || fixed !== html) && fixed.trim().length > 0) {
    const nextFiles = { ...files, [indexPath]: fixed };
    await persistProjectFilesSnapshot(env, projectId, nextFiles);
    await execute(
      env.DB,
      `INSERT INTO error_fix_log (id, project_id, errors_found, errors_fixed, fix_summary, created_at)
       VALUES (?, ?, ?, ?, ?, datetime('now'))`,
      newId('efx'),
      projectId,
      errors.length,
      Math.max(fixCount, validation.issues.length),
      JSON.stringify({ errors: errors.map((e) => e.type), blockers: validation.blockers, issues: validation.issues }),
    ).catch(() => undefined);
  }

  return json({
    rebuilt: fixCount > 0 || fixed !== html,
    needsRebuild,
    fixCount: Math.max(fixCount, validation.issues.length),
    errorsFixed: errors.map((e) => e.type),
    blockers: validation.blockers,
  });
}
