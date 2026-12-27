import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '@nanostores/react';
import { toast } from 'react-toastify';
import { currentProjectId } from '~/lib/stores/project';
import type { MediaUsageSummary, ProjectAssetRow } from '~/lib/media';
import { classNames } from '~/utils/classNames';

type MediaAsset = ProjectAssetRow & { available?: boolean };

interface MediaResponse {
  usage: MediaUsageSummary;
  assets: MediaAsset[];
  brand?: {
    primary_color: string | null;
    secondary_color: string | null;
    accent_color: string | null;
    background_color: string | null;
    extracted_from_asset_id: string | null;
    updated_at: string;
  } | null;
  relationships?: {
    visual_coherence: string | null;
    dominant_style: string | null;
    recommended_layout: string | null;
    color_palette_json: string;
    asset_relationships_json: string;
    missing_assets_json: string;
    updated_at: string;
  } | null;
  sections: {
    user_upload: MediaAsset[];
    ai_generated: MediaAsset[];
    pexels: MediaAsset[];
    audio: MediaAsset[];
  };
}

interface UploadItem {
  id: string;
  name: string;
  progress: number;
  status: 'uploading' | 'done' | 'error';
  error?: string;
  retryFile?: File;
  replaceAssetId?: string | null;
}

type MediaSocketEvent =
  | { event: 'connected'; projectId: string; ts: number }
  | { event: 'asset_created'; projectId: string; ts: number; asset: MediaAsset }
  | { event: 'asset_updated'; projectId: string; ts: number; asset: MediaAsset }
  | { event: 'asset_deleted'; projectId: string; ts: number; assetId: string };

const ASSIGN_OPTIONS = [
  { value: 'project_logo', label: 'Use as project logo' },
  { value: 'hero_image', label: 'Use as hero image' },
  { value: 'background', label: 'Use as background' },
  { value: 'product_image', label: 'Use as product image' },
  { value: 'team_avatar', label: 'Use as team/avatar photo' },
  { value: 'brand_reference', label: 'Use as brand reference' },
  { value: 'favicon', label: 'Use as favicon' },
  { value: 'custom', label: 'Custom instruction…' },
  { value: '', label: 'No assignment' },
];

const ACCEPT = '.jpg,.jpeg,.png,.gif,.webp,.svg,.mp4,.mov,.webm,.pdf';

function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }

  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }

  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function parseAiAnalysis(raw: string | null | undefined): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function buildAiSummary(asset: MediaAsset): string | null {
  const analysis = parseAiAnalysis(asset.ai_analysis);
  if (!analysis) return null;

  const contentType = typeof analysis.content_type === 'string' ? analysis.content_type : null;
  const bg = typeof analysis.background === 'string' ? analysis.background : null;
  const colors = Array.isArray(analysis.dominant_colors)
    ? analysis.dominant_colors.filter((c) => typeof c === 'string').slice(0, 3)
    : [];
  const firstRole = Array.isArray(analysis.suggested_roles)
    ? analysis.suggested_roles.find((r) => typeof r === 'string')
    : null;

  const lineA = [contentType, colors.length > 0 ? colors.join('/') : null, bg].filter(Boolean).join(' · ');
  const lineB = typeof firstRole === 'string' ? `Suggested: ${firstRole}` : null;

  if (!lineA && !lineB) return null;
  return [lineA, lineB].filter(Boolean).join('  |  ');
}

function sectionTitle(source: 'user_upload' | 'ai_generated' | 'pexels') {
  if (source === 'user_upload') {
    return 'UPLOADED BY YOU';
  }

  if (source === 'ai_generated') {
    return 'AI GENERATED';
  }

  return 'PEXELS STOCK';
}

function sortAssets(assets: MediaAsset[]): MediaAsset[] {
  return [...assets].sort((a, b) => {
    const ta = Date.parse(a.created_at || '');
    const tb = Date.parse(b.created_at || '');

    if (Number.isFinite(ta) && Number.isFinite(tb)) {
      return tb - ta;
    }

    return b.id.localeCompare(a.id);
  });
}

function toSections(assets: MediaAsset[]): MediaResponse['sections'] {
  return {
    user_upload: assets.filter((a) => a.source === 'user_upload'),
    ai_generated: assets.filter((a) => a.source === 'ai_generated' && a.asset_type !== 'audio'),
    pexels: assets.filter((a) => a.source === 'pexels'),
    audio: assets.filter((a) => a.asset_type === 'audio'),
  };
}

const AUDIO_TYPE_LABELS: Record<string, string> = {
  background_music: 'Background Music',
  sound_effect: 'Sound Effect',
  song: 'Song',
};

function audioTypeLabel(purpose: string | null | undefined): string {
  const key = String(purpose ?? '').toLowerCase();
  return AUDIO_TYPE_LABELS[key] ?? 'Audio';
}

/** Deterministic pseudo-random in [0,1) seeded by a string, so bars stay stable across re-renders. */
function seededBars(seed: string, count: number): number[] {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const bars: number[] = [];
  for (let i = 0; i < count; i++) {
    h ^= h << 13;
    h ^= h >>> 17;
    h ^= h << 5;
    bars.push(((h >>> 0) % 1000) / 1000);
  }
  return bars;
}

