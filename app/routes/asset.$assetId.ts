import { type LoaderFunctionArgs } from '@remix-run/cloudflare';
import { getAssetById } from '~/lib/media';

/**
 * Lightweight animated placeholder shown while an AI asset is still generating
 * (save_status 'pending') or temporarily unavailable. Served with no-store so the
 * browser re-fetches and picks up the real bytes once generation completes.
 */
const LOADING_PLACEHOLDER_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900" viewBox="0 0 1600 900"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#0f172a"/><stop offset="1" stop-color="#1e293b"/></linearGradient></defs><rect width="1600" height="900" fill="url(#g)"/><circle cx="800" cy="450" r="26" fill="#6366f1"><animate attributeName="opacity" values="0.3;1;0.3" dur="1.4s" repeatCount="indefinite"/></circle></svg>`;

function loadingPlaceholderResponse(): Response {
  return new Response(LOADING_PLACEHOLDER_SVG, {
    status: 200,
    headers: {
      'content-type': 'image/svg+xml; charset=utf-8',
      // never cache the placeholder — the real asset must replace it on next fetch
      'cache-control': 'no-store, must-revalidate',
    },
  });
}

export async function loader({ params, request, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const assetId = params.assetId;

  if (!assetId) {
    return new Response('missing asset id', { status: 400 });
  }

  const asset = await getAssetById(env, assetId);
  if (!asset) {
    return new Response('not found', { status: 404 });
  }

  const url = new URL(request.url);
  const variant = url.searchParams.get('variant');
  const wantThumb = variant === 'thumb';

  let key = wantThumb ? asset.thumbnail_key : asset.storage_key;

  if (wantThumb && !key) {
    key = asset.storage_key;
  }

  // Asset row exists but bytes are not stored yet (still generating) — serve a
  // loading placeholder instead of a 404 so embedded <img>/<video> never break
  // the preview and auto-refresh once the real bytes land.
  if (!key) {
    if (asset.save_status === 'pending') {
      return loadingPlaceholderResponse();
    }
    return new Response('asset unavailable', { status: 404 });
  }

  // Honor HTTP Range requests so <video>/<audio> can stream and seek. Browsers
  // (Safari in particular) will NOT play media that is served as a single 200 with
  // the full body — they require 206 Partial Content + Accept-Ranges. Without this
  // generated audio/video appears broken on published sites and in the player.
  const rangeHeader = request.headers.get('range');
  const isMedia = /^(video|audio)\//i.test(asset.mime_type ?? '');

  let rangeSpec: { offset: number; length?: number } | undefined;
  let parsedRange: { start: number; end: number; total: number } | null = null;

  if (rangeHeader && !wantThumb) {
    // First HEAD-style fetch to learn the object size.
    const headObj = await env.R2.head(key);
    const total = headObj?.size ?? null;

    if (total !== null) {
      const match = /bytes=(\d*)-(\d*)/i.exec(rangeHeader);
      if (match) {
        const startRaw = match[1];
        const endRaw = match[2];
        let start: number;
        let end: number;

        if (startRaw === '' && endRaw !== '') {
          // suffix range: last N bytes
          const suffix = Number(endRaw);
          start = Math.max(0, total - suffix);
          end = total - 1;
        } else {
          start = Number(startRaw || 0);
          end = endRaw !== '' ? Math.min(Number(endRaw), total - 1) : total - 1;
        }

        if (Number.isFinite(start) && Number.isFinite(end) && start <= end && start < total) {
          rangeSpec = { offset: start, length: end - start + 1 };
          parsedRange = { start, end, total };
        }
      }
    }
  }

  const obj = await env.R2.get(key, rangeSpec ? { range: rangeSpec } : undefined);
  if (!obj || !obj.body) {
    if (asset.save_status === 'pending') {
      return loadingPlaceholderResponse();
    }
    return new Response('asset unavailable', { status: 404 });
  }

  const contentType =
    obj.httpMetadata?.contentType ??
    (wantThumb ? 'image/jpeg' : asset.mime_type ?? 'application/octet-stream');

  const headers = new Headers();
  headers.set('content-type', contentType);
  headers.set('cache-control', 'public, max-age=3600, stale-while-revalidate=86400');
  // Media must advertise range support and be reachable cross-origin (the
  // published site at /site/:id and the preview iframe are different origins).
  if (isMedia && !wantThumb) {
    headers.set('accept-ranges', 'bytes');
    headers.set('access-control-allow-origin', '*');
  }

  // When ?download=1 (or ?download=<name>), force the browser to save the file to
  // disk instead of playing/showing it inline. Used by "Export MP4".
  const downloadParam = url.searchParams.get('download');
  if (downloadParam !== null && !wantThumb) {
    const ext = asset.file_extension ? `.${asset.file_extension.replace(/^\./, '')}` : '';
    const fallbackName = `${asset.original_name || asset.filename || asset.id}${
      /\.[a-z0-9]+$/i.test(asset.original_name || asset.filename || '') ? '' : ext
    }`;
    const rawName = downloadParam && downloadParam !== '1' ? downloadParam : fallbackName;
    // Sanitize to a safe ASCII filename for the header.
    const safeName = rawName.replace(/[^\w.\- ]+/g, '_').slice(0, 120) || `download${ext}`;
    headers.set('content-disposition', `attachment; filename="${safeName}"`);
  }

  if (parsedRange) {
    headers.set('content-range', `bytes ${parsedRange.start}-${parsedRange.end}/${parsedRange.total}`);
    headers.set('content-length', String(parsedRange.end - parsedRange.start + 1));
    return new Response(obj.body, { status: 206, headers });
  }

  return new Response(obj.body, { status: 200, headers });
}
