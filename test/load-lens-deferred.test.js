// First load: src/lens.js (and src/segments.js behind it) is only needed to
// draw a lens-corrected horizon, which needs a photo open and the automatic
// check run. It comes with the photo modules instead of at startup.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const app = read('src/app.js');
const index = read('index.html');

test('src/app.js does not import src/lens.js statically', () => {
  assert.doesNotMatch(app, /^import[^;]*from '\.\/lens\.js';/m);
  assert.ok(app.includes("import('./lens.js')"));
});

test('the photo modules include src/lens.js, so drawing with a photo open can use it directly', () => {
  const m = app.match(/const loadPhotoModules = once\(\(\) => Promise\.all\(\[([^\]]+)\]\)\.then\(\(\[([^\]]+)\]\) => \{([\s\S]*?)\n\}\)\);/);
  assert.ok(m, 'loadPhotoModules found');
  const loads = m[1].split(',').map((x) => x.trim());
  const names = m[2].split(',').map((x) => x.trim());
  const i = loads.indexOf('loadLens()');
  assert.ok(i >= 0, 'loadLens() is one of the photo modules');
  assert.match(m[3], new RegExp(`lensMod = ${names[i]};`));
  // Every use of the lens module goes through lensMod, set above.
  assert.doesNotMatch(app, /(?<![.\w])horizonPath\(/);
  assert.ok(app.includes('lensMod.horizonPath('));
});

test('index.html no longer preloads src/lens.js or src/segments.js', () => {
  assert.ok(!index.includes('href="src/lens.js"'));
  assert.ok(!index.includes('href="src/segments.js"'));
});
