/**
 * CAD kernel worker — runs OpenCASCADE (via Replicad WASM) off the main thread.
 *
 * It loads the kernel once, executes AI-authored Replicad code to build real BREP
 * solids, and returns either a tessellated mesh (for the three.js viewer) or a
 * STEP / STL blob (for download). All geometry is computed here so the UI stays
 * responsive; the code runs in the worker's isolated scope (no DOM, no app state).
 */
import opencascade from 'replicad-opencascadejs';
import wasmUrl from 'replicad-opencascadejs/wasm?url';
import * as replicad from 'replicad';
import { setOC } from 'replicad';
import { makeCadHelpers } from './helpers';

type ShapeLike = {
  mesh: (opts?: { tolerance?: number; angularTolerance?: number }) => unknown;
  meshEdges: (opts?: unknown) => unknown;
  blobSTL: () => Blob;
  blobSTEP: () => Blob;
  fuse: (other: ShapeLike) => ShapeLike;
  delete?: () => void;
};

type NamedShape = { shape: ShapeLike; name?: string; color?: string };

let ocReady: Promise<void> | null = null;
let helpers: ReturnType<typeof makeCadHelpers> | null = null;

/** Load + inject OpenCASCADE exactly once. */
function init(): Promise<void> {
  if (!ocReady) {
    ocReady = (opencascade as unknown as (opts: { locateFile: () => string }) => Promise<unknown>)({
      locateFile: () => wasmUrl,
    }).then((OC) => {
      setOC(OC as never);
      helpers = makeCadHelpers(replicad);
    });
  }
  return ocReady;
}

/** Execute the AI code (which must define `main(replicad, params, helpers)`) and return its shape(s). */
function runCode(code: string, params: Record<string, unknown>): unknown {
  // The code is evaluated in a function scope with only `replicad`, `helpers` + `params`
  // in scope. Convention (same as the Replicad workbench): define `main` returning a
  // shape, an array of shapes, or an array of { shape, name, color }. `helpers` is the
  // tested builder library (propeller, gear, enclosure, …).
  const factory = new Function(
    'replicad',
    'helpers',
    'params',
    `"use strict";\n${code}\n;return (typeof main === "function") ? main(replicad, params, helpers) : (typeof model !== "undefined" ? model : undefined);`,
  );
  return factory(replicad, helpers, params || {});
}

/** Normalise the code's return value into a list of named shapes. */
function normalize(result: unknown): NamedShape[] {
  if (result == null) {
    throw new Error('Your model did not return a shape. Define `main(replicad, params)` and return a shape.');
  }
  const arr = Array.isArray(result) ? result : [result];
  const shapes: NamedShape[] = [];
  arr.forEach((item, i) => {
    if (item && typeof item === 'object' && 'shape' in (item as Record<string, unknown>)) {
      const it = item as { shape: ShapeLike; name?: string; color?: string };
      shapes.push({ shape: it.shape, name: it.name ?? `Body ${i + 1}`, color: it.color });
    } else {
      shapes.push({ shape: item as ShapeLike, name: `Body ${i + 1}` });
    }
  });
  return shapes.filter((s) => s.shape && typeof s.shape.mesh === 'function');
}

function tryDelete(s: ShapeLike) {
  try {
    s.delete?.();
  } catch {
    /* already freed */
  }
}

/** Turn any thrown value — including raw OpenCASCADE WASM exceptions — into a useful message. */
function describeError(err: unknown): string {
  if (err instanceof Error && err.message) return err.message;
  if (typeof err === 'string') return err;
  // OpenCASCADE.js often throws a numeric pointer or a WebAssembly.Exception for a
  // geometry failure (bad loft/fillet/boolean). Those stringify uselessly, so give the
  // AI an actionable hint instead.
  const raw = (() => {
    try {
      const anyErr = err as { message?: unknown; getMessageString?: () => string };
      if (typeof anyErr?.getMessageString === 'function') return anyErr.getMessageString();
      if (typeof anyErr?.message === 'string') return anyErr.message;
    } catch {
      /* ignore */
    }
    return '';
  })();
  const detail = raw && raw !== '[object WebAssembly.Exception]' ? ` (${raw})` : '';
  return (
    `The CAD kernel rejected the geometry${detail}. A modelling operation failed — commonly a loft between ` +
    `mismatched/empty profiles, a fillet/chamfer radius too large for the edge, a self-intersecting sweep, or a ` +
    `boolean on non-overlapping solids. Simplify the operation (smaller fillet, compatible profiles, ensure ` +
    `solids overlap before fusing) and make sure every sketch is closed.`
  );
}

self.onmessage = async (e: MessageEvent) => {
  const { id, type, code, params, format } = e.data as {
    id: number;
    type: 'mesh' | 'export';
    code: string;
    params?: Record<string, unknown>;
    format?: 'stl' | 'step';
  };

  try {
    await init();

    if (type === 'mesh') {
      const shapes = normalize(runCode(code, params ?? {}));
      if (shapes.length === 0) throw new Error('No valid solid was produced.');
      const payload = shapes.map((s) => ({
        name: s.name,
        color: s.color,
        faces: s.shape.mesh({ tolerance: 0.05, angularTolerance: 20 }),
        edges: s.shape.meshEdges(),
      }));
      shapes.forEach((s) => tryDelete(s.shape));
      self.postMessage({ id, ok: true, shapes: payload });
      return;
    }

    // export → fuse all bodies into one solid and emit STEP/STL.
    const shapes = normalize(runCode(code, params ?? {}));
    if (shapes.length === 0) throw new Error('No valid solid was produced.');
    let combined = shapes[0].shape;
    for (let i = 1; i < shapes.length; i++) {
      try {
        combined = combined.fuse(shapes[i].shape);
      } catch {
        /* keep what we have if a boolean fails */
      }
    }
    const blob = format === 'step' ? combined.blobSTEP() : combined.blobSTL();
    const data = await blob.arrayBuffer();
    shapes.forEach((s) => tryDelete(s.shape));
    (self as unknown as Worker).postMessage({ id, ok: true, data, mime: blob.type }, [data]);
  } catch (err) {
    self.postMessage({ id, ok: false, error: describeError(err) });
  }
};
