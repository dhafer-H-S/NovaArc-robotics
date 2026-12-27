/**
 * Robotics concept-visual generation.
 *
 * Produces a single product-concept image for a robotics build so the Visual panel
 * isn't empty. Generation runs SYNCHRONOUSLY inside its own request
 * (api.robotics.$id.visual) rather than a background waitUntil, because waitUntil
 * tasks don't reliably complete in local dev. A pending asset row is created first
 * (the /asset/:id route serves a loading placeholder) and then the bytes are
 * generated and saved.
 */
import {
  createOrUpdateAssetRecord,
  generateAndStoreImageAsset,
  buildAssetPublicUrl,
  listProjectAssets,
  type VisualIntentAssetPlan,
} from '~/lib/media';
import { newId } from '~/lib/db/client';
import { chatComplete } from '~/lib/.server/llm/providers';
import { ROBOTICS_PLATFORM_LABELS, type RoboticsPlatform } from './types';

/** Component categories that mean the build is a real electronics project. */
const ELECTRONIC_CATEGORIES = new Set([
  'board',
  'compute',
  'mcu',
  'ai-accelerator',
  'sensor',
  'camera',
  'lidar',
  'flight-controller',
  'esc',
  'motor',
  'gps',
  'power',
  'connectivity',
  'actuator',
  'module',
]);

/**
 * Heuristic: is the user asking for a PURE mechanical part / 3D model (no electronics)?
 * Positive mechanical signals + absence of electronics signals. Conservative — only
 * returns true when there's a clear mechanical subject or an explicit "no electronics".
 */
export function isMechanicalPartIdea(idea: string): boolean {
  const t = (idea || '').toLowerCase();
  if (!t) return false;

  // Explicit "this is only a 3D model / not electronics" phrasing wins outright.
  if (
    /\b(not|no|without)\s+(electronic|electronics|a robot|circuit|wiring)\b/.test(t) ||
    /\b(pure|just a|only a|just the|a simple)?\s*(3d[-\s]?model|3d[-\s]?print(?:able|ed)?\s+(?:part|model)|cad model|cad part|mechanical part|printable part)\b/.test(
      t,
    )
  ) {
    return true;
  }

  // Electronics signals — if present, it's NOT a pure part.
  const electronics =
    /\b(arduino|esp32|esp8266|raspberry|jetson|pi\s?pico|microcontroller|circuit|breadboard|pcb|sensor|servo|motor|battery|wifi|bluetooth|led|relay|camera|gps|lidar|firmware|sketch|wire|wiring|solenoid|pump|display|oled|screen|button|app|notify|text me|sms|email)\b/.test(
      t,
    );
  if (electronics) return false;

  // Mechanical part subjects — a clear printable object.
  const mechanical =
    /\b(propeller|prop\b|rotor|impeller|turbine|fan blade|gear|cog|sprocket|pulley|bracket|mount|mounting|flange|coupler|coupling|hinge|clip|hook|clamp|standoff|spacer|washer|gasket|bushing|bearing holder|knob|dial|handle|grip|lever|stand|holder|tray|adapter|funnel|nozzle|duct|vent|cap\b|lid\b|case\b|enclosure\b|housing|shell|frame\b|chassis\b|wheel|rim|spool|reel|vase|planter|figurine|miniature|model of|phone stand|cable clip|organizer|jig|fixture|tool|wrench|key\b)\b/.test(
      t,
    );
  return mechanical;
}

/**
 * Does the idea name a FULL machine / vehicle / robot (drone, rover, robot arm, car,
 * boat, aircraft…)? These are complete assembled products, never a single printed
 * part — so the concept render must show the ACTUAL machine, not a grey bracket or a
 * breadboard. Used to veto the "pure mechanical part" path for such builds.
 */
export function isFullMachineIdea(idea: string): boolean {
  const t = (idea || '').toLowerCase();
  if (!t) return false;
  return /\b(drones?|uav|uas|quad ?copters?|hexa ?copters?|octo ?copters?|multi ?rotors?|fpv|aircraft|air ?planes?|aeroplanes?|helicopters?|rovers?|robots?|robotic arms?|manipulators?|vehicles?|cars?|trucks?|buggy|boats?|ships?|submarines?|rockets?|satellites?|cnc|conveyors?|turrets?|exoskeletons?|prosthetics?|scooters?|e-?bikes?|go-?karts?)\b/.test(
    t,
  );
}

