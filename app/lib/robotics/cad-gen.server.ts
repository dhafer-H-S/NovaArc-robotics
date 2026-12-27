/**
 * 3D model generation (server-only).
 *
 * Produces a detailed, product-matching CadModel from the build's idea, Bill of
 * Materials and the concept-image prompt — a dedicated single-purpose LLM call,
 * far more reliable (and more detailed) than hoping the main chat emits a good
 * <roboticsCad> block. Used to auto-populate the 3D Model tab, matching the
 * generated product visual as closely as geometry allows.
 *
 * Coordinate convention (see types.ts): right-handed, Y-up, millimetres.
 */
import type { CadModel } from './types';
import { normalizeCadModel } from '~/components/robotics/cad';
import { chatCompleteJson } from '~/lib/.server/llm/providers';

const SYSTEM = `You are NovaArc's industrial/mechanical CAD designer. You design the REAL 3D-printable product that houses a
hardware build — a finished device a maker could print and assemble — and return it as ONE JSON object.

Return: { "units":"mm", "envelope":{"w","h","d"}, "notes":"print/assembly note", "parts":[ ...bodies... ] }

Think like a product designer. The result must look like the CONCEPT PRODUCT IMAGE described to you, not a
pile of boxes. Model:
1. A real ENCLOSURE with rounded corners (use "radius") and "transparent":true so the internals show. Match the
   image's proportions, stance and style (e.g. a compact desk box, a drone frame, a rover chassis).
2. CUTOUTS/WINDOWS in the enclosure for every screen, sensor and connector that faces outside — as "holes" on
   the shell (a box hole for a display window, cylinder holes for buttons/LEDs/USB).
3. The major COMPONENTS placed realistically inside at their real sizes, each as its own body with a
   "componentRef" to the matching BOM part and a realistic colour + "finish":
   - boards/PCBs: finish "pcb", colour like "#1d7a4d" (green) or "#0b3d66" (blue Arduino).
   - screens/OLED: a dark board (finish "pcb") with a thin "glass" body on top in near-black "#0b0f1a".
   - sensors/cameras/modules: finish "matte", realistic colour.
   - metal/standoffs/screws: finish "metal".
4. STRUCTURAL details that sell it as real: standoffs under PCBs, a base plate, screw bosses, vents, a lid.

PART SCHEMA:
{ "id","label","category"(BOM category),"role":"enclosure|plate|bracket|component|structural|other",
  "shape":"box|cylinder|sphere|tube|torus","size":[w,h,d](box mm),"r"(cyl/sphere radius; tube radius; torus
  RING radius),"h"(cyl height along Y),"tube"(torus cross-section radius),"arc"(torus partial angle°),
  "path":[[x,y,z],…](tube ONLY — the centre-line the tube follows, points in mm relative to pos),
  "closed":true(tube ONLY — close the loop, e.g. a toroidal blade),
  "radius"(box corner fillet mm — USE IT on the enclosure, plates and components for a printed look),
  "pos":[x,y,z] (CENTRE, Y-up, origin at centre of base),"rot":[xDeg,yDeg,zDeg](optional),
  "color":"#rrggbb","finish":"plastic|matte|metal|glass|pcb|rubber","transparent":true(shell only),
  "componentRef":"<exact BOM name>","holes":[ {"shape":"cylinder|box","r"|"size":[w,h,d],"pos":[x,y,z] RELATIVE
  to the part centre,"axis":"x|y|z"(default y)} ] }

CURVED / ORGANIC GEOMETRY — this is how you make real propellers, loops, pipes, arms and smooth shapes:
- "tube" = a smooth SOLID tube swept along "path" (a list of [x,y,z] points, mm, relative to "pos"), with
  radius "r". Use it for propeller blades, toroidal (looped) blades, pipes, cables, curved brackets, handles,
  antennae — anything that bends. For a TOROIDAL propeller, emit ONE tube per blade whose path loops out from
  the hub and back ("closed":true), NOT a chain of separate balls. Give the path ~10–24 points for a smooth
  curve. Example single looped blade of a tri-blade prop:
  {"id":"blade1","label":"Blade 1","shape":"tube","r":4,"closed":true,"finish":"plastic","pos":[0,0,0],
   "path":[[8,0,0],[28,4,10],[46,7,4],[52,8,-8],[40,6,-20],[20,3,-16],[8,1,-4]]}
- "torus" = a ring/donut: "r" ring radius, "tube" cross-section radius, optional "arc" for a partial ring.
  Use it for rings, shrouds, ducted-fan rims, o-ring grooves, bezels.
- Prefer ONE tube/torus for a smooth feature over many tiny boxes/spheres — chains of spheres look broken.

RULES:
- Y-up, millimetres, "pos" is each body's CENTRE, origin at the centre of the base plate (XZ = floor, +Y up).
- Make the outer enclosure "transparent":true and give it a realistic wall; put the components INSIDE it, above
  the base plate, not floating.
- Dimensions must be consistent and printable; one body per major BOM component with "componentRef" set.
- Keep it under ~45 bodies. Favour a clean, recognisable product over excessive tiny detail.
Output ONLY the JSON object.`;

interface GenCadInput {
  idea: string;
  platform: string;
  imagePrompt?: string | null;
  summary?: string | null;
  components: Array<{ name: string; category: string | null; spec: string | null; purpose: string | null }>;
}

/** Produce a detailed CadModel from the build context. Returns null on failure. */
export async function generateCad(env: Env, input: GenCadInput): Promise<CadModel | null> {
  const bom = input.components
    .map(
      (c) =>
        `- ${c.name}${c.category ? ` [${c.category}]` : ''}${c.spec ? ` (${c.spec})` : ''}${
          c.purpose ? `: ${c.purpose}` : ''
        }`,
    )
    .join('\n');

  const look = input.imagePrompt?.trim() || input.summary?.trim() || '';
  const user =
    `Build: ${input.idea}\nPlatform: ${input.platform}\n\n` +
    (look ? `CONCEPT PRODUCT IMAGE (match this look, proportions and style):\n${look}\n\n` : '') +
    `Bill of materials (model these inside the enclosure, each with a componentRef):\n${bom || '(none)'}\n\n` +
    `Design the full 3D-printable product now — a rounded enclosure with the right cutouts for screens/sensors/` +
    `connectors, the components placed realistically inside, standoffs and a base plate. Return the JSON now.`;

  const raw = await chatCompleteJson(env, {
    tier: 'reasoning',
    system: SYSTEM,
    user,
    temperature: 0.4,
    maxTokens: 4000,
    timeoutMs: 70_000,
  });
  if (!raw) return null;
  return normalizeCadModel(raw);
}
