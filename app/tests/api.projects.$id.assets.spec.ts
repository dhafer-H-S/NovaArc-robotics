import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('~/lib/middleware/auth', () => ({
  requireAuth: vi.fn(),
}));

vi.mock('~/lib/media', () => ({
  analyzeUploadedAssetContext: vi.fn(),
  assignAsset: vi.fn(),
  getAssetById: vi.fn(),
  getMediaUsageSummary: vi.fn(),
  getProjectAssetRelationships: vi.fn(),
  getProjectBrand: vi.fn(),
  hasProjectAccess: vi.fn(),
  isAssetReferencedInProjectFiles: vi.fn(),
  listProjectAssets: vi.fn(),
  processPendingVideoJobs: vi.fn(),
  softDeleteAsset: vi.fn(),
  uploadUserAsset: vi.fn(),
}));

import { requireAuth } from '~/lib/middleware/auth';
import {
  analyzeUploadedAssetContext,
  assignAsset,
  getAssetById,
  getMediaUsageSummary,
  getProjectAssetRelationships,
  getProjectBrand,
  hasProjectAccess,
  isAssetReferencedInProjectFiles,
  listProjectAssets,
  processPendingVideoJobs,
  softDeleteAsset,
  uploadUserAsset,
} from '~/lib/media';

import { loader as assetsLoader, action as assetsAction } from '~/routes/api.projects.$id.assets';
import { action as assetAction } from '~/routes/api.projects.$id.assets.$assetId';

function makeAsset(overrides: Partial<any> = {}) {
  return {
    id: 'ast_1',
    project_id: 'p_1',
    user_id: 'usr_1',
    source: 'user_upload',
    asset_type: 'image',
    purpose: null,
    assigned_role: null,
    assigned_instruction: null,
    filename: 'logo.png',
    original_name: 'logo.png',
    file_extension: 'png',
    file_size_bytes: 1234,
    mime_type: 'image/png',
    url: 'https://novaarc.dev/asset/ast_1',
    thumbnail_url: 'https://novaarc.dev/asset/ast_1?variant=thumb',
    storage_key: 'projects/p_1/uploads/logo.png',
    thumbnail_key: 'projects/p_1/uploads/thumb-logo.jpg',
    prompt_used: null,
    model_used: null,
    pexels_id: null,
    pexels_photographer: null,
    pexels_photographer_url: null,
    pexels_page_url: null,
    width: 1200,
    height: 800,
    duration_seconds: null,
    ai_analysis: null,
    ai_analysis_updated_at: null,
    save_status: 'saved',
    is_deleted: 0,
    created_at: '2026-06-05T00:00:00.000Z',
    updated_at: '2026-06-05T00:00:00.000Z',
    ...overrides,
  };
}

function createEnv() {
  return {
    R2: {
      head: vi.fn().mockResolvedValue({ key: 'ok' }),
    },
  } as unknown as Env;
}

