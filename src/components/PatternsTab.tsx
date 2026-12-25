import { useMemo, useState } from 'react';
import { getAllPatterns, PATTERN_CATEGORIES, type PatternCategory, type PatternDef } from '../core/patterns';
import { getPuzzle } from '../core/puzzles/index';
import { useAppStore } from '../store/useAppStore';
import { PuzzleViewer } from '../viewer/PuzzleViewer';
import { NetView } from './NetView';
import { PlaybackBar } from './PlaybackBar';
import { Icon } from './Icon';

const CATEGORY_STYLE: Record<PatternCategory, string> = {
  Checkerboards: 'bg-cyan-400/15 text-cyan-200 ring-cyan-300/25',
  'Cubes in Cube': 'bg-violet-400/15 text-violet-200 ring-violet-300/25',
  Superflips: 'bg-amber-400/15 text-amber-200 ring-amber-300/25',
  Crosses: 'bg-rose-400/15 text-rose-200 ring-rose-300/25',
  Dots: 'bg-sky-400/15 text-sky-200 ring-sky-300/25',
  Rings: 'bg-fuchsia-400/15 text-fuchsia-200 ring-fuchsia-300/25',
  Spirals: 'bg-indigo-400/15 text-indigo-200 ring-indigo-300/25',
  Zigzags: 'bg-orange-400/15 text-orange-200 ring-orange-300/25',
  Stripes: 'bg-lime-400/15 text-lime-200 ring-lime-300/25',
  Symmetrical: 'bg-teal-400/15 text-teal-200 ring-teal-300/25',
  NxN: 'bg-emerald-400/15 text-emerald-200 ring-emerald-300/25',
  Pyraminx: 'bg-yellow-400/15 text-yellow-200 ring-yellow-300/25',
  'Megaminx/Kilominx': 'bg-pink-400/15 text-pink-200 ring-pink-300/25',
};

function PatternThumb({ pattern }: { pattern: PatternDef }) {
  const puzzle = useMemo(() => getPuzzle(pattern.puzzleId), [pattern.puzzleId]);
  return (
    <div className="pointer-events-none grid aspect-[4/3] w-full place-items-center overflow-hidden rounded-xl border border-white/5 bg-slate-950/50 p-2">
      <NetView puzzle={puzzle} state={pattern.finalState} showFaceLabels={false} className="max-h-full" />
    </div>
  );
}

