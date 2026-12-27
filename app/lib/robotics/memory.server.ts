/**
 * Cross-project memory (server-only).
 *
 * Builds a concise, buildable "memory" summary of a robotics project so a NEW
 * build (e.g. a mobile app to control the robot) can be seeded with the robot's
 * real platform, components, communication interfaces and firmware — letting the
 * assistant produce a matching companion instead of guessing.
 */
import { getRoboticsProject, listComponents, getLatestWiring } from './service';
import { parseDiagram } from './diagram';
import { normalizePlatform, ROBOTICS_PLATFORM_LABELS, type RoboticsSpec } from './types';
import { loadProjectFilesSnapshot } from '~/lib/media';

/** Interfaces that indicate how a companion would talk to the build. */
const COMMS_RE = /wifi|ble|bluetooth|uart|usb|mavlink|mqtt|websocket|http|serial|esp-now|lora|can\b/i;

export interface RoboticsMemory {
  backingProjectId: string;
  title: string;
  summary: string;
}

export async function buildRoboticsMemory(env: Env, roboticsId: string): Promise<RoboticsMemory | null> {
  const robotics = await getRoboticsProject(env.DB, roboticsId);
  if (!robotics) return null;

  const spec: RoboticsSpec = (() => {
    try {
      return robotics.spec_json ? JSON.parse(robotics.spec_json) : {};
    } catch {
      return {};
    }
  })();

  const platform = ROBOTICS_PLATFORM_LABELS[normalizePlatform(robotics.target_platform)];
  const components = await listComponents(env.DB, roboticsId).catch(() => []);
  const wiring = await getLatestWiring(env.DB, roboticsId).catch(() => null);
  const files = await loadProjectFilesSnapshot(env, robotics.project_id).catch(() => null);

  // Communication interfaces — the crucial bit for a companion app.
  const comms = new Set<string>();
  if (wiring?.diagram_json) {
    for (const c of parseDiagram(wiring.diagram_json).connections) {
      for (const pin of [c.from.pin, c.to.pin]) {
        const m = COMMS_RE.exec(pin);
        if (m) comms.add(m[0].toUpperCase());
      }
    }
  }
  const idea = spec.idea || robotics.title;
  if (COMMS_RE.test(idea)) {
    const m = idea.match(COMMS_RE);
    if (m) comms.add(m[0].toUpperCase());
  }

  const bom = components
    .slice(0, 20)
    .map((c) => `- ${c.quantity}x ${c.name}${c.category ? ` [${c.category}]` : ''}`)
    .join('\n');

  const firmwareFiles = files
    ? Object.keys(files)
        .map((k) => k.replace(/^\/home\/project\//, ''))
        .filter((p) => /\.(ino|cpp|h|py|c)$/i.test(p))
        .slice(0, 15)
    : [];

  const lines: string[] = [];
  lines.push(`Title: ${robotics.title}`);
  lines.push(`Platform: ${platform}`);
  if (idea) lines.push(`What it is: ${idea}`);
  if (comms.size > 0) lines.push(`Communication interfaces: ${[...comms].join(', ')}`);
  if (bom) lines.push(`Key components:\n${bom}`);
  if (firmwareFiles.length > 0) lines.push(`Firmware files: ${firmwareFiles.join(', ')}`);

  return { backingProjectId: robotics.project_id, title: robotics.title, summary: lines.join('\n') };
}
