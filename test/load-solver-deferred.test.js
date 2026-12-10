// First load: src/solver.js (shadows) and src/perspective.js (lines,
// reflections, the horizon) only work on marks, and marks need a photo open.
// They come with the photo modules instead of at startup, like src/lens.js
// (test/load-lens-deferred.test.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const app = read('src/app.js');
const index = read('index.html');
const sw = read('sw.js');

const MODULES = {
  solver: { load: 'loadSolver()', mod: 'solverMod', names: ['analyzeShadows', 'clipPolygon', 'clampDeg'] },
  perspective: { load: 'loadPerspective()', mod: 'perspMod', names: ['analyzeGroup', 'analyzeHorizon', 'horizonSegment'] },
};

test('src/app.js does not import src/solver.js or src/perspective.js statically', () => {
  for (const file of Object.keys(MODULES)) {
    assert.doesNotMatch(app, new RegExp(`^import[^;]*from '\\./${file}\\.js';`, 'm'));
    assert.ok(app.includes(`import('./${file}.js')`), `src/app.js loads src/${file}.js with import()`);
  }
});

test('the photo modules include src/solver.js and src/perspective.js, so code with a photo open can use them directly', () => {
  const m = app.match(/const loadPhotoModules = once\(\(\) => Promise\.all\(\[([^\]]+)\]\)\.then\(\(\[([^\]]+)\]\) => \{([\s\S]*?)\n\}\)\);/);
  assert.ok(m, 'loadPhotoModules found');
  const loads = m[1].split(',').map((x) => x.trim());
  const names = m[2].split(',').map((x) => x.trim());
  for (const [file, { load, mod, names: fns }] of Object.entries(MODULES)) {
    const i = loads.indexOf(load);
    assert.ok(i >= 0, `${load} is one of the photo modules`);
    assert.match(m[3], new RegExp(`${mod} = ${names[i]};`), `${mod} is set from src/${file}.js`);
    // Every use goes through the module variable, set above.
    for (const fn of fns) {
      assert.doesNotMatch(app, new RegExp(`(?<![.\\w])${fn}\\(`), `${fn} is called through ${mod}`);
      assert.ok(app.includes(`${mod}.${fn}(`), `${mod}.${fn} is used`);
    }
  }
  assert.doesNotMatch(app, /(?<![.\w])LINE_DEG\b/, 'LINE_DEG is read through perspMod');
});

test('index.html no longer preloads them, but the service worker still caches them for offline use', () => {
  for (const file of Object.keys(MODULES)) {
    assert.ok(!index.includes(`href="src/${file}.js"`), `index.html does not preload src/${file}.js`);
    assert.ok(sw.includes(`'src/${file}.js'`), `sw.js still precaches src/${file}.js`);
  }
});