export function PatternsTab() {
  const puzzleId = useAppStore((s) => s.puzzleId);
  const currentPuzzle = useAppStore((s) => s.currentPuzzle());
  const favorites = useAppStore((s) => s.favorites);
  const toggleFavorite = useAppStore((s) => s.toggleFavorite);
  const loadedPatternId = useAppStore((s) => s.loadedPatternId);
  const loadPattern = useAppStore((s) => s.loadPattern);
  const setPuzzle = useAppStore((s) => s.setPuzzle);
  const notify = useAppStore((s) => s.notify);
  const state = useAppStore((s) => s.state);
  const anim = useAppStore((s) => s.anim);
  const finishAnim = useAppStore((s) => s.finishAnim);
  const highlight = useAppStore((s) => s.highlightStickers);
  const selectedSticker = useAppStore((s) => s.selectedSticker);
  const selectSticker = useAppStore((s) => s.selectSticker);

  const [scope, setScope] = useState<'current' | 'all'>('current');
  const [category, setCategory] = useState<'All' | PatternCategory>('All');
  const [query, setQuery] = useState('');
  const [favOnly, setFavOnly] = useState(false);

  const all = useMemo(() => getAllPatterns(), []);
  const inScope = useMemo(() => (scope === 'current' ? all.filter((p) => p.puzzleId === puzzleId) : all), [all, scope, puzzleId]);
  const categoriesInScope = useMemo(() => {
    const set = new Set(inScope.map((p) => p.category));
    return PATTERN_CATEGORIES.filter((c) => set.has(c));
  }, [inScope]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return inScope.filter((p) => {
      if (category !== 'All' && p.category !== category) return false;
      if (favOnly && !favorites.includes(p.id)) return false;
      if (q) {
        const hay = `${p.name} ${p.category} ${p.alg} ${p.puzzleName} ${p.puzzleId}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [inScope, category, favOnly, favorites, query]);

  const loaded = loadedPatternId ? all.find((p) => p.id === loadedPatternId) ?? null : null;
  const activePattern = loaded && loaded.puzzleId === puzzleId ? loaded : null;

  const select = (p: PatternDef) => {
    if (p.puzzleId !== puzzleId) {
      setPuzzle(p.puzzleId);
    }
    // loadPattern reads the freshly set puzzleId from the store, so call after setPuzzle.
    // zustand's set is synchronous, so this works immediately.
    loadPattern(p);
  };

  const random = () => {
    if (!filtered.length) return;
    const pick = filtered[Math.floor(Math.random() * filtered.length)];
    select(pick);
  };

  return (
    <div className="space-y-4">
      <section className="panel p-4 sm:p-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-bold text-slate-100">
              <span className="grid h-9 w-9 place-items-center rounded-xl bg-violet-400/15 text-violet-200 ring-1 ring-violet-300/25">
                <Icon name="patterns" className="h-[18px] w-[18px]" />
              </span>
              Pattern Library
              <span className="rounded-full bg-slate-800 px-2 py-0.5 text-xs font-semibold text-slate-300" data-testid="pattern-count">
                {all.length} verified
              </span>
            </h2>
            <p className="mt-1 max-w-2xl text-xs leading-relaxed text-slate-400">
              Every pattern stores its exact move sequence and the final sticker state computed by applying that sequence to the solved puzzle. Load one,
              then press Play to watch it being built move by move.
            </p>
          </div>
          <button className="btn btn-sm" onClick={random} disabled={!filtered.length} title="Load a random pattern from the filtered list">
            <Icon name="shuffle" />
            Surprise me
          </button>
        </div>

        <div className="mt-4 flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[200px] flex-1">
              <Icon name="search" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
              <input
                className="input !pl-9"
                placeholder="Search names, categories, algorithms…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                aria-label="Search patterns"
                data-testid="pattern-search"
              />
            </div>
            <div className="flex rounded-xl border border-white/10 bg-slate-950/40 p-1 text-xs font-semibold">
              <button
                className={`rounded-lg px-3 py-1.5 transition ${scope === 'current' ? 'bg-cyan-400/20 text-cyan-100' : 'text-slate-400 hover:text-slate-200'}`}
                onClick={() => {
                  setScope('current');
                  setCategory('All');
                }}
                data-testid="pattern-scope-current"
              >
                {currentPuzzle.shortName} only
              </button>
              <button
                className={`rounded-lg px-3 py-1.5 transition ${scope === 'all' ? 'bg-cyan-400/20 text-cyan-100' : 'text-slate-400 hover:text-slate-200'}`}
                onClick={() => setScope('all')}
                data-testid="pattern-scope-all"
              >
                All puzzles
              </button>
            </div>
            <button
              className={`chip ${favOnly ? 'chip-active' : ''}`}
              onClick={() => setFavOnly((v) => !v)}
              aria-pressed={favOnly}
              data-testid="pattern-fav-filter"
            >
              <Icon name="heart" className="h-3.5 w-3.5" />
              Favorites {favorites.length ? `(${favorites.length})` : ''}
            </button>
          </div>
          <div className="scroll-thin flex gap-1.5 overflow-x-auto pb-1">
            <button className={`chip shrink-0 ${category === 'All' ? 'chip-active' : ''}`} onClick={() => setCategory('All')}>
              All categories
            </button>
            {categoriesInScope.map((c) => (
              <button key={c} className={`chip shrink-0 ${category === c ? 'chip-active' : ''}`} onClick={() => setCategory(c)} data-testid={`cat-${c}`}>
                {c}
              </button>
            ))}
          </div>
        </div>
      </section>

      {activePattern && (
        <section className="panel overflow-hidden fade-up" data-testid="pattern-preview">
          <div className="grid gap-0 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
            <div className="relative">
              <PuzzleViewer
                puzzle={currentPuzzle}
                state={state}
                anim={anim}
                onFinishAnim={finishAnim}
                highlight={highlight}
                selected={selectedSticker}
                onStickerClick={(i) => selectSticker(selectedSticker === i ? null : i)}
                className="stage-bg h-[min(46vh,430px)] min-h-[280px] w-full"
                overlay={
                  <div className="absolute left-3 top-3 flex items-center gap-2">
                    <span className="rounded-xl border border-white/10 bg-slate-950/60 px-3 py-1.5 text-sm font-bold text-slate-100 backdrop-blur-md">
                      {activePattern.name}
                    </span>
                    <span className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ring-1 backdrop-blur-md ${CATEGORY_STYLE[activePattern.category]}`}>
                      {activePattern.category}
                    </span>
                  </div>
                }
              />
            </div>
            <div className="flex min-w-0 flex-col gap-3 p-4 sm:p-5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-lg font-bold text-slate-100">{activePattern.name}</h3>
                  <p className="mt-0.5 text-xs text-slate-400">
                    {currentPuzzle.name} · {activePattern.moveCount} moves
                  </p>
                </div>
                <button
                  className={`btn btn-icon btn-sm ${favorites.includes(activePattern.id) ? '!text-rose-300' : ''}`}
                  onClick={() => toggleFavorite(activePattern.id)}
                  title={favorites.includes(activePattern.id) ? 'Remove from favorites' : 'Add to favorites'}
                  aria-pressed={favorites.includes(activePattern.id)}
                  data-testid="pattern-preview-fav"
                >
                  <Icon name="heart" className={`h-4 w-4 ${favorites.includes(activePattern.id) ? 'fill-current' : ''}`} />
                </button>
              </div>
              <PlaybackBar compact />
              <div>
                <div className="mb-1 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <span>Verified move sequence</span>
                  <span className="inline-flex items-center gap-1 text-emerald-300">
                    <Icon name="check" className="h-3.5 w-3.5" />
                    final state stored &amp; re-verified
                  </span>
                </div>
                <div className="mono max-h-28 overflow-y-auto rounded-xl border border-white/5 bg-slate-950/55 px-3 py-2.5 text-xs leading-relaxed text-slate-200 scroll-thin" data-testid="pattern-alg">
                  {activePattern.alg}
                </div>
              </div>
              <p className="text-xs leading-relaxed text-slate-400">{activePattern.description}</p>
              <div className="mt-auto flex flex-wrap gap-2">
                <button className="btn btn-sm" onClick={() => select(activePattern)} title="Reset to solved state and replay animation from the start">
                  <Icon name="reset" />
                  Replay from solved
                </button>
                <span className="ml-auto self-center text-[11px] text-slate-500">Tip: press Space to play/pause</span>
              </div>
            </div>
          </div>
        </section>
      )}

      {filtered.length === 0 ? (
        <div className="panel grid place-items-center p-10 text-center text-sm text-slate-400" data-testid="pattern-empty">
          <Icon name="search" className="mb-2 h-7 w-7 text-slate-600" />
          No patterns match these filters.
          <button
            className="btn btn-sm mt-3"
            onClick={() => {
              setQuery('');
              setCategory('All');
              setFavOnly(false);
              setScope('current');
            }}
          >
            Clear filters
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5" data-testid="pattern-grid">
          {filtered.map((p) => {
            const isFav = favorites.includes(p.id);
            const isLoaded = activePattern?.id === p.id;
            return (
              <article
                key={p.id}
                className={`panel group cursor-pointer p-3 transition duration-200 hover:-translate-y-0.5 hover:border-cyan-300/35 ${
                  isLoaded ? '!border-cyan-300/60 ring-1 ring-cyan-300/30' : ''
                }`}
                onClick={() => select(p)}
                data-testid={`pattern-card-${p.id}`}
              >
                <div className="flex items-start gap-2">
                  <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 ${CATEGORY_STYLE[p.category]}`}>{p.category}</span>
                  <button
                    className={`ml-auto grid h-6 w-6 shrink-0 place-items-center rounded-lg transition hover:bg-white/10 ${isFav ? 'text-rose-300' : 'text-slate-500'}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleFavorite(p.id);
                    }}
                    title={isFav ? 'Remove from favorites' : 'Add to favorites'}
                    aria-label={isFav ? `Remove ${p.name} from favorites` : `Add ${p.name} to favorites`}
                    aria-pressed={isFav}
                  >
                    <Icon name="heart" className={`h-3.5 w-3.5 ${isFav ? 'fill-current' : ''}`} />
                  </button>
                </div>
                <div className="mt-2">
                  <PatternThumb pattern={p} />
                </div>
                <div className="mt-2.5">
                  <h3 className="truncate text-[13px] font-bold text-slate-100" title={p.name}>
                    {p.name}
                  </h3>
                  <p className="mt-0.5 flex items-center gap-1.5 text-[11px] text-slate-400">
                    <span className="rounded-md bg-slate-800 px-1.5 py-0.5 font-semibold text-slate-300">{p.puzzleName}</span>
                    <span>{p.moveCount} moves</span>
                    <span className="ml-auto inline-flex items-center gap-0.5 text-emerald-300/90">
                      <Icon name="check" className="h-3 w-3" />
                      verified
                    </span>
                  </p>
                  <p className="mono mt-1.5 truncate text-[10.5px] text-slate-500" title={p.alg}>
                    {p.alg}
                  </p>
                </div>
                <button
                  className="btn btn-sm btn-primary mt-2.5 w-full"
                  onClick={(e) => {
                    e.stopPropagation();
                    select(p);
                    // loadPattern is synchronous, so the fresh sequence is ready immediately:
                    // rewind to the solved base and start the animation with no timer in between.
                    const st = useAppStore.getState();
                    if (st.sequence && st.sequence.moves.length > 0) {
                      st.seek(0);
                      st.play();
                    }
                    notify(`Playing “${p.name}” on ${getPuzzle(p.puzzleId).shortName}`, 'info');
                  }}
                  data-testid={`pattern-play-${p.id}`}
                >
                  <Icon name="play" className="h-3.5 w-3.5" />
                  Animate
                </button>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