describe('api.projects.$id.assets', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(requireAuth).mockResolvedValue({
      id: 'usr_1',
      role: 'user',
      planTier: 'free',
    } as any);
    vi.mocked(hasProjectAccess).mockResolvedValue(true);
    vi.mocked(getProjectBrand).mockResolvedValue(null as any);
    vi.mocked(getProjectAssetRelationships).mockResolvedValue(null as any);
    vi.mocked(analyzeUploadedAssetContext).mockResolvedValue(undefined);
  });

  it('loader returns assets grouped by source and usage', async () => {
    const env = createEnv();

    vi.mocked(processPendingVideoJobs).mockResolvedValue(undefined);
    vi.mocked(getMediaUsageSummary).mockResolvedValue({
      imagesUsed: 1,
      imagesLimit: 10,
      videosUsed: 1,
      videosLimit: 1,
      uploadBytesUsed: 2048,
      uploadBytesLimit: 1024 * 1024,
    });

    vi.mocked(listProjectAssets).mockResolvedValue([
      makeAsset({ id: 'ast_user', source: 'user_upload' }),
      makeAsset({
        id: 'ast_pexels',
        source: 'pexels',
        asset_type: 'video',
        storage_key: 'projects/p_1/pexels/video.mp4',
      }),
    ] as any);

    const response = await assetsLoader({
      request: new Request('https://novaarc.dev/api/projects/p_1/assets'),
      params: { id: 'p_1' },
      context: { cloudflare: { env } },
    } as any);

    expect(response.status).toBe(200);

    const body = (await response.json()) as any;

    expect(body.assets).toHaveLength(2);
    expect(body.sections.user_upload).toHaveLength(1);
    expect(body.sections.pexels).toHaveLength(1);
    expect(body.usage.imagesUsed).toBe(1);
    expect(body.assets[0]).toHaveProperty('available');
  });

  it('action uploads file and returns updated asset listing', async () => {
    const env = createEnv();

    const saved = makeAsset({ id: 'ast_uploaded', filename: 'uploaded.png' });

    vi.mocked(uploadUserAsset).mockResolvedValue(saved as any);
    vi.mocked(listProjectAssets).mockResolvedValue([saved] as any);
    vi.mocked(getMediaUsageSummary).mockResolvedValue({
      imagesUsed: 2,
      imagesLimit: 10,
      videosUsed: 1,
      videosLimit: 1,
      uploadBytesUsed: 4096,
      uploadBytesLimit: 1024 * 1024,
    });

    const form = new FormData();
    form.set('intent', 'upload');
    form.set('file', new File([new Uint8Array([1, 2, 3])], 'uploaded.png', { type: 'image/png' }));

    const response = await assetsAction({
      request: new Request('https://novaarc.dev/api/projects/p_1/assets', { method: 'POST', body: form }),
      params: { id: 'p_1' },
      context: { cloudflare: { env } },
    } as any);

    expect(response.status).toBe(200);

    const body = (await response.json()) as any;

    expect(body.ok).toBe(true);
    expect(body.uploaded).toHaveLength(1);
    expect(body.assets).toHaveLength(1);
    expect(uploadUserAsset).toHaveBeenCalled();
  });
});

describe('api.projects.$id.assets.$assetId', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(requireAuth).mockResolvedValue({
      id: 'usr_1',
      role: 'user',
      planTier: 'free',
    } as any);
    vi.mocked(hasProjectAccess).mockResolvedValue(true);
    vi.mocked(getProjectBrand).mockResolvedValue(null as any);
    vi.mocked(getProjectAssetRelationships).mockResolvedValue(null as any);
    vi.mocked(analyzeUploadedAssetContext).mockResolvedValue(undefined);
  });

  it('patch assign updates role and returns confirmation', async () => {
    vi.mocked(getAssetById).mockResolvedValue(makeAsset() as any);
    vi.mocked(assignAsset).mockResolvedValue(makeAsset({ assigned_role: 'project_logo' }) as any);

    const response = await assetAction({
      request: new Request('https://novaarc.dev/api/projects/p_1/assets/ast_1', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ intent: 'assign', assignedRole: 'project_logo' }),
      }),
      params: { id: 'p_1', assetId: 'ast_1' },
      context: { cloudflare: { env: createEnv() } },
    } as any);

    expect(response.status).toBe(200);

    const body = (await response.json()) as any;

    expect(body.ok).toBe(true);
    expect(body.confirmation).toContain('assigned as project_logo');
  });

  it('delete returns conflict when asset is in use and force not provided', async () => {
    vi.mocked(getAssetById).mockResolvedValue(makeAsset() as any);
    vi.mocked(isAssetReferencedInProjectFiles).mockResolvedValue(true);

    const response = await assetAction({
      request: new Request('https://novaarc.dev/api/projects/p_1/assets/ast_1', { method: 'DELETE' }),
      params: { id: 'p_1', assetId: 'ast_1' },
      context: { cloudflare: { env: createEnv() } },
    } as any);

    expect(response.status).toBe(409);

    const body = (await response.json()) as any;

    expect(body.error).toBe('asset_in_use');
    expect(softDeleteAsset).not.toHaveBeenCalled();
  });
});
