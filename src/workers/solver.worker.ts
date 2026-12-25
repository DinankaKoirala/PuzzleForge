/// <reference lib="webworker" />
import { solvePuzzleById } from '../core/solver/index';
import { preloadMinx } from '../core/solver/minx';

type SolveRequest =
  | { id: number; type: 'solve'; puzzleId: string; state: Uint8Array }
  | { id?: number; type: 'preload'; puzzleId: string };

// Warm the vendored minx runtimes when the user selects a Kilominx puzzle, so the
// first Solve press does not pay the whole table-build cost. Fire-and-forget.
const warm = new Map<string, Promise<void>>();
function warmFor(puzzleId: string) {
  let kind: 'megaminx' | 'kilominx' | 'all' | null = null;
  if (puzzleId === 'kilominx' || puzzleId === 'kilominx-nc') kind = 'kilominx';
  else if (puzzleId === 'megaminx') kind = 'megaminx';
  if (!kind) return;
  const key = kind;
  let p = warm.get(key);
  if (!p) {
    p = preloadMinx(kind).catch(() => undefined);
    warm.set(key, p);
  }
}

self.onmessage = async (e: MessageEvent<SolveRequest>) => {
  const msg = e.data;
  if (!msg) return;
  if (msg.type === 'preload') {
    warmFor(msg.puzzleId);
    return;
  }
  if (msg.type !== 'solve') return;
  try {
    if (msg.puzzleId === 'kilominx' || msg.puzzleId === 'kilominx-nc' || msg.puzzleId === 'megaminx') {
      warmFor(msg.puzzleId);
      const p = warm.get(msg.puzzleId === 'megaminx' ? 'megaminx' : 'kilominx');
      if (p) await p;
    }
    const solution = await solvePuzzleById(msg.puzzleId, new Uint8Array(msg.state), (p) => {
      (self as unknown as DedicatedWorkerGlobalScope).postMessage({ id: msg.id, type: 'progress', ...p });
    });
    (self as unknown as DedicatedWorkerGlobalScope).postMessage({ id: msg.id, type: 'result', solution });
  } catch (err) {
    (self as unknown as DedicatedWorkerGlobalScope).postMessage({
      id: msg.id,
      type: 'error',
      message: err instanceof Error ? err.message : String(err),
    });
  }
};