/** The deterministic two-template fallback used when the LLM prompt writer is unavailable. */
function buildTemplateDescription(
  idea: string,
  platform: RoboticsPlatform,
  parts: string[],
  mechanical: boolean,
): string {
  if (mechanical) {
    // Pure part: a clean studio render of ONLY the object — no electronics at all.
    return (
      `A clean, professional studio product photograph of a single 3D-printed part: ${idea}. ` +
      `Show ONLY the object itself — the exact part described — centered on a seamless neutral light-grey ` +
      `background, soft three-point studio lighting with a subtle contact shadow, a matte 3D-printed plastic ` +
      `finish, realistic proportions and crisp focus. ` +
      `Absolutely NO electronics, NO breadboard, NO wires, NO circuit boards, NO Arduino, NO motor, NO extra ` +
      `props or background objects — just the part on its own. No text, no labels, no hands.`
    );
  }
  // Full build: show the actual assembled product at a realistic form factor/scale.
  const board = platform === 'unknown' ? '' : ROBOTICS_PLATFORM_LABELS[platform];
  const partList = parts.slice(0, 6).join(', ');
  return (
    `A clean, realistic product-concept photograph of the finished build: ${idea}. ` +
    `Show the ACTUAL assembled device at a realistic form factor and scale` +
    (board ? ` built around ${board}` : '') +
    (partList ? `, including ${partList}` : '') +
    `, in a bright studio setting on a seamless neutral background, crisp focus, realistic materials. ` +
    `No text, no labels, no hands, no watermark.`
  );
}

/**
 * Ask a fast LLM to write ONE product-accurate concept-image prompt for the finished
 * build. Replaces the rigid two-template approach so a drone renders as a real drone
 * (not a grey bracket or a breadboard). Returns null on any failure so the caller
 * falls back to the deterministic template.
 */
async function writeConceptPrompt(
  env: Env,
  input: { idea: string; platform: RoboticsPlatform; parts: string[]; mechanical: boolean },
): Promise<string | null> {
  const board = input.platform === 'unknown' ? '' : ROBOTICS_PLATFORM_LABELS[input.platform];
  const partList = input.parts.slice(0, 10).join(', ');
  const system =
    `You write ONE image-generation prompt for a single product-concept PHOTO of a hardware build. ` +
    `Describe the FINISHED, REAL product as it would actually look in real life — correct form factor, ` +
    `scale, materials and the key visible parts. Pick the right subject from the idea:\n` +
    `- A drone/UAV/quad/hexacopter → the actual aircraft: the correct number of arms/rotors with propellers, ` +
    `motors, a central body, battery, any payload (tank, sprayer, camera, gimbal) and landing gear. ` +
    `NEVER a breadboard and NEVER a single 3D-printed part.\n` +
    `- A rover/robot/robot arm/vehicle/boat → the actual assembled machine.\n` +
    `- A small desktop gadget (sensor/display hobby build) → the assembled device with its board, tidy.\n` +
    `- A pure mechanical part (bracket, propeller, gear, enclosure, mount) → ONLY that part, clean studio render.\n` +
    `Always: clean studio/product lighting, seamless neutral background, realistic proportions and materials, ` +
    `sharp focus. No text, no labels, no callouts, no hands, no watermark. ` +
    `Output ONLY the prompt text (2-4 sentences), nothing else.`;
  const user =
    `Build idea: ${input.idea}\n` +
    (board ? `Platform/controller: ${board}\n` : '') +
    (partList ? `Known parts: ${partList}\n` : '') +
    `Pure mechanical part only: ${input.mechanical ? 'yes' : 'no'}\n\n` +
    `Write the concept-image prompt for the finished product now.`;

  const res = await chatComplete(env, {
    tier: 'general',
    system,
    user,
    temperature: 0.4,
    maxTokens: 320,
    timeoutMs: 30_000,
  }).catch(() => null);

  const text = res?.content?.trim();
  if (!text || text.length < 24) return null;
  // Reject refusals / meta-preambles so we fall back to the template instead.
  if (/^(i\b|i'm|sorry|as an|here('| i)s|sure[,!]|okay[,!])/i.test(text)) return null;
  return text.slice(0, 1200);
}

