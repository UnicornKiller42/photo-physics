import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { measureDistortion, fitK1 } from '../src/lens.js';

// A lens just past the end of fitK1's range (kMax 0.6) used to pin the
// estimate to -0.600 with a bootstrap spread of exactly 0, shown as
// "k1 −0.600 ± 0.000": a false certainty about a value outside the range.

const W = 1200, H = 800;

function sceneLines(w, h) {
  const L = [];
  for (const fy of [0.12, 0.25, 0.75, 0.88]) L.push([{ x: 0.08 * w, y: fy * h }, { x: 0.92 * w, y: fy * h }]);
  for (const fx of [0.1, 0.22, 0.78, 0.9]) L.push([{ x: fx * w, y: 0.08 * h }, { x: fx * w, y: 0.92 * h }]);
  L.push([{ x: 0.1 * w, y: 0.45 * h }, { x: 0.55 * w, y: 0.08 * h }]);
  L.push([{ x: 0.5 * w, y: 0.92 * h }, { x: 0.92 * w, y: 0.5 * h }]);
  return L;
}

// The scene through a centred division-model lens.
function bent(k, w, h, n = 60) {
  const cx = w / 2, cy = h / 2, R = Math.hypot(w, h) / 2;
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

test('the old "−0.600 ± 0.000" excluded the true k1: a wider range finds it', () => {
  for (const k of [-0.61, -0.62, -0.63]) {
    const chains = bent(k, W, H);
    const wide = fitK1(chains, W, H, { kMax: 0.8, steps: 160 });
    assert.equal(wide.atBound, false);
    assert.ok(Math.abs(wide.k1 - k) < 0.005, `true ${k}, wide fit ${wide.k1}`);
    // The pinned estimate with its zero spread claimed -0.600 exactly; the
    // true value is outside any interval of that width.
    const pinned = fitK1(chains, W, H);
    assert.equal(pinned.k1, -0.6);
    assert.ok(Math.abs(wide.k1 - pinned.k1) > 0.005);
  }
});

test('a fit on the range bound is flagged and carries no finite uncertainty', () => {
  for (const k of [-0.61, -0.62, -0.63]) {
    const fit = fitK1(bent(k, W, H), W, H);
    assert.equal(fit.atBound, true, `k ${k}`);
    assert.equal(fit.sigma, Infinity, `k ${k}`);
  }
  const inside = fitK1(bent(-0.4, W, H), W, H);
  assert.equal(inside.atBound, false);
  assert.ok(Number.isFinite(inside.sigma) && inside.sigma < 0.05);
});

test('measureDistortion reports a lens past the bound as too strong, not corrected', () => {
  for (const k of [-0.61, -0.62, -0.63, -0.75]) {
    const r = measureDistortion(piecewise(bent(k, W, H)), W, H);
    assert.equal(r.atBound, true, `k ${k}`);
    assert.equal(r.reason, 'too-strong', `k ${k}`);
    assert.equal(r.measured, false);
    assert.equal(r.significant, false);
    assert.equal(r.sigma, null);
    assert.equal(r.k1, -0.6);
  }
  // Within the range nothing changes.
  const r = measureDistortion(piecewise(bent(-0.4, W, H)), W, H);
  assert.equal(r.reason, 'barrel');
  assert.ok(!r.atBound);
});

test('the lens note and stats show a limit, never "± 0.000", at the bound', () => {
  const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
  const item = src.slice(src.indexOf('function lensItem('), src.indexOf('function fmtK('));
  const stats = src.slice(src.indexOf('function renderLensStats('));
  assert.match(item, /L\.atBound \? `k1 beyond \$\{fmtK\(L\.k1\)\}`/);
  assert.match(item, /L\.atBound\s*\?\s*`Lens: the long edges bend more strongly/);
  assert.match(stats, /L\.atBound \? `beyond \$\{fmtK\(L\.k1\)\} \(model limit\)`/);
  assert.match(stats, /L\.atBound \? 'too strong to measure'/);
});
