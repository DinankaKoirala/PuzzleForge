import { useEffect, useRef, useState } from 'react';
import { PUZZLE_CATALOG, puzzleCatalogEntry, type PuzzleGroup } from '../core/puzzles/index';
import { useAppStore } from '../store/useAppStore';
import { Icon } from './Icon';

const GROUP_ORDER: PuzzleGroup[] = ['Cubes', 'Cuboids', 'Tetrahedra', 'Dodecahedra', 'Other'];

const GROUP_BLURB: Record<PuzzleGroup, string> = {
  Cubes: '2×2 to 6×6 and the Void Cube',
  Cuboids: 'Non-cubic boxes',
  Tetrahedra: 'Pyraminx',
  Dodecahedra: 'Megaminx & Kilominx family',
  Other: 'Corner-turning and edge-turning cubes',
};

export function PuzzlePicker() {
  const puzzleId = useAppStore((s) => s.puzzleId);
  const setPuzzle = useAppStore((s) => s.setPuzzle);
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const current = puzzleCatalogEntry(puzzleId);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className="relative" ref={wrapRef}>
      <button
        className="flex w-full items-center gap-2.5 rounded-2xl border border-white/10 bg-slate-950/45 px-3 py-2 text-left transition hover:border-cyan-300/40 hover:bg-slate-900/60 sm:min-w-[250px]"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="listbox"
        aria-expanded={open}
        data-testid="puzzle-picker"
      >
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-cyan-400/25 to-indigo-400/20 text-cyan-200 ring-1 ring-cyan-300/25">
          <Icon name="cube" className="h-[18px] w-[18px]" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-500">Puzzle</span>
          <span className="block truncate text-sm font-bold text-slate-100" data-testid="current-puzzle-name">
            {current.name}
          </span>
        </span>
        <Icon name="chevron" className={`h-4 w-4 shrink-0 text-slate-400 transition-transform ${open ? 'rotate-90' : ''}`} />
      </button>

      {open && (
        <div
          className="panel absolute left-0 top-[calc(100%+8px)] z-50 max-h-[min(72vh,620px)] w-[min(92vw,390px)] overflow-y-auto p-2 scroll-thin fade-up sm:left-auto sm:right-0"
          role="listbox"
          aria-label="Choose a puzzle"
          data-testid="puzzle-menu"
        >
          {GROUP_ORDER.map((group) => {
            const items = PUZZLE_CATALOG.filter((p) => p.group === group);
            if (!items.length) return null;
            return (
              <div key={group} className="mb-1.5 last:mb-0">
                <div className="flex items-baseline justify-between gap-2 px-2 pb-1 pt-2">
                  <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-cyan-300/80">{group}</span>
                  <span className="truncate text-[10px] text-slate-500">{GROUP_BLURB[group]}</span>
                </div>
                <div className="grid grid-cols-1 gap-0.5">
                  {items.map((p) => {
                    const active = p.id === puzzleId;
                    return (
                      <button
                        key={p.id}
                        role="option"
                        aria-selected={active}
                        className={`flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition ${
                          active ? 'bg-cyan-400/15 ring-1 ring-cyan-300/30' : 'hover:bg-white/[0.06]'
                        }`}
                        onClick={() => {
                          setPuzzle(p.id);
                          setOpen(false);
                        }}
                        data-testid={`puzzle-option-${p.id}`}
                      >
                        <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-lg text-[10px] font-bold ${active ? 'bg-cyan-300 text-slate-950' : 'bg-slate-800 text-slate-300'}`}>
                          {active ? <Icon name="check" className="h-3.5 w-3.5" /> : p.shortName.slice(0, 2)}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center justify-between gap-2">
                            <span className="truncate text-[13px] font-semibold text-slate-100">{p.name}</span>
                            <span className="shrink-0 text-[10px] tracking-tight text-amber-300/90" title={`Difficulty ${p.difficulty}/5`}>
                              {'●'.repeat(p.difficulty)}
                              <span className="text-slate-600">{'●'.repeat(5 - p.difficulty)}</span>
                            </span>
                          </span>
                          <span className="mt-0.5 block truncate text-[11px] text-slate-400">{p.tagline}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
