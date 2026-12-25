import { useEffect, useRef } from 'react';
import { useAppStore } from '../store/useAppStore';

function Icon({ name, className = 'h-4 w-4' }: { name: string; className?: string }) {
  const common = {
    className,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 2.1,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
  };
  switch (name) {
    case 'play':
      return (
        <svg {...common} fill="currentColor" stroke="none">
          <path d="M7 4.5v15l12-7.5-12-7.5Z" />
        </svg>
      );
    case 'pause':
      return (
        <svg {...common} fill="currentColor" stroke="none">
          <rect x="6" y="5" width="4" height="14" rx="1" />
          <rect x="14" y="5" width="4" height="14" rx="1" />
        </svg>
      );
    case 'stop':
      return (
        <svg {...common} fill="currentColor" stroke="none">
          <rect x="6" y="6" width="12" height="12" rx="2" />
        </svg>
      );
    case 'back':
      return (
        <svg {...common}>
          <path d="M15 6l-6 6 6 6" />
        </svg>
      );
    case 'fwd':
      return (
        <svg {...common}>
          <path d="M9 6l6 6-6 6" />
        </svg>
      );
    case 'reset':
      return (
        <svg {...common}>
          <path d="M4 5v5h5" />
          <path d="M4.6 10A8 8 0 1 1 5 15.5" />
        </svg>
      );
    default:
      return null;
  }
}

/**
 * Playback transport for the active sequence (solver solution, pattern or custom).
 * Every button maps directly to store actions; animation state is committed move
 * by move so the sticker state always matches the mathematical state.
 */
