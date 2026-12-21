// The horizon check passes while every vanishing point lies within the
// tolerance of the fitted horizon (1.5 degrees by default, as the app calls
// it) and fails just past it. The fixtures elsewhere miss by hundredths of a
// degree or by many degrees, so a rule of "twice the tolerance" passed them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeHorizon } from '../src/perspective.js';

const W = 1600;
const H = 1000;

// A camera direction az degrees to the side and el degrees up.
const dir = (az, el) => {
  const a = (az * Math.PI) / 180, e = (el * Math.PI) / 180;
  return [Math.cos(e) * Math.sin(a), Math.sin(e), Math.cos(e) * Math.cos(a)];
};
// Three directions 30 degrees apart, the middle one raised: the fitted
// horizon then misses it by 0.6 of the rise, the largest miss of the three.
const three = (rise) => [dir(-30, 0), dir(0, rise), dir(30, 0)];

test('the default horizon tolerance is 1.5 degrees, at the edge', () => {
  for (const [rise, status] of [[2.45, 'ok'], [2.55, 'bad']]) {
    const r = analyzeHorizon(three(rise), W, H);
    const miss = Math.max(...r.errors);
    assert.ok(Math.abs(miss - 1.5) < 0.05, `miss ${miss} at rise ${rise}`);
    assert.equal(r.status, status, `miss ${miss.toFixed(3)} degrees`);
  }
});

test('a given tolerance is the allowed miss itself, not twice it', () => {
  for (const [rise, status] of [[1.6, 'ok'], [1.7, 'bad']]) {
    const r = analyzeHorizon(three(rise), W, H, 1);
    const miss = Math.max(...r.errors);
    assert.ok(Math.abs(miss - 1) < 0.05, `miss ${miss} at rise ${rise}`);
    assert.equal(r.status, status, `miss ${miss.toFixed(3)} degrees`);
  }
});
