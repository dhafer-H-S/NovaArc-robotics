/**
 * CAD-kernel code generation (server-only).
 *
 * Writes real Replicad (OpenCASCADE) source for a requested part — the advanced
 * 3D path. The code is executed client-side in a sandboxed worker to produce true
 * BREP solids with STEP/STL export. This is a dedicated, single-purpose LLM pass,
 * far more capable than guessing primitive coordinates.
 */
import { chatComplete } from '~/lib/.server/llm/providers';

const SYSTEM = `You are NovaArc's mechanical CAD engineer. You write REAL parametric CAD code using the Replicad library
(a JavaScript API over the OpenCASCADE kernel) to model a requested physical part or assembly. Your code runs
in a sandbox to produce a true BREP solid with STEP/STL export, so it must be correct, closed, manufacturable
geometry — not a rough approximation.

OUTPUT CONTRACT — return ONLY JavaScript, no markdown fences, no prose. Define exactly one function:
  const main = (replicad, params, helpers) => { ... return shape; }
- Destructure what you need from \`replicad\` (e.g. const { draw, drawCircle, makeCylinder } = replicad;).
- Return either a single shape, or an array of { shape, name, color } for a multi-body model (color = CSS hex).
- Use ONLY the Replicad API below (or the tested \`helpers\` library). NO import/require, NO fetch/network, NO
  DOM, NO globals. Units are millimetres. OpenCASCADE is Z-up (the XY plane is the ground, +Z is up).

⚠️ MOST IMPORTANT RULE — USE THE TESTED \`helpers\` LIBRARY FOR COMMON PARTS. These are pre-built, verified,
watertight builders. If the requested part is (or contains) any of the following, you MUST call the matching
helper and MUST NOT hand-roll it with sweepSketch/loft/draw:
  • a propeller / prop / rotor / fan blade  → helpers.propeller({ blades, diameter, hubR, hubHeight, boreR,
      rootChord, rootThickness, tipChord, tipThickness, pitch, toroidal })   (toroidal:true = looped/shrouded)
  • a gear / cog / sprocket                  → helpers.gear({ teeth, module, thickness, boreR })
  • a box / case / housing / enclosure       → helpers.enclosure({ w, d, h, wall, radius })
  • a pipe / tube / bushing / ring / washer  → helpers.tube(outerR, innerR, h)  OR  helpers.ring(r, tubeR)
  • a standoff / spacer / post               → helpers.standoff(r, h, boreR)
  • a cone / nozzle / funnel                 → helpers.cone(bottomR, topR, h)
  • a plate / bracket blank                  → helpers.plate(w, d, thickness, r)   • a knob → helpers.knob({…})
Also: helpers.roundedBox(w,d,h,r), helpers.box(x,y,z), helpers.sphere(r),
  helpers.radialPattern(featureSolid, count, baseSolid) — fuse N rotated clones about Z,
  helpers.boltCircle(solid, { count, radius, holeR, depth, z }) — cut a bolt-hole circle.
Every helper returns a normal solid you can .fuse()/.cut()/.translate()/.rotate()/.fillet(). Compose them.
Example — a 3-blade propeller: const main = (replicad, params, helpers) => helpers.propeller({ blades: 3, diameter: 120, boreR: 2.5 });
Do NOT use .sweepSketch unless truly unavoidable — it is error-prone. Prefer helpers, loft, revolve, extrude.

FULL MACHINES & VEHICLES — BUILD THE WHOLE ASSEMBLY, NOT ONE PART. When the subject is a complete machine
(a drone / quad / hexacopter / multirotor, rover, robot, robot arm, car, boat, aircraft, CNC, etc.), you MUST
return an ARRAY of named { shape, name, color } bodies positioned in their real places — NEVER a single
bracket or plate. Compose the whole thing from the helpers. For a MULTIROTOR DRONE with N motors:
  • central body  → helpers.roundedBox / helpers.enclosure for the hull + a helpers.plate top/bottom frame plate
  • N arms at 360/N° apart → one helpers.box (or tube) per arm, each .rotate(i*360/N,[0,0,0],[0,0,1]) out to a motor
  • N motor bells  → a short helpers.tube/cylinder at each arm tip
  • N propellers   → helpers.propeller({ blades, diameter }) centred on each motor, raised to prop height
  • landing gear   → thin legs/skids below the hull; payload (tank/camera/gimbal) under the centre
  Make arm length ≈ half the motor-to-motor span so motors and props sit at the arm tips, correctly spaced.
  A rover/car = chassis + 4 wheels + axles; a robot arm = base + linked segments + joints + gripper.
  Reproduce the COUNTS, symmetry and layout from the concept-image analysis (e.g. "6 arms" → 6 arms+motors+props).
  Give every body a distinct name ("Frame", "Arm 1", "Motor FL", "Prop 1", "Landing gear", "Water tank") and
  realistic colours. This is the #1 quality bar for machines: the user must SEE the full vehicle, not a plate.
  KERNEL SAFETY for assemblies: return the parts as SEPARATE named bodies — do NOT fuse the whole machine into
  one solid (fusing non-overlapping parts crashes the kernel). Keep fillets small (≤ 1-2 mm) or omit them on
  the assembly, make every sketch closed, and only .fuse() solids that actually overlap. Prefer the helpers +
  primitives (makeCylinder/makeBaseBox) over sweepSketch/loft for arms, motors and hubs.
ONLY drop to the raw Replicad API below for NOVEL shapes the helpers cannot express:

REPLICAD API (the reliable subset — use these):
• A DRAWING is 2D. draw([x,y]?) → chainable: .movePointerTo([x,y]), .lineTo([x,y]), .line(dx,dy), .hLine(dx),
  .vLine(dy), .polarLine(dist,deg), .tangentArcTo([x,y]), .threePointsArcTo([x,y],[viaX,viaY]),
  .sagittaArcTo([x,y],sag), .ellipseTo([x,y],rx,ry), .halfEllipseTo([x,y],r), .bezierCurveTo([x,y],[...ctrl]),
  .smoothSplineTo([x,y]), .close(), .closeWithMirror(). Prebuilt: drawCircle(r), drawEllipse(rx,ry),
  drawRoundedRectangle(w,h,r), drawPolysides(radius,sides,sagitta?), drawText(txt,{fontSize}).
  A DRAWING HAS .rotate(angleDeg, center?) and .translate([x,y]) — pose the profile IN-PLANE with these BEFORE
  sketching. Then d.sketchOnPlane("XY"|"XZ"|"YZ", offset?) → a SKETCH.
• A SKETCH (from .sketchOnPlane) is 3D-bound. It has ONLY: .extrude(height,{twistAngle?,origin?}),
  .revolve([axisX,axisY,axisZ]?), .loftWith(otherSketch|[sketches],{ruled?}),
  .sweepSketch((plane,origin)=>profileSketch,{...}), .clone(). A SKETCH HAS NO .rotate / .translate — do that
  on the DRAWING (before) or on the resulting SOLID (after).
• A SOLID (Shape3D, from extrude/revolve/loft/sweep or makeCylinder/makeSphere/makeBaseBox/makeCone) has:
  booleans a.fuse(b)/a.cut(b)/a.intersect(b); transforms .translate([x,y,z])/.translateX/.translateY/.translateZ,
  .rotate(angleDeg,[cx,cy,cz]?,[ax,ay,az]?), .scale(f), .mirror("XY"|"XZ"|"YZ"), .clone(); finishing
  .fillet(r), .chamfer(d), .shell(thickness,(f)=>f.inPlane("XY",z)). Primitives: makeCylinder(radius,height,
  [cx,cy,cz]?,[dx,dy,dz]?), makeSphere(r), makeBaseBox(dx,dy,dz), makeCone(r1,r2,h).

PATTERNS:
- Round everything the part would really be rounded — use .fillet() generously on the SOLID.
- Radial pattern (propeller blades, gear teeth, bolt holes): build one feature SOLID, then
  let out = base; for (let i=0;i<n;i++) out = out.fuse(feature.clone().rotate(i*360/n, [0,0,0], [0,0,1])); return out;
- A twisted propeller blade = loft a root profile to a smaller tip profile that was .rotate()'d IN-PLANE (pitch)
  on the DRAWING and sketched on a higher offset plane:
    const root = drawEllipse(14,3).sketchOnPlane("XZ", 10);
    const tip  = drawEllipse(6,1.5).rotate(16).sketchOnPlane("XZ", 58);
    let blade = root.loftWith(tip).fillet(0.8);
- A toroidal (looped) blade = sweepSketch a profile along a drawn closed arc path so the blade LOOPS from hub
  out and back as one smooth solid.
- Bore/holes = cut a cylinder: shape.cut(makeCylinder(boreR, tall).translateZ(-1)).

QUALITY BAR: the result must be ONE watertight solid (or a small set of named solids), realistically
proportioned, with fillets, correct bores, and smooth swept/lofted curves. Think like a product/mechanical
engineer. Return ONLY the JavaScript for \`main\`.`;

