# PuzzleForge

A fully client-side universal twisty-puzzle workbench: verified solvers for 14 puzzles, a physical-cube diagnostic/repair helper, a 122-pattern verified pattern library, linked 2D-net + 3D sticker editors, a webcam/photo sticker scanner, and 3D move playback.

Everything runs locally in the browser. There is no backend, no analytics, and no upload of puzzle states or camera images.

## Feature overview

- **Solve** — scramble, solve in a Web Worker, verify the returned algorithm on the original sticker state, and replay it in 3D with play / pause / resume / stop / single-step / reset, speed 0.25×–3×, move pills and progress.
- **Pattern Library** — 122 verified patterns across 13 categories. Every pattern stores its exact algorithm and the final sticker state computed by applying that algorithm to the solved puzzle; preview, favourite, filter/search, and animate any pattern from solved.
- **Editor** — one authoritative sticker state edited through either the 2D unfolded net or the 3D stage. Palette and remaining-sticker counters, undo/redo, clear, reset, validation, keyboard shortcuts.
- **Scanner** — webcam capture or photo upload per face using geometry-derived sticker templates, CIELAB + CIEDE2000 nearest-colour classification, k-means sampling, white-balance calibration, glare compensation, per-sticker confidence. Uncertain stickers block applying the scan until a human explicitly confirms or reassigns them.
- **Fix Physical Cube diagnostics** — colour counts, illegal colour pairs, missing/duplicate pieces, twists, flips, permutation parity, reachability/invariants, plain-language explanations with suggestions, and clickable sticker highlighting in both the 3D viewer and 2D net.
- **Persistence & offline** — solves, favourites and settings in IndexedDB; production build registers a generated service worker that precaches the app shell (and the vendored minx runtime assets). Installable PWA manifest.
- **Guide tab** — in-app documentation of puzzle notation, solver engines, integrity notes and credits.

## Supported puzzles and solvers

All 14 puzzles below have working solvers. Every returned sequence is replayed on the original state and the result must be strictly solved, otherwise the solve is rejected. Unsupported or impossible states are reported through diagnostics, never faked.

| Puzzle | Sticker state | Solver method | Notes |
| --- | --- | --- | --- |
| 2×2×2 Pocket Cube | 24 | `ida-star-table` | Own pure-TS exact distance table over the seven non-anchor corners. Optimal. |
| 3×3×3 Rubik's Cube | 54 | `kociemba` | Own pure-TS two-phase Kociemba with pruning tables. |
| 4×4, 5×5, 6×6 cubes | 96 / 150 / 216 | `reduction` | Own reduction solver: corners/midges, wing parity, wing orbits, centres. Not claimed optimal. |
| Void Cube 3×3 | 48 | `void-kociemba` | Tries all 24 hidden-centre colour frames and parity-changing slice prefixes, validates and solves via Kociemba. |
| Tower 2×2×3 | 24 | `ida-star-table` | Complete exact table over corners + edges. Optimal. |
| Pyraminx | 36 | `ida-star-table` | Complete exact table over main pieces + free-tip pass. |
| Skewb | 54 | `ida-star-table` | Complete exact table over the Skewb state space. Optimal. |
| Ivy Cube | 48 | `ida-star-table` | Complete exact table over corner + leaf permutations. Optimal. |
| Dino Cube | 48 | `bidirectional-bfs` | Own bidirectional BFS over 12-wing permutation + flip states. |
| Megaminx | 132 | `megaminx-sgs` | Vendored `cubing` runtime SGS solver (`public/cubing`). |
| Kilominx (with centres) | 72 | `macro-piecewise` | Vendored `cubing` runtime including xyzzy's kilosolver. |
| Kilominx (no centres) | 72 | `macro-piecewise` | x2 frame expansion for centreless input + vendored solver. |

### Honest limitations

- **Megaminx, Kilominx and Kilominx (no centres)** use the vendored `cubing.js` runtime copied into `public/cubing` (sync with `npm run sync-cubing`). They are real, verified solvers, but they are not reimplementations original to this project, and their table chunks are served from this app's own `/cubing` folder. After those chunks have been fetched once they are served from the browser cache; first use requires network access.
- **4×4–6×6** solutions are verified but not guaranteed minimal.
- **Diagnostics** can prove that a painted state violates a legal-move invariant and show the affected stickers, but they cannot in general identify which physical piece of a real cube is defective. Use the reported invariant, affected stickers and suggestions as guidance.
- **Void Cube** slice-prefix parity is shown as an informational note when corners and edges disagree, because hidden centres can change apparent slice parity; orientation-sum violations remain hard errors.
- **Scanner** requires `getUserMedia`, which browsers only expose on `https://` or `localhost`. Without a camera permission/device you can upload photos instead. Captures assume the puzzle is presented square-on to the guide (one face per capture, in the orientation shown by the guide overlay); heavy glare, shadow or colour casts can produce uncertain stickers that must be confirmed manually. The scanner deliberately never applies a scan with unresolved uncertainty.
- The **service worker** is generated for production builds only (`npm run build` / `npm run preview`); the Vite dev server does not register it.
- Pattern names describe the visual family of the stored state. Each pattern card and preview shows its exact move sequence and move count; inspect the algorithm rather than relying on the name.

## Architecture

