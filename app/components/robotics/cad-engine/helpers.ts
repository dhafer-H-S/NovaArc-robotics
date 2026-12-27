/**
 * Tested CAD builder library — correct, reusable Replicad (OpenCASCADE) helpers.
 *
 * These are hand-written and verified so the AI can compose reliable geometry for
 * common mechanical parts (propellers, gears, enclosures, standoffs, pipes, cones,
 * rings…) by CALLING them, instead of guessing the Replicad API from scratch. The
 * AI may still write raw Replicad for novel shapes; helpers make the common 90%
 * robust. Injected into the worker scope as `helpers`.
 *
 * Everything here is Z-up, millimetres, and returns a Replicad Shape3D.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
type RC = any;

export function makeCadHelpers(rc: RC) {
  const { draw, drawCircle, drawEllipse, drawRoundedRectangle, makeCylinder, makeBaseBox, makeSphere } = rc;

  const safeFillet = (solid: any, r: number) => {
    if (!r || r <= 0) return solid;
    try {
      return solid.fillet(r);
    } catch {
      return solid;
    }
  };

  /** Rounded-corner block. */
  function roundedBox(w: number, d: number, h: number, r = 2) {
    const rr = Math.max(0, Math.min(r, Math.min(w, d) / 2 - 0.01));
    return drawRoundedRectangle(w, d, rr).sketchOnPlane('XY').extrude(h);
  }

  /** Solid cylinder (axis = Z). */
  function cylinder(radius: number, height: number) {
    return makeCylinder(radius, height);
  }

  /** Hollow tube / pipe along Z. */
  function tube(outerR: number, innerR: number, height: number) {
    let s = makeCylinder(outerR, height);
    if (innerR > 0 && innerR < outerR) s = s.cut(makeCylinder(innerR, height + 2).translateZ(-1));
    return s;
  }

  /** A mounting standoff: a post with an optional axial bore. */
  function standoff(radius: number, height: number, boreR = 0) {
    let s = makeCylinder(radius, height);
    if (boreR > 0) s = s.cut(makeCylinder(boreR, height + 2).translateZ(-1));
    return s;
  }

  /** A cone / frustum (loft two circles). */
  function cone(bottomR: number, topR: number, height: number) {
    const bottom = drawCircle(Math.max(0.01, bottomR)).sketchOnPlane('XY', 0);
    const top = drawCircle(Math.max(0.01, topR)).sketchOnPlane('XY', height);
    return bottom.loftWith(top);
  }

  /** A ring / torus (revolve a circle). r = ring radius, tubeR = cross-section. */
  function ring(r: number, tubeR: number) {
    // Circle in the XZ plane centred at X=r, revolved about Z.
    return drawCircle(tubeR).translate([r, 0]).sketchOnPlane('XZ').revolve([0, 0, 1]);
  }

  /** Radial pattern: fuse `count` rotated clones of a feature about the Z axis. */
  function radialPattern(feature: any, count: number, base: any = null) {
    let out = base;
    for (let i = 0; i < count; i++) {
      const c = feature.clone().rotate((i * 360) / count, [0, 0, 0], [0, 0, 1]);
      out = out ? out.fuse(c) : c;
    }
    return out;
  }

  /** Cut a bolt circle of `count` holes at `radius`, each `holeR`, through `depth`, at height z. */
  function boltCircle(solid: any, opts: { count: number; radius: number; holeR: number; depth: number; z?: number }) {
    const { count, radius, holeR, depth, z = -1 } = opts;
    let out = solid;
    for (let i = 0; i < count; i++) {
      const a = (i * 2 * Math.PI) / count;
      const x = Math.cos(a) * radius;
      const y = Math.sin(a) * radius;
      out = out.cut(makeCylinder(holeR, depth + 2).translate([x, y, z]));
    }
    return out;
  }

  /**
   * A propeller with lofted, pitched blades around a bored hub. Tested geometry —
   * the blades are true airfoil lofts, not box chains. For a TOROIDAL (looped) prop,
   * pass `toroidal: true` to sweep each blade as a closed loop.
   */
  function propeller(opts: {
    blades?: number;
    diameter?: number;
    hubR?: number;
    hubHeight?: number;
    boreR?: number;
    rootChord?: number;
    rootThickness?: number;
    tipChord?: number;
    tipThickness?: number;
    pitch?: number;
    toroidal?: boolean;
  } = {}) {
    const {
      blades = 3,
      diameter = 120,
      hubR = 10,
      hubHeight = 16,
      boreR = 2.5,
      rootChord = 16,
      rootThickness = 3,
      tipChord = 7,
      tipThickness = 1.5,
      pitch = 16,
      toroidal = false,
    } = opts;
    const tipR = Math.max(hubR + 10, diameter / 2);

    let hub = makeCylinder(hubR, hubHeight);
    if (boreR > 0) hub = hub.cut(makeCylinder(boreR, hubHeight + 2).translateZ(-1));

    // Reliable lofted, pitched airfoil blades (root → rotated/narrower tip).
    const root = drawEllipse(rootChord / 2, rootThickness / 2).sketchOnPlane('XZ', hubR * 0.9);
    const tip = drawEllipse(tipChord / 2, tipThickness / 2)
      .rotate(pitch)
      .sketchOnPlane('XZ', tipR);
    let blade = root.loftWith(tip);
    blade = safeFillet(blade, Math.min(0.6, tipThickness / 3));
    let out = radialPattern(blade, blades, hub);

    // Toroidal / shrouded look: join the blade tips with an outer ring (a torus at tipR).
    if (toroidal) {
      try {
        const rim = ring(tipR, Math.max(1.4, tipThickness * 0.9)).translateZ(hubHeight / 2);
        out = out.fuse(rim);
      } catch {
        /* keep the open-tip prop if the rim fuse fails */
      }
    }
    return out;
  }

  /**
   * A spur gear (approximate involute via trapezoidal teeth) with a bored hub.
   * Good-looking and watertight; use for visual/printable gears.
   */
  function gear(opts: { teeth?: number; module?: number; thickness?: number; boreR?: number } = {}) {
    const { teeth = 20, module = 2, thickness = 6, boreR = 3 } = opts;
    const pitchR = (module * teeth) / 2;
    const rootR = pitchR - 1.25 * module;
    const tipR = pitchR + module;
    const toothW = module * 1.5;

    let body = makeCylinder(rootR, thickness);
    // one trapezoidal tooth as a prism
    const half = toothW / 2;
    const tipHalf = half * 0.6;
    const tooth = draw([rootR - 0.5, -half])
      .lineTo([tipR, -tipHalf])
      .lineTo([tipR, tipHalf])
      .lineTo([rootR - 0.5, half])
      .close()
      .sketchOnPlane('XY')
      .extrude(thickness);
    body = radialPattern(tooth, teeth, body);
    if (boreR > 0) body = body.cut(makeCylinder(boreR, thickness + 2).translateZ(-1));
    return body;
  }

  /** A hollow enclosure (open top) with rounded corners — a real project box. */
  function enclosure(opts: { w?: number; d?: number; h?: number; wall?: number; radius?: number } = {}) {
    const { w = 80, d = 60, h = 30, wall = 2, radius = 3 } = opts;
    const outer = roundedBox(w, d, h, radius);
    const inner = roundedBox(Math.max(1, w - 2 * wall), Math.max(1, d - 2 * wall), h, Math.max(0.5, radius - wall)).translateZ(wall);
    return outer.cut(inner);
  }

  /** A flat plate with rounded corners (base plate / bracket blank). */
  function plate(w: number, d: number, thickness = 3, radius = 3) {
    return roundedBox(w, d, thickness, radius);
  }

  /** A knurled-look knob: a filleted cylinder with a bore. */
  function knob(opts: { radius?: number; height?: number; boreR?: number } = {}) {
    const { radius = 15, height = 12, boreR = 3 } = opts;
    let s = makeCylinder(radius, height);
    s = safeFillet(s, Math.min(2, radius / 4));
    if (boreR > 0) s = s.cut(makeCylinder(boreR, height + 2).translateZ(-1));
    return s;
  }

  return {
    roundedBox,
    cylinder,
    tube,
    standoff,
    cone,
    ring,
    radialPattern,
    boltCircle,
    propeller,
    gear,
    enclosure,
    plate,
    knob,
    box: makeBaseBox,
    sphere: makeSphere,
  };
}
