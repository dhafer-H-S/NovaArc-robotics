/**
 * Server-side extraction of robotics structured blocks from a completed assistant
 * turn. The streaming client parser hides these blocks from the chat bubble; this
 * function is the authoritative parse used to PERSIST the build state after each
 * turn. Pure and framework-free.
 */
import type { RoboticsComponentSpec, RoboticsPhase, RoboticsPhaseStatus, CadModel } from './types';
import { ROBOTICS_PHASES } from './types';
import { normalizeCadModel } from '~/components/robotics/cad';

export interface ParsedRoboticsPhaseSignal {
  phase: RoboticsPhase;
  status: RoboticsPhaseStatus;
}

export interface ParsedRoboticsBlocks {
  phases: ParsedRoboticsPhaseSignal[];
  spec: unknown | null;
  components: RoboticsComponentSpec[] | null;
  wiring: { diagramJson: string; notes: string | null } | null;
  cad: CadModel | null;
  /** AI-authored CAD-kernel (Replicad/OpenCASCADE) source code, if emitted. */
  cadCode: string | null;
}

function safeJsonParse(raw: string): unknown | null {
  try {
    return JSON.parse(raw.trim());
  } catch {
    return null;
  }
}

function isPhase(v: string): v is RoboticsPhase {
  return (ROBOTICS_PHASES as readonly string[]).includes(v);
}

function isPhaseStatus(v: string): v is RoboticsPhaseStatus {
  return v === 'active' || v === 'done' || v === 'pending' || v === 'failed';
}

/** Extract all robotics blocks from a raw assistant message. */
export function parseRoboticsBlocks(text: string): ParsedRoboticsBlocks {
  const result: ParsedRoboticsBlocks = { phases: [], spec: null, components: null, wiring: null, cad: null, cadCode: null };

  // Phase signals (may appear multiple times).
  const phaseRe = /<roboticsPhase\s+([^>]*)>\s*<\/roboticsPhase>/g;
  let m: RegExpExecArray | null;
  while ((m = phaseRe.exec(text)) !== null) {
    const attrs = m[1];
    const name = /name="([^"]*)"/.exec(attrs)?.[1] ?? '';
    const status = /status="([^"]*)"/.exec(attrs)?.[1] ?? '';
    if (isPhase(name) && isPhaseStatus(status)) {
      result.phases.push({ phase: name, status });
    }
  }

  // Spec (last one wins).
  const specMatches = [...text.matchAll(/<roboticsSpec>([\s\S]*?)<\/roboticsSpec>/g)];
  if (specMatches.length > 0) {
    result.spec = safeJsonParse(specMatches[specMatches.length - 1][1]);
  }

  // Components (last one wins).
  const compMatches = [...text.matchAll(/<roboticsComponents>([\s\S]*?)<\/roboticsComponents>/g)];
  if (compMatches.length > 0) {
    const parsed = safeJsonParse(compMatches[compMatches.length - 1][1]);
    if (Array.isArray(parsed)) {
      result.components = parsed
        .filter((c): c is Record<string, unknown> => !!c && typeof c === 'object')
        .map(normalizeComponent)
        .filter((c) => c.name.length > 0);
    }
  }

  // Wiring (last one wins).
  const wireMatches = [...text.matchAll(/<roboticsWiring>([\s\S]*?)<\/roboticsWiring>/g)];
  if (wireMatches.length > 0) {
    const parsed = safeJsonParse(wireMatches[wireMatches.length - 1][1]) as Record<string, unknown> | null;
    if (parsed && typeof parsed === 'object' && 'diagram' in parsed) {
      result.wiring = {
        diagramJson: JSON.stringify((parsed as { diagram: unknown }).diagram),
        notes: typeof parsed.notes === 'string' ? parsed.notes : null,
      };
    }
  }

  // CAD / 3D model (last one wins).
  const cadMatches = [...text.matchAll(/<roboticsCad>([\s\S]*?)<\/roboticsCad>/g)];
  if (cadMatches.length > 0) {
    result.cad = normalizeCadModel(safeJsonParse(cadMatches[cadMatches.length - 1][1]));
  }

  // CAD-kernel source code (last one wins). Strip an optional ``` fence.
  const codeMatches = [...text.matchAll(/<roboticsCadCode>([\s\S]*?)<\/roboticsCadCode>/g)];
  if (codeMatches.length > 0) {
    const raw = codeMatches[codeMatches.length - 1][1];
    const cleaned = stripCodeFence(raw.replace(/^\n+/, '').replace(/\n+$/, ''));
    if (cleaned.trim().length > 0) result.cadCode = cleaned;
  }

  return result;
}

