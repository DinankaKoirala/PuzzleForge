import { Component, useEffect, useState, type ReactNode } from 'react';
import { useAppStore, type TabId } from './store/useAppStore';
import { getPuzzle } from './core/puzzles/index';
import { getAllPatterns } from './core/patterns';
import { PuzzlePicker } from './components/PuzzlePicker';
import { SolvePanel } from './components/SolvePanel';
import { PatternsTab } from './components/PatternsTab';
import { EditorTab } from './components/EditorTab';
import { ScannerTab } from './components/ScannerTab';
import { GuideTab } from './components/GuideTab';
import { Icon } from './components/Icon';

type TabDef = { id: TabId; label: string; short: string; icon: string };

const TABS: TabDef[] = [
  { id: 'solve', label: 'Solve', short: 'Solve', icon: 'bolt' },
  { id: 'patterns', label: 'Patterns', short: 'Patterns', icon: 'patterns' },
  { id: 'editor', label: 'Editor', short: 'Editor', icon: 'edit' },
  { id: 'scanner', label: 'Scanner', short: 'Scanner', icon: 'scan' },
  { id: 'guide', label: 'Guide', short: 'Guide', icon: 'book' },
];

function Toast() {
  const toast = useAppStore((s) => s.toast);
  const dismiss = useAppStore((s) => s.dismissToast);
  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => dismiss(), toast.tone === 'error' ? 7000 : 4200);
    return () => window.clearTimeout(t);
  }, [toast?.id, toast?.tone, dismiss, toast]);
  if (!toast) return null;
  const tone =
    toast.tone === 'success'
      ? 'border-emerald-400/35 text-emerald-50'
      : toast.tone === 'error'
        ? 'border-rose-400/40 text-rose-50'
        : 'border-cyan-300/35 text-cyan-50';
  const icon = toast.tone === 'success' ? 'check' : toast.tone === 'error' ? 'alert' : 'info';
  return (
    <div
      className={`fade-up fixed bottom-4 left-1/2 z-[70] flex w-[min(92vw,430px)] -translate-x-1/2 items-start gap-2.5 rounded-2xl border bg-slate-950/92 px-4 py-3 text-[13px] leading-snug shadow-2xl backdrop-blur-xl sm:left-auto sm:right-5 sm:translate-x-0 ${tone}`}
      role={toast.tone === 'error' ? 'alert' : 'status'}
      data-testid="toast"
    >
      <Icon name={icon} className="mt-0.5 h-4 w-4 shrink-0" />
      <span className="min-w-0 flex-1">{toast.text}</span>
      <button className="shrink-0 rounded-md p-0.5 opacity-70 transition hover:bg-white/10 hover:opacity-100" onClick={dismiss} aria-label="Dismiss notification">
        <Icon name="x" className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

function Header() {
  const activeTab = useAppStore((s) => s.activeTab);
  const setActiveTab = useAppStore((s) => s.setActiveTab);
  const patternCount = getAllPatterns().length;
  const [online, setOnline] = useState(typeof navigator === 'undefined' ? true : navigator.onLine);

  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);

  return (
    <header className="sticky top-0 z-40 border-b border-white/[0.06] bg-[#070a14]/80 backdrop-blur-xl">
      <div className="mx-auto flex max-w-[1500px] flex-wrap items-center gap-x-4 gap-y-3 px-3 py-3 sm:px-5 lg:flex-nowrap">
        <div className="flex min-w-0 flex-1 items-center gap-3 lg:flex-none">
          <div className="relative grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-cyan-300 via-sky-400 to-indigo-500 text-slate-950 shadow-lg shadow-cyan-500/25">
            <Icon name="cube" className="h-6 w-6" />
            <span className="absolute -right-1 -top-1 h-3 w-3 rounded-full border-2 border-[#070a14] bg-emerald-400" />
          </div>
          <div className="min-w-0">
            <div className="flex items-baseline gap-2">
              <h1 className="bg-gradient-to-r from-cyan-100 via-sky-200 to-indigo-200 bg-clip-text text-xl font-extrabold tracking-tight text-transparent">
                PuzzleForge
              </h1>
              <span className="hidden rounded-md border border-white/10 bg-white/5 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400 sm:inline">
                Studio
              </span>
            </div>
            <p className="truncate text-[11px] text-slate-400">Universal twisty puzzle solver · scanner · patterns · 3D</p>
          </div>
        </div>

        <div className="order-3 w-full lg:order-none lg:ml-auto lg:w-auto lg:flex-none">
          <PuzzlePicker />
        </div>

        <div className="order-4 hidden items-center gap-2 text-[11px] font-medium text-slate-400 lg:order-none lg:flex">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 ${
              online ? 'border-emerald-400/25 bg-emerald-400/[0.07] text-emerald-200' : 'border-amber-300/30 bg-amber-300/10 text-amber-100'
            }`}
            title={online ? 'Everything runs locally in your browser; the production build works offline.' : 'You are offline — the app keeps working entirely on this device.'}
          >
            <span className={`h-1.5 w-1.5 rounded-full ${online ? 'bg-emerald-300' : 'bg-amber-300'}`} />
            {online ? '100% client-side' : 'Offline · still working'}
          </span>
        </div>

        <nav
          className="order-5 w-full overflow-x-auto lg:order-none lg:ml-2 lg:w-auto"
          role="tablist"
          aria-label="Workspace sections"
        >
          <div className="flex w-max gap-1 rounded-2xl border border-white/[0.07] bg-slate-950/45 p-1 lg:w-auto">
            {TABS.map((t) => {
              const active = activeTab === t.id;
              return (
                <button
                  key={t.id}
                  role="tab"
                  aria-selected={active}
                  className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-[13px] font-semibold transition ${
                    active
                      ? 'bg-gradient-to-b from-cyan-300 to-sky-400 text-slate-950 shadow-md shadow-cyan-500/20'
                      : 'text-slate-400 hover:bg-white/[0.06] hover:text-slate-100'
                  }`}
                  onClick={() => setActiveTab(t.id)}
                  data-testid={`tab-${t.id}`}
                >
                  <Icon name={t.icon} className="h-4 w-4" />
                  <span>{t.label}</span>
                  {t.id === 'patterns' && (
                    <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${active ? 'bg-slate-950/20 text-slate-900' : 'bg-white/10 text-slate-300'}`}>
                      {patternCount}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </nav>
      </div>
    </header>
  );
}

export class AppErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (this.state.error) {
      return (
        <div className="grid min-h-screen place-items-center p-6">
          <div className="panel max-w-lg p-6 text-center">
            <div className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-rose-400/15 text-rose-300 ring-1 ring-rose-300/30">
              <Icon name="alert" className="h-6 w-6" />
            </div>
            <h1 className="mt-4 text-lg font-bold text-slate-100">Something went wrong while rendering</h1>
            <p className="mt-2 text-sm leading-relaxed text-slate-400">
              {this.state.error.message || 'An unexpected error occurred.'}
            </p>
            <p className="mt-2 text-xs text-slate-500">
              Your puzzle state only lives in this tab, so nothing was uploaded or lost remotely. Reload to start again.
            </p>
            <button className="btn btn-primary mt-4" onClick={() => window.location.reload()}>
              <Icon name="reset" />
              Reload PuzzleForge
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export function App() {
  const activeTab = useAppStore((s) => s.activeTab);
  const puzzleId = useAppStore((s) => s.puzzleId);

  // Load solve history from IndexedDB on start.
  useEffect(() => {
    void useAppStore.getState().loadHistory();
  }, []);

  // Reflect the selected puzzle in the URL so refreshes / shares keep it.
  useEffect(() => {
    try {
      const url = new URL(window.location.href);
      const current = url.searchParams.get('puzzle');
      if (current === puzzleId) return;
      url.searchParams.set('puzzle', puzzleId);
      window.history.replaceState(null, '', url.toString());
    } catch {
      /* ignore */
    }
  }, [puzzleId]);

  // Global playback shortcuts.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t) {
        const tag = t.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON' || t.isContentEditable) return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const s = useAppStore.getState();
      if (!s.sequence || s.sequence.moves.length === 0) return;
      if (s.activeTab !== 'solve' && s.activeTab !== 'patterns') return;
      if (e.code === 'Space') {
        e.preventDefault();
        if (s.isPlaying) s.pause();
        else s.play();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        s.beginStep(1, false);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        s.beginStep(-1, false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const puzzle = getPuzzle(puzzleId);

  return (
    <div className="flex min-h-screen flex-col">
      <Header />
      <main className="mx-auto w-full max-w-[1500px] flex-1 px-3 py-4 sm:px-5 sm:py-5">
        <div key={activeTab} className="fade-up" role="tabpanel" data-testid={`tabpanel-${activeTab}`} data-puzzle={puzzle.id}>
          {activeTab === 'solve' && <SolvePanel />}
          {activeTab === 'patterns' && <PatternsTab />}
          {activeTab === 'editor' && <EditorTab />}
          {activeTab === 'scanner' && <ScannerTab />}
          {activeTab === 'guide' && <GuideTab />}
        </div>
      </main>
      <footer className="mx-auto flex w-full max-w-[1500px] flex-wrap items-center justify-between gap-2 px-4 pb-5 pt-2 text-[11px] text-slate-500 sm:px-5">
        <span>
          PuzzleForge · local-only solver studio · states &amp; photos never leave this device
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400/80" />
          Every returned solution is replayed on the original state before it is shown
        </span>
      </footer>
      <Toast />
    </div>
  );
}