export function PlaybackBar({ compact = false }: { compact?: boolean }) {
  const sequence = useAppStore((s) => s.sequence);
  const cursor = useAppStore((s) => s.cursor);
  const isPlaying = useAppStore((s) => s.isPlaying);
  const speed = useAppStore((s) => s.speed);
  const anim = useAppStore((s) => s.anim);
  const play = useAppStore((s) => s.play);
  const pause = useAppStore((s) => s.pause);
  const stop = useAppStore((s) => s.stop);
  const resetPlayback = useAppStore((s) => s.resetPlayback);
  const beginStep = useAppStore((s) => s.beginStep);
  const seek = useAppStore((s) => s.seek);
  const setSpeed = useAppStore((s) => s.setSpeed);
  const activeMove = useAppStore((s) => s.activeMoveName());
  const pillsRef = useRef<HTMLDivElement>(null);

  const moves = sequence?.moves ?? [];
  const len = moves.length;
  const pct = len ? Math.round((cursor / len) * 100) : 0;

  // Keep the current move pill in view while playing.
  useEffect(() => {
    const el = pillsRef.current?.querySelector<HTMLElement>('[data-active="true"]');
    if (el && pillsRef.current) {
      const parent = pillsRef.current;
      const left = el.offsetLeft - parent.clientWidth / 2 + el.clientWidth / 2;
      parent.scrollTo({ left: Math.max(0, left), behavior: 'smooth' });
    }
  }, [cursor, activeMove]);

  if (!sequence) {
    return (
      <div className="panel-soft flex items-center gap-2 px-4 py-3 text-sm text-slate-400">
        <span className="inline-block h-2 w-2 rounded-full bg-slate-600" />
        No sequence loaded. Solve the cube, load a pattern, or run moves from the editor to enable 3D playback.
      </div>
    );
  }

  const busy = !!anim;
  const nextMove = activeMove ?? (cursor < len ? moves[cursor] : null);

  return (
    <div className="panel-soft flex flex-col gap-3 p-3 sm:p-4" data-testid="playback-bar">
      <div className="flex flex-wrap items-center gap-2">
        <button className="btn btn-sm" onClick={resetPlayback} disabled={cursor === 0 && !busy} title="Back to the start of the sequence" data-testid="pb-reset">
          <Icon name="reset" />
          <span className="hidden sm:inline">Reset</span>
        </button>
        <button
          className="btn btn-sm"
          onClick={() => beginStep(-1, false)}
          disabled={cursor <= 0 || (busy && !isPlaying)}
          title="Previous move (←)"
          data-testid="pb-back"
        >
          <Icon name="back" />
        </button>
        <button
          className="btn btn-primary btn-sm min-w-[104px]"
          onClick={() => (isPlaying ? pause() : play())}
          disabled={len === 0}
          title={isPlaying ? 'Pause (Space)' : 'Play (Space)'}
          data-testid="pb-play"
        >
          <Icon name={isPlaying ? 'pause' : 'play'} />
          {isPlaying ? 'Pause' : cursor >= len ? 'Replay' : 'Play'}
        </button>
        <button className="btn btn-sm" onClick={stop} disabled={!isPlaying && !busy} title="Stop playback" data-testid="pb-stop">
          <Icon name="stop" />
          <span className="hidden sm:inline">Stop</span>
        </button>
        <button
          className="btn btn-sm"
          onClick={() => beginStep(1, false)}
          disabled={cursor >= len || (busy && !isPlaying)}
          title="Next move (→)"
          data-testid="pb-forward"
        >
          <Icon name="fwd" />
        </button>

        <div className="ml-auto flex items-center gap-3">
          <span className="mono text-xs text-slate-400" data-testid="pb-progress-text">
            {cursor} / {len}
          </span>
          <label className="flex items-center gap-2 text-xs text-slate-400">
            <span className="hidden md:inline">Speed</span>
            <input
              type="range"
              className="range w-24 sm:w-32"
              min={0.25}
              max={3}
              step={0.25}
              value={speed}
              onChange={(e) => setSpeed(Number(e.target.value))}
              aria-label="Playback speed"
              data-testid="pb-speed"
            />
            <span className="mono w-10 text-right text-slate-200">{speed.toFixed(2)}×</span>
          </label>
        </div>
      </div>

      <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-slate-700/50">
        <div
          className="h-full rounded-full bg-gradient-to-r from-cyan-300 to-indigo-400 transition-[width] duration-200"
          style={{ width: `${pct}%` }}
        />
      </div>

      <div className="flex items-center gap-2 text-xs text-slate-400">
        <span className="chip !cursor-default !py-0.5">{sequence.kind === 'solution' ? 'Solution' : sequence.kind === 'pattern' ? 'Pattern' : 'Moves'}</span>
        <span className="truncate font-medium text-slate-300">{sequence.label}</span>
        {nextMove ? (
          <span className="ml-auto shrink-0">
            {busy ? 'Moving' : cursor >= len ? 'Next' : 'Next move'}:{' '}
            <span className="mono rounded-md bg-cyan-400/15 px-1.5 py-0.5 font-bold text-cyan-200" data-testid="pb-current-move">
              {nextMove}
            </span>
          </span>
        ) : (
          <span className="ml-auto shrink-0 text-emerald-300" data-testid="pb-done">
            Sequence complete
          </span>
        )}
      </div>

      {!compact && len > 0 && (
        <div ref={pillsRef} className="scroll-thin flex max-h-24 flex-wrap gap-1.5 overflow-y-auto pr-1" data-testid="pb-pills">
          {moves.map((m, i) => {
            const done = i < cursor;
            const active = (busy || i === cursor) && i === cursor && !!anim;
            const isNext = !anim && i === cursor;
            return (
              <button
                key={i}
                className={`pill-move ${done ? 'pill-done' : ''} ${active || (isNext && isPlaying) ? 'pill-active' : ''} ${isNext && !active ? 'ring-1 ring-cyan-400/50' : ''}`}
                data-active={active || isNext ? 'true' : undefined}
                onClick={() => {
                  stop();
                  seek(i);
                }}
                title={`Jump to before move ${i + 1} (${m})`}
              >
                <span className="mr-1 opacity-50">{i + 1}</span>
                {m}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