function AudioWaveform({ seed }: { seed: string }) {
  const count = 40;
  const bars = seededBars(seed, count);
  const width = 240;
  const height = 56;
  const gap = 2;
  const barWidth = (width - gap * (count - 1)) / count;

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      className="w-full h-14"
      role="img"
      aria-label="audio waveform"
    >
      {bars.map((v, i) => {
        const barHeight = Math.max(3, v * height);
        const y = (height - barHeight) / 2;
        return (
          <rect
            key={i}
            x={i * (barWidth + gap)}
            y={y}
            width={barWidth}
            height={barHeight}
            rx={1}
            className="fill-novaArc-elements-item-contentAccent"
            opacity={0.45 + v * 0.55}
          />
        );
      })}
    </svg>
  );
}

async function createImageThumbnail(file: File): Promise<File | null> {
  const bitmap = await createImageBitmap(file).catch(() => null);

  if (!bitmap) {
    return null;
  }

  const canvas = document.createElement('canvas');
  canvas.width = 400;
  canvas.height = 300;

  const ctx = canvas.getContext('2d');

  if (!ctx) {
    return null;
  }

  const scale = Math.max(canvas.width / bitmap.width, canvas.height / bitmap.height);
  const drawW = bitmap.width * scale;
  const drawH = bitmap.height * scale;
  const dx = (canvas.width - drawW) / 2;
  const dy = (canvas.height - drawH) / 2;

  ctx.drawImage(bitmap, dx, dy, drawW, drawH);

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));

  if (!blob) {
    return null;
  }

  return new File([blob], `thumb-${file.name.replace(/\.[^.]+$/, '')}.jpg`, { type: 'image/jpeg' });
}

async function createVideoThumbnail(file: File): Promise<File | null> {
  const video = document.createElement('video');
  video.preload = 'metadata';
  video.muted = true;
  video.playsInline = true;

  const url = URL.createObjectURL(file);
  video.src = url;

  try {
    await new Promise<void>((resolve, reject) => {
      video.onloadeddata = () => resolve();
      video.onerror = () => reject(new Error('Failed to decode video for thumbnail.'));
    });

    video.currentTime = 0;

    const canvas = document.createElement('canvas');
    canvas.width = 400;
    canvas.height = 300;

    const ctx = canvas.getContext('2d');

    if (!ctx) {
      return null;
    }

    const vw = video.videoWidth || 1;
    const vh = video.videoHeight || 1;
    const scale = Math.max(canvas.width / vw, canvas.height / vh);
    const drawW = vw * scale;
    const drawH = vh * scale;
    const dx = (canvas.width - drawW) / 2;
    const dy = (canvas.height - drawH) / 2;

    ctx.drawImage(video, dx, dy, drawW, drawH);

    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.8));

    if (!blob) {
      return null;
    }

    return new File([blob], `thumb-${file.name.replace(/\.[^.]+$/, '')}.jpg`, { type: 'image/jpeg' });
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function createThumbnail(file: File): Promise<File | null> {
  if (file.type.startsWith('image/')) {
    return createImageThumbnail(file);
  }

  if (file.type.startsWith('video/')) {
    return createVideoThumbnail(file).catch(() => null);
  }

  return null;
}

