/**
 * POST /api/robotics/:projectId/compile — compile the project's Arduino sketch to
 * Intel HEX for the in-browser avr8js simulator. :projectId is the robotics id.
 *
 * The compile itself runs on an external Arduino compile service
 * (ROBOTICS_COMPILE_URL, default the public Wokwi hex build service). A self-hosted
 * arduino-cli endpoint can be dropped in via that env var with no code change.
 * Results are cached in R2 keyed by a hash of the sketch so repeat runs are instant.
 */
import type { ActionFunctionArgs } from '@remix-run/cloudflare';
import { json } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { requireAuth } from '~/lib/middleware/auth';
import { rateLimit } from '~/lib/middleware/rateLimit';
import { getRoboticsProject } from '~/lib/robotics/service';
import { loadProjectFilesSnapshot } from '~/lib/media';
import { resolveArduinoLibraries } from '~/lib/robotics/arduino-libraries';

const DEFAULT_COMPILE_URL = 'https://hexi.wokwi.com/build';

/** Pick the main Arduino sketch (.ino) from the project's file snapshot. */
function pickSketch(files: Record<string, string>): { path: string; content: string } | null {
  const inos = Object.entries(files).filter(([p]) => p.toLowerCase().endsWith('.ino'));
  if (inos.length === 0) return null;
  // Prefer the shortest path (top-level sketch) for determinism.
  inos.sort((a, b) => a[0].length - b[0].length);
  return { path: inos[0][0], content: inos[0][1] };
}

async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function action({ request, context, params }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);
  const roboticsId = params.projectId ?? '';

  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  try {
    await rateLimit(env.SESSIONS, 'robotics-compile', user.id, { max: 30, windowSecs: 60 }, requestId);
  } catch (r) {
    return r as Response;
  }

  const robotics = await getRoboticsProject(env.DB, roboticsId);
  if (!robotics || robotics.user_id !== user.id || robotics.status === 'deleted') {
    return json({ ok: false, error: 'not_found' }, { status: 404 });
  }

  const files = (await loadProjectFilesSnapshot(env, robotics.project_id).catch(() => null)) ?? {};
  const sketch = pickSketch(files);
  if (!sketch) {
    return json({ ok: false, error: 'No Arduino sketch (.ino) found yet. Generate firmware first.' }, { status: 400 });
  }

  // Resolve external Arduino libraries the sketch needs (verified Library Manager
  // names). Included in the cache key so a lib change re-compiles.
  const resolved = resolveArduinoLibraries(sketch.content);
  const librariesTxt = resolved.libraries.join('\n');

  const hash = await sha256Hex(`${sketch.content}\n::libs::${librariesTxt}`);
  const cacheKey = `projects/${robotics.project_id}/sim/${hash}.hex`;

  // Serve a cached hex when the sketch + libraries are unchanged.
  const cached = await env.R2.get(cacheKey).catch(() => null);
  if (cached) {
    const hex = await cached.text();
    return json({ ok: true, hex, cached: true, libraries: resolved.libraries });
  }

  const compileUrl = (env as { ROBOTICS_COMPILE_URL?: string }).ROBOTICS_COMPILE_URL || DEFAULT_COMPILE_URL;

  try {
    // Pass a libraries.txt file so the compile service installs the needed libraries.
    const body: { sketch: string; files?: Array<{ name: string; content: string }> } = {
      sketch: sketch.content,
    };
    if (resolved.libraries.length > 0) {
      body.files = [{ name: 'libraries.txt', content: librariesTxt }];
    }

    const res = await fetch(compileUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      return json({ ok: false, error: `Compile service error (${res.status}).` }, { status: 502 });
    }

    const data = (await res.json()) as { hex?: string; stderr?: string; stdout?: string };
    if (!data.hex) {
      const raw = (data.stderr || data.stdout || 'Compilation failed.').slice(0, 1500);
      // A missing header we couldn't map to a known library. Everything common is
      // resolved automatically; this only hits uncommon/vendor libraries.
      const missingLib = /fatal error:\s*([\w./-]+\.h):\s*No such file/i.exec(raw);
      const error = missingLib
        ? `This sketch needs the "${missingLib[1]}" library, which isn't in the recognized set for the ` +
          `in-browser compiler. The board diagram above is fully wired — use “Open in Wokwi” to run it, ` +
          `or ask me to rewrite the firmware using a supported library.`
        : raw;
      return json(
        { ok: false, error, missingLibrary: missingLib?.[1] ?? null, unresolved: resolved.unresolved },
        { status: 422 },
      );
    }

    await env.R2.put(cacheKey, data.hex, { httpMetadata: { contentType: 'text/plain' } }).catch(() => undefined);

    return json({ ok: true, hex: data.hex, cached: false, libraries: resolved.libraries });
  } catch (err) {
    return json(
      { ok: false, error: err instanceof Error ? err.message : 'Compile request failed.' },
      { status: 502 },
    );
  }
}
