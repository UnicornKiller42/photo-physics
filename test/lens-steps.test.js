import { test } from 'node:test';
import assert from 'node:assert/strict';
import { distortionSteps, measureDistortion } from '../src/lens.js';
import { detectSegments } from '../src/segments.js';

// distortionSteps is measureDistortion cut into steps for runAuto: it must
// hand back control often (inside the blur and the chain loop) and end with
// the same result as the sync function.
const W = 480, H = 320;

// A grey image of dark straight scene edges through a barrel lens.
function scene(k) {
  const g = new Float32Array(W * H).fill(200);
  const cx = W / 2, cy = H / 2, R = Math.hypot(W, H) / 2;
  const lines = [];
  for (const fy of [0.12, 0.25, 0.75, 0.88]) lines.push([0.06 * W, fy * H, 0.94 * W, fy * H]);
  for (const fx of [0.1, 0.22, 0.78, 0.9]) lines.push([fx * W, 0.06 * H, fx * W, 0.94 * H]);
  for (const [ax, ay, bx, by] of lines) {
    for (let i = 0; i <= 4000; i++) {
      const px = ax + ((bx - ax) * i) / 4000, py = ay + ((by - ay) * i) / 4000;
      const x = (px - cx) / R, y = (py - cy) / R, ru = Math.hypot(x, y);
      const rd = (2 * ru) / (1 + Math.sqrt(1 - 4 * k * ru * ru));
      const qx = Math.round(cx + (x / ru) * rd * R), qy = Math.round(cy + (y / ru) * rd * R);
      for (let d = -1; d <= 1; d++) {
        const ix = ax === bx ? qx + d : qx, iy = ax === bx ? qy : qy + d;
        if (ix >= 0 && ix < W && iy >= 0 && iy < H) g[iy * W + ix] = 40;
      }
    }
  }
  return g;
}

test('distortionSteps yields along the way and matches measureDistortion', () => {
  for (const k of [-0.15, 0]) {
    const gray = scene(k);
    const segs = detectSegments(gray, W, H);
    const steps = distortionSteps(segs, W, H, { gray });
    let n = 0, r;
    while (!(r = steps.next()).done) n++;
    assert.ok(n > 4, `only ${n} steps`);
    const sync = measureDistortion(segs, W, H, { gray });
    assert.ok(sync.chains > 0, 'the scene gives edge chains');
    assert.deepEqual(r.value, sync);
  }
});
