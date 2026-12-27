/**
 * _app.robotics.$projectId.tsx — Robotics build workspace.
 *
 * Left: the co-builder conversation. Right: live phase timeline + artifact panels
 * (Visual / Components / Wiring / Firmware). The loader returns all persisted build
 * state; the conversation streams from /api/robotics/:id/chat and the loader is
 * revalidated as phases advance so the panels stay in sync.
 */
import { json, redirect } from '@remix-run/cloudflare';
import type { LoaderFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { requireAuth } from '~/lib/middleware/auth';
import {
  getRoboticsProject,
  listComponents,
  listPhases,
  getLatestWiring,
  loadRoboticsMessages,
  listRoboticsProjects,
} from '~/lib/robotics/service';
import { listProjectAssets, buildAssetPublicUrl, loadProjectFilesSnapshot } from '~/lib/media';
import { normalizePhase, normalizePlatform, isSimulatablePlatform, resolvePhaseStatuses, type RoboticsSpec } from '~/lib/robotics/types';
import { parseDiagram } from '~/lib/robotics/diagram';
import { getPartsByTypes } from '~/lib/robotics/parts';
import { normalizeChatMode } from '~/lib/chat-modes';
import { queryOne } from '~/lib/db/client';
import { ClientOnly } from 'remix-utils/client-only';
import { RoboticsWorkspace } from '~/components/robotics/RoboticsWorkspace.client';

export async function loader({ request, context, params }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const roboticsId = params.projectId;
  if (!roboticsId) throw redirect('/robotics');

  let user;
  try {
    user = await requireAuth(request, env, context.requestId ?? nanoid(12));
  } catch {
    throw redirect('/login');
  }

  const robotics = await getRoboticsProject(env.DB, roboticsId);
  if (!robotics || robotics.user_id !== user.id || robotics.status === 'deleted') {
    throw new Response('Robotics project not found', { status: 404 });
  }

  const [phases, components, wiring, assets] = await Promise.all([
    listPhases(env.DB, roboticsId),
    listComponents(env.DB, roboticsId),
    getLatestWiring(env.DB, roboticsId),
    listProjectAssets(env, robotics.project_id),
  ]);

  const filesSnapshot = await loadProjectFilesSnapshot(env, robotics.project_id).catch(() => null);
  const savedMessages = await loadRoboticsMessages(env, robotics.project_id).catch(() => []);
  const sessions = await listRoboticsProjects(env.DB, user.id).catch(() => []);
  const chatModeRow = await queryOne<{ chat_mode: string | null }>(
    env.DB,
    `SELECT chat_mode FROM projects WHERE id = ? LIMIT 1`,
    robotics.project_id,
  ).catch(() => null);

  const spec: RoboticsSpec = (() => {
    try {
      return robotics.spec_json ? JSON.parse(robotics.spec_json) : {};
    } catch {
      return {};
    }
  })();

  const platform = normalizePlatform(robotics.target_platform);

  // Resolve the definitions for every part type in the current wiring so the renderer
  // can draw learned/advanced modules (Jetson, Pixhawk, …) with real labels + pins.
  const partDefs = await (async () => {
    if (!wiring?.diagram_json) return {} as Record<string, unknown>;
    try {
      const types = parseDiagram(wiring.diagram_json).parts.map((p) => p.type);
      return await getPartsByTypes(env.DB, types);
    } catch {
      return {} as Record<string, unknown>;
    }
  })();

  return json({
    robotics: {
      id: robotics.id,
      projectId: robotics.project_id,
      title: robotics.title,
      origin: robotics.origin,
      platform,
      simulatable: isSimulatablePlatform(platform),
      phase: normalizePhase(robotics.current_phase),
      idea: spec.idea ?? '',
    },
    info: {
      tags: spec.tags ?? [],
      summary: spec.summary ?? '',
      imagePrompt: spec.imagePrompt ?? '',
      notes: spec.notes ?? '',
    },
    instructions: spec.instructions ?? null,
    mech: spec.mech ?? null,
    cad: spec.cad ?? null,
    cadCode: spec.cadCode ?? null,
    imageAnalysis: spec.imageAnalysis ?? null,
    chatMode: normalizeChatMode(chatModeRow?.chat_mode),
    savedMessages,
    sessions: sessions.map((s) => ({
      id: s.id,
      title: s.title,
      phase: normalizePhase(s.current_phase),
      updatedAt: s.updated_at,
    })),
    phases: resolvePhaseStatuses(phases.map((p) => ({ phase: p.phase, status: p.status, summary: p.summary }))),
    components: components.map((c) => ({
      id: c.id,
      name: c.name,
      category: c.category,
      quantity: c.quantity,
      spec: c.spec,
      purpose: c.purpose,
      estPriceUsd: c.est_price_usd,
      buyUrl: c.buy_url,
    })),
    wiring: wiring
      ? { diagramJson: wiring.diagram_json, notes: wiring.notes, revision: wiring.revision }
      : null,
    wiringGuide: spec.wiringGuide ?? null,
    partDefs,
    visuals: assets
      .filter((a) => a.asset_type === 'image')
      .slice(0, 8)
      .map((a) => {
        const pending = a.save_status === 'pending' || !a.storage_key;
        // Cache-bust so the <img> refetches when the placeholder becomes the real image.
        const bust = pending ? 'pending' : encodeURIComponent(a.updated_at ?? 'saved');
        const base = buildAssetPublicUrl(env, a.id);
        return {
          id: a.id,
          url: `${base}${base.includes('?') ? '&' : '?'}v=${bust}`,
          name: a.original_name ?? a.filename,
          pending,
        };
      }),
    files: normalizeFirmwareFiles(filesSnapshot),
  });
}

const SKIP_DIR = /(^|\/)(node_modules|\.git|dist|\.next|build)(\/|$)/;

/** Flatten the R2 files.json into a sorted list of { path, content } for the editor. */
function normalizeFirmwareFiles(
  snapshot: Record<string, string> | null,
): Array<{ path: string; content: string }> {
  if (!snapshot) return [];
  return Object.entries(snapshot)
    .map(([abs, content]) => ({
      path: abs.replace(/^\/home\/project\//, '').replace(/^\/+/, ''),
      content,
    }))
    .filter((f) => f.path && !SKIP_DIR.test(f.path) && typeof f.content === 'string')
    .sort((a, b) => a.path.localeCompare(b.path));
}

export default function RoboticsProjectRoute() {
  return (
    <div className="h-screen w-screen overflow-hidden">
      <ClientOnly fallback={<div className="h-full" />}>{() => <RoboticsWorkspace />}</ClientOnly>
    </div>
  );
}
