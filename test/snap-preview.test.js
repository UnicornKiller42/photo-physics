import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { snapToEdge, snapCell } from '../src/snap.js';

// Two equally strong vertical edges: dark | bright between columns 7 and 8,
// bright | dark between columns 14 and 15. Their pixel centres (8.5 and 14.5)
// are equally far from x = 11.5, so a point near there sits on the tie.
const W = 24, H = 20;
const gray = new Float32Array(W * H);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) gray[y * W + x] = x >= 8 && x < 15 ? 220 : 20;

// The loupe's preview: refined once per key, then reused while the finger
// stays on that key. The key is the pixel the snap itself searches from.
function loupe() {
  let cache = {};
  return (p) => {
    const c = snapCell(p);
    const k = `${c.x},${c.y}`;
    if (cache.k !== k) cache = { k, q: snapToEdge(gray, W, H, p, 6) };
    return cache.q;
  };
}

test('the loupe preview is where the point snaps on release, even on a near tie', () => {
  // 11.3 and 11.7 round to the same pixel (12) but lie either side of the tie;
  // 11.6 and 12.4 also round alike but fall in different pixels.
  const paths = [
    [{ x: 11.3, y: 10.5 }, { x: 11.7, y: 10.5 }],
    [{ x: 11.7, y: 10.5 }, { x: 11.3, y: 10.5 }],
    [{ x: 11.6, y: 10.2 }, { x: 12.4, y: 10.8 }],
  ];
  for (const path of paths) {
    const preview = loupe();
    for (const p of path) assert.deepEqual(preview(p), snapToEdge(gray, W, H, p, 6), `at ${p.x},${p.y}`);
  }
  // A finer sweep across the tie, both directions.
  const xs = Array.from({ length: 61 }, (_, i) => 9 + i * 0.1);
  for (const order of [xs, [...xs].reverse()]) {
    const preview = loupe();
    for (const x of order) {
      const p = { x, y: 10.37 };
      assert.deepEqual(preview(p), snapToEdge(gray, W, H, p, 6), `at x=${x.toFixed(2)}`);
    }
  }
});

test('points in the same pixel snap to the same place', () => {
  for (const [a, b] of [[{ x: 11.05, y: 10.05 }, { x: 11.95, y: 10.95 }], [{ x: 8.01, y: 3.5 }, { x: 8.99, y: 3.2 }]]) {
    assert.deepEqual(snapCell(a), snapCell(b));
    assert.deepEqual(snapToEdge(gray, W, H, a, 6), snapToEdge(gray, W, H, b, 6));
  }
});

test('the loupe keys its snap preview on the same pixel the snap searches from', () => {
  const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
  const at = src.indexOf('function drawLoupe() {');
  assert.ok(at >= 0, 'drawLoupe not found');
  const body = src.slice(at, src.indexOf('\n}\n', at));
  assert.match(body, /snapCell\(ip\)/);
  assert.doesNotMatch(body, /Math\.round\(ip\./);
});
