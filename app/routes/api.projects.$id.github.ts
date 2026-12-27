/**
 * POST /api/projects/:id/github
 *
 * Push project files to a GitHub repository.
 * The GitHub token must be provided in the request body (never stored server-side).
 *
 * Body: {
 *   action: 'push' | 'pull',
 *   token: string,           // GitHub PAT or OAuth token
 *   owner: string,           // GitHub username or org
 *   repo: string,            // repository name (will be created if absent)
 *   branch?: string,         // defaults to 'main'
 * }
 *
 * Response (push): { url: string, sha: string }
 * Response (pull): { filesWritten: number }
 */
import { type ActionFunctionArgs } from '@remix-run/cloudflare';
import { requireAuth } from '~/lib/middleware/auth';
import { queryOne } from '~/lib/db/client';

const GITHUB_API = 'https://api.github.com';

function ghHeaders(token: string) {
  return {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'Content-Type': 'application/json',
    'User-Agent': 'NovaArc/1.0',
  };
}

async function verifyAccess(env: Env, userId: string, projectId: string) {
  return queryOne<{ id: string }>(
    env.DB,
    "SELECT id FROM projects WHERE id = ? AND owner_user_id = ? AND status != 'deleted'",
    projectId,
    userId,
  );
}

// ── GitHub helpers ────────────────────────────────────────────────────────────

async function ensureRepo(token: string, owner: string, repo: string): Promise<boolean> {
  // Check if repo exists
  const check = await fetch(`${GITHUB_API}/repos/${owner}/${repo}`, {
    headers: ghHeaders(token),
  });
  if (check.status === 200) return true;

  // Create it
  const create = await fetch(`${GITHUB_API}/user/repos`, {
    method: 'POST',
    headers: ghHeaders(token),
    body: JSON.stringify({ name: repo, private: false, auto_init: false }),
  });

  return create.ok;
}

async function getLatestCommitSha(
  token: string,
  owner: string,
  repo: string,
  branch: string,
): Promise<string | null> {
  const res = await fetch(`${GITHUB_API}/repos/${owner}/${repo}/git/refs/heads/${branch}`, {
    headers: ghHeaders(token),
  });
  if (!res.ok) return null;
  const data = await res.json<{ object: { sha: string } }>();
  return data.object?.sha ?? null;
}

async function getBaseTreeSha(
  token: string,
  owner: string,
  repo: string,
  commitSha: string,
): Promise<string | null> {
  const res = await fetch(`${GITHUB_API}/repos/${owner}/${repo}/commits/${commitSha}`, {
    headers: ghHeaders(token),
  });
  if (!res.ok) return null;
  const data = await res.json<{ commit: { tree: { sha: string } } }>();
  return data.commit?.tree?.sha ?? null;
}

// ── Action ────────────────────────────────────────────────────────────────────

export async function action({ request, params, context }: ActionFunctionArgs) {
  if (request.method !== 'POST') return new Response('method not allowed', { status: 405 });

  const env = context.cloudflare.env;

  let user: { id: string };
  try {
    user = await requireAuth(request, env);
  } catch (r) {
    return r as Response;
  }

  const projectId = params.id;
  if (!projectId) return new Response('missing id', { status: 400 });
  if (!(await verifyAccess(env, user.id, projectId))) return new Response('not found', { status: 404 });

  const body = await request.json<{
    action: string;
    token: string;
    owner: string;
    repo: string;
    branch?: string;
  }>();

  const { token, owner, repo, branch = 'main' } = body;

  if (!token?.trim()) return new Response('missing token', { status: 400 });
  if (!owner?.trim() || !repo?.trim()) return new Response('missing owner/repo', { status: 400 });

  // Basic validation to prevent injection
  if (!/^[\w.-]{1,100}$/.test(owner) || !/^[\w.-]{1,100}$/.test(repo)) {
    return new Response('invalid owner or repo name', { status: 400 });
  }

  if (body.action === 'push') {
    return handlePush(env, token, owner, repo, branch, projectId);
  }

  if (body.action === 'pull') {
    return handlePull(env, token, owner, repo, branch, projectId);
  }

  return new Response('unknown action', { status: 400 });
}

// ── Push ──────────────────────────────────────────────────────────────────────