function buildConceptPlan(slotId: string, description: string, mechanical: boolean): VisualIntentAssetPlan {
  return {
    id: slotId,
    type: 'image',
    purpose: 'product_shot',
    description,
    style: 'photographic',
    source_preference: 'generate',
    use_uploaded_asset: null,
    dimensions: { width: 1280, height: 720 },
    aspect_ratio: '16:9',
    placement: mechanical ? 'cad part concept' : 'robotics concept',
  };
}

export type ConceptVisualStatus = 'generated' | 'exists' | 'failed' | 'skipped';

/**
 * Ensure a SAVED concept visual exists. Idempotent: 'exists' when one is already
 * saved, 'skipped' when there's no idea yet. Reuses a prior pending row (e.g. an
 * interrupted attempt) instead of duplicating. Awaited by the visual API route.
 */
export async function generateRoboticsConceptVisual(params: {
  env: Env;
  backingProjectId: string;
  userId: string;
  planTier: string;
  idea: string;
  platform: RoboticsPlatform;
  parts?: string[];
  /** Explicit override; else inferred from the idea text. */
  mechanical?: boolean;
  /** Regenerate even if a saved image already exists (overwrite it). */
  force?: boolean;
}): Promise<{ status: ConceptVisualStatus; assetId: string | null }> {
  const { env, backingProjectId, userId, planTier, idea, platform } = params;

  if (!idea || idea.trim().length < 8) {
    return { status: 'skipped', assetId: null };
  }

  // A drone/rover/robot/vehicle is a full machine — never a single printed part, even
  // once a CAD model exists. Veto the mechanical path for those so it renders the real product.
  const mechanical = (params.mechanical ?? isMechanicalPartIdea(idea)) && !isFullMachineIdea(idea);

  const existing = await listProjectAssets(env, backingProjectId).catch(() => []);
  const savedImage = existing.find((a) => a.asset_type === 'image' && !a.is_deleted && a.save_status === 'saved');
  if (savedImage && !params.force) {
    return { status: 'exists', assetId: savedImage.id };
  }

  // Reuse an existing row (saved when forcing, else a prior pending attempt) so the
  // Info panel's image updates in place instead of duplicating.
  const reuse = params.force ? (savedImage ?? existing.find((a) => a.asset_type === 'image' && !a.is_deleted)) : existing.find((a) => a.asset_type === 'image' && !a.is_deleted);
  const assetId = reuse?.id ?? newId('ast');
  // Prefer an LLM-written, product-accurate prompt; fall back to the deterministic template.
  const description =
    (await writeConceptPrompt(env, { idea: idea.trim(), platform, parts: params.parts ?? [], mechanical }).catch(
      () => null,
    )) ?? buildTemplateDescription(idea.trim(), platform, params.parts ?? [], mechanical);
  const plan = buildConceptPlan(`robotics_concept_${assetId}`, description, mechanical);

  if (!reuse || params.force) {
    await createOrUpdateAssetRecord(env, {
      id: assetId,
      projectId: backingProjectId,
      userId,
      source: 'ai_generated',
      assetType: 'image',
      purpose: 'product_shot',
      filename: `${assetId}.png`,
      originalName: 'robotics-concept.png',
      extension: 'png',
      mimeType: 'image/png',
      url: buildAssetPublicUrl(env, assetId),
      thumbnailUrl: buildAssetPublicUrl(env, assetId, 'thumb'),
      storageKey: '',
      thumbnailKey: null,
      promptUsed: plan.description,
      width: plan.dimensions.width,
      height: plan.dimensions.height,
      saveStatus: 'pending',
    });
  }

  const saved = await generateAndStoreImageAsset({
    env,
    projectId: backingProjectId,
    userId,
    planTier,
    contextType: 'mixed',
    asset: plan,
    existingAssetId: assetId,
  });

  return { status: saved ? 'generated' : 'failed', assetId };
}
