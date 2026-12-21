// A hand-edited analysis may carry a shadow or reflection tolerance off the
// slider's half-degree steps, such as 2.3. The slider can only show 2.5, so
// the caption, the slider and the value the check uses must all be one step.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseAnalysis, FORMAT } from '../src/report.js';

const P = { x: 1, y: 1 }, Q = { x: 9, y: 4 };
const open = (tolerance) => parseAnalysis({
  format: FORMAT,
  shadows: [{ kind: 'cast', shadow: P, object: Q, tolerance }, { kind: 'attached', point: P, litSide: Q, tolerance }],
  reflections: [{ object: P, reflection: Q, tolerance }],
});

test('an off-step shadow or reflection tolerance is read onto the slider\'s half-degree step', () => {
  for (const [given, step] of [[2.3, 2.5], [2.2, 2], [2.25, 2.5], [0.7, 0.5], [7.74, 7.5], [3, 3], [0.1, 0.5]]) {
    const a = open(given);
    for (const deg of [a.shadows[0].deg, a.shadows[1].deg, a.reflections[0].deg]) assert.equal(deg, step, `${given}`);
  }
});

test('the slider and its caption show the very value the check uses', () => {
  const deg = open(2.3).reflections[0].deg;
  assert.equal(`±${deg.toFixed(1)}°`, '±2.5°');
  assert.equal((deg - 0.5) % 0.5, 0, 'a value the range input keeps as it is');
});

test('a top end that is no step is not passed, and lines keep their tolerance as written', () => {
  assert.equal(open(29.9).shadows[0].deg, 30);
  assert.equal(open(14.9).reflections[0].deg, 15);
  const g = parseAnalysis({ format: FORMAT, lineGroups: [{ name: 'A', lines: [{ a: P, b: Q, tolerance: 1.3 }] }] });
  assert.equal(g.groups[0].segments[0].deg, 1.3);
});
