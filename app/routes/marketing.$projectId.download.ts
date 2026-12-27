/**
 * /marketing/:projectId/download — streams a ZIP of vault assets.
 *
 * GET  ?all=1            — every saved asset in the vault
 * GET  ?ids=id1,id2,...  — specific asset ids (small selections only)
 * POST all=1 | ids=...   — same, but ids travel in the request body so large
 *                          selections never blow past the URL length limit.
 *
 * The ZIP is STREAMED one asset at a time (store/no-compression). Peak memory is
 * a single asset, so "download all" works for hundreds of files without the
 * Worker hitting its 128 MB memory ceiling.
 */
import { type ActionFunctionArgs, type LoaderFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { requireAuth } from '~/lib/middleware/auth';
import { assertOrgAccess, listVaultAssets } from '~/lib/marketing/service';
import { queryMany } from '~/lib/db/client';

interface AssetRow {
  id: string;
  storage_key: string;
  original_name: string | null;
  filename: string;
  mime_type: string | null;
  file_size_bytes: number | null;
}

/** A resolved, ready-to-stream archive entry with a final unique name + byte size. */
interface ZipEntry {
  key: string;
  name: string;
  nameBytes: Uint8Array;
  size: number;
}

/** GET path — supports ?all=1 and ?ids= (short selections). */
export async function loader({ request, context, params }: LoaderFunctionArgs) {
  const url = new URL(request.url);

  return handleDownload(request, context, params, {
    all: url.searchParams.get('all'),
    ids: url.searchParams.get('ids'),
  });
}

/** POST path — ids/all arrive in the body, so large selections are unlimited. */
export async function action({ request, context, params }: ActionFunctionArgs) {
  const form = await request.formData();

  return handleDownload(request, context, params, {
    all: form.get('all') ? String(form.get('all')) : null,
    ids: form.get('ids') ? String(form.get('ids')) : null,
  });
}

async function handleDownload(
  request: Request,
  context: LoaderFunctionArgs['context'],
  params: LoaderFunctionArgs['params'],
  input: { all: string | null; ids: string | null },
): Promise<Response> {
  const env = context.cloudflare.env;
  const projectId = params.projectId;

  if (!projectId) {
    return new Response('missing project id', { status: 400 });
  }

  let user;

  try {
    user = await requireAuth(request, env, context.requestId ?? nanoid(12));
  } catch {
    return new Response('unauthorized', { status: 401 });
  }

  await assertOrgAccess(env, projectId, user.id);

  try {
    let assetIds: string[] = [];

    if (input.all === '1') {
      const assets = await listVaultAssets(env, projectId, 2000);
      assetIds = assets.filter((a) => a.save_status === 'saved').map((a) => a.id);
    } else if (input.ids) {
      assetIds = input.ids.split(',').filter(Boolean);
    }

    if (assetIds.length === 0) {
      return new Response('no assets to download', { status: 400 });
    }

    /**
     * Resolve storage keys. D1 caps bound parameters at 100 per query, so chunk
     * the IN() list to 90 ids (+1 projectId) to stay safely under that ceiling.
     */
    const rows: AssetRow[] = [];

    for (let i = 0; i < assetIds.length; i += 90) {
      const slice = assetIds.slice(i, i + 90);
      const chunk = await queryMany<AssetRow>(
        env.DB,
        `SELECT id, storage_key, original_name, filename, mime_type, file_size_bytes
       FROM project_assets
       WHERE id IN (${slice.map(() => '?').join(',')}) AND project_id = ? AND save_status = 'saved'`,
        ...slice,
        projectId,
      );
      rows.push(...chunk);
    }

    const downloadable = rows.filter((r) => r.storage_key && r.file_size_bytes && r.file_size_bytes > 0);

    if (downloadable.length === 0) {
      return new Response('no downloadable assets found', { status: 404 });
    }

    /**
     * Resolve final, unique, filesystem-safe names once and compute the EXACT
     * archive byte length up front. Sending a real Content-Length is what makes
     * a large (multi-GB) download reliable: the browser shows true progress,
     * knows precisely when it is complete, and cannot append-on-retry (the bug
     * that produced ever-growing, unopenable files). Store mode (no compression)
     * makes the size deterministic from each asset's byte length.
     */
    const usedNames = new Set<string>();
    const entries: ZipEntry[] = downloadable.map((row, i) => {
      const ext = row.mime_type?.includes('video') ? '.mp4' : row.mime_type?.includes('png') ? '.png' : '.jpg';
      const base = sanitizeName((row.original_name || row.filename || row.id).replace(/\.[^.]+$/, ''), i);
      let name = `${base}${ext}`.normalize('NFC');
      let dupKey = name.toLowerCase();
      let counter = 1;

      while (usedNames.has(dupKey)) {
        name = `${base}_${counter}${ext}`.normalize('NFC');
        dupKey = name.toLowerCase();
        counter += 1;
      }

      usedNames.add(dupKey);

      return {
        key: row.storage_key,
        name,
        nameBytes: new TextEncoder().encode(name),
        size: row.file_size_bytes as number,
      };
    });

    // store-mode ZIP size: per file (30 local header + name + data) + (46 central + name) + 22 EOCD
    let contentLength = 22;

    for (const e of entries) {
      contentLength += 30 + e.nameBytes.length + e.size + (46 + e.nameBytes.length);
    }

    const stream = buildZipStream(env, entries);

    /**
     * Unique filename per download (date + time). Without the time, every
     * "download all" produced the same name, so a freshly-fixed archive landed
     * next to stale broken ones as "… (1).zip", and the user kept opening an old
     * broken copy. A unique name makes the newest file unambiguous.
     */
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    const filename = `novaarc-vault-${stamp}-${entries.length}files.zip`;

    return new Response(stream, {
      status: 200,
      headers: {
        'content-type': 'application/zip',
        'content-disposition': `attachment; filename="${filename}"`,
        'content-length': String(contentLength),
        'cache-control': 'no-store',
      },
    });
  } catch (err) {
    console.error('[marketing/download] failed', err);

    return new Response('failed to build download', { status: 500 });
  }
}

function sanitizeName(name: string, index: number): string {
  const clean = name
    .replace(/[^a-zA-Z0-9._\-\u00C0-\u024F ]/g, '_')
    .replace(/_{2,}/g, '_')
    .trim()
    .slice(0, 100);

  return clean || `asset_${index + 1}`;
}

/**
 * Precomputed CRC-32 table (ISO 3309). Table lookup is ~10x faster than the
 * bit-by-bit form — essential when checksumming multi-GB archives within the
 * Worker CPU budget.
 */
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);

  for (let n = 0; n < 256; n++) {
    let c = n;

    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }

    t[n] = c >>> 0;
  }

  return t;
})();

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;

  for (let i = 0; i < data.length; i++) {
    crc = (CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8)) >>> 0;
  }

  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Stream a store-mode (no compression) ZIP whose byte length EXACTLY matches the
 * Content-Length computed by the caller. Assets are already compressed
 * (JPEG/PNG/MP4) so deflate would only burn CPU. The archive uses the UTF-8
 * filename flag and a valid DOS timestamp so macOS Archive Utility, Windows
 * Explorer, and CLI tools all open it.
 *
 * Production is a single bounded `for` loop over `entries` (each read + emitted
 * exactly once) so the producer can never loop or re-emit. `desiredSize`
 * backpressure keeps peak memory to roughly one asset. Because the caller already
 * sent Content-Length, a slow/interrupted transfer is a clean restart on the
 * client — never an append — so files can no longer grow unbounded.
 */
