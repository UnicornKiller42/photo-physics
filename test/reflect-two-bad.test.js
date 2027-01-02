// Two bad marks among five: no single one explains the miss, so no culprit
// is named; but the lines that do meet must not be called off because the
// two bad ones drag the least-squares point.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeGroup } from '../src/perspective.js';

const W = 1000, H = 1000;
const P = (a, deg = 2) => a.map(([ax, ay, bx, by]) => ({ a: { x: ax, y: ay }, b: { x: bx, y: by }, deg }));

test('with two bad pairs, only those two are called off', () => {
  // R1 to R4 straight down (still water seen level); R5 and R6 lean 18°.
  // Before, the least-squares point listed R1, R3, R4 and R5 as off, but not
  // R2 (parallel to R1 and R3) nor R6, which leans as much as R5.
  const segs = P([[100, 100, 100, 400], [250, 100, 250, 400], [400, 100, 400, 400], [520, 120, 520, 380],
    [600, 100, 700, 400], [800, 100, 900, 400]]);
  const r = analyzeGroup(segs, W, H);
  assert.equal(r.status, 'bad');
  assert.deepEqual(r.bad, [4, 5]);
  assert.deepEqual(r.outliers, []);
  assert.ok(r.errors.slice(0, 4).every((e) => e < 1e-6));
});

test('with five lines, two bad ones are not singled out when other pairs could be', () => {
  // R2, R3 and R5 also meet within 2 degrees (three lines at 2 degrees
  // often do), so which two are bad is not clear, and the plain fit stays.
  const r = analyzeGroup(P([[100, 100, 100, 400], [300, 100, 300, 400], [500, 100, 500, 400], [600, 100, 700, 400], [800, 100, 850, 400]]), W, H);
  assert.equal(r.status, 'bad');
  assert.deepEqual(r.outliers, []);
  assert.ok(!r.refit);
});

test('when two different pairs of lines could be the bad ones, nothing changes', () => {
  // Six lines in two sets of three, each set meeting at its own point:
  // dropping two cannot leave four that meet, so the plain fit is reported.
  const a = [[100, 100, 100, 400], [300, 100, 300, 400], [500, 100, 500, 400]];
  const b = [[600, 100, 700, 400], [650, 100, 750, 400], [900, 100, 1000, 400]];
  const r = analyzeGroup(P([...a, ...b]), W, H);
  assert.equal(r.status, 'bad');
  assert.deepEqual(r.outliers, []);
});

test('the search stays fast for ten lines', () => {
  let s = 3;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const segs = Array.from({ length: 10 }, () => [rnd() * 1000, rnd() * 1000, rnd() * 1000, rnd() * 1000]);
  // The quickest of five, so one busy moment doesn't count.
  const ms = Math.min(...Array.from({ length: 5 }, () => {
    const t0 = performance.now();
    assert.equal(analyzeGroup(P(segs), W, H).status, 'bad');
    return performance.now() - t0;
  }));
  assert.ok(ms < 300, `${ms.toFixed(0)} ms`);
});
