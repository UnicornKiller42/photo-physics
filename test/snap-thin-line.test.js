import { test } from 'node:test';
import assert from 'node:assert/strict';
import { snapToEdge } from '../src/snap.js';

// Sobel is ~0 on the centre of a 1-px line and peaks one pixel either side,
// and peaks on both pixels beside a step edge. The snap must land on the line
// or the boundary, not on whichever peak the scan met first.
const W = 60, H = 60;

function verticalLine(col) {
  const g = new Float32Array(W * H).fill(255);
  for (let y = 0; y < H; y++) g[y * W + col] = 0;
  return g;
}

test('a 1-px vertical line snaps onto its centre from on and beside it', () => {
  const g = verticalLine(30); // covers x in [30, 31), centre 30.5
  for (const x of [28.5, 29.5, 30.0, 30.5, 30.9, 31.5, 32.5]) {
    const s = snapToEdge(g, W, H, { x, y: 20.5 }, 6);
    assert.equal(s.x, 30.5, `click x=${x} -> ${s.x}`);
    assert.equal(s.y, 20.5);
  }
});

test('a 1-px horizontal line snaps onto its centre from on and beside it', () => {
  const g = new Float32Array(W * H).fill(255);
  for (let x = 0; x < W; x++) g[30 * W + x] = 0;
  for (const y of [28.5, 29.5, 30.5, 31.5, 32.5]) {
    const s = snapToEdge(g, W, H, { x: 20.5, y }, 6);
    assert.equal(s.y, 30.5, `click y=${y} -> ${s.y}`);
    assert.equal(s.x, 20.5);
  }
});

test('a step edge snaps to the same x from either side', () => {
  const g = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) g[y * W + x] = x < 30 ? 0 : 255;
  const xs = [27.5, 29.2, 29.9, 30.1, 30.8, 32.5].map((x) => snapToEdge(g, W, H, { x, y: 20.5 }, 6).x);
  for (const x of xs) assert.equal(x, 30, `snapped xs ${xs}`);
});

test('a segment clicked at both ends of a joint comes out level', () => {
  const g = verticalLine(30);
  const a = snapToEdge(g, W, H, { x: 29.6, y: 5.5 }, 6);
  const b = snapToEdge(g, W, H, { x: 31.4, y: 55.5 }, 6);
  const deg = Math.abs(Math.atan2(b.x - a.x, b.y - a.y) * 180 / Math.PI);
  assert.ok(deg < 0.01, `skew ${deg} deg (${a.x} vs ${b.x})`);
});

test('radius below 1 leaves the point alone', () => {
  const g = verticalLine(30);
  for (const r of [0, 0.5, NaN]) assert.deepEqual(snapToEdge(g, W, H, { x: 29.3, y: 20.7 }, r), { x: 29.3, y: 20.7 });
});

test('a soft edge clicked on its middle stays there, and its mirror image mirrors', () => {
  // A blurred step whose 50% crossing is the centre of column 30 (x = 30.5).
  // Sobel peaks there with nearly equal neighbours on both sides: no side wins.
  const erf = (x) => {
    const t = 1 / (1 + 0.3275911 * Math.abs(x));
    const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
    return x >= 0 ? y : -y;
  };
  for (const sigma of [2.5, 3]) {
    const g = new Float32Array(W * H), m = new Float32Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const v = 255 * 0.5 * (1 + erf((x - 30) / (sigma * Math.SQRT2)));
      g[y * W + x] = v;
      m[y * W + (W - 1 - x)] = v;
    }
    for (const dx of [-0.3, 0, 0.3]) {
      assert.equal(snapToEdge(g, W, H, { x: 30.5 + dx, y: 20.5 }, 6).x, 30.5, `sigma ${sigma}`);
      assert.equal(snapToEdge(m, W, H, { x: 29.5 - dx, y: 20.5 }, 6).x, 29.5, `mirror, sigma ${sigma}`);
    }
  }
});
