import { PUZZLE_CATALOG, getPuzzle } from '../core/puzzles/index';
import { getAllPatterns } from '../core/patterns';
import { METHOD_LABEL } from './SolvePanel';
import { Icon } from './Icon';
import { solverMethodFor } from '../core/solver/registry';

function Section({
  icon,
  title,
  children,
}: {
  icon: string;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="panel p-4 sm:p-5">
      <h2 className="flex items-center gap-2 text-[15px] font-bold text-slate-100">
        <span className="grid h-8 w-8 place-items-center rounded-xl bg-cyan-400/15 text-cyan-300 ring-1 ring-cyan-300/25">
          <Icon name={icon} className="h-4 w-4" />
        </span>
        {title}
      </h2>
      <div className="mt-3 space-y-3 text-[13px] leading-relaxed text-slate-300">{children}</div>
    </section>
  );
}

export function GuideTab() {
  const patterns = getAllPatterns();
  const perPuzzle = new Map<string, number>();
  for (const p of patterns) perPuzzle.set(p.puzzleId, (perPuzzle.get(p.puzzleId) ?? 0) + 1);
  const stickerCounts = new Map<string, number>();
  for (const p of PUZZLE_CATALOG) {
    try {
      stickerCounts.set(p.id, getPuzzle(p.id).stickers.length);
    } catch {
      stickerCounts.set(p.id, 0);
    }
  }

  return (
    <div className="grid gap-4 xl:grid-cols-2" data-testid="guide-tab">
      <div className="flex flex-col gap-4">
        <Section icon="book" title="How PuzzleForge works">
          <p>
            PuzzleForge is a fully client-side twisty-puzzle studio: solve, scramble, paint, scan, diagnose and replay puzzles without any server.
            Every state is a <span className="mono text-cyan-200">Uint8Array</span> of sticker colours over the puzzle&apos;s solved sticker positions; moves
            are computed geometrically from each puzzle&apos;s 3D model, so the 2D net, 3D viewer, scanner and solvers all share the exact same math.
          </p>
          <ol className="list-decimal space-y-1.5 pl-5 text-slate-300">
            <li>
              <span className="font-semibold text-slate-100">Solve tab:</span> press <span className="font-semibold">Scramble</span> (or paint a state in
              the editor / scan it), then <span className="font-semibold">Solve puzzle</span>. The solver runs in a Web Worker; its move sequence is
              replayed on the original state and rejected unless the result is strictly solved. Press Play, step, scrub speed (0.25×–3×) or click any
              move pill to watch the solution in 3D.
            </li>
            <li>
              <span className="font-semibold text-slate-100">Patterns tab:</span> browse {patterns.length} verified patterns across 13 categories, search
              or filter, favorite them, preview the final state and animate the stored move sequence from solved.
            </li>
            <li>
              <span className="font-semibold text-slate-100">Editor tab:</span> paint stickers in 3D or on the 2D unfolded net. Both views edit the same
              state. The palette shows used/expected counts and how many stickers of each colour remain. Undo, redo, clear, reset and validate are one
              click away.
            </li>
            <li>
              <span className="font-semibold text-slate-100">Scanner tab:</span> point a camera (or upload a photo) at one face at a time, align it with
              the guide, capture, review per-sticker confidence and resolve every uncertain sticker before applying the scan to the editor.
            </li>
            <li>
              <span className="font-semibold text-slate-100">Fix Physical Cube:</span> available in the Solve and Editor tabs, it checks colour counts,
              piece inventory, orientation sums, parity and reachability and highlights the stickers involved.
            </li>
          </ol>
        </Section>

        <Section icon="stethoscope" title="Fix Physical Cube diagnostics">
          <p>
            Diagnostics reason about the painted sticker state as a mathematical puzzle state. They can prove that a state violates a legal-move
            invariant, explain the usual physical meaning in plain language, suggest a repair, and highlight the stickers and pieces involved. They{' '}
            <span className="font-semibold text-slate-100">never</span> claim to know exactly which physical piece on your desk is defective — a misread
            sticker can look identical to a twisted piece.
          </p>
          <ul className="list-disc space-y-1.5 pl-5">
            <li>Unpainted stickers and colour-count mismatches (missing or extra colours per face).</li>
            <li>Missing or duplicate pieces identified by their colour combinations, including centre/wing orbits on big cubes.</li>
            <li>Impossible or mirrored pieces: a piece showing a colour combination that is not a rotation of any real piece.</li>
            <li>Orientation sums: corner twist sum mod 3, edge/wing/midge flip sum mod 2, and dodecahedral orientation sums — legal turns always keep these at zero.</li>
            <li>Permutation parity: on a 3×3 corners and edges must have matching parity; on big cubes wing parity is normalised by an inner-slice turn; on a Void Cube a slice turn changes the apparent parity legally.</li>
            <li>Reachability: the state must be constructible from solved by legal moves before a solver is allowed to run.</li>
          </ul>
          <p className="text-xs text-slate-400">
            If a state fails a diagnostic, legal turns alone cannot repair it. The probable physical fixes are twisting/flipping a highlighted piece or
            swapping two pieces; correcting a misread/painted sticker is the other common cause. Repair suggestions are phrased as possibilities.
          </p>
        </Section>

        <Section icon="camera" title="Scanner notes">
          <p>
            The scanner builds a guide for each face directly from the puzzle&apos;s own sticker layout: square grids for 2×2–6×6 cubes and the Void
            Cube, triangles for the Pyraminx, pentagons for Megaminx/Kilominx, and the exact face footprint for every other puzzle. Align the physical
            face outline with the glowing outline in the guide and capture it.
          </p>
          <ul className="list-disc space-y-1.5 pl-5">
            <li>Samples are averaged over a patch using a luminance-trimmed mean that discards clipped highlight pixels (glare) and reduces shadow bias.</li>
            <li>Colours are converted sRGB → linear → XYZ → CIELAB and compared with CIEDE2000 ΔE.</li>
            <li>White balance: the brightest low-chroma sample is auto-detected, or you can select any sticker and use it as the white reference; all scans are re-balanced. Gains are clamped so extreme samples cannot blow out colours.</li>
            <li>k-means in Lab refines the palette centres per capture and the labels stay anchored to the puzzle palette.</li>
            <li>Each sticker gets a confidence from closeness, margin to the runner-up colour, glare fraction and patch spread. Uncertain stickers are marked amber with a “?” and block applying the scan until you explicitly choose a colour or confirm the detection.</li>
            <li>Faces are captured separately and you can rescan or review any face before applying. A scan only fills the board; it never auto-solves.</li>
          </ul>
        </Section>

        <Section icon="keyboard" title="Keyboard shortcuts">
          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
            {[
              ['Space', 'Play / pause 3D playback'],
              ['← / →', 'Step one move backward / forward'],
              ['1 … 9', 'Pick palette colour (Editor)'],
              ['Delete / Backspace', 'Clear selected sticker to unpainted (Editor)'],
              ['Right-click sticker', 'Cycle its colour (Editor)'],
              ['Enter in search', 'No special action — filters update live'],
            ].map(([k, v]) => (
              <div key={k} className="flex items-center gap-2 rounded-lg bg-slate-950/40 px-2.5 py-1.5 text-xs ring-1 ring-white/5">
                <kbd className="mono rounded-md bg-slate-800 px-2 py-0.5 text-[11px] font-semibold text-slate-200">{k}</kbd>
                <span className="text-slate-400">{v}</span>
              </div>
            ))}
          </div>
        </Section>
      </div>

      <div className="flex flex-col gap-4">
        <Section icon="cube" title={`Puzzle catalog (${PUZZLE_CATALOG.length})`}>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[460px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-white/10 text-[11px] uppercase tracking-wider text-slate-500">
                  <th className="py-2 pr-2 font-semibold">Puzzle</th>
                  <th className="py-2 pr-2 font-semibold">Stickers</th>
                  <th className="py-2 pr-2 font-semibold">Solver</th>
                  <th className="py-2 font-semibold">Patterns</th>
                </tr>
              </thead>
              <tbody>
                {PUZZLE_CATALOG.map((p) => (
                  <tr key={p.id} className="border-b border-white/5 align-top">
                    <td className="py-2 pr-2">
                      <div className="font-semibold text-slate-100">{p.name}</div>
                      <div className="text-[11px] text-slate-500">{p.tagline}</div>
                    </td>
                    <td className="mono py-2 pr-2 text-slate-300">{stickerCounts.get(p.id) ?? '—'}</td>
                    <td className="py-2 pr-4 text-slate-300">
                      <div className="font-medium text-cyan-200">{METHOD_LABEL[solverMethodFor(p.id)]}</div>
                      <div className="text-[11px] text-slate-500">{p.solver}</div>
                    </td>
                    <td className="mono py-2 text-center text-slate-300">{perPuzzle.get(p.id) ?? 0}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>

        <Section icon="layers" title="Solver engines & honesty notes">
          <ul className="list-disc space-y-2 pl-5">
            <li>
              <span className="font-semibold text-slate-100">2×2:</span> anchor-normalised exact table over the remaining seven corners (after fixing
              one anchor corner by setup moves), built in the browser worker; optimal solutions.
            </li>
            <li>
              <span className="font-semibold text-slate-100">3×3:</span> own pure-TypeScript two-phase Kociemba implementation with coordinate pruning
              tables, run in the Web Worker.
            </li>
            <li>
              <span className="font-semibold text-slate-100">Void Cube:</span> own solver that considers all 24 hidden-centre colour frames, tries
              parity-changing slice prefixes, validates the resulting 3×3 state and solves it with the Kociemba engine.
            </li>
            <li>
              <span className="font-semibold text-slate-100">4×4 / 5×5 / 6×6:</span> own reduction solver. Stage 1 solves corners (and midges on odd
              cubes) via Kociemba/2×2. Stage 2 normalises wing parity with a single inner-slice quarter turn, solves each wing orbit as labelled
              pieces via conjugated pure 3-cycle commutators, then solves centres as colour permutations.
            </li>
            <li>
              <span className="font-semibold text-slate-100">Dino Cube:</span> bidirectional breadth-first search with a 12-wing permutation + flip
              packed ranking.
            </li>
            <li>
              <span className="font-semibold text-slate-100">Tower 2×2×3, Skewb, Ivy Cube, Pyraminx:</span> complete exact distance tables built with
              BFS over piece permutation/orientation coordinates, giving optimal move counts (Pyraminx tips are then solved in a free-tip pass).
            </li>
            <li>
              <span className="font-semibold text-slate-100">Megaminx / Kilominx / Kilominx (no centres):</span> dedicated solvers. The Megaminx
              solver and the small corner-only Kilominx engine use the vendored <span className="mono">cubing</span> runtime (including xyzzy&apos;s
              kilosolver) copied into <span className="mono">public/cubing</span>; the sticker-state conversion, x2 frame expansion for centreless
              Kilominx and verification are implemented here. No Rust/WASM solvers of our own are used — the big-cube, 2×2, 3×3, Void, Dino, Tower,
              Skewb, Ivy and Pyraminx engines are pure TypeScript.
            </li>
            <li>
              Every solver result is replayed on the original sticker state and rejected unless the result is strictly solved. There are no fake
              solvers: a puzzle without a working engine would report that honestly instead of returning a bogus sequence.
            </li>
          </ul>
        </Section>

        <Section icon="sparkles" title="Privacy, offline use & credits">
          <p>
            Everything runs locally in your browser: no analytics, no uploads, no external network requests. Solver tables, camera frames and photos
            never leave the device. Solved states and the pattern library keep working offline once the app has been loaded (a service worker
            precaches the production build). Megaminx/Kilominx tables requested by the vendored runtime are fetched from this app&apos;s own static{' '}
            <span className="mono">/cubing</span> folder and cached by the browser.
          </p>
          <ul className="list-disc space-y-1.5 pl-5 text-xs text-slate-400">
            <li>Built with React, Vite, Tailwind CSS, Three.js / React Three Fiber / Drei, Zustand, idb and our own pure-TypeScript engines.</li>
            <li>
              Megaminx &amp; Kilominx solving uses <span className="font-semibold">cubing.js</span> (© cubing, MPL-2.0 OR GPL-3.0-or-later), including
              xyzzy&apos;s kilosolver (GPL-3.0) as bundled there.
            </li>
            <li>Three.js, React Three Fiber and Drei are MIT-licensed; React and Zustand are MIT; idb is ISC.</li>
            <li>The app UI, puzzle definitions, diagnostic engine, scanner, editors, 2D/3D playback and pattern library are original to this project.</li>
          </ul>
          <p className="text-xs text-slate-400">
            Status: all listed puzzles have a working, verified solver; solutions marked “optimal” come from complete distance tables. Pattern names
            describe the visual family of the stored state, and each pattern shows its exact move sequence and move count — open any card to inspect
            the algorithm rather than relying on the name.
          </p>
        </Section>
      </div>
    </div>
  );
}
