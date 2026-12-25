import { useState } from 'react';
import { useAppStore } from '../store/useAppStore';
import { Icon } from './Icon';

/**
 * "Fix Physical Cube" diagnostics panel. Reads the latest diagnostic report from
 * the store; clicking an issue highlights its stickers in the 3D viewer and 2D net.
 */
export function DiagnosticsPanel() {
  const report = useAppStore((s) => s.diagnostic);
  const selectedIssueId = useAppStore((s) => s.selectedIssueId);
  const selectIssue = useAppStore((s) => s.selectIssue);
  const runDiagnostics = useAppStore((s) => s.runDiagnostics);
  const puzzle = useAppStore((s) => s.currentPuzzle());
  const state = useAppStore((s) => s.state);
  const [expanded, setExpanded] = useState(true);

  const hasSolver = report?.solverAvailable ?? true;
  void state;

  return (
    <section className="panel p-4 sm:p-5" data-testid="diagnostics-panel">
      <div className="flex items-start gap-3">
        <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-rose-400/15 text-rose-300 ring-1 ring-rose-300/25">
          <Icon name="stethoscope" className="h-5 w-5" />
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="text-[15px] font-bold text-slate-100">Fix Physical Cube</h2>
          <p className="mt-0.5 text-xs leading-relaxed text-slate-400">
            Checks sticker colours, piece inventory, orientation invariants, permutation parity and reachability for the{' '}
            <span className="text-slate-300">{puzzle.name}</span>.
          </p>
        </div>
        <button className="btn btn-sm btn-primary" onClick={() => runDiagnostics()} data-testid="run-diagnostics">
          <Icon name="stethoscope" />
          Diagnose
        </button>
      </div>

      {!report && (
        <div className="mt-4 rounded-xl border border-dashed border-slate-600/50 bg-slate-900/30 p-4 text-sm leading-relaxed text-slate-400">
          Run the check to inspect this state. It will also tell you if the puzzle is legal and solvable before any search starts.
          {!hasSolver && (
            <div className="mt-2 rounded-lg bg-amber-400/10 px-3 py-2 text-xs text-amber-200">
              No dedicated solver is registered for this puzzle, so diagnostics only reports the invariants it can check.
            </div>
          )}
        </div>
      )}

      {report && (
        <div className="mt-4 space-y-3 fade-up">
          <div
            className={`flex items-start gap-2.5 rounded-xl border p-3 text-sm leading-relaxed ${
              report.ok
                ? 'border-emerald-400/30 bg-emerald-400/10 text-emerald-100'
                : 'border-rose-400/35 bg-rose-500/10 text-rose-100'
            }`}
            data-testid="diagnostic-summary"
          >
            <span className={`mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full ${report.ok ? 'bg-emerald-400/25 text-emerald-200' : 'bg-rose-400/25 text-rose-200'}`}>
              <Icon name={report.ok ? 'check' : 'alert'} className="h-3.5 w-3.5" />
            </span>
            <div>
              <div className="font-semibold">{report.ok ? 'No blocking problems found' : 'This state cannot be solved as painted'}</div>
              <div className="text-xs opacity-90">{report.summary}</div>
            </div>
            <button
              className="btn btn-ghost btn-icon btn-sm ml-auto shrink-0"
              onClick={() => setExpanded((v) => !v)}
              title={expanded ? 'Collapse details' : 'Expand details'}
              aria-label={expanded ? 'Collapse diagnostic details' : 'Expand diagnostic details'}
            >
              <Icon name="chevron" className={`h-4 w-4 transition-transform ${expanded ? 'rotate-90' : ''}`} />
            </button>
          </div>

          {!hasSolver && (
            <div className="rounded-lg bg-amber-400/10 px-3 py-2 text-xs text-amber-200">No registered solver for this puzzle — diagnostic coverage is limited.</div>
          )}

          {expanded && (
            <>
              {report.invariants.length > 0 && (
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                  {report.invariants.map((inv, i) => (
                    <div
                      key={`${inv.label}-${i}`}
                      className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-[11.5px] ${
                        inv.ok ? 'border-emerald-400/20 bg-emerald-400/[0.06]' : 'border-rose-400/30 bg-rose-400/10'
                      }`}
                    >
                      <span className={inv.ok ? 'text-emerald-300' : 'text-rose-300'}>
                        <Icon name={inv.ok ? 'check' : 'x'} className="h-3.5 w-3.5" />
                      </span>
                      <span className="text-slate-300">{inv.label}</span>
                      <span className={`mono ml-auto font-semibold ${inv.ok ? 'text-emerald-200' : 'text-rose-200'}`} title={`expected: ${inv.expected}`}>
                        {inv.value}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {report.issues.length === 0 ? (
                <p className="rounded-lg bg-slate-900/40 px-3 py-2.5 text-xs leading-relaxed text-slate-400">
                  Every invariant holds. If the cube is physically unsolvable in a way stickers cannot show (a swapped hidden piece, a
                  mechanism fault), no sticker-based check can see it — but the painted state is legal and the solver can handle it.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {report.issues.map((issue) => {
                    const active = selectedIssueId === issue.id;
                    const tone =
                      issue.severity === 'error'
                        ? 'text-rose-300 border-rose-400/30 bg-rose-500/[0.07]'
                        : issue.severity === 'warning'
                          ? 'text-amber-300 border-amber-400/30 bg-amber-400/[0.07]'
                          : 'text-sky-300 border-sky-400/30 bg-sky-400/[0.07]';
                    return (
                      <div key={issue.id} className={`overflow-hidden rounded-xl border ${tone} ${active ? 'ring-1 ring-white/20' : ''}`}>
                        <button className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs font-semibold" onClick={() => selectIssue(active ? null : issue.id)}>
                          <Icon name={issue.severity === 'info' ? 'info' : 'alert'} className="h-4 w-4 shrink-0" />
                          <span className="min-w-0 flex-1">{issue.title}</span>
                          {(issue.stickers?.length ?? 0) > 0 && (
                            <span className="shrink-0 rounded-full bg-black/25 px-2 py-0.5 text-[10px] font-semibold text-slate-200">
                              {issue.stickers!.length} sticker{issue.stickers!.length === 1 ? '' : 's'}
                            </span>
                          )}
                        </button>
                        {active && (
                          <div className="space-y-2 border-t border-white/10 bg-slate-950/40 px-3 py-2.5 text-xs leading-relaxed">
                            <p className="whitespace-pre-line text-slate-300">{issue.detail}</p>
                            <div className="rounded-lg bg-cyan-400/10 px-2.5 py-2 text-cyan-100 ring-1 ring-cyan-300/20">
                              <span className="font-semibold">What to try: </span>
                              {issue.suggestion}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              <p className="text-[11px] leading-relaxed text-slate-500">
                Diagnostics reason only about the painted stickers. It can prove a state is unreachable and point at the pieces involved,
                but it never claims to know exactly which physical piece on your desk is defective — legal turns alone cannot repair an
                invariant violation; physical adjustment (or correcting a misread sticker) is required.
              </p>
            </>
          )}
        </div>
      )}
    </section>
  );
}
