// The app checks reflection pairs for direction (src/app.js fitGroup passes
// oriented: true). examples.test.js re-runs the saved examples without it, so
// here every example with reflections is run as the app runs it: the
// direction check must not change a verdict the gallery shows. The drawn
// sample has no saved file (src/demo.js draws it); its reeds are all marked
// top first, so they head one way, and its shifted reed misses as a line.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseAnalysis } from '../src/report.js';
import { analyzeGroup } from '../src/perspective.js';
import { EXAMPLES, analysisUrl } from '../src/examples.js';

const root = new URL('../', import.meta.url);

for (const c of EXAMPLES.filter((e) => e.id !== 'sample')) {
  const a = parseAnalysis(JSON.parse(readFileSync(new URL(analysisUrl(c), root))));
  if (!a.reflections.length) continue;
  test(`example "${c.title}": reflections keep their verdict with the direction check`, () => {
    const plain = analyzeGroup(a.reflections, a.image.width, a.image.height);
    const oriented = analyzeGroup(a.reflections, a.image.width, a.image.height, { oriented: true });
    assert.equal(oriented.status, plain.status);
    assert.deepEqual(oriented.reversed || [], []);
  });
}

test('the Tsov Er lake reflections all head one way and pass', () => {
  const c = EXAMPLES.find((e) => /Tsov Er/.test(e.title));
  assert.ok(c, 'the Tsov Er example');
  const a = parseAnalysis(JSON.parse(readFileSync(new URL(analysisUrl(c), root))));
  assert.ok(a.reflections.length >= 3);
  assert.equal(analyzeGroup(a.reflections, a.image.width, a.image.height, { oriented: true }).status, 'ok');
});
