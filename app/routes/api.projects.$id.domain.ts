/**
 * GET    /api/projects/:id/domain  — get custom domain + verification status
 * POST   /api/projects/:id/domain  — set custom domain { domain }
 * DELETE /api/projects/:id/domain  — remove custom domain
 *
 * Owner only.
 *
 * DNS Verification flow:
 *  1. User calls POST with { domain }
 *  2. We create a domain_verifications record with a random txt_token
 *  3. We return DNS instructions: add TXT record "_nova-arc-verify.{domain}" = "nova-arc-verify={txt_token}"
 *  4. GET returns the current verification status (we check DNS on GET when status is 'pending')
 *  5. Once verified, we update projects.custom_domain = domain
 */
import { type ActionFunctionArgs, type LoaderFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { requireAuth } from '~/lib/middleware/auth';
import { queryOne, execute, newId } from '~/lib/db/client';

const DOMAIN_RE = /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/i;

async function verifyOwner(env: Env, userId: string, projectId: string): Promise<boolean> {
  const row = await queryOne<{ id: string }>(
    env.DB,
    "SELECT id FROM projects WHERE id = ? AND owner_user_id = ? AND status != 'deleted'",
    projectId,
    userId,
  );
  return row !== null;
}

/** Check DNS TXT record by calling the Cloudflare DoH API */
async function checkTxtRecord(domain: string, expectedToken: string): Promise<boolean> {
  try {
    const checkDomain = `_nova-arc-verify.${domain}`;
    const res = await fetch(
      `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(checkDomain)}&type=TXT`,
      { headers: { Accept: 'application/dns-json' } },
    );
    if (!res.ok) return false;
    const data = await res.json<{ Answer?: { data: string }[] }>();
    const records = data.Answer ?? [];
    return records.some((r) => r.data.replace(/"/g, '') === `nova-arc-verify=${expectedToken}`);
  } catch {
    return false;
  }
}

// ── GET ───────────────────────────────────────────────────────────────────────

export async function loader({ request, params, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;

  let user: { id: string };
  try {
    user = await requireAuth(request, env);
  } catch (r) {
    return r as Response;
  }

  const projectId = params.id;
  if (!projectId) return new Response('missing id', { status: 400 });
  if (!(await verifyOwner(env, user.id, projectId))) return new Response('not found', { status: 404 });

  // Get project's current custom domain
  const project = await queryOne<{ custom_domain: string | null }>(
    env.DB,
    'SELECT custom_domain FROM projects WHERE id = ?',
    projectId,
  );

  const dv = await queryOne<{
    id: string;
    domain: string;
    status: string;
    txt_token: string;
    verified_at: string | null;
    last_checked: string | null;
    created_at: string;
  }>(
    env.DB,
    'SELECT id, domain, status, txt_token, verified_at, last_checked, created_at FROM domain_verifications WHERE project_id = ? ORDER BY created_at DESC LIMIT 1',
    projectId,
  );

  if (!dv) {
    return Response.json({ customDomain: project?.custom_domain ?? null, verification: null });
  }

  // If pending and not checked in last 60s, re-check DNS
  let status = dv.status;
  if (dv.status === 'pending') {
    const lastCheck = dv.last_checked ? new Date(dv.last_checked).getTime() : 0;
    const shouldCheck = Date.now() - lastCheck > 60_000;

    if (shouldCheck) {
      const verified = await checkTxtRecord(dv.domain, dv.txt_token);
      await execute(
        env.DB,
        `UPDATE domain_verifications SET last_checked = datetime('now'), status = ?, verified_at = CASE WHEN ? = 'verified' THEN datetime('now') ELSE verified_at END, updated_at = datetime('now') WHERE id = ?`,
        verified ? 'verified' : 'pending',
        verified ? 'verified' : 'pending',
        dv.id,
      );

      if (verified) {
        // Activate the custom domain on the project
        await execute(env.DB, 'UPDATE projects SET custom_domain = ? WHERE id = ?', dv.domain, projectId);
        status = 'verified';
      }
    }
  }

  return Response.json({
    customDomain: project?.custom_domain ?? null,
    verification: {
      domain: dv.domain,
      status,
      txtToken: dv.txt_token,
      txtRecord: `_nova-arc-verify.${dv.domain}`,
      txtValue: `nova-arc-verify=${dv.txt_token}`,
      cnameRecord: dv.domain,
      cnameTarget: 'nova-arc-ct9.pages.dev',
      verifiedAt: dv.verified_at,
    },
  });
}

// ── POST / DELETE ─────────────────────────────────────────────────────────────

export async function action({ request, params, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;

  let user: { id: string };
  try {
    user = await requireAuth(request, env);
  } catch (r) {
    return r as Response;
  }

  const projectId = params.id;
  if (!projectId) return new Response('missing id', { status: 400 });
  if (!(await verifyOwner(env, user.id, projectId))) return new Response('not found', { status: 404 });

  // ── DELETE ────────────────────────────────────────────────────────────────
  if (request.method === 'DELETE') {
    await execute(env.DB, "UPDATE projects SET custom_domain = NULL WHERE id = ?", projectId);
    await execute(env.DB, "DELETE FROM domain_verifications WHERE project_id = ?", projectId);
    return Response.json({ ok: true });
  }

  if (request.method !== 'POST') return new Response('method not allowed', { status: 405 });

  // ── POST — register domain for verification ───────────────────────────────
  const body = await request.json<{ domain: string }>().catch(() => null);
  if (!body?.domain?.trim()) return new Response('domain is required', { status: 400 });

  const domain = body.domain.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/$/, '');

  if (!DOMAIN_RE.test(domain)) return new Response('invalid domain format', { status: 400 });
  if (domain.length > 253) return new Response('domain too long', { status: 400 });

  // Check if domain already claimed by another project
  const existing = await queryOne<{ project_id: string }>(
    env.DB,
    'SELECT project_id FROM domain_verifications WHERE domain = ? AND status = ?',
    domain,
    'verified',
  );

  if (existing && existing.project_id !== projectId) {
    return new Response('domain already in use by another project', { status: 409 });
  }

  const txtToken = nanoid(32);
  const dvId = newId('dv');

  // Upsert verification record
  await execute(
    env.DB,
    `INSERT INTO domain_verifications (id, project_id, domain, status, txt_token, created_at, updated_at)
     VALUES (?, ?, ?, 'pending', ?, datetime('now'), datetime('now'))
     ON CONFLICT(domain) DO UPDATE SET project_id = excluded.project_id, status = 'pending', txt_token = excluded.txt_token, updated_at = datetime('now')`,
    dvId,
    projectId,
    domain,
    txtToken,
  );

  return Response.json({
    domain,
    status: 'pending',
    txtRecord: `_nova-arc-verify.${domain}`,
    txtValue: `nova-arc-verify=${txtToken}`,
    cnameRecord: domain,
    cnameTarget: 'nova-arc-ct9.pages.dev',
  });
}
