/**
 * Small IndexedDB layer (via `idb`) for persistent solve history, cached solution
 * results and scanner presets. Worker table construction itself is in-memory because
 * typed-array tables are rebuilt quickly and staying in RAM avoids rehydration bugs.
 */
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { Solution } from './puzzles/types';

export type SolveRecord = {
  id?: number;
  puzzleId: string;
  scramble: string[];
  solutionMoves: string[];
  method: string;
  ms: number;
  moveCount: number;
  createdAt: number;
};

interface PuzzleForgeDB extends DBSchema {
  history: {
    key: number;
    value: SolveRecord;
    indexes: { 'by-puzzle': string; 'by-date': number };
  };
  solutions: {
    key: string;
    value: { key: string; puzzleId: string; moves: string[]; method: string; ms: number; notes?: string; phases?: Solution['phases']; createdAt: number };
  };
  kv: {
    key: string;
    value: { key: string; value: unknown };
  };
}

let dbPromise: Promise<IDBPDatabase<PuzzleForgeDB>> | null = null;

function getDB(): Promise<IDBPDatabase<PuzzleForgeDB>> | null {
  if (typeof indexedDB === 'undefined') return null;
  if (!dbPromise) {
    dbPromise = openDB<PuzzleForgeDB>('puzzleforge', 1, {
      upgrade(db) {
        const history = db.createObjectStore('history', { keyPath: 'id', autoIncrement: true });
        history.createIndex('by-puzzle', 'puzzleId');
        history.createIndex('by-date', 'createdAt');
        db.createObjectStore('solutions', { keyPath: 'key' });
        db.createObjectStore('kv', { keyPath: 'key' });
      },
    });
  }
  return dbPromise;
}

export async function addSolveRecord(rec: Omit<SolveRecord, 'id'>): Promise<void> {
  const db = getDB();
  if (!db) return;
  try {
    const d = await db;
    await d.add('history', rec as SolveRecord);
    // Keep history bounded.
    const count = await d.count('history');
    if (count > 100) {
      const keys = await d.getAllKeys('history');
      for (const k of keys.slice(0, count - 100)) await d.delete('history', k);
    }
  } catch (e) {
    console.warn('[PuzzleForge] history save skipped', e);
  }
}

export async function getSolveHistory(limit = 30): Promise<SolveRecord[]> {
  const db = getDB();
  if (!db) return [];
  try {
    const d = await db;
    const all = await d.getAll('history');
    return all.sort((a, b) => b.createdAt - a.createdAt).slice(0, limit);
  } catch {
    return [];
  }
}

export async function clearSolveHistory(): Promise<void> {
  const db = getDB();
  if (!db) return;
  try {
    await (await db).clear('history');
  } catch {
    /* ignore */
  }
}

export async function saveSolutionCache(key: string, puzzleId: string, sol: Solution): Promise<void> {
  const db = getDB();
  if (!db) return;
  try {
    const d = await db;
    await d.put('solutions', {
      key,
      puzzleId,
      moves: sol.moves,
      method: sol.method,
      ms: sol.ms,
      notes: sol.notes,
      phases: sol.phases,
      createdAt: Date.now(),
    });
  } catch {
    /* cache is best effort */
  }
}

export async function getSolutionCache(key: string): Promise<{ moves: string[]; method: string; ms: number; notes?: string; phases?: Solution['phases'] } | null> {
  const db = getDB();
  if (!db) return null;
  try {
    return (await (await db).get('solutions', key)) ?? null;
  } catch {
    return null;
  }
}

export async function setKV(key: string, value: unknown): Promise<void> {
  const db = getDB();
  if (!db) return;
  try {
    await (await db).put('kv', { key, value });
  } catch {
    /* ignore */
  }
}

export async function getKV<T>(key: string): Promise<T | null> {
  const db = getDB();
  if (!db) return null;
  try {
    const row = await (await db).get('kv', key);
    return (row?.value as T) ?? null;
  } catch {
    return null;
  }
}

/** FNV-1a hash for solution cache keys. */
export function hashState(puzzleId: string, state: Uint8Array): string {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < state.length; i++) {
    h ^= state[i];
    h = Math.imul(h, 16777619) >>> 0;
  }
  return `${puzzleId}:${h.toString(16)}`;
}
