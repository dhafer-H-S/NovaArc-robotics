import { describe, expect, it } from 'vitest';
import { runAutonomousBuildFixes } from './visual-autofix';
import type { ProjectAssetRow } from '~/lib/media';

function toB64(text: string) {
  return btoa(text);
}

function fromB64(b64: string) {
  return atob(b64);
}

function makeAsset(overrides: Partial<ProjectAssetRow>): ProjectAssetRow {
  return {
    id: 'ast_base',
    project_id: 'p_1',
    user_id: 'usr_1',
    source: 'user_upload',
    asset_type: 'image',
    purpose: 'hero_banner',
    assigned_role: null,
    assigned_instruction: null,
    filename: 'asset.png',
    original_name: 'asset.png',
    file_extension: 'png',
    file_size_bytes: 100,
    mime_type: 'image/png',
    url: 'https://novaarc.dev/asset/ast_base',
    thumbnail_url: null,
    storage_key: 'projects/p_1/uploads/asset.png',
    thumbnail_key: null,
    prompt_used: null,
    model_used: null,
    pexels_id: null,
    pexels_photographer: null,
    pexels_photographer_url: null,
    pexels_page_url: null,
    width: 1200,
    height: 700,
    duration_seconds: null,
    audio_duration_seconds: null,
    audio_format: null,
    audio_is_instrumental: null,
    has_audio: 0,
    slot_id: null,
    usage_status: null,
    ai_analysis: null,
    ai_analysis_updated_at: null,
    save_status: 'saved',
    is_deleted: 0,
    created_at: '2026-01-01 00:00:00',
    updated_at: '2026-01-01 00:00:00',
    ...overrides,
  };
}

describe('runAutonomousBuildFixes', () => {
  it('replaces external placeholder URLs and injects required video attrs + responsive styles', () => {
    const html = `<!doctype html><html><head></head><body>
      <img src="https://picsum.photos/1200/700" width="1200" height="700" />
      <video src="https://example-cdn.com/video.mp4"></video>
    </body></html>`;

    const result = runAutonomousBuildFixes({
      base64Files: { 'index.html': toB64(html) },
      assets: [
        makeAsset({
          id: 'ast_img',
          filename: 'hero.png',
          original_name: 'hero.png',
          url: 'https://novaarc.dev/asset/ast_img',
          storage_key: 'projects/p_1/uploads/hero.png',
        }),
      ],
      appOrigin: 'https://novaarc.dev',
    });

    const out = fromB64(result.files['index.html']);

    expect(out).toContain('https://novaarc.dev/asset/ast_img');
    expect(out).toContain('autoplay');
    expect(out).toContain('muted');
    expect(out).toContain('loop');
    expect(out).toContain('playsinline');
    expect(out).toContain('novaarc-mandatory-responsivity');
    expect(result.errorsFound).toBeGreaterThan(0);
    expect(result.errorsFixed).toBe(result.errorsFound);
    expect(result.errorsRemaining).toBe(0);
  });

  it('does not inject pexels attribution footer and removes legacy attribution lines', () => {
    const html =
      '<!doctype html><html><head></head><body><main>Hello</main><footer data-novaarc-pexels-attribution>Photos and videos sourced from Pexels</footer></body></html>';

    const result = runAutonomousBuildFixes({
      base64Files: { 'index.html': toB64(html) },
      assets: [
        makeAsset({
          id: 'ast_px',
          source: 'pexels',
          purpose: 'gallery',
          filename: 'pexels.jpg',
          original_name: 'pexels.jpg',
          file_extension: 'jpg',
          mime_type: 'image/jpeg',
          url: 'https://novaarc.dev/asset/ast_px',
          storage_key: 'projects/p_1/pexels/pexels.jpg',
          pexels_id: '12',
          pexels_photographer: 'Alex Doe',
          pexels_photographer_url: 'https://www.pexels.com/@alex/',
          pexels_page_url: 'https://www.pexels.com/photo/12/',
          width: 800,
          height: 600,
        }),
      ],
      appOrigin: 'https://novaarc.dev',
    });

    const out = fromB64(result.files['index.html']);
    expect(out).not.toContain('Photos and videos sourced from Pexels');
    expect(out).not.toContain('data-novaarc-pexels-attribution');
  });

  it('prefers portrait videos for app context and marks app video tags', () => {
    const html = `<!doctype html><html><head></head><body>
      <video src="https://cdn.example.com/trailer.mp4"></video>
    </body></html>`;

    const result = runAutonomousBuildFixes({
      base64Files: { 'index.html': toB64(html) },
      assets: [
        makeAsset({
          id: 'ast_vid_land',
          source: 'ai_generated',
          asset_type: 'video',
          purpose: 'demo_video',
          filename: 'landscape.mp4',
          original_name: 'landscape.mp4',
          file_extension: 'mp4',
          mime_type: 'video/mp4',
          url: 'https://novaarc.dev/asset/ast_vid_land',
          storage_key: 'projects/p_1/generated/landscape.mp4',
          width: 1920,
          height: 1080,
        }),
        makeAsset({
          id: 'ast_vid_portrait',
          source: 'ai_generated',
          asset_type: 'video',
          purpose: 'demo_video',
          filename: 'portrait.mp4',
          original_name: 'portrait.mp4',
          file_extension: 'mp4',
          mime_type: 'video/mp4',
          url: 'https://novaarc.dev/asset/ast_vid_portrait',
          storage_key: 'projects/p_1/generated/portrait.mp4',
          width: 1080,
          height: 1920,
        }),
      ],
      appOrigin: 'https://novaarc.dev',
      projectContext: 'app',
    });

    const out = fromB64(result.files['index.html']);

    expect(out).toContain('https://novaarc.dev/asset/ast_vid_portrait');
    expect(out).toContain('data-novaarc-app-portrait');
  });

  it('enforces a 14px floor for generated css font sizes', () => {
    const css = [
      '.tiny { font-size: 10px; }',
      '.micro { font-size: 0.6rem; }',
      '.fluid { font-size: clamp(10px, 2vw, 18px); }',
      '.fluid-rem { font-size: clamp(0.5rem, 2vw, 1.2rem); }',
    ].join('\n');

    const result = runAutonomousBuildFixes({
      base64Files: { 'styles.css': toB64(css) },
      assets: [],
      appOrigin: 'https://novaarc.dev',
    });

    const out = fromB64(result.files['styles.css']);

    expect(out).toContain('font-size: 14px;');
    expect(out).toContain('font-size: 0.875rem;');
    expect(out).toContain('font-size: clamp(14px, 2vw, 18px);');
    expect(out).toContain('font-size: clamp(0.875rem, 2vw, 1.2rem);');
  });
});