```
src/
  core/
    puzzles/      definitions, geometry, moves, nets for all 14 puzzles
    solver/       registry, dispatch, verification, Kociemba, table solvers, reduction, minx adapters
    state.ts      authoritative Uint8Array sticker state, move application, strict-solve checks
    diagnostics.ts invariants, parity, colour/piece checks, plain-language reports
    patterns.ts   122 verified patterns with generated final states
    scramble.ts, rng.ts, geom.ts, db.ts (IndexedDB)
  workers/        solver Web Worker protocol + worker client with Node fallback
  scanner/        colour science (CIELAB, CIEDE2000), templates, sampling, classification
  store/          Zustand store: editing, undo/redo, solve flow, playback engine, persistence
  viewer/         Three.js/R3F geometry + interactive 3D viewer with quaternion move animation
  components/     Solve, Patterns, Editor, Scanner, Guide tabs; 2D NetView; PlaybackBar; panels
scripts/
  verify.ts       standalone verification of definitions, diagnostics, patterns, solvers, scanner
  sync-cubing.mjs copies the vendored cubing runtime into public/cubing
  vite-plugin-sw.ts generates dist/sw.js with hashed precache manifest
public/
  cubing/         vendored cubing.js runtime + kilosolver for Megaminx/Kilominx
  manifest.webmanifest, favicon.svg
tests/            Vitest suites + tests/e2e Playwright specs
```

Design rules:

- Sticker colour indices are the single source of truth. `perm[src] = dst` describes sticker movement for every puzzle; `UNPAINTED = 255` marks empty stickers in the editor.
- The store is the only place that mutates board state. 2D and 3D editors, the scanner, patterns and playback all read/write through store actions so the views can never diverge.
- Solvers run inside a dedicated Web Worker with progress messages. The worker imports the same verification code, so an invalid sequence is rejected before it reaches the UI.
- Playback commits mathematical state move-by-move; the 3D animation is visual only and is token-guarded so stale frames cannot corrupt state.

## Getting started

Requirements: Node.js 20+ and npm. Playwright e2e tests need Chromium (`npx playwright install chromium`).

```bash
npm install
npm run dev        # Vite dev server
npm run build      # typecheck + production build (also generates dist/sw.js)
npm run preview    # serve the production build locally
```

## Scripts

| Script | Purpose |
| --- | --- |
| `npm run dev` | Development server with HMR. |
| `npm run build` | `tsc --noEmit` then `vite build`, generating the offline service worker and precache manifest. |
| `npm run preview` | Preview the production build (use `-- --port 4173 --strictPort` for e2e). |
| `npm run typecheck` | TypeScript check only. |
| `npm test` | Vitest unit/regression suites (core, diagnostics, solvers, patterns, scanner, store). |
| `npm run test:e2e` | Playwright browser tests against the production build. |
| `npm run verify` | Standalone verification harness; supports `--only=scanner|diagnostics|solvers|patterns|definitions`. |
| `npm run sync-cubing` | Refresh the vendored `cubing` runtime files in `public/cubing`. |

## Testing

- **Unit / regression tests (`npm test`)** cover:
  - state/permutation algebra, puzzle definitions and invariants, scramble legality, net/geometry consistency;
  - diagnostics for every puzzle family including void orientation/parity and 5×5 corner↔midge parity;
  - real solver output for all 14 puzzles, replay verification, already-solved and impossible-state rejection;
  - pattern library counts, move validity and stored final states across all categories;
  - scanner colour science (CIEDE2000, white balance), template sampling and uncertainty handling;
  - store editing, undo/redo, diagnostics gating, solving and the playback engine.
- **Verification harness (`npm run verify`)** prints detailed pass/fail sections for definitions, diagnostics, patterns, solvers and scanner.
- **End-to-end browser tests (`npm run test:e2e`)** run on the built app (Playwright starts `npm run build && npm run preview -- --port 4173 --strictPort` unless a server is already on port 4173):
  - `tests/e2e/solve.spec.ts` — 3×3 solve + playback controls/speed, other solver families (2×2, Tower, Skewb, 5×5, Megaminx), impossible-state gating.
  - `tests/e2e/features.spec.ts` — pattern library search/favourites/category/cross-puzzle animation, 2D editor painting/undo/redo/keyboard/clear/validate, puzzle picker, guide and mobile layout.
  - `tests/e2e/scanner.spec.ts` — camera failure guidance, six uploaded synthetic face photos (one with an uncertain sticker that blocks applying until resolved), apply into the editor, validate, and solve.

Notes for e2e:

1. Run `npm run build` before `npm run test:e2e` (Playwright's webServer also builds automatically unless it reuses an existing server on port 4173). If you have an old preview server running, restart it so it serves the latest `dist/`.
2. Tests launch Chromium with software WebGL (`--use-gl=angle --use-angle=swiftshader --enable-unsafe-swiftshader`) so 3D scenes render without a GPU. This is slow — the full e2e suite can take several minutes.
3. The scanner spec generates its face photos in-browser with a 2D canvas at the scanner guide size (960×720, square guide = 70% of the shorter side) and feeds them through the real upload + classification path. No camera hardware is required.

## Credits & licences

- Megaminx / Kilominx solving uses vendored [cubing.js](https://github.com/cubing/cubing.js) (MPL-2.0 OR GPL-3.0-or-later), including xyzzy's kilosolver as bundled there. The vendored files live in `public/cubing`.
- Three.js, React Three Fiber and Drei (MIT), React and Zustand (MIT), idb (ISC), Tailwind CSS (MIT), Vite (MIT).
- UI, puzzle definitions, diagnostic engine, scanner, editors, 2D/3D playback and verification code are original to this project.
