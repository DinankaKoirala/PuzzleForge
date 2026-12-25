import { beforeAll, afterAll, describe, expect, it, vi } from 'vitest';
import { getPuzzle } from '../src/core/puzzles/index';
import { applyMoves, isStrictlySolved, parseAlg, solvedState } from '../src/core/state';
import { makeScramble } from '../src/core/scramble';
import { mulberry32 } from '../src/core/rng';
import { getAllPatterns } from '../src/core/patterns';
import { useAppStore, UNPAINTED, stepDurationFor } from '../src/store/useAppStore';

// The store schedules follow-up playback steps through window.setTimeout.
const realSetTimeout = globalThis.setTimeout;
const scheduled: { fn: () => void; ms: number }[] = [];

beforeAll(() => {
  (globalThis as unknown as { window: unknown }).window = {
    setTimeout: (fn: () => void, ms?: number) => {
      scheduled.push({ fn, ms: ms ?? 0 });
      return scheduled.length;
    },
  };
});

afterAll(() => {
  delete (globalThis as unknown as { window?: unknown }).window;
  void realSetTimeout;
});

function flushTimers(): void {
  while (scheduled.length) {
    const next = scheduled.shift()!;
    next.fn();
  }
}

function reset(id = '3x3'): void {
  scheduled.length = 0;
  useAppStore.getState().setPuzzle(id);
}

describe('store: puzzle selection and editing', () => {
  it('switches puzzles, resetting state and clearing editor / playback fields', () => {
    reset('3x3');
    const s = useAppStore.getState();
    s.paintSticker(0, 1);
    expect(useAppStore.getState().state[0]).toBe(1);
    useAppStore.getState().setPuzzle('tower');
    const t = useAppStore.getState();
    expect(t.puzzleId).toBe('tower');
    expect(t.currentPuzzle().id).toBe('tower');
    expect(t.state).toEqual(solvedState(getPuzzle('tower')));
    expect(t.undoStack).toEqual([]);
    expect(t.redoStack).toEqual([]);
    expect(t.diagnostic).toBeNull();
    expect(t.activeTab).toBe('solve');
    useAppStore.getState().setPuzzle('not-a-puzzle');
    expect(useAppStore.getState().puzzleId).toBe('tower');
  });

  it('paints stickers, ignores no-ops / out-of-range input, and supports undo / redo', () => {
    reset('3x3');
    const p = getPuzzle('3x3');
    const store = () => useAppStore.getState();
    const initial = store().state;
    store().setPaletteColor(2);
    store().paintSticker(0);
    expect(store().state[0]).toBe(2);
    // Painting the same colour again does not push an undo entry.
    const undoDepth = store().undoStack.length;
    store().paintSticker(0, 2);
    expect(store().undoStack.length).toBe(undoDepth);
    // Invalid sticker / colour are ignored.
    store().paintSticker(-1, 1);
    store().paintSticker(9999, 1);
    store().paintSticker(0, 999);
    expect(store().state[0]).toBe(2);

    store().paintSticker(1, 4);
    expect(store().state[1]).toBe(4);

    store().undo();
    expect(store().state[1]).toBe(initial[1]);
    expect(store().state[0]).toBe(2);
    expect(store().redoStack).toHaveLength(1);

    store().undo();
    expect(store().state[0]).toBe(initial[0]);
    expect(store().undoStack).toHaveLength(0);
    store().undo(); // no-op at bottom
    expect(store().state[0]).toBe(initial[0]);

    store().redo();
    expect(store().state[0]).toBe(2);
    store().redo();
    expect(store().state[1]).toBe(4);
    store().redo(); // no-op at top
    expect(store().state[1]).toBe(4);

    // A fresh edit clears the redo stack.
    store().undo();
    store().paintSticker(2, 5);
    expect(store().redoStack).toHaveLength(0);

    // Unpainting (used by the editor's Delete shortcut) is a valid undoable edit.
    store().paintSticker(3, UNPAINTED);
    expect(store().state[3]).toBe(UNPAINTED);
    store().undo();
    expect(store().state[3]).toBe(initial[3]);
    void p;
  });

  it('cycles sticker colours through the palette including unpainted', () => {
    reset('3x3');
    const store = () => useAppStore.getState();
    store().clearBoard();
    expect(store().state.every((c) => c === UNPAINTED)).toBe(true);
    store().cycleSticker(0);
    expect(store().state[0]).toBe(0);
    store().cycleSticker(0);
    expect(store().state[0]).toBe(1);
    for (let i = 0; i < 20; i++) store().cycleSticker(0);
    expect(store().state[0]).toBe((1 + 20) % 6);
  });

  it('clears and resets the board as undoable operations', () => {
    reset('3x3');
    const store = () => useAppStore.getState();
    const solved = solvedState(getPuzzle('3x3'));
    store().clearBoard();
    expect(store().state.every((c) => c === UNPAINTED)).toBe(true);
    expect(store().undoStack).toHaveLength(1);
    store().undo();
    expect(store().state).toEqual(solved);
    store().clearBoard();
    store().resetBoard();
    expect(store().state).toEqual(solved);
    expect(store().diagnostic).toBeNull();
    expect(store().solveStatus).toBe('idle');
  });

  it('applies manual moves as undoable state changes and rejects unknown moves', () => {
    reset('3x3');
    const p = getPuzzle('3x3');
    const store = () => useAppStore.getState();
    store().applyManualMove('R');
    const afterR = applyMoves(solvedState(p), parseAlg(p, 'R'));
    expect(store().state).toEqual(afterR);
    expect(store().undoStack).toHaveLength(1);
    store().applyManualMove('not-a-move');
    expect(store().state).toEqual(afterR);
    store().undo();
    expect(store().state).toEqual(solvedState(p));
  });

  it('applies external states with validation and feedback', () => {
    reset('2x2');
    const p = getPuzzle('2x2');
    const store = () => useAppStore.getState();
    const next = solvedState(p);
    next[0] = next[0] === 0 ? 1 : 0;
    store().applyExternalState(next, 'From scanner');
    expect(store().state).toEqual(next);
    expect(store().toast?.text).toBe('From scanner');
    expect(store().toast?.tone).toBe('success');
    store().applyExternalState(new Uint8Array(3), 'Bad');
    expect(store().toast?.tone).toBe('error');
    expect(store().state).toEqual(next);
  });
});

