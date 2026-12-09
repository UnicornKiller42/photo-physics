import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { parseAnalysis } from '../src/report.js';
import { analyzeShadows } from '../src/solver.js';
import { analyzeGroup } from '../src/perspective.js';
import { EXAMPLES, imageUrl, thumbUrl, analysisUrl } from '../src/examples.js';

const root = new URL('../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root));

// Re-run each saved analysis and compare it with the verdict the gallery shows.
function verdict(a) {
  const bad = [];
  if (a.shadows.length) {
    const c = { x: a.image.width / 2, y: a.image.height / 2 };
    if (!analyzeShadows(a.shadows, c).consistent) bad.push('shadows');
  }
  for (const g of a.groups) {
    if (analyzeGroup(g.segments, a.image.width, a.image.height).status === 'bad') bad.push('lines');
  }
  if (a.reflections.length && analyzeGroup(a.reflections, a.image.width, a.image.height).status === 'bad') bad.push('reflections');
  return bad.length ? 'bad' : 'ok';
}

for (const c of EXAMPLES.filter((e) => e.id !== 'sample')) {
  test(`example "${c.title}" gives the verdict the gallery shows`, () => {
    const a = parseAnalysis(JSON.parse(read(analysisUrl(c))));
    // Cases with no hand marks show only the automatic checks.
    const marks = a.shadows.length + a.groups.length + a.reflections.length;
    if (c.verdict === 'auto') assert.equal(marks, 0);
    else assert.equal(verdict(a), c.verdict);
  });

  test(`example "${c.title}" matches its image file`, () => {
    assert.ok(existsSync(new URL(thumbUrl(c), root)), 'thumbnail missing');
    const a = parseAnalysis(JSON.parse(read(analysisUrl(c))));
    const hash = createHash('sha256').update(read(imageUrl(c))).digest('hex');
    assert.equal(a.image.sha256, hash);
  });
}

test('the doctored bollard is named in the conflict', () => {
  const a = parseAnalysis(JSON.parse(read('examples/bollards-doctored.json')));
  const r = analyzeShadows(a.shadows, { x: 960, y: 639 });
  assert.ok(r.conflict.includes(4) || r.conflict.includes(5));
});
