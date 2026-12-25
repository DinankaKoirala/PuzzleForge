import { useMemo, useState } from 'react';
import { useAppStore } from '../store/useAppStore';
import { getPuzzle } from '../core/puzzles/index';
import { countMismatchedStickers, isStrictlySolved } from '../core/state';
import { solverSupports } from '../core/solver/registry';
import type { SolverMethod } from '../core/puzzles/types';
import { PuzzleViewer } from '../viewer/PuzzleViewer';
import { PlaybackBar } from './PlaybackBar';
import { DiagnosticsPanel } from './DiagnosticsPanel';
import { Icon } from './Icon';

export const METHOD_LABEL: Record<SolverMethod, string> = {
  kociemba: 'Two-phase Kociemba',
  'void-kociemba': 'Void frame + slice parity + Kociemba',
  'ida-star-table': 'Exact distance table',
  'bidirectional-bfs': 'Meet-in-the-middle BFS',
  reduction: 'Reduction (corners → wings → centres)',
  'macro-piecewise': 'Dedicated corner/macro solver',
  'megaminx-sgs': 'Multi-phase SGS-style solver',
};

/** Shared 3D stage for the Solve tab, wired to the store's playback animation. */
export function SolveStage() {
  const puzzle = useAppStore((s) => s.currentPuzzle());
  const state = useAppStore((s) => s.state);
  const anim = useAppStore((s) => s.anim);
  const finishAnim = useAppStore((s) => s.finishAnim);
  const highlight = useAppStore((s) => s.highlightStickers);
  const selected = useAppStore((s) => s.selectedSticker);
  const selectSticker = useAppStore((s) => s.selectSticker);
  const isPlaying = useAppStore((s) => s.isPlaying);
  const solveStatus = useAppStore((s) => s.solveStatus);
  const solveProgress = useAppStore((s) => s.solveProgress);

  const solved = isStrictlySolved(puzzle, state);
  const off = solved ? 0 : countMismatchedStickers(puzzle, state);
  const selectedInfo = useMemo(() => {
    if (selected === null) return null;
    const st = puzzle.stickers[selected];
    if (!st) return null;
    const c = state[selected];
    const color = c !== undefined && c < puzzle.colors.length ? puzzle.colors[c].name : 'Unpainted';
    return { face: st.face, color };
  }, [selected, puzzle, state]);

  return (
    <section className="panel relative overflow-hidden">
      <PuzzleViewer
        puzzle={puzzle}
        state={state}
        anim={anim}
        onFinishAnim={finishAnim}
        highlight={highlight}
        selected={selected}
        onStickerClick={(i) => selectSticker(selected === i ? null : i)}
        className="stage-bg h-[min(58vh,540px)] min-h-[300px] w-full"
        overlay={
          <>
            <div className="absolute left-3 top-3 flex flex-wrap items-center gap-2 sm:left-4 sm:top-4">
              <span className="rounded-xl border border-white/10 bg-slate-950/55 px-3 py-1.5 text-sm font-bold text-slate-100 backdrop-blur-md">
                {puzzle.name}
              </span>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold backdrop-blur-md ${
                  solved ? 'border-emerald-400/35 bg-emerald-400/15 text-emerald-200' : 'border-amber-300/30 bg-amber-300/10 text-amber-100'
                }`}
                data-testid="stage-status"
              >
                <span className={`h-1.5 w-1.5 rounded-full ${solved ? 'bg-emerald-300' : 'bg-amber-300'}`} />
                {solved ? 'Strictly solved' : `Scrambled · ${off} sticker${off === 1 ? '' : 's'} off`}
              </span>
            </div>
            <div className="absolute bottom-3 left-3 right-3 flex items-end justify-between gap-2 sm:bottom-4 sm:left-4 sm:right-4">
              <span className="pointer-events-none hidden rounded-lg border border-white/10 bg-slate-950/50 px-2.5 py-1.5 text-[11px] text-slate-300 backdrop-blur-md sm:inline-flex sm:items-center sm:gap-1.5">
                <Icon name="layers" className="h-3.5 w-3.5 text-cyan-300" />
                Drag to orbit · scroll / pinch to zoom · click a sticker to inspect
              </span>
              {selectedInfo && (
                <span className="pointer-events-auto ml-auto inline-flex items-center gap-2 rounded-lg border border-cyan-300/25 bg-slate-950/70 px-2.5 py-1.5 text-[11px] font-medium text-cyan-100 backdrop-blur-md">
                  Sticker #{selected} · face {selectedInfo.face} · {selectedInfo.color}
                  <button className="text-cyan-300 hover:text-white" onClick={() => selectSticker(null)} aria-label="Clear sticker selection">
                    <Icon name="x" className="h-3 w-3" />
                  </button>
                </span>
              )}
            </div>
          </>
        }
      />
      {solveStatus === 'running' && (
        <div className="pointer-events-none absolute inset-x-0 top-0 flex justify-center pt-14">
          <span className="pointer-events-auto inline-flex items-center gap-2 rounded-full border border-cyan-300/30 bg-slate-950/80 px-3.5 py-1.5 text-xs font-semibold text-cyan-100 shadow-xl backdrop-blur-md">
            <span className="spin-slow inline-block h-3.5 w-3.5 rounded-full border-2 border-cyan-300/30 border-t-cyan-300" />
            {solveProgress?.detail ?? 'Solving…'}
          </span>
        </div>
      )}
      {isPlaying && (
        <div className="pointer-events-none absolute inset-0 rounded-[20px] ring-1 ring-inset ring-cyan-300/25" />
      )}
    </section>
  );
}

function RecentSolves() {
  const history = useAppStore((s) => s.history);
  const clearHistory = useAppStore((s) => s.clearHistory);
  const [showAll, setShowAll] = useState(false);
  if (!history.length) return null;
  const shown = showAll ? history : history.slice(0, 4);
  const fmtAgo = (ts: number) => {
    const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
    if (s < 60) return 'just now';
    if (s < 3600) return `${Math.round(s / 60)}m ago`;
    if (s < 86400) return `${Math.round(s / 3600)}h ago`;
    return `${Math.round(s / 86400)}d ago`;
  };
  return (
    <section className="panel p-4 sm:p-5" data-testid="recent-solves">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-[13px] font-bold text-slate-200">
          Recent solves <span className="font-medium text-slate-500">· saved on this device (IndexedDB)</span>
        </h2>
        <div className="flex gap-1.5">
          {history.length > 4 && (
            <button className="btn btn-sm btn-ghost" onClick={() => setShowAll((v) => !v)}>
              {showAll ? 'Show less' : `All ${history.length}`}
            </button>
          )}
          <button className="btn btn-sm btn-ghost" onClick={() => void clearHistory()} title="Clear solve history from this device">
            <Icon name="trash" />
            Clear
          </button>
        </div>
      </div>
      <div className="mt-2.5 space-y-1.5">
        {shown.map((h, i) => (
          <div key={h.id ?? i} className="flex items-center gap-2 rounded-lg bg-slate-950/40 px-2.5 py-1.5 text-[11px] ring-1 ring-white/5">
            <span className="shrink-0 rounded-md bg-slate-800 px-1.5 py-0.5 font-bold text-slate-200">{getPuzzle(h.puzzleId).shortName}</span>
            <span className="mono font-semibold text-cyan-200">{h.moveCount} moves</span>
            <span className="mono text-slate-400">{h.ms < 10 ? h.ms.toFixed(1) : Math.round(h.ms)} ms</span>
            <span className="hidden truncate text-slate-500 sm:inline">{METHOD_LABEL[h.method as SolverMethod] ?? h.method}</span>
            <span className="ml-auto shrink-0 text-slate-500">{fmtAgo(h.createdAt)}</span>
          </div>
        ))}
      </div>
    </section>
  );
}

export function SolvePanel() {
  const puzzle = useAppStore((s) => s.currentPuzzle());
  const state = useAppStore((s) => s.state);
  const solution = useAppStore((s) => s.solution);
  const solveStatus = useAppStore((s) => s.solveStatus);
  const solveError = useAppStore((s) => s.solveError);
  const solveProgress = useAppStore((s) => s.solveProgress);
  const lastScramble = useAppStore((s) => s.lastScramble);
  const scrub = useAppStore((s) => s.scramble);
  const solve = useAppStore((s) => s.solve);
  const resetBoard = useAppStore((s) => s.resetBoard);
  const undo = useAppStore((s) => s.undo);
  const redo = useAppStore((s) => s.redo);
  const undoStack = useAppStore((s) => s.undoStack);
  const redoStack = useAppStore((s) => s.redoStack);
  const supported = solverSupports(puzzle.id);

  const running = solveStatus === 'running';
  const solved = isStrictlySolved(puzzle, state);

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1.55fr)_minmax(330px,1fr)]">
      <div className="flex min-w-0 flex-col gap-4">
        <SolveStage />
        <PlaybackBar />
      </div>

      <div className="flex min-w-0 flex-col gap-4">
        <section className="panel p-4 sm:p-5" data-testid="solve-card">
          <div className="flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-[15px] font-bold text-slate-100">
              <span className="grid h-8 w-8 place-items-center rounded-xl bg-cyan-400/15 text-cyan-300 ring-1 ring-cyan-300/25">
                <Icon name="bolt" className="h-4 w-4" />
              </span>
              Solve
            </h2>
            <span
              className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                solved ? 'bg-emerald-400/15 text-emerald-200' : 'bg-amber-300/10 text-amber-200'
              }`}
            >
              {solved ? 'Solved' : 'Ready to solve'}
            </span>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-2">
            <button className="btn" onClick={() => scrub()} disabled={running} data-testid="scramble-btn" title="Generate a random scramble">
              <Icon name="shuffle" />
              Scramble
            </button>
            <button className="btn btn-ghost" onClick={resetBoard} disabled={running} data-testid="reset-btn" title="Reset to the solved state">
              <Icon name="reset" />
              Reset
            </button>
            <button
              className="btn btn-primary col-span-2 !py-3 text-[15px]"
              onClick={() => void solve()}
              disabled={running}
              data-testid="solve-btn"
              title={supported ? 'Solve the current state in a Web Worker and verify the result' : 'No verified solver for this puzzle'}
            >
              {running ? (
                <>
                  <span className="spin-slow inline-block h-4 w-4 rounded-full border-2 border-slate-900/30 border-t-slate-900" />
                  Solving…
                </>
              ) : (
                <>
                  <Icon name="sparkles" className="h-[18px] w-[18px]" />
                  Solve puzzle
                </>
              )}
            </button>
          </div>

          <div className="mt-3 flex items-center justify-between gap-2">
            <div className="flex gap-1.5">
              <button className="btn btn-sm btn-ghost" onClick={undo} disabled={!undoStack.length || running} title="Undo last change">
                <Icon name="undo" />
                Undo
              </button>
              <button className="btn btn-sm btn-ghost" onClick={redo} disabled={!redoStack.length || running} title="Redo">
                <Icon name="redo" />
                Redo
              </button>
            </div>
            {lastScramble && lastScramble.length > 0 && (
              <span className="rounded-full bg-slate-800/70 px-2.5 py-1 text-[11px] font-medium text-slate-400">Scramble · {lastScramble.length} moves</span>
            )}
          </div>

          {lastScramble && lastScramble.length > 0 && (
            <div className="mono mt-3 max-h-16 overflow-y-auto rounded-lg border border-white/5 bg-slate-950/50 px-3 py-2 text-[11px] leading-relaxed text-slate-400 scroll-thin" data-testid="scramble-alg">
              {lastScramble.join(' ')}
            </div>
          )}

          {!supported && (
            <div className="mt-3 rounded-xl border border-amber-400/30 bg-amber-400/10 p-3 text-xs leading-relaxed text-amber-100">
              No verified solver is registered for {puzzle.name}. {puzzle.id === 'tower' ? '' : ''}You can still paint, diagnose what is checkable, and play back algorithms.
            </div>
          )}

          {running && (
            <div className="mt-3 rounded-xl border border-cyan-300/25 bg-cyan-400/10 p-3 text-xs leading-relaxed text-cyan-100" data-testid="solve-progress">
              <div className="flex items-center gap-2 font-semibold">
                <span className="spin-slow inline-block h-3.5 w-3.5 rounded-full border-2 border-cyan-300/30 border-t-cyan-300" />
                {solveProgress?.stage === 'table' ? 'Building distance table' : 'Searching for a solution'} — running in a Web Worker
              </div>
              <div className="mt-1 text-[11px] text-cyan-200/80">{solveProgress?.detail ?? 'Starting…'}</div>
            </div>
          )}

          {solveStatus === 'error' && solveError && (
            <div className="mt-3 rounded-xl border border-rose-400/35 bg-rose-500/10 p-3 text-xs leading-relaxed text-rose-100" data-testid="solve-error" role="alert">
              <div className="flex items-start gap-2">
                <Icon name="alert" className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <div className="font-semibold">Solve failed</div>
                  <div className="mt-0.5 opacity-90">{solveError}</div>
                </div>
              </div>
            </div>
          )}

          {solveStatus === 'done' && solution && (
            <div className="mt-3 space-y-3 fade-up" data-testid="solution-summary">
              <div className="grid grid-cols-3 gap-2">
                <div className="rounded-xl bg-slate-950/45 p-2.5 text-center ring-1 ring-white/5">
                  <div className="mono text-lg font-bold text-cyan-200" data-testid="solution-length">
                    {solution.moves.length}
                  </div>
                  <div className="text-[10px] uppercase tracking-wider text-slate-500">Moves</div>
                </div>
                <div className="rounded-xl bg-slate-950/45 p-2.5 text-center ring-1 ring-white/5">
                  <div className="mono text-lg font-bold text-emerald-200">{solution.ms < 10 ? solution.ms.toFixed(1) : Math.round(solution.ms)}</div>
                  <div className="text-[10px] uppercase tracking-wider text-slate-500">ms</div>
                </div>
                <div className="rounded-xl bg-slate-950/45 p-2.5 text-center ring-1 ring-white/5">
                  <div className="text-lg font-bold text-violet-200">{solution.optimal ? 'Yes' : '—'}</div>
                  <div className="text-[10px] uppercase tracking-wider text-slate-500">Optimal</div>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="rounded-lg bg-violet-400/15 px-2.5 py-1 font-semibold text-violet-200 ring-1 ring-violet-300/20">{METHOD_LABEL[solution.method]}</span>
                <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-400/10 px-2.5 py-1 font-semibold text-emerald-200 ring-1 ring-emerald-300/20">
                  <Icon name="check" className="h-3.5 w-3.5" />
                  Verified on original state
                </span>
              </div>
              {solution.notes && <p className="text-xs leading-relaxed text-slate-400">{solution.notes}</p>}
              {solution.phases && solution.phases.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Phases</div>
                  {solution.phases.map((ph, i) => (
                    <div key={i} className="flex items-center gap-2 rounded-lg bg-slate-950/40 px-2.5 py-1.5 text-[11px] ring-1 ring-white/5">
                      <span className="grid h-5 w-5 shrink-0 place-items-center rounded-md bg-slate-800 text-[10px] font-bold text-slate-300">{i + 1}</span>
                      <span className="min-w-0 flex-1 truncate text-slate-300" title={ph.name}>
                        {ph.name}
                      </span>
                      <span className="mono shrink-0 font-semibold text-cyan-200">{ph.moves.length}</span>
                    </div>
                  ))}
                </div>
              )}
              {solution.moves.length > 0 && (
                <div className="mono max-h-28 overflow-y-auto rounded-lg border border-white/5 bg-slate-950/50 px-3 py-2 text-[11px] leading-relaxed text-slate-300 scroll-thin" data-testid="solution-alg">
                  {solution.moves.join(' ')}
                </div>
              )}
            </div>
          )}
        </section>

        <details className="group">
          <summary className="panel-soft flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-semibold text-slate-100 transition-colors hover:text-cyan-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300">
            <span>More tools <span className="ml-2 text-xs font-normal text-slate-400">Diagnostics &amp; history</span></span>
            <span aria-hidden="true" className="text-lg text-cyan-300 transition-transform group-open:rotate-180">⌄</span>
          </summary>
          <div className="mt-3 flex flex-col gap-4">
            <DiagnosticsPanel />
            <RecentSolves />
            <div className="panel-soft px-4 py-3 text-xs leading-relaxed text-slate-400">
              <span className="font-semibold text-slate-200">{puzzle.name}.</span> {puzzle.description}
            </div>
          </div>
        </details>
      </div>
    </div>
  );
}