async function handlePush(
  env: Env,
  token: string,
  owner: string,
  repo: string,
  branch: string,
  projectId: string,
): Promise<Response> {
  // Load project files from R2
  const obj = await env.R2.get(`projects/${projectId}/files.json`);
  if (!obj) return new Response('project has no files yet', { status: 400 });

  const allFiles = await obj.json<Record<string, string>>();

  // Filter out noisy paths
  const SKIP = ['/node_modules/', '/.git/', '/dist/', '/.next/', '/build/', '/.cache/'];
  const files = Object.fromEntries(
    Object.entries(allFiles).filter(([p]) => !SKIP.some((s) => p.includes(s))),
  );

  if (Object.keys(files).length === 0) {
    return new Response('no files to push', { status: 400 });
  }

  try {
    // Ensure repo exists
    await ensureRepo(token, owner, repo);

    // Get current HEAD (if branch exists)
    const latestSha = await getLatestCommitSha(token, owner, repo, branch);
    const baseTreeSha = latestSha ? await getBaseTreeSha(token, owner, repo, latestSha) : null;

    // Create blobs for each file
    const treeItems = await Promise.all(
      Object.entries(files).map(async ([path, content]) => {
        const normalPath = path.replace(/^\/home\/project\//, '').replace(/^\/+/, '');
        const blob = await fetch(`${GITHUB_API}/repos/${owner}/${repo}/git/blobs`, {
          method: 'POST',
          headers: ghHeaders(token),
          body: JSON.stringify({ content, encoding: 'utf-8' }),
        });
        const { sha } = await blob.json<{ sha: string }>();
        return { path: normalPath, mode: '100644' as const, type: 'blob' as const, sha };
      }),
    );

    // Create tree
    const treeBody: Record<string, unknown> = { tree: treeItems };
    if (baseTreeSha) treeBody.base_tree = baseTreeSha;

    const treeRes = await fetch(`${GITHUB_API}/repos/${owner}/${repo}/git/trees`, {
      method: 'POST',
      headers: ghHeaders(token),
      body: JSON.stringify(treeBody),
    });
    const { sha: treeSha } = await treeRes.json<{ sha: string }>();

    // Create commit
    const commitBody: Record<string, unknown> = {
      message: `Update from NovaArc (${new Date().toISOString().slice(0, 10)})`,
      tree: treeSha,
    };
    if (latestSha) commitBody.parents = [latestSha];

    const commitRes = await fetch(`${GITHUB_API}/repos/${owner}/${repo}/git/commits`, {
      method: 'POST',
      headers: ghHeaders(token),
      body: JSON.stringify(commitBody),
    });
    const { sha: commitSha } = await commitRes.json<{ sha: string }>();

    // Update or create branch ref
    if (latestSha) {
      await fetch(`${GITHUB_API}/repos/${owner}/${repo}/git/refs/heads/${branch}`, {
        method: 'PATCH',
        headers: ghHeaders(token),
        body: JSON.stringify({ sha: commitSha, force: true }),
      });
    } else {
      await fetch(`${GITHUB_API}/repos/${owner}/${repo}/git/refs`, {
        method: 'POST',
        headers: ghHeaders(token),
        body: JSON.stringify({ ref: `refs/heads/${branch}`, sha: commitSha }),
      });
    }

    return Response.json({
      url: `https://github.com/${owner}/${repo}`,
      sha: commitSha,
      filesCount: Object.keys(files).length,
    });
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : 'Push failed' }),
      { status: 500, headers: { 'Content-Type': 'application/json' } },
    );
  }
}

// ── Pull ──────────────────────────────────────────────────────────────────────

async function handlePull(
  env: Env,
  token: string,
  owner: string,
  repo: string,
  branch: string,
  projectId: string,
): Promise<Response> {
  // Get the latest commit tree
  const latestSha = await getLatestCommitSha(token, owner, repo, branch);
  if (!latestSha) return new Response('branch not found', { status: 404 });

  const treeRes = await fetch(
    `${GITHUB_API}/repos/${owner}/${repo}/git/trees/${latestSha}?recursive=1`,
    { headers: ghHeaders(token) },
  );

  if (!treeRes.ok) return new Response('failed to fetch tree', { status: 502 });

  const { tree } = await treeRes.json<{ tree: { path: string; type: string; sha: string }[] }>();

  // Download all blob files (skip non-code, skip large files)
  const SKIP_EXT = ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.svg', '.pdf', '.zip', '.woff', '.woff2'];
  const SKIP_DIR = ['node_modules/', '.git/', 'dist/', '.next/', 'build/'];

  const blobs = tree.filter(
    (item) =>
      item.type === 'blob' &&
      !SKIP_DIR.some((d) => item.path.startsWith(d)) &&
      !SKIP_EXT.some((ext) => item.path.endsWith(ext)),
  );

  const files: Record<string, string> = {};
  const prefix = '/home/project/';

  await Promise.all(
    blobs.slice(0, 500).map(async (item) => {
      const blobRes = await fetch(`${GITHUB_API}/repos/${owner}/${repo}/git/blobs/${item.sha}`, {
        headers: ghHeaders(token),
      });
      if (!blobRes.ok) return;
      const { content, encoding } = await blobRes.json<{ content: string; encoding: string }>();
      const text = encoding === 'base64' ? atob(content.replace(/\n/g, '')) : content;
      files[prefix + item.path] = text;
    }),
  );

  // Store in R2
  await env.R2.put(`projects/${projectId}/files.json`, JSON.stringify(files), {
    httpMetadata: { contentType: 'application/json' },
  });

  return Response.json({ filesWritten: Object.keys(files).length });
}
