// A reflection pair only a few pixels long (an object right at the
// waterline) cannot say which way it runs: each of its two points can sit a
// couple of pixels from where it was meant, so the pair can come out the
// other way round. Such a pair still counts as a line through the meeting
// point, but not as reversed. Longer pairs keep the direction check.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeGroup } from '../src/perspective.js';

const W = 1000, H = 1000;
const P = (a, deg = 2) => a.map(([ax, ay, bx, by]) => ({ a: { x: ax, y: ay }, b: { x: bx, y: by }, deg }));
const O = { oriented: true };

// Four posts over still water, object first, reflection below.
const posts = [[100, 100, 100, 400], [300, 120, 300, 380], [700, 100, 700, 400], [900, 150, 900, 350]];

for (const len of [1, 2, 3, 4, 5, 6]) {
  test(`a pair ${len} px long marked upwards at the waterline is not called reversed`, () => {
    // Object at the waterline: its reflection a few pixels off, misplaced
    // above it rather than below.
    const r = analyzeGroup(P([...posts, [500, 500, 500, 500 - len]]), W, H, O);
    assert.equal(r.status, 'ok', JSON.stringify({ reversed: r.reversed, errors: r.errors }));
    assert.ok(!(r.reversed || []).includes(4));
  });
}

test('a short pair still has to lie along the meeting point as a line', () => {
  // 5 px long but 3 px sideways: 31 degrees off the verticals.
  const r = analyzeGroup(P([...posts, [500, 500, 503, 504]]), W, H, O);
  assert.equal(r.status, 'bad');
  assert.ok(r.bad.includes(4));
});

test('a reversed pair long enough to show its direction is still caught', () => {
  for (const len of [7, 12, 40]) {
    const r = analyzeGroup(P([...posts, [500, 500, 500, 500 - len]]), W, H, O);
    assert.equal(r.status, 'bad', `${len} px`);
    assert.deepEqual(r.reversed, [4], `${len} px`);
    assert.deepEqual(r.outliers, [4], `${len} px`);
  }
});

test('short pairs do not outvote long ones on which way the pairs run', () => {
  // Three short pairs marked upwards and two long ones downwards: the long
  // ones say which way the surface lies, and nothing is reversed.
  const shorts = [[200, 600, 200, 597], [400, 600, 400, 598], [600, 600, 600, 596]];
  const r = analyzeGroup(P([[100, 100, 100, 400], [900, 100, 900, 400], ...shorts]), W, H, O);
  assert.equal(r.status, 'ok', JSON.stringify(r.reversed));
  // Parallel verticals meet at infinity; the pairs head down (+y) towards it.
  assert.ok(r.vph[1] > 0, 'the pairs head down, the way the long ones run');
});
