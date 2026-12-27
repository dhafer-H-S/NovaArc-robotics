/**
 * POST /api/projects/:id/download — generate and stream a ZIP of all project source files.
 *
 * Reads the authoritative file snapshot from R2 (no container needed).
 * Produces a ZIP using STORED compression (no external dependency — pure JS).
 * Skips vendor/build directories: node_modules, .git, dist, .next, build.
 */
import type { ActionFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { queryOne, errorResponse } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';
import { rateLimit } from '~/lib/middleware/rateLimit';

// ── CRC-32 ────────────────────────────────────────────────────────────────────

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    crc ^= data[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc & 1) ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

// ── Minimal ZIP builder (STORED / uncompressed) ───────────────────────────────

function writeUint16(view: DataView, offset: number, value: number) {
  view.setUint16(offset, value, true);
}
function writeUint32(view: DataView, offset: number, value: number) {
  view.setUint32(offset, value, true);
}

interface ZipEntry {
  name: string;       // path inside the ZIP (UTF-8)
  data: Uint8Array;
  crc: number;
  localOffset: number;
}

function buildZip(entries: ZipEntry[]): Uint8Array {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  let offset = 0;

  // Local file headers + data
  for (const entry of entries) {
    entry.localOffset = offset;

    const nameBytes = enc.encode(entry.name);
    const header = new Uint8Array(30 + nameBytes.length);
    const dv = new DataView(header.buffer);

    writeUint32(dv, 0, 0x04034b50);          // Local file header signature
    writeUint16(dv, 4, 20);                   // Version needed: 2.0
    writeUint16(dv, 6, 0);                    // GP bit flag
    writeUint16(dv, 8, 0);                    // Compression: STORED
    writeUint16(dv, 10, 0);                   // Last mod time
    writeUint16(dv, 12, 0);                   // Last mod date
    writeUint32(dv, 14, entry.crc);           // CRC-32
    writeUint32(dv, 18, entry.data.length);   // Compressed size
    writeUint32(dv, 22, entry.data.length);   // Uncompressed size
    writeUint16(dv, 26, nameBytes.length);    // Filename length
    writeUint16(dv, 28, 0);                   // Extra field length
    header.set(nameBytes, 30);

    parts.push(header);
    parts.push(entry.data);
    offset += header.length + entry.data.length;
  }

  // Central directory
  const cdStart = offset;

  for (const entry of entries) {
    const nameBytes = enc.encode(entry.name);
    const cd = new Uint8Array(46 + nameBytes.length);
    const dv = new DataView(cd.buffer);

    writeUint32(dv, 0, 0x02014b50);           // Central dir signature
    writeUint16(dv, 4, 20);                    // Version made by
    writeUint16(dv, 6, 20);                    // Version needed
    writeUint16(dv, 8, 0);                     // GP bit flag
    writeUint16(dv, 10, 0);                    // Compression: STORED
    writeUint16(dv, 12, 0);                    // Last mod time
    writeUint16(dv, 14, 0);                    // Last mod date
    writeUint32(dv, 16, entry.crc);            // CRC-32
    writeUint32(dv, 20, entry.data.length);    // Compressed size
    writeUint32(dv, 24, entry.data.length);    // Uncompressed size
    writeUint16(dv, 28, nameBytes.length);     // Filename length
    writeUint16(dv, 30, 0);                    // Extra field length
    writeUint16(dv, 32, 0);                    // File comment length
    writeUint16(dv, 34, 0);                    // Disk number start
    writeUint16(dv, 36, 0);                    // Internal file attr
    writeUint32(dv, 38, 0);                    // External file attr
    writeUint32(dv, 42, entry.localOffset);    // Relative offset of local header
    cd.set(nameBytes, 46);

    parts.push(cd);
    offset += cd.length;
  }

  const cdSize = offset - cdStart;

  // End of central directory
  const eocd = new Uint8Array(22);
  const edv = new DataView(eocd.buffer);
  writeUint32(edv, 0, 0x06054b50);            // EOCD signature
  writeUint16(edv, 4, 0);                      // Disk number
  writeUint16(edv, 6, 0);                      // Start disk
  writeUint16(edv, 8, entries.length);         // Entries on this disk
  writeUint16(edv, 10, entries.length);        // Total entries
  writeUint32(edv, 12, cdSize);                // Central dir size
  writeUint32(edv, 16, cdStart);               // Central dir offset
  writeUint16(edv, 20, 0);                     // Comment length
  parts.push(eocd);

  // Concatenate all parts
  const total = parts.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const p of parts) {
    out.set(p, pos);
    pos += p.length;
  }
  return out;
}

