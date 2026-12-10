import { test } from 'node:test';
import assert from 'node:assert/strict';
import { measureDistortion, fitK1 } from '../src/lens.js';

// Edges that are curved in the world (arches, wheels, a round building)
// can be so bent that no k1 in the model's range straightens any of them:
// every chain's misfit is capped at every k1, and the fit has no minimum.
// The search used to take the first grid value then, -0.6, and report
// "too strong" barrel distortion for a photo it had learned nothing about.

const W = 1200, H = 800;

// Arcs of a circle turning 30 degrees, placed off the centre, as points.
function arcs() {
  const out = [];
  const spots = [[250, 150], [950, 150], [250, 650], [950, 650], [600, 120], [600, 690], [150, 400], [1050, 400]];
  spots.forEach(([cx, cy], i) => {
    const r = 900, a0 = (i % 2 ? 1 : -1) * 0.26 + (i * Math.PI) / 4;
    const pts = [];
    for (let j = 0; j <= 40; j++) {
      const a = a0 - 0.26 + (0.52 * j) / 40;
      // Circle through (cx, cy) at the arc's middle.
      pts.push({ x: cx + r * (Math.cos(a) - Math.cos(a0)), y: cy + r * (Math.sin(a) - Math.sin(a0)) });
    }
    out.push(pts);
  });
  return out;
}

function piecewise(chains, piece = 4) {
  const segs = [];
  for (const pts of chains) {
    for (let i = 0; i + piece <= pts.length - 1; i += piece) {
      const a = pts[i], b = pts[i + piece];
      segs.push({ a, b, length: Math.hypot(b.x - a.x, b.y - a.y) });
    }
  }
  return segs;
}

test('chains no k1 straightens give no estimate, not the end of the range', () => {
  const fit = fitK1(arcs(), W, H);
  assert.equal(fit.atBound, false);
  assert.equal(fit.flat, true);
  assert.equal(fit.sigma, Infinity);
});

test('measureDistortion calls such edges inconsistent, without a k1', () => {
  const r = measureDistortion(piecewise(arcs()), W, H, { maxTurnDeg: 15 });
  assert.ok(r.chains >= 6, `${r.chains} chains`);
  assert.equal(r.reason, 'inconsistent');
  assert.equal(r.measured, false);
  assert.equal(r.significant, false);
  assert.ok(!r.atBound);
  assert.equal(r.k1, null);
  assert.equal(r.sigma, null);
});