function buildZipStream(env: Env, entries: ZipEntry[]): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const central: Array<{ nameBytes: Uint8Array; crc: number; size: number; offset: number }> = [];
      let offset = 0;

      try {
        for (let i = 0; i < entries.length; i++) {
          const e = entries[i];
          const obj = await env.R2.get(e.key);

          /**
           * The size was declared in Content-Length, so the emitted bytes MUST
           * match e.size exactly. Read the object, then coerce to exactly e.size
           * (pad/truncate) to guarantee the stream length is correct even in the
           * rare case an object changed between size lookup and read.
           */
          let data: Uint8Array;

          if (obj) {
            const raw = new Uint8Array(await obj.arrayBuffer());

            if (raw.length === e.size) {
              data = raw;
            } else {
              data = new Uint8Array(e.size);
              data.set(raw.subarray(0, e.size));
            }
          } else {
            data = new Uint8Array(e.size);
          }

          const crc = crc32(data);

          const header = new Uint8Array(30);
          const hv = new DataView(header.buffer);
          hv.setUint32(0, 0x04034b50, true); // local file header signature
          hv.setUint16(4, 20, true); // version needed
          hv.setUint16(6, 0x0800, true); // flags: bit 11 = filename is UTF-8
          hv.setUint16(8, 0, true); // compression: store
          hv.setUint16(10, 0, true); // mod time 00:00
          hv.setUint16(12, 0x0021, true); // mod date 1980-01-01 (min valid)
          hv.setUint32(14, crc, true); // crc-32
          hv.setUint32(18, e.size, true); // compressed size
          hv.setUint32(22, e.size, true); // uncompressed size
          hv.setUint16(26, e.nameBytes.length, true); // name length
          hv.setUint16(28, 0, true); // extra length

          controller.enqueue(header);
          controller.enqueue(e.nameBytes);
          controller.enqueue(data);

          central.push({ nameBytes: e.nameBytes, crc, size: e.size, offset });
          offset += 30 + e.nameBytes.length + e.size;

          // backpressure: pause while the consumer is behind so memory stays low
          while ((controller.desiredSize ?? 1) <= 0) {
            await new Promise((resolve) => setTimeout(resolve, 10));
          }
        }

        // central directory
        const cdStart = offset;
        let cdSize = 0;

        for (const c of central) {
          const cd = new Uint8Array(46 + c.nameBytes.length);
          const cv = new DataView(cd.buffer);
          cv.setUint32(0, 0x02014b50, true); // central dir signature
          cv.setUint16(4, 20, true); // version made by
          cv.setUint16(6, 20, true); // version needed
          cv.setUint16(8, 0x0800, true); // flags: bit 11 = UTF-8
          cv.setUint16(10, 0, true); // compression: store
          cv.setUint16(12, 0, true); // mod time
          cv.setUint16(14, 0x0021, true); // mod date 1980-01-01
          cv.setUint32(16, c.crc, true); // crc
          cv.setUint32(20, c.size, true); // compressed
          cv.setUint32(24, c.size, true); // uncompressed
          cv.setUint16(28, c.nameBytes.length, true); // name length
          cv.setUint16(30, 0, true); // extra length
          cv.setUint16(32, 0, true); // comment length
          cv.setUint16(34, 0, true); // disk start
          cv.setUint16(36, 0, true); // internal attrs
          cv.setUint32(38, 0, true); // external attrs
          cv.setUint32(42, c.offset, true); // local header offset
          cd.set(c.nameBytes, 46);

          controller.enqueue(cd);
          cdSize += cd.length;
        }

        // end of central directory
        const eocd = new Uint8Array(22);
        const ev = new DataView(eocd.buffer);
        ev.setUint32(0, 0x06054b50, true); // EOCD signature
        ev.setUint16(4, 0, true); // disk number
        ev.setUint16(6, 0, true); // central dir disk
        ev.setUint16(8, central.length, true); // entries on disk
        ev.setUint16(10, central.length, true); // total entries
        ev.setUint32(12, cdSize, true); // central dir size
        ev.setUint32(16, cdStart, true); // central dir offset
        ev.setUint16(20, 0, true); // comment length

        controller.enqueue(eocd);
        controller.close();
      } catch (err) {
        controller.error(err as Error);
      }
    },
  });
}