// ── Paths to skip ─────────────────────────────────────────────────────────────

const SKIP_DIRS = ['/node_modules/', '/.git/', '/dist/', '/.next/', '/build/'];

function shouldSkip(path: string): boolean {
  return SKIP_DIRS.some((dir) => path.includes(dir));
}

// ── Route ─────────────────────────────────────────────────────────────────────

export async function action({ request, params, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  if (request.method.toUpperCase() !== 'POST') {
    return errorResponse('method_not_allowed', 'Use POST', 405, requestId);
  }

  let user: { id: string };
  try {
    user = await requireAuth(request, env, requestId);
    await rateLimit(env.SESSIONS, 'project_download', user.id, { max: 10, windowSecs: 3600 }, requestId);
  } catch (r) {
    return r as Response;
  }

  const { id } = params;
  if (!id) return errorResponse('not_found', 'Not found', 404, requestId);

  // Verify access: must own the project or be a member
  const project = await queryOne<{ id: string; title: string; owner_user_id: string }>(
    env.DB,
    `SELECT id, title, owner_user_id FROM projects WHERE id = ? AND status != 'deleted'`,
    id,
  );

  if (!project) return errorResponse('not_found', 'Project not found', 404, requestId);

  if (project.owner_user_id !== user.id) {
    const member = await queryOne<{ role: string }>(
      env.DB,
      `SELECT role FROM project_memberships WHERE project_id = ? AND user_id = ? AND invite_status = 'accepted'`,
      id,
      user.id,
    );
    if (!member) return errorResponse('forbidden', 'Access denied', 403, requestId);
  }

  // Fetch file snapshot from R2
  const r2Key = `projects/${id}/files.json`;
  const obj = await env.R2.get(r2Key);

  if (!obj) {
    return errorResponse('not_found', 'No files found for this project. Start a chat to generate files first.', 404, requestId);
  }

  const rawFiles = await obj.json<Record<string, string>>();

  // Sanitize project title for use in filename/folder
  const folderName = (project.title || 'project')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .slice(0, 60) || 'project';

  const enc = new TextEncoder();
  const entries: ZipEntry[] = [];

  for (const [absPath, content] of Object.entries(rawFiles)) {
    if (shouldSkip(absPath)) continue;

    // Normalize path: strip /home/project/ or leading slashes
    const rel = absPath
      .replace(/^\/home\/project\//, '')
      .replace(/^\/+/, '');

    if (!rel) continue;

    const entryName = `${folderName}/${rel}`;
    const data = enc.encode(content);
    const crc = crc32(data);
    entries.push({ name: entryName, data, crc, localOffset: 0 });
  }

  // Always include a README if not present
  const hasReadme = entries.some((e) => e.name.toLowerCase().endsWith('readme.md'));
  if (!hasReadme) {
    const readmeContent = `# ${project.title}\n\nBuilt with [NovaArc](https://novaarc.dev).\n\n## Getting Started\n\n\`\`\`bash\nnpm install\nnpm run dev\n\`\`\`\n`;
    const data = enc.encode(readmeContent);
    entries.push({ name: `${folderName}/README.md`, data, crc: crc32(data), localOffset: 0 });
  }

  if (entries.length === 0) {
    return errorResponse('not_found', 'No exportable files found in this project.', 404, requestId);
  }

  const zipBytes = buildZip(entries);
  const safeFilename = `${folderName}.zip`;

  return new Response(zipBytes, {
    status: 200,
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="${safeFilename}"`,
      'Content-Length': String(zipBytes.length),
      'Cache-Control': 'no-store',
    },
  });
}

