/**
 * Main-thread client for the solver Web Worker. All heavy solving (tables,
 * Kociemba search, orbit solvers, minx engines) runs off the UI thread.
 */
import type { Solution } from '../core/puzzles/types';

type Pending = {
  resolve: (s: Solution) => void;
  reject: (e: Error) => void;
  onProgress?: (msg: { stage: string; detail?: string }) => void;
};

let worker: Worker | null = null;
let seq = 0;
const pending = new Map<number, Pending>();

function failAll(message: string) {
  for (const p of pending.values()) p.reject(new Error(message));
  pending.clear();
  worker = null;
}

function ensureWorker(): Worker {
  if (worker) return worker;
  const w = new Worker(new URL('./solver.worker.ts', import.meta.url), { type: 'module' });
  w.onmessage = (e: MessageEvent) => {
    const msg = e.data as { id: number; type: string; solution?: Solution; message?: string; stage?: string; detail?: string };
    const job = pending.get(msg.id);
    if (!job) return;
    if (msg.type === 'progress') {
      job.onProgress?.({ stage: msg.stage ?? 'solve', detail: msg.detail });
    } else if (msg.type === 'result' && msg.solution) {
      pending.delete(msg.id);
      job.resolve(msg.solution);
    } else if (msg.type === 'error') {
      pending.delete(msg.id);
      job.reject(new Error(msg.message ?? 'Solver worker failed'));
    }
  };
  w.onerror = (ev) => {
    failAll(ev.message || 'Solver worker crashed');
  };
  worker = w;
  return w;
}

export type WorkerSolveOptions = {
  onProgress?: (msg: { stage: string; detail?: string }) => void;
  signal?: AbortSignal;
};

/** Solve through the Web Worker. Rejects cleanly on unsupported puzzles or invalid states. */
export function solveInWorker(puzzleId: string, state: Uint8Array, opts: WorkerSolveOptions = {}): Promise<Solution> {
  return new Promise<Solution>((resolve, reject) => {
    if (typeof Worker === 'undefined') {
      // Non-browser environment (unit tests / SSR): fall back to the same core API directly.
      import('../core/solver/index')
        .then((m) => m.solvePuzzleById(puzzleId, state, opts.onProgress))
        .then(resolve, (e) => reject(e instanceof Error ? e : new Error(String(e))));
      return;
    }
    const id = ++seq;
    pending.set(id, { resolve, reject, onProgress: opts.onProgress });
    if (opts.signal) {
      if (opts.signal.aborted) {
        pending.delete(id);
        reject(new Error('Solve cancelled'));
        return;
      }
      opts.signal.addEventListener(
        'abort',
        () => {
          if (pending.has(id)) {
            pending.delete(id);
            reject(new Error('Solve cancelled'));
          }
        },
        { once: true },
      );
    }
    try {
      ensureWorker().postMessage({ id, type: 'solve', puzzleId, state: new Uint8Array(state) });
    } catch (e) {
      pending.delete(id);
      reject(e instanceof Error ? e : new Error(String(e)));
    }
  });
}

/**
 * Hint the solver worker to warm up the vendored Kilominx solver tables while the
 * user is still scrambling or inspecting the puzzle. Fire-and-forget; safe to call often.
 */
export function warmSolverWorker(puzzleId: string): void {
  if (typeof Worker === 'undefined') return;
  if (puzzleId !== 'kilominx' && puzzleId !== 'kilominx-nc') return;
  try {
    ensureWorker().postMessage({ type: 'preload', puzzleId });
  } catch {
    /* worker unavailable: solveInWorker will surface the error later */
  }
}

/** Terminate the worker (e.g. to recover from a hung solve). */
export function resetSolverWorker(): void {
  if (worker) {
    worker.terminate();
    worker = null;
  }
  failAll('Solver worker was reset');
}