describe('store: diagnostics and solving', () => {
  it('blocks solving when diagnostics find a legal-invalid state and stores the report', async () => {
    reset('3x3');
    const store = () => useAppStore.getState();
    const bad = solvedState(getPuzzle('3x3'));
    bad[0] = bad[0] === 0 ? 1 : 0;
    store().applyExternalState(bad);
    await store().solve();
    const s = store();
    expect(s.solveStatus).toBe('error');
    expect(s.solveError).toMatch(/diagnostic/i);
    expect(s.diagnostic?.legal).toBe(false);
    expect(s.solveError).not.toMatch(/moves/);
    expect(s.solution).toBeNull();
    expect(s.sequence).toBeNull();
  });

  it('reports an already-solved board without calling a solver', async () => {
    reset('2x2');
    const s = useAppStore.getState();
    await s.solve();
    const st = useAppStore.getState();
    expect(st.solveStatus).toBe('done');
    expect(st.solution?.moves).toEqual([]);
    expect(st.sequence).toBeNull();
    expect(st.toast?.text).toMatch(/already solved/i);
  });

  it('runs diagnostics on demand and selects issue / sticker highlights', () => {
    reset('2x2');
    const p = getPuzzle('2x2');
    const store = () => useAppStore.getState();
    store().scramble(6);
    const rep = store().runDiagnostics();
    expect(rep.legal).toBe(true);
    expect(store().diagnostic).toBe(rep);
    store().selectSticker(3);
    expect(store().selectedSticker).toBe(3);
    store().selectIssue(null);
    expect(store().selectedIssueId).toBeNull();
    expect(store().highlightStickers).toEqual([]);
    store().applyExternalState(new Uint8Array(p.stickers.length).fill(UNPAINTED));
    const bad = store().runDiagnostics();
    expect(bad.legal).toBe(false);
    expect(store().selectedIssueId).toBeTruthy();
    expect(store().highlightStickers.length).toBeGreaterThan(0);
  });

  it('solves a scrambled 2×2 through the fallback solver path and records final state', async () => {
    reset('2x2');
    const p = getPuzzle('2x2');
    const store = () => useAppStore.getState();
    store().scramble(5);
    const scrambled = store().state.slice();
    expect(isStrictlySolved(p, scrambled)).toBe(false);
    await store().solve();
    const s = store();
    expect(s.solveStatus).toBe('done');
    expect(s.solveError).toBeNull();
    expect(s.solution).not.toBeNull();
    const moves = s.solution!.moves;
    expect(moves.length).toBeGreaterThan(0);
    expect(s.sequence?.moves).toEqual(moves);
    expect(s.cursor).toBe(moves.length);
    expect(s.state).toEqual(applyMoves(scrambled, moves.map((m) => p.moveByName[m])));
    expect(isStrictlySolved(p, s.state)).toBe(true);
    expect(s.diagnostic?.legal).toBe(true);
    expect(s.anim).toBeNull();
    expect(s.isPlaying).toBe(false);
    expect(s.toast?.tone).toBe('success');
  });

  it('produces a non-trivial scramble from solved (never just keeps the board solved for 2×2)', () => {
    reset('2x2');
    const store = () => useAppStore.getState();
    const rng = mulberry32(5);
    // Deterministic sanity check on the generator itself.
    const p = getPuzzle('2x2');
    for (let k = 0; k < 5; k++) {
      const moves = makeScramble(p, 8, rng);
      expect(isStrictlySolved(p, applyMoves(solvedState(p), moves))).toBe(false);
    }
    store().scramble(8);
    expect(store().lastScramble?.length).toBe(8);
    expect(store().undoStack).toHaveLength(1);
  });
});

