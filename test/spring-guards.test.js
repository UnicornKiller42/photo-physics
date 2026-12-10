// The spring must never leave a frame loop running: bad numbers settle or stop.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const frames = [];
globalThis.requestAnimationFrame = (f) => frames.push(f);
globalThis.cancelAnimationFrame = () => {};
globalThis.window = { matchMedia: () => ({ matches: false }) };
const { spring } = await import('../src/spring.js');

/** Runs queued frames 16 ms apart; returns how many ran. */
function run(limit = 2000) {
  let t = 1000;
  let n = 0;
  while (frames.length && n < limit) {
    t += 16;
    frames.shift()(t);
    n++;
  }
  return n;
}

test('a normal spring arrives and stops asking for frames', () => {
  let done = 0;
  let last = null;
  spring([0], [100], (v) => { last = v; }, { onDone: () => done++ });
  assert.ok(run() < 2000);
  assert.deepEqual(last, [100]);
  assert.equal(done, 1);
});

test('a NaN start or velocity jumps to the target instead of looping', () => {
  for (const [from, velocity] of [[[NaN], undefined], [[0], [Infinity]]]) {
    let done = 0;
    let last = null;
    spring(from, [50], (v) => { last = v; }, { velocity, onDone: () => done++ });
    assert.ok(run() < 5, 'settles on the first frame');
    assert.deepEqual(last, [50]);
    assert.equal(done, 1);
  }
});

test('a response of 0 or a non-finite target ends the loop', () => {
  let done = 0;
  spring([0], [10], () => {}, { response: 0, onDone: () => done++ });
  assert.ok(run() < 5);
  const seen = [];
  spring([0], [Infinity], (v) => seen.push(v[0]), { onDone: () => done++ });
  assert.ok(run() < 2000, 'no endless frame loop');
  assert.ok(seen.every(Number.isFinite), 'never hands NaN to the caller');
  assert.equal(done, 2);
});

test('a long gap between frames (a background tab) moves no further than one clamped step', () => {
  const seen = [];
  spring([0], [100], (v) => seen.push(v[0]));
  frames.shift()(1000);
  frames.shift()(1000 + 60_000);
  assert.ok(seen.every((x) => Number.isFinite(x) && x >= 0 && x < 110));
  frames.length = 0;
});
