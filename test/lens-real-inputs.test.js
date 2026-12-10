import { test } from 'node:test';
import assert from 'node:assert/strict';
import { undistort, distort, measureDistortion, bowFraction } from '../src/lens.js';
import { plainCard } from '../src/plain.js';

const W = 1200, H = 800;

// Straight scene lines, spread over the frame, none through the centre.
function sceneLines(w, h) {
  const L = [];
  for (const fy of [0.12, 0.25, 0.75, 0.88]) L.push([{ x: 0.08 * w, y: fy * h }, { x: 0.92 * w, y: fy * h }]);
  for (const fx of [0.1, 0.22, 0.78, 0.9]) L.push([{ x: fx * w, y: 0.08 * h }, { x: fx * w, y: 0.92 * h }]);
  L.push([{ x: 0.1 * w, y: 0.45 * h }, { x: 0.55 * w, y: 0.08 * h }]);
  L.push([{ x: 0.5 * w, y: 0.92 * h }, { x: 0.92 * w, y: 0.5 * h }]);
  return L;
}

// The scene through a division-model lens whose centre is (cx, cy) and whose
// half-diagonal is R: a crop of a larger photo when the centre is not w/2, h/2.
function bent(k, w, h, cx, cy, R, n = 60) {
  return sceneLines(w, h).map(([a, b]) => {
    const pts = [];
    for (let i = 0; i <= n; i++) {
      const px = a.x + ((b.x - a.x) * i) / n, py = a.y + ((b.y - a.y) * i) / n;
      const x = (px - cx) / R, y = (py - cy) / R, ru = Math.hypot(x, y);
      const rd = ru < 1e-12 ? 0 : (2 * ru) / (1 + Math.sqrt(1 - 4 * k * ru * ru));
      pts.push(ru < 1e-12 ? { x: px, y: py } : { x: cx + (x / ru) * rd * R, y: cy + (y / ru) * rd * R });
    }
    return pts.filter((p) => p.x >= 0 && p.x <= w && p.y >= 0 && p.y <= h);
  });
}

function piecewise(chains, piece = 6) {
  const segs = [];
  for (const pts of chains) {
    for (let i = 0; i + piece <= pts.length - 1; i += piece) {
      const a = pts[i], b = pts[i + piece];
      segs.push({ a, b, length: Math.hypot(b.x - a.x, b.y - a.y) });
    }
  }
  return segs;
}

test('off-centre crop of a barrel photo is not reported as straight', () => {
  // The lower part of a wide photo: the lens centre is at 20% of the crop's
  // height. The centred model cannot straighten every edge; its estimate is
  // clearly not zero (well above minK) yet too uncertain to correct with.
  const R = Math.hypot(W, 1.6 * H) / 2;
  const r = measureDistortion(piecewise(bent(-0.1, W, H, W / 2, 0.2 * H, R)), W, H);
  assert.ok(Math.abs(r.k1) >= 0.03, `k1 ${r.k1}`);
  assert.notEqual(r.reason, 'straight', `k1 ${r.k1} ± ${r.sigma}`);
  assert.equal(r.significant, false);
  assert.equal(r.measured, false);
});

test('a centred lens that is straight within measurement still passes', () => {
  const r = measureDistortion(piecewise(bent(0, W, H, W / 2, H / 2, Math.hypot(W, H) / 2)), W, H);
  assert.equal(r.reason, 'straight');
  assert.equal(r.measured, true);
});

test('phone ultra-wide strength barrel, landscape and portrait, is measured and corrected', () => {
  for (const [w, h] of [[W, H], [H, W]]) {
    const r = measureDistortion(piecewise(bent(-0.4, w, h, w / 2, h / 2, Math.hypot(w, h) / 2)), w, h);
    assert.equal(r.reason, 'barrel');
    assert.ok(Math.abs(r.k1 + 0.4) < 0.01, `${w}x${h} k1 ${r.k1}`);
    assert.ok(Number.isFinite(r.bow) && r.bow > 0);
  }
});

test('barrel beyond the model range is not corrected', () => {
  const r = measureDistortion(piecewise(bent(-0.75, W, H, W / 2, H / 2, Math.hypot(W, H) / 2)), W, H);
  assert.equal(r.significant, false);
  assert.equal(r.measured, false);
});

test('undistort/distort round trip holds over the frame at the strongest k', () => {
  for (const k of [-0.6, 0.6]) {
    for (const [w, h] of [[W, H], [H, W]]) {
      for (let x = 0; x <= w; x += w / 8) for (let y = 0; y <= h; y += h / 8) {
        const u = undistort({ x, y }, k, w, h);
        assert.ok(Number.isFinite(u.x) && Number.isFinite(u.y));
        const d = distort(u, k, w, h);
        assert.ok(d && Math.hypot(d.x - x, d.y - y) < 1e-6, `k ${k} at ${x},${y}`);
      }
      assert.ok(Number.isFinite(bowFraction(k, w, h)));
    }
  }
});

test('degenerate input gives no NaN', () => {
  for (const [w, h] of [[0, 0], [1, 1], [W, H]]) {
    const r = measureDistortion([], w, h);
    assert.equal(r.measured, false);
    assert.equal(r.k1, null);
  }
  const zero = { a: { x: 10, y: 10 }, b: { x: 10, y: 10 }, length: 0 };
  const r = measureDistortion([zero, zero], W, H, { gray: new Float32Array(W * H) });
  assert.equal(r.measured, false);
});

test('plain text for a corrected lens does not call every bend wide-angle', () => {
  // A corrected pincushion lens (typical of tele zooms) must not be described
  // as a wide-angle lens.
  const items = [{ check: 'perspective', key: 'lens', status: 'info', data: { corrected: true, measured: true }, text: '' }];
  const card = plainCard('perspective', items);
  const said = card.body.join(' ');
  assert.match(said, /lens bends straight lines/);
  assert.doesNotMatch(said, /as wide-angle lenses do/);
});