describe('store: pattern playback engine', () => {
  it('loads patterns for the current puzzle only and sets up a sequence', () => {
    reset('3x3');
    const store = () => useAppStore.getState();
    const all = getAllPatterns();
    const p3 = all.find((p) => p.puzzleId === '3x3' && p.moves.length > 2)!;
    const p2 = all.find((p) => p.puzzleId === '2x2')!;
    store().loadPattern(p2);
    expect(store().loadedPatternId).toBeNull();
    store().loadPattern(p3);
    const s = store();
    expect(s.loadedPatternId).toBe(p3.id);
    expect(s.sequence?.kind).toBe('pattern');
    expect(s.cursor).toBe(p3.moves.length);
    expect(s.state).toEqual(p3.finalState);
    expect(s.solution).toBeNull();
    expect(s.solveStatus).toBe('idle');
    expect(s.toast?.text).toMatch(p3.name);
  });

  it('steps forward / backward, plays, pauses, stops, resets and seeks with exact state replay', () => {
    reset('3x3');
    const p = getPuzzle('3x3');
    const store = () => useAppStore.getState();
    const base = solvedState(p);
    const moves = ['R', 'U', "F'", 'L2'];
    store().setSequence({ label: 'Test', kind: 'custom', base, moves });
    expect(store().cursor).toBe(4);
    expect(store().state).toEqual(applyMoves(base, parseAlg(p, moves.join(' '))));
    expect(store().activeMoveName()).toBeNull();

    store().seek(2);
    expect(store().cursor).toBe(2);
    expect(store().state).toEqual(applyMoves(base, parseAlg(p, 'R U')));
    expect(store().activeMoveName()).toBe("F'");

    // Step backward from cursor 2 animates inverse of U (U'), then commit returns to cursor 1.
    store().beginStep(-1);
    expect(store().anim?.move).toBe("U'");
    expect(store().anim?.dir).toBe(-1);
    expect(store().isPlaying).toBe(false);
    const token1 = store().anim!.token;
    store().finishAnim(token1 + 999); // stale token ignored
    expect(store().anim).not.toBeNull();
    store().finishAnim(token1);
    expect(store().anim).toBeNull();
    expect(store().cursor).toBe(1);
    expect(store().state).toEqual(applyMoves(base, parseAlg(p, 'R')));

    // One more back step and cursor 0 blocks further backward steps.
    store().beginStep(-1);
    store().finishAnim(store().anim!.token);
    expect(store().cursor).toBe(0);
    store().beginStep(-1);
    expect(store().anim).toBeNull();

    // Manual forward step.
    store().beginStep(1);
    expect(store().anim?.move).toBe('R');
    expect(store().anim?.playing).toBe(false);
    expect(store().activeMoveName()).toBe('R');
    store().finishAnim(store().anim!.token);
    expect(store().cursor).toBe(1);

    // Play from cursor 1: should schedule ticking, auto-chain until end, then stop.
    store().play();
    expect(store().isPlaying).toBe(true);
    flushTimers();
    expect(store().anim?.playing).toBe(true);
    let guard = 0;
    while (store().isPlaying && guard++ < 20) {
      const a = store().anim;
      if (a) store().finishAnim(a.token);
      flushTimers();
    }
    expect(guard).toBeLessThan(20);
    expect(store().isPlaying).toBe(false);
    expect(store().cursor).toBe(4);
    expect(store().state).toEqual(applyMoves(base, parseAlg(p, moves.join(' '))));
    expect(store().anim).toBeNull();

    // Play from the end restarts from the beginning.
    store().play();
    flushTimers();
    expect(store().cursor).toBe(0);
    expect(store().isPlaying).toBe(true);
    expect(store().anim?.move).toBe('R');

    // Pausing keeps the in-flight animation; resuming continues it once.
    store().pause();
    expect(store().isPlaying).toBe(false);
    expect(store().anim).not.toBeNull();
    store().play();
    expect(store().isPlaying).toBe(true);
    expect(store().anim).not.toBeNull();
    store().pause();

    // Stop cancels an in-flight animation without committing the move.
    const beforeStop = store().state;
    const cursorBefore = store().cursor;
    store().play();
    store().stop();
    expect(store().anim).toBeNull();
    expect(store().isPlaying).toBe(false);
    expect(store().state).toEqual(beforeStop);
    expect(store().cursor).toBe(cursorBefore);

    // Reset jumps to the start and stops playback.
    store().play();
    flushTimers();
    store().resetPlayback();
    expect(store().cursor).toBe(0);
    expect(store().state).toEqual(base);
    expect(store().isPlaying).toBe(false);
    expect(store().anim).toBeNull();

    store().seek(999);
    expect(store().cursor).toBe(4);
    store().seek(-5);
    expect(store().cursor).toBe(0);
  });

  it('clamps playback speed and computes step durations', () => {
    reset('3x3');
    const store = () => useAppStore.getState();
    store().setSpeed(10);
    expect(store().speed).toBe(3);
    store().setSpeed(0.01);
    expect(store().speed).toBe(0.25);
    store().setSpeed(1.5);
    expect(store().speed).toBe(1.5);
    expect(stepDurationFor(0.25)).toBe(2480);
    expect(stepDurationFor(1)).toBe(620);
    expect(stepDurationFor(3)).toBe(207);
    expect(stepDurationFor(0)).toBe(2480);
    expect(stepDurationFor(99)).toBe(207);
  });

  it('does nothing on empty sequences and clears sequence state', () => {
    reset('3x3');
    const store = () => useAppStore.getState();
    store().play();
    expect(store().isPlaying).toBe(false);
    store().beginStep(1);
    expect(store().anim).toBeNull();
    store().setSequence({ label: 'Empty', kind: 'custom', base: solvedState(getPuzzle('3x3')), moves: [] });
    store().play();
    expect(store().isPlaying).toBe(false);
    store().clearSequence();
    expect(store().sequence).toBeNull();
    expect(store().solution).toBeNull();
    expect(store().cursor).toBe(0);
  });

  it('toggles favorites and notifies / dismisses toasts', () => {
    reset('3x3');
    const store = () => useAppStore.getState();
    const before = store().favorites.includes('x');
    store().toggleFavorite('x');
    expect(store().favorites.includes('x')).toBe(!before);
    store().toggleFavorite('x');
    expect(store().favorites.includes('x')).toBe(before);
    store().notify('Saved', 'success');
    expect(store().toast?.text).toBe('Saved');
    expect(store().toast?.tone).toBe('success');
    store().dismissToast();
    expect(store().toast).toBeNull();
    store().setActiveTab('patterns');
    expect(store().activeTab).toBe('patterns');
    void vi;
  });
});