export interface ParsedFileAction {
  filePath: string;
  content: string;
}

/**
 * Extract firmware file writes from a completed assistant turn. The robotics
 * workspace has no client-side ActionRunner, so files must be persisted here.
 */
export function parseFileActions(text: string): ParsedFileAction[] {
  const files: ParsedFileAction[] = [];
  const re = /<novaArcAction\s+([^>]*?)>([\s\S]*?)<\/novaArcAction>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const attrs = m[1];
    const type = /type="([^"]*)"/.exec(attrs)?.[1];
    if (type !== 'file') continue;
    const filePath = /filePath="([^"]*)"/.exec(attrs)?.[1];
    if (!filePath) continue;
    const trimmedPath = filePath.trim();
    files.push({ filePath: trimmedPath, content: fixCppIncludes(trimmedPath, stripCodeFence(m[2])) });
  }
  return files;
}

/**
 * Safety net: some models write `import <WiFi.h>` in Arduino/C++ sketches, which
 * is invalid and won't compile. Rewrite it to `#include` for C/C++ files only.
 */
function fixCppIncludes(filePath: string, content: string): string {
  if (!/\.(ino|cpp|cc|cxx|c|hpp|h)$/i.test(filePath)) {
    return content;
  }

  return content.replace(/^([ \t]*)import[ \t]+(<[^>]+\.h(?:pp)?>|"[^"]+\.h(?:pp)?")/gm, '$1#include $2');
}

/** Remove a single wrapping ``` fence the model sometimes adds inside a file action. */
function stripCodeFence(raw: string): string {
  let s = raw.replace(/^\n+/, '').replace(/\n+$/, '');
  const fence = /^```[a-zA-Z0-9]*\n([\s\S]*?)\n```$/.exec(s);
  if (fence) s = fence[1];
  return s;
}

function normalizeComponent(c: Record<string, unknown>): RoboticsComponentSpec {
  const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
  const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
  return {
    name: str(c.name) ?? '',
    category: str(c.category),
    quantity: num(c.quantity),
    spec: str(c.spec),
    purpose: str(c.purpose),
    estPriceUsd: num(c.estPriceUsd),
    buyUrl: str(c.buyUrl),
  };
}

/**
 * Strip robotics structured blocks + file actions from a COMPLETE assistant turn,
 * leaving the human-readable prose to persist/display. Firmware file actions are
 * replaced with a short reference to the Firmware panel. Mirrors the client's
 * streaming cleaner for finished (non-dangling) text.
 */
export function stripRoboticsTags(text: string): string {
  return text
    .replace(/<roboticsPhase[^>]*>\s*<\/roboticsPhase>/g, '')
    .replace(/<roboticsSpec>[\s\S]*?<\/roboticsSpec>/g, '')
    .replace(/<roboticsComponents>[\s\S]*?<\/roboticsComponents>/g, '')
    .replace(/<roboticsWiring>[\s\S]*?<\/roboticsWiring>/g, '')
    .replace(/<roboticsCad>[\s\S]*?<\/roboticsCad>/g, '')
    .replace(/<roboticsCadCode>[\s\S]*?<\/roboticsCadCode>/g, '')
    .replace(/<roboticsQuestions>[\s\S]*?<\/roboticsQuestions>/g, '')
    .replace(/<novaArcAction\s+[^>]*?filePath="([^"]*)"[^>]*>[\s\S]*?<\/novaArcAction>/g, (_m, p) => {
      const name = String(p).split('/').pop() || p;
      return `\n\`${name}\` → written to the **Firmware** panel.\n`;
    })
    .replace(/<novaArcAction[\s\S]*?<\/novaArcAction>/g, '\n_(code written to the Firmware panel)_\n')
    .replace(/<novaArcArtifact[^>]*>|<\/novaArcArtifact>/g, '')
    .trim();
}