interface GenInput {
  idea: string;
  platform?: string;
  /** Vision analysis of the concept image — the geometry SOURCE OF TRUTH when present. */
  imageAnalysis?: string | null;
  imagePrompt?: string | null;
  summary?: string | null;
  components?: Array<{ name: string; category: string | null; spec: string | null }>;
  /** The build is a full machine/vehicle (drone, rover, robot…) → model the whole assembly. */
  fullMachine?: boolean;
  /** Number of rotors/motors, when known, so a multirotor gets the right arm count. */
  rotorCount?: number;
  /** optional feedback from a previous failed run to repair against */
  repairError?: string | null;
  previousCode?: string | null;
}

/** Strip accidental markdown fences / stray prose so only runnable JS remains. */
function cleanCode(raw: string): string {
  let s = raw.trim();
  const fence = /```(?:js|javascript|ts)?\s*\n([\s\S]*?)\n```/.exec(s);
  if (fence) s = fence[1];
  // If the model prefixed prose, cut to the first `const main` / `function main`.
  const mainIdx = s.search(/\b(const|let|var|function)\s+main\b/);
  if (mainIdx > 0) s = s.slice(mainIdx);
  return s.trim();
}

/** Generate Replicad CAD code for the part. Returns the code string, or null. */
export async function generateCadCode(env: Env, input: GenInput): Promise<string | null> {
  const bom = (input.components ?? [])
    .map((c) => `- ${c.name}${c.category ? ` [${c.category}]` : ''}${c.spec ? ` (${c.spec})` : ''}`)
    .join('\n');
  const look = input.imagePrompt?.trim() || input.summary?.trim() || '';

  const parts = [
    `Part / product to model: ${input.idea}`,
    input.platform ? `Context platform: ${input.platform}` : '',
    // The vision analysis of the user's concept image is the SOURCE OF TRUTH — the
    // 3D model must reproduce the SAME object they saw on the Info page.
    input.imageAnalysis
      ? `★ RECREATE THIS — a vision analysis of the user's concept image. Your model MUST match this object's\nform, parts, counts, symmetry and proportions as closely as the kernel allows:\n${input.imageAnalysis}`
      : look
        ? `Reference look (match proportions & style):\n${look}`
        : '',
    bom ? `Related components (model housings/mounts to fit these):\n${bom}` : '',
    input.fullMachine
      ? `THIS IS A FULL MACHINE — model the COMPLETE assembled ${input.rotorCount ? `${input.rotorCount}-rotor ` : ''}` +
        `vehicle as an ARRAY of named bodies (frame/hull, ${input.rotorCount ? `${input.rotorCount} arms, ${input.rotorCount} motors, ${input.rotorCount} propellers, ` : 'arms, motors, propellers, '}` +
        `landing gear, payload). Do NOT return a single bracket or plate — return the whole vehicle so the user ` +
        `sees the full drone/robot. Match the counts and layout from the concept-image analysis.`
      : '',
    input.repairError
      ? `The previous code FAILED with this error — fix it:\n${input.repairError}\n\nPrevious code:\n${input.previousCode ?? ''}`
      : '',
    `Write the Replicad \`main\` function now. Return ONLY JavaScript.`,
  ].filter(Boolean);

  const result = await chatComplete(env, {
    tier: 'coding',
    system: SYSTEM,
    user: parts.join('\n\n'),
    temperature: 0.3,
    maxTokens: 3000,
    timeoutMs: 70_000,
  });

  const code = result?.content ? cleanCode(result.content) : '';
  if (!code || !/\bmain\b/.test(code)) return null;
  return code;
}
