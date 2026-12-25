import { create } from 'zustand';
import type { PuzzleDef, Solution } from '../core/puzzles/types';
import { getPuzzle, hasPuzzle, puzzleCatalogEntry } from '../core/puzzles/index';
import { applyMove, applyMoves, invertMove, isStrictlySolved, solvedState, DEFAULT_SCRAMBLE_LENGTH } from '../core/state';
import { makeScramble } from '../core/scramble';
import { diagnose, type DiagnosticReport } from '../core/diagnostics';
import { solveInWorker, warmSolverWorker } from '../workers/solverClient';
import { addSolveRecord, getSolveHistory, hashState, saveSolutionCache, clearSolveHistory, type SolveRecord } from '../core/db';
import type { PatternDef } from '../core/patterns';

export const UNPAINTED = 255;

export type AnimState = {
  move: string;
  dir: 1 | -1;
  token: number;
  duration: number;
  /** True when the current step is part of continuous play (controls gap). */
  playing: boolean;
};

export type SequenceState = {
  label: string;
  kind: 'solution' | 'pattern' | 'custom';
  base: Uint8Array;
  moves: string[];
  solution?: Solution;
};

export type SolveStatus = 'idle' | 'running' | 'done' | 'error';

const FAV_KEY = 'puzzleforge:favorites';
const SPEED_KEY = 'puzzleforge:speed';

