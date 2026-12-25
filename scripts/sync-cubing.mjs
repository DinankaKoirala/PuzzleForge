// Copies the static cubing runtime into public/cubing and creates a patched
// kilosolver module (cubing's vendored xyzzy kilominx solver) with extra exports.
// Run with: node scripts/sync-cubing.mjs
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const src = path.join(root, 'node_modules/cubing/dist/lib/cubing');
const dst = path.join(root, 'public/cubing');
fs.rmSync(dst, { recursive: true, force: true });
fs.cpSync(src, dst, { recursive: true });

// The browser build of cubing imports the bare specifier "random-uint-below".
// Bare specifiers only resolve through an import map on the page, and workers do
// not inherit one, so we vendor the module and rewrite every reference to a
// relative URL that works in both the window and worker realms.
const vendorDir = path.join(dst, 'vendor');
fs.mkdirSync(vendorDir, { recursive: true });
const randomVendor = path.join(vendorDir, 'random-uint-below.js');
fs.copyFileSync(path.join(root, 'node_modules/random-uint-below/dist/esm/index.js'), randomVendor);
const walkJs = (dir) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (full !== vendorDir) walkJs(full);
    } else if (entry.name.endsWith('.js')) {
      let code = fs.readFileSync(full, 'utf8');
      if (!code.includes('"random-uint-below"') && !code.includes("'random-uint-below'")) continue;
      const rel = path.relative(path.dirname(full), randomVendor).split(path.sep).join('/');
      const spec = rel.startsWith('.') ? rel : `./${rel}`;
      const before = code;
      code = code.replace(/(from\s*|import\s*\(\s*|import\s+)["']random-uint-below["']/g, `$1"${spec}"`);
      if (code !== before) fs.writeFileSync(full, code, 'utf8');
    }
  }
};
walkJs(dst);

const kiloChunk = path.join(dst, 'chunks/search-dynamic-solve-kilominx-EHAUQJXS.js');
let kilo = fs.readFileSync(kiloChunk, 'utf8');
kilo = kilo.replace(/import \{\s*Alg\s*\} from "\.\/chunk-QZK3M7IM\.js";/, 'class Alg { constructor(s) { this.s = s; } toString() { return this.s; } }');
kilo = kilo.replace(/import \{ randomUIntBelow \} from "random-uint-below";/, 'const randomUIntBelow = () => 0; // unused: only random_state() needs it');
kilo = kilo.replace(
  /\nexport \{\s*getRandomKilominxScramble\s*\};/,
  '\nexport { getRandomKilominxScramble, solve as solveKilominxState, moves as kiloMoves, moves_full as kiloMovesFull, move_names as kiloMoveNames, compose_o as kiloCompose, move_x2 as kiloMoveX2 };',
);
if (!kilo.includes('solveKilominxState')) throw new Error('kilosolver patch failed');
// kilosolver.js lives one level higher than the chunk it is generated from, so fix its vendor URL.
kilo = kilo.replaceAll('../vendor/random-uint-below.js', './vendor/random-uint-below.js');
fs.writeFileSync(path.join(dst, 'kilosolver.js'), kilo);
console.log('public/cubing synced; kilosolver.js written');
