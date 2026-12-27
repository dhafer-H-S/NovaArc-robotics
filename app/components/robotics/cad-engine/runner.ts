/**
 * Client-side driver for the CAD kernel worker. Owns a single worker instance,
 * multiplexes requests by id, and exposes typed run/export calls. Browser-only.
 */

export interface KernelMesh {
  /** replicad mesh: flat vertices/normals + triangle index. */
  faces: { vertices: number[]; triangles: number[]; normals?: number[] };
  /** replicad edges: flat line-segment positions. */
  edges: { lines: number[] };
}

export interface KernelBody {
  name?: string;
  color?: string;
  faces: KernelMesh['faces'];
  edges: KernelMesh['edges'];
}

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void };

let worker: Worker | null = null;
let seq = 0;
const pending = new Map<number, Pending>();

function getWorker(): Worker {
  if (!worker) {
    worker = new Worker(new URL('./replicad.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent) => {
      const { id, ok, error, shapes, data, mime } = e.data as {
        id: number;
        ok: boolean;
        error?: string;
        shapes?: KernelBody[];
        data?: ArrayBuffer;
        mime?: string;
      };
      const p = pending.get(id);
      if (!p) return;
      pending.delete(id);
      if (!ok) p.reject(new Error(error || 'CAD kernel error'));
      else if (shapes) p.resolve(shapes);
      else p.resolve({ data, mime });
    };
    worker.onerror = (e) => {
      // A hard WASM crash (e.g. "table index out of bounds") corrupts the OCCT
      // instance for good. Fail in-flight requests AND discard the worker so the next
      // call spins up a fresh kernel instead of reusing the zombie one.
      for (const [, p] of pending) p.reject(new Error(e.message || 'CAD worker crashed'));
      pending.clear();
      resetCadWorker();
    };
  }
  return worker;
}

/** Terminate the current worker so the next request builds on a fresh OCCT instance. */
export function resetCadWorker(): void {
  if (worker) {
    try {
      worker.terminate();
    } catch {
      /* already gone */
    }
    worker = null;
  }
  for (const [, p] of pending) p.reject(new Error('CAD kernel was reset'));
  pending.clear();
}

function post<T>(message: Record<string, unknown>): Promise<T> {
  const w = getWorker();
  const id = ++seq;
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
    w.postMessage({ id, ...message });
  });
}

/**
 * Defence-in-depth: the kernel code is AI-authored and runs in an isolated worker
 * (no DOM, no app state), but a worker can still reach the network. Reject code that
 * references network/eval primitives — legitimate Replicad geometry never needs them.
 */
const FORBIDDEN = /\b(fetch|XMLHttpRequest|importScripts|WebSocket|EventSource|indexedDB|eval)\b/;

function assertSafe(code: string) {
  if (FORBIDDEN.test(code)) {
    throw new Error('The generated CAD code used a disallowed API and was blocked.');
  }
}

/** Build the solid(s) from code and return tessellated bodies for rendering. */
export function runCadCode(code: string, params: Record<string, unknown> = {}): Promise<KernelBody[]> {
  assertSafe(code);
  return post<KernelBody[]>({ type: 'mesh', code, params });
}

/** Produce a STEP or STL file (ArrayBuffer) from the code. */
export function exportCadCode(
  code: string,
  format: 'step' | 'stl',
  params: Record<string, unknown> = {},
): Promise<{ data: ArrayBuffer; mime: string }> {
  assertSafe(code);
  return post<{ data: ArrayBuffer; mime: string }>({ type: 'export', code, format, params });
}