function uploadFileWithProgress(params: {
  projectId: string;
  file: File;
  thumbnail?: File | null;
  replaceAssetId?: string | null;
  onProgress: (pct: number) => void;
}): Promise<any> {
  const { projectId, file, thumbnail, replaceAssetId, onProgress } = params;

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/projects/${projectId}/assets`);

    xhr.upload.onprogress = (ev) => {
      if (!ev.lengthComputable) {
        return;
      }

      onProgress(Math.max(0, Math.min(100, Math.round((ev.loaded / ev.total) * 100))));
    };

    xhr.onerror = () => reject(new Error('Network error while uploading file.'));

    xhr.onload = () => {
      let body: any = null;

      try {
        body = JSON.parse(xhr.responseText || '{}');
      } catch {
        body = null;
      }

      if (xhr.status < 200 || xhr.status >= 300) {
        reject(new Error(body?.error || `Upload failed (HTTP ${xhr.status}).`));
        return;
      }

      resolve(body);
    };

    const fd = new FormData();
    fd.set('intent', 'upload');
    fd.set('file', file);

    if (thumbnail) {
      fd.set('thumbnail', thumbnail);
    }

    if (replaceAssetId) {
      fd.set('replaceAssetId', replaceAssetId);
    }

    xhr.send(fd);
  });
}

export function MediaPanel() {
  const projectId = useStore(currentProjectId);

  const [data, setData] = useState<MediaResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [wsConnected, setWsConnected] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [uploads, setUploads] = useState<UploadItem[]>([]);
  const [previewAsset, setPreviewAsset] = useState<ProjectAssetRow | null>(null);
  const [replaceMenuAssetId, setReplaceMenuAssetId] = useState<string | null>(null);
  const [replaceBusyAssetId, setReplaceBusyAssetId] = useState<string | null>(null);

  const uploadInputRef = useRef<HTMLInputElement>(null);
  const replaceInputRef = useRef<HTMLInputElement>(null);
  const replaceTargetRef = useRef<string | null>(null);
  const guidancePromptedRef = useRef<Set<string>>(new Set());

  const fetchAssets = async () => {
    if (!projectId) {
      return;
    }

    const res = await fetch(`/api/projects/${projectId}/assets`, { cache: 'no-store' });
    const json: any = await res.json().catch(() => null);

    if (!res.ok || !json) {
      throw new Error(
        typeof json?.error === 'string' ? json.error : `Failed to load project media (HTTP ${res.status}).`,
      );
    }

    // Defensively normalize the shape so downstream state updaters can always rely
    // on `data.assets` being an array (a malformed payload must never crash the route).
    const normalized = json as MediaResponse;
    const safeAssets = Array.isArray(normalized.assets) ? normalized.assets : [];
    setData({ ...normalized, assets: safeAssets, sections: toSections(safeAssets) });
  };

  const upsertAsset = useCallback((asset: MediaAsset) => {
    setData((prev) => {
      if (!prev) {
        return prev;
      }

      const prevAssets = Array.isArray(prev.assets) ? prev.assets : [];
      const existing = prevAssets.find((a) => a.id === asset.id);
      const merged = existing ? { ...existing, ...asset } : asset;
      const nextAssets = sortAssets([merged, ...prevAssets.filter((a) => a.id !== merged.id)]);

      return {
        ...prev,
        assets: nextAssets,
        sections: toSections(nextAssets),
      };
    });
  }, []);

  const removeAsset = useCallback((assetId: string) => {
    setData((prev) => {
      if (!prev) {
        return prev;
      }

      const prevAssets = Array.isArray(prev.assets) ? prev.assets : [];
      const nextAssets = prevAssets.filter((a) => a.id !== assetId);

      return {
        ...prev,
        assets: nextAssets,
        sections: toSections(nextAssets),
      };
    });
  }, []);

  useEffect(() => {
    if (!projectId) {
      return;
    }

    setLoading(true);
    setError(null);

    fetchAssets()
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load project media.'))
      .finally(() => setLoading(false));
  }, [projectId, removeAsset, upsertAsset]);

  useEffect(() => {
    if (!projectId) {
      setWsConnected(false);

      return () => undefined;
    }

    const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${protocol}://${window.location.host}/api/projects/${projectId}/assets/ws`);
    let disposed = false;

    ws.addEventListener('open', () => {
      if (!disposed) {
        setWsConnected(true);
      }
    });

    ws.addEventListener('message', (event) => {
      let payload: MediaSocketEvent | null = null;

      try {
        payload = JSON.parse(String(event.data)) as MediaSocketEvent;
      } catch {
        payload = null;
      }

      if (!payload || typeof payload !== 'object') {
        return;
      }

      if ((payload.event === 'asset_created' || payload.event === 'asset_updated') && payload.asset?.id) {
        upsertAsset(payload.asset);

        if (
          payload.event === 'asset_updated' &&
          payload.asset.source === 'user_upload' &&
          typeof payload.asset.ai_analysis === 'string' &&
          !guidancePromptedRef.current.has(payload.asset.id)
        ) {
          guidancePromptedRef.current.add(payload.asset.id);

          const summary = buildAiSummary(payload.asset) ?? 'Auto-detected visual context available.';
          window.dispatchEvent(
            new CustomEvent('novaarc:prefillPrompt', {
              detail: {
                prompt: `✓ ${payload.asset.original_name ?? payload.asset.filename} uploaded successfully.\n\nQuick context (optional): ${summary}\n\nHow should I use this asset in the build?`,
                autoSend: false,
              },
            }),
          );
        }

        return;
      }

      if (payload.event === 'asset_deleted' && payload.assetId) {
        removeAsset(payload.assetId);
      }
    });

    ws.addEventListener('close', () => {
      if (!disposed) {
        setWsConnected(false);
      }
    });

    ws.addEventListener('error', () => {
      if (!disposed) {
        setWsConnected(false);
      }
    });

    return () => {
      disposed = true;
      setWsConnected(false);

      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.close();
      }
    };
  }, [projectId]);

  const hasPendingAssets = useMemo(() => !!data?.assets?.some((a) => a.save_status === 'pending'), [data?.assets]);

  useEffect(() => {
    if (!projectId) {
      return () => undefined;
    }

    // Keep a lightweight periodic sync even when websocket is connected.
    // In distributed edge runtimes, websocket and mutation requests can hit
    // different isolates; periodic fetch prevents missed UI updates.
    const intervalMs = hasPendingAssets ? 3000 : wsConnected ? 6000 : 8000;
    const id = window.setInterval(() => {
      fetchAssets().catch(() => undefined);
    }, intervalMs);

    return () => window.clearInterval(id);
  }, [projectId, hasPendingAssets, wsConnected]);

  const upsertUploadItem = (patch: Partial<UploadItem> & { id: string }) => {
    setUploads((prev) => {
      const idx = prev.findIndex((u) => u.id === patch.id);

      if (idx === -1) {
        return [
          ...prev,
          {
            id: patch.id,
            name: patch.name ?? 'file',
            progress: patch.progress ?? 0,
            status: patch.status ?? 'uploading',
            error: patch.error,
            retryFile: patch.retryFile,
            replaceAssetId: patch.replaceAssetId,
          },
        ];
      }

      const next = [...prev];
      next[idx] = { ...next[idx], ...patch };

      return next;
    });
  };

  const runUploads = async (files: File[], replaceAssetId?: string | null) => {
    if (!projectId || files.length === 0) {
      return;
    }

    for (const file of files) {
      const localId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      upsertUploadItem({
        id: localId,
        name: file.name,
        progress: 0,
        status: 'uploading',
        retryFile: file,
        replaceAssetId: replaceAssetId ?? null,
      });

      try {
        const thumb = await createThumbnail(file).catch(() => null);
        await uploadFileWithProgress({
          projectId,
          file,
          thumbnail: thumb,
          replaceAssetId: replaceAssetId ?? null,
          onProgress: (pct) => upsertUploadItem({ id: localId, progress: pct }),
        });

        upsertUploadItem({ id: localId, progress: 100, status: 'done' });
      } catch (err) {
        upsertUploadItem({
          id: localId,
          status: 'error',
          error: err instanceof Error ? err.message : 'Upload failed',
        });
      }
    }

    if (!wsConnected) {
      await fetchAssets().catch(() => undefined);
    }
  };

  const handleUploadInput = async (ev: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(ev.target.files ?? []);
    ev.target.value = '';
    await runUploads(files);
  };

  const handleReplaceInput = async (ev: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(ev.target.files ?? []);
    ev.target.value = '';

    if (files.length === 0 || !replaceTargetRef.current) {
      return;
    }

    await runUploads([files[0]], replaceTargetRef.current);
    replaceTargetRef.current = null;
    setReplaceMenuAssetId(null);
  };

  const requestVideoReplacement = async (asset: MediaAsset, mode: 'generate' | 'pexels') => {
    if (!projectId) {
      return;
    }

    const prompt = window
      .prompt(
        mode === 'generate'
          ? 'Describe the new video you want (e.g. "cinematic mountain sunrise background")'
          : 'Search Pexels videos (e.g. "mountain sunrise cinematic")',
      )
      ?.trim();

    if (!prompt) {
      return;
    }

    setReplaceBusyAssetId(asset.id);

    try {
      const fd = new FormData();
      fd.set('intent', mode === 'generate' ? 'replace_video_generate' : 'replace_video_pexels');
      fd.set('assetId', asset.id);
      fd.set('prompt', prompt);

      const res = await fetch(`/api/projects/${projectId}/assets`, {
        method: 'POST',
        body: fd,
      });

      const payload: any = await res.json().catch(() => null);

      if (!res.ok) {
        throw new Error(payload?.error || `Replacement failed (HTTP ${res.status}).`);
      }

      if (payload?.assets && Array.isArray(payload.assets)) {
        const nextAssets = sortAssets(payload.assets);
        setData((prev) =>
          prev
            ? {
                ...prev,
                usage: payload.usage ?? prev.usage,
                brand: payload.brand ?? prev.brand,
                relationships: payload.relationships ?? prev.relationships,
                assets: nextAssets,
                sections: toSections(nextAssets),
              }
            : prev,
        );
      }

      if (typeof payload?.confirmation === 'string') {
        toast.success(payload.confirmation);
      } else {
        toast.success('Video replacement requested.');
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Video replacement failed.');
    } finally {
      setReplaceBusyAssetId(null);
      setReplaceMenuAssetId(null);
      if (!wsConnected) {
        await fetchAssets().catch(() => undefined);
      }
    }
  };

  const updateAssignment = async (assetId: string, role: string) => {
    if (!projectId) {
      return;
    }

    let assignedRole: string | null = role || null;
    let assignedInstruction: string | null = null;

    if (role === 'custom') {
      const custom = window.prompt('Enter custom instruction for this asset:')?.trim() || '';

      if (!custom) {
        return;
      }

      assignedRole = 'custom';
      assignedInstruction = custom;
    }

    const res = await fetch(`/api/projects/${projectId}/assets/${assetId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ intent: 'assign', assignedRole, assignedInstruction }),
    }).catch(() => null);

    const payload: any = await res?.json().catch(() => null);

    if (res?.ok && payload?.asset?.id) {
      upsertAsset(payload.asset as MediaAsset);
    }

    if (res?.ok && typeof payload?.confirmation === 'string') {
      toast.success(payload.confirmation);
    } else if (typeof payload?.error === 'string') {
      toast.error(payload.error);
    }

    if (!wsConnected) {
      await fetchAssets().catch(() => undefined);
    }
  };

  const deleteAsset = async (asset: ProjectAssetRow) => {
    if (!projectId) {
      return;
    }

    const initialConfirm = window.confirm(`Delete ${asset.original_name ?? asset.filename}?`);

    if (!initialConfirm) {
      return;
    }

    const del = await fetch(`/api/projects/${projectId}/assets/${asset.id}`, { method: 'DELETE' });

    if (del.status === 409) {
      const body: any = await del.json().catch(() => ({ message: 'This asset is used in your project. Continue?' }));
      const forceMessage =
        typeof body?.message === 'string' ? body.message : 'This asset is referenced. Continue deleting?';
      const force = window.confirm(forceMessage);

      if (!force) {
        return;
      }

      await fetch(`/api/projects/${projectId}/assets/${asset.id}?force=1`, { method: 'DELETE' });
    }

    if (!wsConnected) {
      await fetchAssets().catch(() => undefined);
    }
  };

  const usage = data?.usage;
  const imagePct = usage?.imagesLimit ? Math.round((usage.imagesUsed / usage.imagesLimit) * 100) : null;
  const videoPct = usage?.videosLimit ? Math.round((usage.videosUsed / usage.videosLimit) * 100) : null;

  const usageBadgeClass = (pct: number | null) => {
    if (pct === null) {
      return 'text-emerald-300';
    }

    if (pct >= 100) {
      return 'text-red-400';
    }

    if (pct >= 80) {
      return 'text-yellow-300';
    }

    return 'text-novaArc-elements-textSecondary';
  };

  const sections = data?.sections ?? { user_upload: [], ai_generated: [], pexels: [], audio: [] };

  return (
    <div className="h-full overflow-y-auto bg-novaArc-elements-background-depth-1" data-testid="media-panel">
      <div className="max-w-3xl mx-auto px-5 py-5 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-novaArc-elements-textPrimary">Project Media</h2>
            <p className="text-xs text-novaArc-elements-textSecondary mt-0.5">
              Uploads + AI generated + Pexels stock assets for this project.
            </p>
            <div className="text-[11px] text-novaArc-elements-textSecondary mt-1">
              Realtime: {wsConnected ? 'Live' : 'Polling fallback'}
            </div>
            <span className="sr-only" data-testid="media-ws-status">
              {wsConnected ? 'connected' : 'disconnected'}
            </span>
          </div>

          <div className="text-right text-xs">
            <div className={usageBadgeClass(imagePct ?? null)}>
              Images: {usage ? usage.imagesUsed : 0}/{usage?.imagesLimit ?? '∞'}
            </div>
            <div className={usageBadgeClass(videoPct ?? null)}>
              Videos: {usage ? usage.videosUsed : 0}/{usage?.videosLimit ?? '∞'}
            </div>
          </div>
        </div>

        {usage && (
          <div className="text-xs text-novaArc-elements-textSecondary">
            Upload storage: {formatBytes(usage.uploadBytesUsed)} /{' '}
            {usage.uploadBytesLimit === null ? '∞' : formatBytes(usage.uploadBytesLimit)}
          </div>
        )}

        {data?.brand?.primary_color && (
          <div className="rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 p-3">
            <p className="text-xs font-semibold text-novaArc-elements-textPrimary mb-2">Brand Colors (from logo)</p>
            <div className="flex items-center gap-3 text-[11px] text-novaArc-elements-textSecondary">
              {[
                { label: 'Primary', value: data.brand.primary_color },
                { label: 'Secondary', value: data.brand.secondary_color },
                { label: 'Accent', value: data.brand.accent_color },
              ]
                .filter((item) => Boolean(item.value))
                .map((item) => (
                  <div key={item.label} className="flex items-center gap-1.5">
                    <span
                      className="inline-block w-4 h-4 rounded border border-white/20"
                      style={{ backgroundColor: item.value ?? '#000000' }}
                    />
                    <span>{item.label}</span>
                    <span className="font-mono text-novaArc-elements-textPrimary">{item.value}</span>
                  </div>
                ))}
            </div>
          </div>
        )}

        {data?.relationships?.missing_assets_json && (() => {
          let missing: string[] = [];
          try {
            const parsed = JSON.parse(data.relationships.missing_assets_json);
            missing = Array.isArray(parsed) ? parsed.map((item) => String(item)).filter(Boolean).slice(0, 4) : [];
          } catch {
            missing = [];
          }

          if (missing.length === 0) return null;

          return (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3">
              <p className="text-xs font-semibold text-amber-300">Suggestions</p>
              {missing.map((item) => (
                <div key={item} className="mt-2 text-[11px] text-amber-200">
                  💡 {item}
                </div>
              ))}
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  className="px-2 py-1 text-[11px] rounded border border-amber-500/30 text-amber-200 hover:bg-amber-500/10"
                  onClick={() => window.dispatchEvent(new CustomEvent('novaarc:prefillPrompt', { detail: { prompt: `Generate missing visual assets for this project: ${missing.join(', ')}.`, autoSend: true } }))}
                >
                  Generate one
                </button>
                <button
                  type="button"
                  className="px-2 py-1 text-[11px] rounded border border-amber-500/30 text-amber-200 hover:bg-amber-500/10"
                  onClick={() => window.dispatchEvent(new CustomEvent('novaarc:prefillPrompt', { detail: { prompt: `Use Pexels to find these missing assets: ${missing.join(', ')}.`, autoSend: true } }))}
                >
                  Find on Pexels
                </button>
                <button
                  type="button"
                  className="px-2 py-1 text-[11px] rounded border border-amber-500/30 text-amber-200 hover:bg-amber-500/10"
                  onClick={() => uploadInputRef.current?.click()}
                >
                  Upload your own
                </button>
              </div>
            </div>
          );
        })()}

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);

            const files = Array.from(e.dataTransfer.files || []);
            void runUploads(files);
          }}
          className={classNames(
            'rounded-xl border border-dashed p-4 transition-colors',
            dragOver
              ? 'border-novaArc-elements-item-contentAccent bg-novaArc-elements-item-backgroundAccent/20'
              : 'border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2',
          )}
        >
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => uploadInputRef.current?.click()}
              data-testid="media-upload-button"
              className="px-3 py-1.5 rounded-lg bg-novaArc-elements-button-primary-background text-novaArc-elements-button-primary-text text-xs font-medium"
            >
              + Upload files
            </button>
            <span className="text-xs text-novaArc-elements-textSecondary">or drag and drop here</span>
          </div>
          <p className="text-xs text-novaArc-elements-textSecondary mt-2">
            JPG, PNG, GIF, WebP, SVG, MP4, MOV, WebM, PDF · Max 50MB/file · Max 100 files/project
          </p>
        </div>

        <input
          ref={uploadInputRef}
          type="file"
          multiple
          accept={ACCEPT}
          data-testid="media-upload-input"
          className="hidden"
          onChange={handleUploadInput}
        />
        <input
          ref={replaceInputRef}
          type="file"
          accept={ACCEPT}
          data-testid="media-replace-input"
          className="hidden"
          onChange={handleReplaceInput}
        />

        {uploads.length > 0 && (
          <div className="space-y-2">
            {uploads.slice(-8).map((u) => (
              <div
                key={u.id}
                className="rounded-lg border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 px-3 py-2"
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="truncate text-novaArc-elements-textPrimary">{u.name}</span>
                  <span
                    className={classNames(
                      'shrink-0',
                      u.status === 'done'
                        ? 'text-green-400'
                        : u.status === 'error'
                          ? 'text-red-400'
                          : 'text-novaArc-elements-textSecondary',
                    )}
                  >
                    {u.status === 'done' ? 'Done' : u.status === 'error' ? 'Failed' : `${u.progress}%`}
                  </span>
                </div>
                <div className="mt-1 h-1.5 rounded bg-novaArc-elements-background-depth-3 overflow-hidden">
                  <div
                    className={classNames(
                      'h-full transition-all',
                      u.status === 'error' ? 'bg-red-500' : u.status === 'done' ? 'bg-green-500' : 'bg-accent',
                    )}
                    style={{ width: `${Math.max(2, u.progress)}%` }}
                  />
                </div>
                {u.error && <p className="mt-1 text-[11px] text-red-300">{u.error}</p>}
                {u.error && u.retryFile && (
                  <button
                    onClick={() => void runUploads([u.retryFile!], u.replaceAssetId ?? null)}
                    className="mt-1 text-[11px] text-amber-300 hover:text-amber-200"
                  >
                    Retry
                  </button>
                )}
              </div>
            ))}
          </div>
        )}

        {loading ? (
          <p className="text-sm text-novaArc-elements-textSecondary">Loading media…</p>
        ) : error ? (
          <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
            {error}
          </div>
        ) : (
          <div className="space-y-5">
            {(['user_upload', 'ai_generated', 'pexels'] as const).map((source) => {
              const list = sections[source];

              return (
                <section key={source} className="space-y-2">
                  <h3 className="text-xs font-semibold tracking-wide text-novaArc-elements-textSecondary">
                    {sectionTitle(source)}
                  </h3>

                  {list.length === 0 ? (
                    <div className="rounded-lg border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 px-3 py-2 text-xs text-novaArc-elements-textSecondary">
                      No assets yet.
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
                      {list.map((asset) => {
                        const thumb = asset.thumbnail_url || asset.url;
                        const pending = asset.save_status === 'pending';
                        const aiSummary = buildAiSummary(asset);
                        const sourceLabel =
                          asset.source === 'ai_generated'
                            ? 'AI Generated'
                            : asset.source === 'pexels'
                              ? 'Pexels Stock'
                              : 'Upload';
                        const durationLabel =
                          asset.asset_type === 'video' && Number(asset.duration_seconds ?? 0) > 0
                            ? `${Math.max(1, Math.round(Number(asset.duration_seconds)))}s`
                            : null;
                        const isReplacing = replaceBusyAssetId === asset.id;
                        const showReplaceOptions = replaceMenuAssetId === asset.id && asset.asset_type === 'video';

                        return (
                          <div
                            key={asset.id}
                            data-testid="media-asset-card"
                            data-asset-id={asset.id}
                            className="rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 overflow-hidden"
                          >
                            <button
                              disabled={pending}
                              onClick={() => setPreviewAsset(asset)}
                              className="block w-full h-28 bg-novaArc-elements-background-depth-3 overflow-hidden disabled:opacity-60"
                            >
                              {asset.asset_type === 'video' ? (
                                <div className="relative w-full h-full">
                                  {thumb ? (
                                    <img
                                      src={thumb}
                                      alt={asset.original_name ?? asset.filename}
                                      className="w-full h-full object-cover"
                                    />
                                  ) : (
                                    <div className="w-full h-full bg-gradient-to-br from-slate-800 to-blue-700" />
                                  )}
                                  {durationLabel && (
                                    <div className="absolute top-1.5 right-1.5 rounded bg-black/70 px-1.5 py-0.5 text-[10px] text-white">
                                      {durationLabel}
                                    </div>
                                  )}
                                  <div className="absolute top-1.5 left-1.5 rounded bg-black/70 px-1.5 py-0.5 text-[10px] text-white">
                                    {sourceLabel}
                                  </div>
                                  <div className="absolute inset-0 flex items-center justify-center bg-black/20 text-white text-lg i-ph:play-circle-fill" />
                                </div>
                              ) : (
                                <img
                                  src={thumb || ''}
                                  alt={asset.original_name ?? asset.filename}
                                  className="w-full h-full object-cover"
                                />
                              )}
                            </button>

                            <div className="p-2 space-y-1.5">
                              <div
                                className="text-[11px] font-medium text-novaArc-elements-textPrimary truncate"
                                title={asset.original_name ?? asset.filename}
                              >
                                {asset.original_name ?? asset.filename}
                              </div>

                              {pending && <div className="text-[10px] text-yellow-300">Generating…</div>}
                              {!pending && asset.available === false && (
                                <div className="text-[10px] text-amber-300">
                                  ⚠ Asset unavailable — replace to restore.
                                </div>
                              )}
                              {aiSummary && (
                                <div className="text-[10px] text-novaArc-elements-textSecondary leading-snug">
                                  {aiSummary}
                                </div>
                              )}

                              <select
                                value={asset.assigned_role ?? ''}
                                data-testid="media-assign-select"
                                onChange={(e) => void updateAssignment(asset.id, e.target.value)}
                                className="w-full text-[11px] bg-novaArc-elements-background-depth-1 border border-novaArc-elements-borderColor rounded px-1.5 py-1"
                              >
                                {ASSIGN_OPTIONS.map((opt) => (
                                  <option key={opt.value} value={opt.value}>
                                    {opt.label}
                                  </option>
                                ))}
                              </select>

                              <div className="flex items-center gap-1 text-[10px]">
                                <button
                                  onClick={() => setPreviewAsset(asset)}
                                  className="px-1.5 py-0.5 rounded bg-novaArc-elements-background-depth-1 border border-novaArc-elements-borderColor text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary"
                                >
                                  Preview
                                </button>

                                <button
                                  onClick={() => navigator.clipboard.writeText(asset.url).catch(() => undefined)}
                                  className="px-1.5 py-0.5 rounded bg-novaArc-elements-background-depth-1 border border-novaArc-elements-borderColor text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary"
                                >
                                  Copy URL
                                </button>

                                <a
                                  href={asset.url}
                                  download={asset.original_name ?? asset.filename}
                                  className="px-1.5 py-0.5 rounded bg-novaArc-elements-background-depth-1 border border-novaArc-elements-borderColor text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary"
                                >
                                  Download
                                </a>

                                <button
                                  onClick={() => {
                                    if (asset.asset_type === 'video') {
                                      setReplaceMenuAssetId((prev) => (prev === asset.id ? null : asset.id));
                                      return;
                                    }

                                    replaceTargetRef.current = asset.id;
                                    replaceInputRef.current?.click();
                                  }}
                                  className="px-1.5 py-0.5 rounded bg-novaArc-elements-background-depth-1 border border-novaArc-elements-borderColor text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary"
                                >
                                  Replace
                                </button>

                                <button
                                  onClick={() => void deleteAsset(asset)}
                                  className="px-1.5 py-0.5 rounded bg-red-500/10 border border-red-500/30 text-red-300 hover:bg-red-500/20"
                                >
                                  Delete
                                </button>
                              </div>

                              {showReplaceOptions && (
                                <div className="rounded-md border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-1 p-1.5 text-[10px]">
                                  <div className="mb-1 text-novaArc-elements-textSecondary">Replace video with:</div>
                                  <div className="flex flex-wrap gap-1">
                                    <button
                                      disabled={isReplacing}
                                      onClick={() => void requestVideoReplacement(asset, 'generate')}
                                      className="px-1.5 py-0.5 rounded border border-novaArc-elements-borderColor text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary disabled:opacity-50"
                                    >
                                      {isReplacing ? 'Working…' : 'Generate new video'}
                                    </button>
                                    <button
                                      disabled={isReplacing}
                                      onClick={() => void requestVideoReplacement(asset, 'pexels')}
                                      className="px-1.5 py-0.5 rounded border border-novaArc-elements-borderColor text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary disabled:opacity-50"
                                    >
                                      Find on Pexels
                                    </button>
                                    <button
                                      disabled={isReplacing}
                                      onClick={() => {
                                        replaceTargetRef.current = asset.id;
                                        replaceInputRef.current?.click();
                                      }}
                                      className="px-1.5 py-0.5 rounded border border-novaArc-elements-borderColor text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary disabled:opacity-50"
                                    >
                                      Upload my own
                                    </button>
                                  </div>
                                </div>
                              )}

                              {asset.source === 'pexels' && asset.pexels_page_url && (
                                <a
                                  href={asset.pexels_page_url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-[10px] text-novaArc-elements-item-contentAccent hover:underline"
                                >
                                  View on Pexels
                                </a>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              );
            })}

            <section className="space-y-2">
              <h3 className="text-xs font-semibold tracking-wide text-novaArc-elements-textSecondary">
                AUDIO GENERATED
              </h3>

              {sections.audio.length === 0 ? (
                <div className="rounded-lg border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 px-3 py-2 text-xs text-novaArc-elements-textSecondary">
                  No audio yet. Audio is generated automatically when a project benefits from sound.
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {sections.audio.map((asset) => {
                    const pending = asset.save_status === 'pending';
                    const durationLabel =
                      Number(asset.audio_duration_seconds ?? asset.duration_seconds ?? 0) > 0
                        ? `${Math.max(1, Math.round(Number(asset.audio_duration_seconds ?? asset.duration_seconds)))}s`
                        : null;
                    const instrumental = asset.audio_is_instrumental === 1;
                    const format = (asset.audio_format ?? asset.file_extension ?? 'mp3').toUpperCase();

                    return (
                      <div
                        key={asset.id}
                        data-testid="media-audio-card"
                        data-asset-id={asset.id}
                        className="rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 overflow-hidden"
                      >
                        <div className="relative h-20 bg-novaArc-elements-background-depth-3 px-3 flex items-center">
                          <AudioWaveform seed={asset.id} />
                          <span className="absolute top-1.5 left-1.5 rounded bg-black/70 px-1.5 py-0.5 text-[10px] text-white">
                            {audioTypeLabel(asset.purpose)}
                          </span>
                          {durationLabel && (
                            <span className="absolute top-1.5 right-1.5 rounded bg-black/70 px-1.5 py-0.5 text-[10px] text-white">
                              {durationLabel}
                            </span>
                          )}
                        </div>

                        <div className="p-2 space-y-1.5">
                          <div
                            className="text-[11px] font-medium text-novaArc-elements-textPrimary truncate"
                            title={asset.original_name ?? asset.filename}
                          >
                            {asset.original_name ?? asset.filename}
                          </div>

                          <div className="flex flex-wrap items-center gap-1 text-[10px] text-novaArc-elements-textSecondary">
                            <span className="rounded bg-novaArc-elements-background-depth-1 border border-novaArc-elements-borderColor px-1.5 py-0.5">
                              {instrumental ? 'Instrumental' : 'Vocal'}
                            </span>
                            <span className="rounded bg-novaArc-elements-background-depth-1 border border-novaArc-elements-borderColor px-1.5 py-0.5">
                              {format}
                            </span>
                            <span
                              className="rounded bg-novaArc-elements-background-depth-1 border border-novaArc-elements-borderColor px-1.5 py-0.5 truncate max-w-[140px]"
                              title={asset.model_used ?? 'minimax/music-2.6'}
                            >
                              {asset.model_used ?? 'minimax/music-2.6'}
                            </span>
                          </div>

                          {pending ? (
                            <div className="text-[10px] text-yellow-300">Generating…</div>
                          ) : asset.available === false ? (
                            <div className="text-[10px] text-amber-300">⚠ Audio unavailable.</div>
                          ) : (
                            <audio
                              src={asset.url}
                              controls
                              preload="none"
                              className="w-full h-8"
                              data-testid="media-audio-player"
                            />
                          )}

                          <div className="flex items-center gap-1 text-[10px]">
                            <button
                              disabled={pending}
                              onClick={() => setPreviewAsset(asset)}
                              className="px-1.5 py-0.5 rounded bg-novaArc-elements-background-depth-1 border border-novaArc-elements-borderColor text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary disabled:opacity-50"
                            >
                              Preview
                            </button>
                            <button
                              onClick={() => navigator.clipboard.writeText(asset.url).catch(() => undefined)}
                              className="px-1.5 py-0.5 rounded bg-novaArc-elements-background-depth-1 border border-novaArc-elements-borderColor text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary"
                            >
                              Copy URL
                            </button>
                            <a
                              href={asset.url}
                              download={asset.original_name ?? asset.filename}
                              className="px-1.5 py-0.5 rounded bg-novaArc-elements-background-depth-1 border border-novaArc-elements-borderColor text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary"
                            >
                              Download
                            </a>
                            <button
                              onClick={() => void deleteAsset(asset)}
                              className="px-1.5 py-0.5 rounded bg-red-500/10 border border-red-500/30 text-red-300 hover:bg-red-500/20"
                            >
                              Delete
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        )}
      </div>

      {previewAsset && (
        <div
          className="fixed inset-0 z-[220] bg-black/70 flex items-center justify-center p-4"
          onClick={() => setPreviewAsset(null)}
        >
          <div
            className="max-w-4xl w-full bg-novaArc-elements-background-depth-2 border border-novaArc-elements-borderColor rounded-xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-3 py-2 border-b border-novaArc-elements-borderColor">
              <div className="text-sm font-medium text-novaArc-elements-textPrimary truncate">
                {previewAsset.original_name ?? previewAsset.filename}
              </div>
              <button
                onClick={() => setPreviewAsset(null)}
                className="i-ph:x text-lg text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary"
              />
            </div>
            <div className="p-3 max-h-[75vh] overflow-auto">
              {previewAsset.asset_type === 'video' ? (
                <video
                  src={previewAsset.url}
                  controls
                  playsInline
                  className="w-full max-h-[68vh] rounded-lg bg-black"
                />
              ) : previewAsset.asset_type === 'audio' ? (
                <div className="space-y-4 py-6">
                  <div className="rounded-lg bg-novaArc-elements-background-depth-3 px-4 py-5">
                    <AudioWaveform seed={previewAsset.id} />
                  </div>
                  <div className="flex items-center gap-2 text-xs text-novaArc-elements-textSecondary">
                    <span className="rounded bg-novaArc-elements-background-depth-1 border border-novaArc-elements-borderColor px-2 py-0.5">
                      {audioTypeLabel(previewAsset.purpose)}
                    </span>
                    <span className="rounded bg-novaArc-elements-background-depth-1 border border-novaArc-elements-borderColor px-2 py-0.5">
                      {previewAsset.audio_is_instrumental === 1 ? 'Instrumental' : 'Vocal'}
                    </span>
                    <span className="rounded bg-novaArc-elements-background-depth-1 border border-novaArc-elements-borderColor px-2 py-0.5">
                      {previewAsset.model_used ?? 'minimax/music-2.6'}
                    </span>
                  </div>
                  <audio src={previewAsset.url} controls autoPlay className="w-full" />
                </div>
              ) : (
                <img
                  src={previewAsset.url}
                  alt={previewAsset.original_name ?? previewAsset.filename}
                  className="w-full h-auto rounded-lg"
                />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