function loadFavorites(): string[] {
  try {
    const raw = localStorage.getItem(FAV_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}
function saveFavorites(ids: string[]) {
  try {
    localStorage.setItem(FAV_KEY, JSON.stringify(ids));
  } catch {
    /* ignore */
  }
}
function loadSpeed(): number {
  try {
    const v = Number(localStorage.getItem(SPEED_KEY));
    return Number.isFinite(v) && v >= 0.25 && v <= 3 ? v : 1;
  } catch {
    return 1;
  }
}

export function stepDurationFor(speed: number): number {
  return Math.round(Math.max(150, Math.min(2600, 620 / Math.max(0.25, Math.min(3, speed)))));
}

export type AppState = {
  puzzleId: string;
  state: Uint8Array;
  undoStack: Uint8Array[];
  redoStack: Uint8Array[];
  /** Solver-produced solution and playback state. */
  solution: Solution | null;
  sequence: SequenceState | null;
  cursor: number;
  isPlaying: boolean;
  speed: number;
  anim: AnimState | null;
  animSeq: number;
  /** Solve lifecycle. */
  solveStatus: SolveStatus;
  solveError: string | null;
  solveProgress: { stage: string; detail?: string } | null;
  lastScramble: string[] | null;
  /** Diagnostics & selection. */
  diagnostic: DiagnosticReport | null;
  selectedIssueId: string | null;
  highlightStickers: number[];
  selectedSticker: number | null;
  /** Editor. */
  paletteColor: number;
  paintMode: boolean;
  /** Patterns. */
  favorites: string[];
  loadedPatternId: string | null;
  /** History. */
  history: SolveRecord[];
  /** Navigation / UI. */
  activeTab: TabId;
  toast: { id: number; text: string; tone: 'info' | 'success' | 'error' } | null;
};

export type TabId = 'solve' | 'patterns' | 'editor' | 'scanner' | 'guide';

const initialPuzzleId = '3x3';

function initialPuzzleState(): { puzzleId: string; state: Uint8Array } {
  if (typeof location !== 'undefined') {
    const q = new URLSearchParams(location.search).get('puzzle');
    if (q && hasPuzzle(q)) {
      const p = getPuzzle(q);
      return { puzzleId: q, state: solvedState(p) };
    }
  }
  const p = getPuzzle(initialPuzzleId);
  return { puzzleId: initialPuzzleId, state: solvedState(p) };
}

const init = initialPuzzleState();

export type AppActions = {
  currentPuzzle: () => PuzzleDef;
  setPuzzle: (id: string) => void;
  setActiveTab: (tab: TabId) => void;
  notify: (text: string, tone?: 'info' | 'success' | 'error') => void;
  dismissToast: () => void;
  // Editing
  pushUndo: () => void;
  undo: () => void;
  redo: () => void;
  paintSticker: (sticker: number, color?: number) => void;
  cycleSticker: (sticker: number) => void;
  clearBoard: () => void;
  resetBoard: () => void;
  applyManualMove: (name: string) => void;
  setPaletteColor: (c: number) => void;
  setPaintMode: (b: boolean) => void;
  applyExternalState: (next: Uint8Array, label?: string) => void;
  // Scramble & solve
  scramble: (length?: number) => void;
  solve: () => Promise<void>;
  cancelSolveHint: () => void;
  runDiagnostics: () => DiagnosticReport;
  selectIssue: (id: string | null) => void;
  selectSticker: (i: number | null) => void;
  // Playback
  loadPattern: (pattern: PatternDef) => void;
  setSequence: (seq: SequenceState, opts?: { jumpToEnd?: boolean; autoPlay?: boolean }) => void;
  clearSequence: () => void;
  beginStep: (dir: 1 | -1, playing?: boolean) => void;
  finishAnim: (token: number) => void;
  play: () => void;
  pause: () => void;
  stop: () => void;
  resetPlayback: () => void;
  seek: (index: number) => void;
  setSpeed: (speed: number) => void;
  /** Derived helper. */
  activeMoveName: () => string | null;
  // Patterns / history
  toggleFavorite: (id: string) => void;
  loadHistory: () => Promise<void>;
  clearHistory: () => Promise<void>;
};

function clearPlaybackFields() {
  return {
    solution: null as Solution | null,
    sequence: null as SequenceState | null,
    cursor: 0,
    isPlaying: false,
    anim: null as AnimState | null,
    loadedPatternId: null as string | null,
  };
}

export const useAppStore = create<AppState & AppActions>((set, get) => ({
  puzzleId: init.puzzleId,
  state: init.state,
  undoStack: [],
  redoStack: [],
  solution: null,
  sequence: null,
  cursor: 0,
  isPlaying: false,
  speed: loadSpeed(),
  anim: null,
  animSeq: 0,
  solveStatus: 'idle',
  solveError: null,
  solveProgress: null,
  lastScramble: null,
  diagnostic: null,
  selectedIssueId: null,
  highlightStickers: [],
  selectedSticker: null,
  paletteColor: 0,
  paintMode: false,
  favorites: loadFavorites(),
  loadedPatternId: null,
  history: [],
  activeTab: 'solve',
  toast: null,

  currentPuzzle: () => getPuzzle(get().puzzleId),

  setPuzzle: (id) => {
    if (!hasPuzzle(id)) return;
    const puzzle = getPuzzle(id);
    set({
      puzzleId: id,
      state: solvedState(puzzle),
      undoStack: [],
      redoStack: [],
      ...clearPlaybackFields(),
      solveStatus: 'idle',
      solveError: null,
      solveProgress: null,
      lastScramble: null,
      diagnostic: null,
      selectedIssueId: null,
      highlightStickers: [],
      selectedSticker: null,
      paletteColor: 0,
      paintMode: false,
    });
    warmSolverWorker(id);
  },

  setActiveTab: (tab) => set({ activeTab: tab }),

  notify: (text, tone = 'info') => set({ toast: { id: Date.now() + Math.random(), text, tone } }),
  dismissToast: () => set({ toast: null }),

  pushUndo: () => {
    const { state, undoStack } = get();
    const next = [...undoStack, state.slice()];
    if (next.length > 80) next.shift();
    set({ undoStack: next, redoStack: [] });
  },

  undo: () => {
    const { undoStack, redoStack, state } = get();
    if (!undoStack.length) return;
    const prev = undoStack[undoStack.length - 1];
    set({
      state: prev,
      undoStack: undoStack.slice(0, -1),
      redoStack: [...redoStack, state.slice()],
      ...clearPlaybackFields(),
      diagnostic: null,
      selectedIssueId: null,
      highlightStickers: [],
      solveStatus: 'idle',
      solveError: null,
      solveProgress: null,
    });
  },

  redo: () => {
    const { undoStack, redoStack, state } = get();
    if (!redoStack.length) return;
    const next = redoStack[redoStack.length - 1];
    set({
      state: next,
      redoStack: redoStack.slice(0, -1),
      undoStack: [...undoStack, state.slice()],
      ...clearPlaybackFields(),
      diagnostic: null,
      selectedIssueId: null,
      highlightStickers: [],
      solveStatus: 'idle',
      solveError: null,
      solveProgress: null,
    });
  },

  paintSticker: (sticker, color) => {
    const { state, puzzleId, paletteColor } = get();
    const puzzle = getPuzzle(puzzleId);
    const c = color ?? paletteColor;
    if (sticker < 0 || sticker >= state.length || (c !== UNPAINTED && (c < 0 || c >= puzzle.colors.length))) return;
    if (state[sticker] === c) return;
    get().pushUndo();
    const next = state.slice();
    next[sticker] = c;
    set({
      state: next,
      ...clearPlaybackFields(),
      diagnostic: null,
      selectedIssueId: null,
      highlightStickers: [],
      solveStatus: 'idle',
      solveError: null,
      solveProgress: null,
    });
  },

  cycleSticker: (sticker) => {
    const { state, puzzleId } = get();
    const puzzle = getPuzzle(puzzleId);
    if (sticker < 0 || sticker >= state.length) return;
    const cur = state[sticker];
    const nextColor = cur >= puzzle.colors.length ? 0 : (cur + 1) % puzzle.colors.length;
    get().paintSticker(sticker, nextColor);
  },

  clearBoard: () => {
    const { state } = get();
    get().pushUndo();
    const next = new Uint8Array(state.length).fill(UNPAINTED);
    set({
      state: next,
      ...clearPlaybackFields(),
      diagnostic: null,
      selectedIssueId: null,
      highlightStickers: [],
      solveStatus: 'idle',
      solveError: null,
      solveProgress: null,
      selectedSticker: null,
    });
  },

  resetBoard: () => {
    const puzzle = getPuzzle(get().puzzleId);
    get().pushUndo();
    set({
      state: solvedState(puzzle),
      ...clearPlaybackFields(),
      diagnostic: null,
      selectedIssueId: null,
      highlightStickers: [],
      solveStatus: 'idle',
      solveError: null,
      solveProgress: null,
      selectedSticker: null,
      lastScramble: null,
    });
  },

  applyManualMove: (name) => {
    const { state, puzzleId, anim } = get();
    if (anim) return;
    const puzzle = getPuzzle(puzzleId);
    const mv = puzzle.moveByName[name];
    if (!mv) return;
    get().pushUndo();
    set({
      state: applyMove(state, mv),
      ...clearPlaybackFields(),
      diagnostic: null,
      selectedIssueId: null,
      highlightStickers: [],
      solveStatus: 'idle',
      solveError: null,
      solveProgress: null,
    });
  },

  setPaletteColor: (c) => set({ paletteColor: c }),
  setPaintMode: (b) => set({ paintMode: b }),

  applyExternalState: (next, label = 'Applied external state') => {
    const puzzle = getPuzzle(get().puzzleId);
    if (next.length !== puzzle.stickers.length) {
      get().notify(`State size mismatch for ${puzzle.name}`, 'error');
      return;
    }
    get().pushUndo();
    set({
      state: next.slice(),
      ...clearPlaybackFields(),
      diagnostic: null,
      selectedIssueId: null,
      highlightStickers: [],
      solveStatus: 'idle',
      solveError: null,
      solveProgress: null,
      lastScramble: null,
    });
    get().notify(label, 'success');
  },

  scramble: (length) => {
    const { puzzleId, state } = get();
    const puzzle = getPuzzle(puzzleId);
    const len = length ?? DEFAULT_SCRAMBLE_LENGTH[puzzleId] ?? 20;
    const moves = makeScramble(puzzle, len);
    get().pushUndo();
    const next = applyMoves(solvedState(puzzle), moves);
    set({
      state: next,
      ...clearPlaybackFields(),
      solveStatus: 'idle',
      solveError: null,
      solveProgress: null,
      lastScramble: moves.map((m) => m.name),
      diagnostic: null,
      selectedIssueId: null,
      highlightStickers: [],
      selectedSticker: null,
    });
    warmSolverWorker(puzzleId);
    void state;
  },

  solve: async () => {
    const { puzzleId, state, solveStatus } = get();
    if (solveStatus === 'running') return;
    const puzzle = getPuzzle(puzzleId);
    const report = diagnose(puzzle, state);
    set({ diagnostic: report, selectedIssueId: report.issues[0]?.id ?? null, highlightStickers: report.issues.flatMap((i) => i.stickers ?? []) });
    if (!report.legal) {
      set({ solveStatus: 'error', solveError: `Fix the ${report.issues.filter((i) => i.severity === 'error').length} diagnostic problem(s) first. See the report below.`, solveProgress: null });
      return;
    }
    if (isStrictlySolved(puzzle, state)) {
      set({ solveStatus: 'done', solveError: null, solveProgress: null, solution: { moves: [], method: 'ida-star-table', ms: 0, notes: 'Already solved.' }, sequence: null, cursor: 0, anim: null, isPlaying: false });
      get().notify('This state is already solved — scramble or paint something first.', 'info');
      return;
    }
    set({ solveStatus: 'running', solveError: null, solveProgress: { stage: 'start', detail: 'Sending state to solver worker…' }, selectedIssueId: null, highlightStickers: [], loadedPatternId: null });
    const t0 = performance.now();
    const cacheKey = hashState(puzzleId, state);
    try {
      const sol = await solveInWorker(puzzleId, state, {
        onProgress: (p) => set({ solveProgress: p }),
      });
      // Only commit if the puzzle/state is still the same request.
      const cur = get();
      if (cur.puzzleId !== puzzleId) return;
      const base = state.slice();
      const defs = sol.moves.map((nm) => puzzle.moveByName[nm]);
      const finalState = applyMoves(base, defs);
      const finalReport = diagnose(puzzle, finalState);
      set({
        solution: sol,
        sequence: { label: sol.moves.length ? 'Solver solution' : 'Already solved', kind: 'solution', base, moves: sol.moves, solution: sol },
        cursor: sol.moves.length,
        state: finalState,
        isPlaying: false,
        anim: null,
        solveStatus: 'done',
        solveError: null,
        solveProgress: null,
        diagnostic: finalReport,
        selectedIssueId: null,
        highlightStickers: [],
        loadedPatternId: null,
      });
      const rec: SolveRecord = {
        puzzleId,
        scramble: cur.lastScramble ?? [],
        solutionMoves: sol.moves,
        method: sol.method,
        ms: sol.ms,
        moveCount: sol.moves.length,
        createdAt: Date.now(),
      };
      void addSolveRecord(rec).then(() => get().loadHistory());
      void saveSolutionCache(cacheKey, puzzleId, sol);
      get().notify(`Solved ${puzzle.shortName} in ${sol.moves.length} moves (${Math.round(performance.now() - t0)} ms wall time). Press Play to watch it.`, 'success');
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (get().puzzleId === puzzleId) {
        set({ solveStatus: 'error', solveError: msg, solveProgress: null });
        get().notify('Solve failed: ' + msg, 'error');
      }
    }
  },

  cancelSolveHint: () => set({ solveProgress: null }),

  runDiagnostics: () => {
    const puzzle = getPuzzle(get().puzzleId);
    const report = diagnose(puzzle, get().state);
    const firstErr = report.issues.find((i) => i.severity === 'error') ?? report.issues[0];
    set({
      diagnostic: report,
      selectedIssueId: firstErr?.id ?? null,
      highlightStickers: firstErr?.stickers ?? [],
    });
    return report;
  },

  selectIssue: (id) => {
    const report = get().diagnostic;
    if (!id || !report) {
      set({ selectedIssueId: null, highlightStickers: [] });
      return;
    }
    const issue = report.issues.find((i) => i.id === id);
    set({ selectedIssueId: id, highlightStickers: issue?.stickers ?? [] });
  },

  selectSticker: (i) => set({ selectedSticker: i }),

  loadPattern: (pattern) => {
    const { puzzleId } = get();
    if (pattern.puzzleId !== puzzleId) return;
    const puzzle = getPuzzle(puzzleId);
    const base = solvedState(puzzle);
    const defs = pattern.moves.map((nm) => puzzle.moveByName[nm]).filter(Boolean);
    const finalState = applyMoves(base, defs);
    get().pushUndo();
    set({
      state: finalState,
      solution: null,
      sequence: { label: `Pattern: ${pattern.name}`, kind: 'pattern', base, moves: defs.map((d) => d.name) },
      cursor: defs.length,
      isPlaying: false,
      anim: null,
      solveStatus: 'idle',
      solveError: null,
      solveProgress: null,
      diagnostic: null,
      selectedIssueId: null,
      highlightStickers: [],
      loadedPatternId: pattern.id,
      lastScramble: null,
    });
    get().notify(`Loaded pattern “${pattern.name}” — ${defs.length} moves on ${puzzle.shortName}. Press Play to animate it.`, 'success');
  },

  setSequence: (seq, opts) => {
    const puzzle = getPuzzle(get().puzzleId);
    const defs = seq.moves.map((nm) => puzzle.moveByName[nm]).filter(Boolean);
    const finalState = applyMoves(seq.base, defs);
    const cursor = opts?.jumpToEnd === false ? 0 : defs.length;
    const stateAt = cursor === defs.length ? finalState : applyMoves(seq.base, defs.slice(0, cursor));
    set({
      sequence: seq,
      solution: seq.kind === 'solution' ? seq.solution ?? null : null,
      cursor,
      state: stateAt,
      isPlaying: false,
      anim: null,
      loadedPatternId: null,
      diagnostic: null,
      selectedIssueId: null,
      highlightStickers: [],
    });
  },

  clearSequence: () => set({ ...clearPlaybackFields() }),

  activeMoveName: () => {
    const { sequence, cursor, anim } = get();
    if (anim) return anim.move;
    if (!sequence) return null;
    return cursor < sequence.moves.length ? sequence.moves[cursor] : null;
  },

  beginStep: (dir, playing = false) => {
    const s = get();
    if (!s.sequence || s.anim) return;
    const puzzle = getPuzzle(s.puzzleId);
    const len = s.sequence.moves.length;
    let name: string | null = null;
    if (dir === 1) {
      if (s.cursor >= len) {
        if (playing) set({ isPlaying: false });
        return;
      }
      name = s.sequence.moves[s.cursor];
    } else {
      if (s.cursor <= 0) return;
      const prev = puzzle.moveByName[s.sequence.moves[s.cursor - 1]];
      if (!prev) return;
      name = invertMove(puzzle, prev).name;
    }
    if (!name || !puzzle.moveByName[name]) return;
    const token = s.animSeq + 1;
    const duration = stepDurationFor(s.speed);
    set({ animSeq: token, anim: { move: name, dir, token, duration, playing } });
    void playing;
  },

  finishAnim: (token) => {
    const s = get();
    if (!s.anim || s.anim.token !== token) return;
    const puzzle = getPuzzle(s.puzzleId);
    const mv = puzzle.moveByName[s.anim.move];
    if (!mv) {
      set({ anim: null, isPlaying: false });
      return;
    }
    const nextState = applyMove(s.state, mv);
    const nextCursor = s.cursor + s.anim.dir;
    const seq = s.sequence;
    const seqLen = seq?.moves.length ?? 0;
    const finished = nextCursor >= seqLen;
    const nextName = s.isPlaying && s.anim.dir === 1 && !finished && seq ? seq.moves[nextCursor] : null;
    const nextMoveDef = nextName ? puzzle.moveByName[nextName] : undefined;

    if (nextName && nextMoveDef) {
      // Continuous play: start the next move in the same state update. The previous
      // frame ends with the animation group at its final rotation and this update commits
      // the resulting state while beginning the next turn, so there is no idle gap or
      // stop/start stutter between consecutive moves.
      const nextToken = s.animSeq + 1;
      const duration = stepDurationFor(s.speed);
      set({
        state: nextState,
        cursor: nextCursor,
        animSeq: nextToken,
        anim: { move: nextName, dir: 1, token: nextToken, duration, playing: true },
        isPlaying: true,
        selectedSticker: null,
      });
      return;
    }

    set({
      state: nextState,
      cursor: nextCursor,
      anim: null,
      isPlaying: false,
      selectedSticker: null,
    });
    if (s.isPlaying && s.anim.dir === 1 && finished && seq?.kind === 'solution') {
      get().notify('Playback finished — cube should now be solved. Run diagnostics to confirm.', 'success');
    }
  },

  play: () => {
    const s = get();
    if (!s.sequence || s.sequence.moves.length === 0) return;
    if (s.isPlaying) return;
    if (s.anim) {
      set({ isPlaying: true });
      return;
    }
    if (s.cursor >= s.sequence.moves.length) {
      // Restart from the beginning.
      get().seek(0);
    }
    set({ isPlaying: true });
    get().beginStep(1, true);
  },

  pause: () => set({ isPlaying: false }),

  stop: () => {
    const s = get();
    if (s.anim) {
      // Cancel in-flight animation; state stays at the last committed step.
      set({ isPlaying: false, anim: null, animSeq: s.animSeq + 1 });
    } else {
      set({ isPlaying: false });
    }
  },

  resetPlayback: () => {
    const s = get();
    set({ isPlaying: false, anim: null, animSeq: s.animSeq + 1 });
    if (s.sequence) get().seek(0);
  },

  seek: (index) => {
    const s = get();
    if (!s.sequence) return;
    const puzzle = getPuzzle(s.puzzleId);
    const len = s.sequence.moves.length;
    const i = Math.max(0, Math.min(len, Math.round(index)));
    const defs = s.sequence.moves.slice(0, i).map((nm) => puzzle.moveByName[nm]);
    const nextState = applyMoves(s.sequence.base, defs);
    set({ state: nextState, cursor: i, isPlaying: false, anim: null, animSeq: s.animSeq + 1, selectedSticker: null });
  },

  setSpeed: (speed) => {
    const v = Math.max(0.25, Math.min(3, Math.round(speed * 100) / 100));
    try {
      localStorage.setItem(SPEED_KEY, String(v));
    } catch {
      /* ignore */
    }
    set({ speed: v });
  },

  toggleFavorite: (id) => {
    const favs = get().favorites;
    const next = favs.includes(id) ? favs.filter((x) => x !== id) : [...favs, id];
    saveFavorites(next);
    set({ favorites: next });
  },

  loadHistory: async () => {
    const history = await getSolveHistory(40);
    set({ history });
  },

  clearHistory: async () => {
    await clearSolveHistory();
    set({ history: [] });
  },
}));

// Warm the Kilominx solver tables immediately when the initial URL selects that puzzle.
if (typeof window !== 'undefined') warmSolverWorker(init.puzzleId);

// Convenience exported selectors.
export const selectPuzzle = (s: AppState) => getPuzzle(s.puzzleId);
export const selectPuzzleName = (s: AppState) => puzzleCatalogEntry(s.puzzleId)?.shortName ?? s.puzzleId;
