import { useEffect, useMemo } from 'react';
import { useAppStore, UNPAINTED } from '../store/useAppStore';
import { expectedColorCounts } from '../core/state';
import { PuzzleViewer } from '../viewer/PuzzleViewer';
import { NetView } from './NetView';
import { DiagnosticsPanel } from './DiagnosticsPanel';
import { Icon } from './Icon';

/**
 * Manual editor: the 3D stage and the 2D unfolded net are two views of the same
 * authoritative sticker state in the store, so a sticker painted in either view
 * appears immediately in the other. Undo/redo snapshots, palette and remaining
 * sticker counters all operate on that single state.
 */
export function EditorTab() {
  const puzzle = useAppStore((s) => s.currentPuzzle());
  const state = useAppStore((s) => s.state);
  const paletteColor = useAppStore((s) => s.paletteColor);
  const setPaletteColor = useAppStore((s) => s.setPaletteColor);
  const paintSticker = useAppStore((s) => s.paintSticker);
  const cycleSticker = useAppStore((s) => s.cycleSticker);
  const undo = useAppStore((s) => s.undo);
  const redo = useAppStore((s) => s.redo);
  const undoStack = useAppStore((s) => s.undoStack);
  const redoStack = useAppStore((s) => s.redoStack);
  const clearBoard = useAppStore((s) => s.clearBoard);
  const resetBoard = useAppStore((s) => s.resetBoard);
  const runDiagnostics = useAppStore((s) => s.runDiagnostics);
  const highlight = useAppStore((s) => s.highlightStickers);
  const selectedSticker = useAppStore((s) => s.selectedSticker);
  const selectedIssueId = useAppStore((s) => s.selectedIssueId);
  const diagnostic = useAppStore((s) => s.diagnostic);
  const notify = useAppStore((s) => s.notify);
  const setActiveTab = useAppStore((s) => s.setActiveTab);

  const expected = useMemo(() => expectedColorCounts(puzzle), [puzzle]);
  const actual = useMemo(() => {
    const counts = new Array<number>(puzzle.colors.length).fill(0);
    let unpainted = 0;
    for (let i = 0; i < state.length; i++) {
      const c = state[i];
      if (c === UNPAINTED || c >= puzzle.colors.length) unpainted++;
      else counts[c]++;
    }
    return { counts, unpainted };
  }, [puzzle, state]);

  // Make sure the selected palette colour exists on this puzzle.
  useEffect(() => {
    if (paletteColor >= puzzle.colors.length) setPaletteColor(0);
  }, [puzzle, paletteColor, setPaletteColor]);

  // Number keys pick palette colours while the editor is open.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const n = Number(e.key);
      if (Number.isInteger(n) && n >= 1 && n <= puzzle.colors.length) {
        setPaletteColor(n - 1);
      } else if (e.key === 'Backspace' || e.key === 'Delete') {
        if (selectedSticker !== null) {
          paintSticker(selectedSticker, UNPAINTED);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [puzzle, paletteColor, selectedSticker, paintSticker, setPaletteColor]);

  const paint = (sticker: number) => {
    paintSticker(sticker, paletteColor);
  };

  const onValidate = () => {
    const report = runDiagnostics();
    if (report.ok) notify(report.issues.length ? `Legal state — ${report.issues.length} note(s) to review.` : 'Legal, reachable state. Ready to solve!', 'success');
    else notify(`${report.issues.filter((i) => i.severity === 'error').length} diagnostic problem(s) found — highlighted in the viewer.`, 'error');
  };

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1.5fr)_minmax(340px,1fr)]">
      <div className="flex min-w-0 flex-col gap-4">
        <section className="panel relative overflow-hidden">
          <PuzzleViewer
            puzzle={puzzle}
            state={state}
            highlight={highlight}
            selected={selectedSticker}
            onStickerClick={(i) => {
              paint(i);
              useAppStore.getState().selectSticker(i);
            }}
            paintMode
            onStickerContext={(i) => cycleSticker(i)}
            className="stage-bg h-[min(50vh,460px)] min-h-[280px] w-full"
            overlay={
              <>
                <div className="absolute left-3 top-3 flex flex-wrap items-center gap-2 sm:left-4 sm:top-4">
                  <span className="rounded-xl border border-white/10 bg-slate-950/55 px-3 py-1.5 text-sm font-bold text-slate-100 backdrop-blur-md">
                    {puzzle.name}
                  </span>
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-cyan-300/30 bg-cyan-400/10 px-2.5 py-1 text-[11px] font-semibold text-cyan-100 backdrop-blur-md">
                    <span className="h-2.5 w-2.5 rounded-full ring-1 ring-white/40" style={{ background: puzzle.colors[paletteColor]?.hex }} />
                    Painting {puzzle.colors[paletteColor]?.name}
                  </span>
                </div>
                <span className="pointer-events-none absolute bottom-3 left-3 hidden rounded-lg border border-white/10 bg-slate-950/50 px-2.5 py-1.5 text-[11px] text-slate-300 backdrop-blur-md sm:inline-flex">
                  Click any sticker in 3D to paint · right-click cycles colours
                </span>
              </>
            }
          />
        </section>

        <section className="panel p-4 sm:p-5" data-testid="palette-panel">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-[15px] font-bold text-slate-100">
              <Icon name="palette" className="h-4 w-4 text-cyan-300" />
              Palette &amp; remaining stickers
            </h2>
            <span className={`chip !cursor-default ${actual.unpainted ? '!border-amber-300/35 !bg-amber-300/10 !text-amber-100' : '!border-emerald-300/30 !bg-emerald-300/10 !text-emerald-100'}`} data-testid="unpainted-count">
              {actual.unpainted ? `${actual.unpainted} unpainted` : 'All stickers painted'}
            </span>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
            {puzzle.colors.map((c, i) => {
              const used = actual.counts[i];
              const exp = expected[i];
              const remaining = exp - used;
              const active = paletteColor === i;
              return (
                <button
                  key={c.key}
                  className={`flex items-center gap-2.5 rounded-xl border px-2.5 py-2 text-left transition ${
                    active ? 'border-cyan-300/70 bg-cyan-400/10 ring-1 ring-cyan-300/30' : 'border-white/8 bg-slate-950/35 hover:border-white/20'
                  }`}
                  onClick={() => setPaletteColor(i)}
                  data-testid={`palette-${i}`}
                  aria-pressed={active}
                  title={`Press ${i + 1} to select ${c.name}`}
                >
                  <span className="h-8 w-8 shrink-0 rounded-lg shadow-inner ring-1 ring-white/25" style={{ background: c.hex }} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center justify-between gap-1 text-xs font-semibold text-slate-100">
                      <span className="truncate">{c.name}</span>
                      <span className="mono hidden text-[10px] text-slate-500 sm:inline">{i + 1}</span>
                    </span>
                    <span className="mt-0.5 flex items-center justify-between gap-1 text-[11px]">
                      <span className="text-slate-400">
                        {used}/{exp} placed
                      </span>
                      <span
                        className={`mono rounded px-1 font-bold ${
                          remaining < 0 ? 'bg-rose-500/20 text-rose-200' : remaining === 0 ? 'bg-emerald-500/15 text-emerald-200' : 'bg-slate-800 text-slate-300'
                        }`}
                      >
                        {remaining < 0 ? `${-remaining} extra` : `${remaining} left`}
                      </span>
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
          <p className="mt-3 text-[11px] leading-relaxed text-slate-500">
            Counters show how many stickers of each colour still need to be placed compared with a legal solved {puzzle.shortName}. Negative counts mean a
            colour was placed too many times.
          </p>
        </section>

        <section className="panel p-4 sm:p-5">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="mr-auto flex items-center gap-2 text-[15px] font-bold text-slate-100">
              <Icon name="edit" className="h-4 w-4 text-cyan-300" />
              2D net editor
            </h2>
            <button className="btn btn-sm" onClick={undo} disabled={!undoStack.length} data-testid="editor-undo">
              <Icon name="undo" />
              Undo
            </button>
            <button className="btn btn-sm" onClick={redo} disabled={!redoStack.length} data-testid="editor-redo">
              <Icon name="redo" />
              Redo
            </button>
            <button className="btn btn-sm btn-danger" onClick={clearBoard} data-testid="editor-clear">
              <Icon name="trash" />
              Clear
            </button>
            <button className="btn btn-sm" onClick={resetBoard} data-testid="editor-reset">
              <Icon name="reset" />
              Reset solved
            </button>
            <button className="btn btn-sm btn-primary" onClick={onValidate} data-testid="editor-validate">
              <Icon name="stethoscope" />
              Validate
            </button>
          </div>
          <div className="checker-bg mt-4 rounded-2xl border border-white/8 p-3 sm:p-5">
            <NetView
              puzzle={puzzle}
              state={state}
              highlight={highlight}
              selected={selectedSticker}
              onStickerClick={(i) => {
                paint(i);
                useAppStore.getState().selectSticker(i);
              }}
              tintFaces
              markSolved
              className="mx-auto max-w-[820px]"
            />
          </div>
          <p className="mt-3 text-[11px] leading-relaxed text-slate-500">
            Click any sticker above (or its 3D twin) to paint it with the selected colour. Stickers outlined in yellow differ from the solved colour scheme.
            {selectedSticker !== null && (
              <>
                {' '}
                Selected sticker #{selectedSticker} (face {puzzle.stickers[selectedSticker]?.face}). Press{' '}
                <button className="underline decoration-dotted hover:text-slate-300" onClick={() => cycleSticker(selectedSticker)}>
                  here
                </button>{' '}
                or right-click “cycle” to step its colour; Delete clears it to unpainted.
              </>
            )}
          </p>
        </section>
      </div>

      <div className="flex min-w-0 flex-col gap-4">
        <DiagnosticsPanel />
        <section className="panel p-4 sm:p-5">
          <h2 className="flex items-center gap-2 text-[15px] font-bold text-slate-100">
            <Icon name="lightbulb" className="h-4 w-4 text-amber-300" />
            Next steps
          </h2>
          {(diagnostic?.legal ?? false) ? (
            <div className="mt-3 space-y-2 text-xs leading-relaxed text-slate-400">
              <p>This painted state is legal. Send it to the solver and watch the 3D playback.</p>
              <button className="btn btn-primary btn-sm" onClick={() => setActiveTab('solve')} data-testid="editor-goto-solve">
                <Icon name="bolt" />
                Open in Solve tab
              </button>
            </div>
          ) : (
            <div className="mt-3 space-y-2 text-xs leading-relaxed text-slate-400">
              <p>
                Paint every sticker, keep the colour counts exact and avoid impossible pieces; then press <span className="font-semibold text-slate-200">Validate</span>.
                Diagnostics will explain any invariant you break and highlight the stickers involved.
              </p>
              <button className="btn btn-sm" onClick={undo} disabled={!undoStack.length}>
                <Icon name="undo" />
                Step back
              </button>
            </div>
          )}
          {selectedIssueId && (
            <p className="mt-3 text-[11px] text-slate-500">An issue is selected — its stickers stay highlighted in both editors until you clear it.</p>
          )}
        </section>
      </div>
    </div>
  );
}
