// The whole-group horizon test in autoHorizon: when one level direction
// misses the horizon the others share, and when such a miss is not a lead.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoHorizon } from '../src/vanish.js';
import { normalizer, vanishingPointH } from '../src/perspective.js';

const W = 1600;
const H = 1000;
const N = normalizer(W, H);

function rng(seed) {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

/** A group of n edges, 120 px long, scattered over the frame and aimed at vp
 *  with a little angular noise. */
function group(vp, { n = 30, vertical = false, seed = 1 } = {}) {
  const r = rng(seed);
  const segments = [];
  for (let i = 0; i < n; i++) {
    const m = { x: 100 + r() * (W - 200), y: 100 + r() * (H - 200) };
    const t = Math.atan2(vp.y - m.y, vp.x - m.x) + (r() - 0.5) * 0.004;
    const d = { x: 60 * Math.cos(t), y: 60 * Math.sin(t) };
    segments.push({ a: { x: m.x - d.x, y: m.y - d.y }, b: { x: m.x + d.x, y: m.y + d.y }, length: 120 });
  }
  const vph = vanishingPointH(segments, N);
  return { segments, vph, vp: N.from(vph), vertical, support: n * 120 };
}

// A camera tilted a little down: the horizon at y=430, the upright edges
// meeting far below, square under the image centre.
const HZ = 430;
const level = [{ x: -1400, y: HZ }, { x: 3000, y: HZ }, { x: 1250, y: HZ }];
const scene = (extra, vert = { x: 800, y: 500 + 640000 / 70 }) => [
  group(vert, { vertical: true, n: 40, seed: 9 }),
  ...level.map((vp, i) => group(vp, { seed: i + 2 })),
  ...extra.map((vp, i) => group(vp, { seed: i + 20 })),
];

test('one level direction far off the shared horizon is a lead', () => {
  const g = scene([{ x: -300, y: 100 }]);
  const r = autoHorizon(g, W, H, { regions: false });
  assert.equal(r.status, 'bad');
  assert.deepEqual(r.flagged, [4]);
});

test('a horizon that is not square to the upright edges is not used', () => {
  // The same lines, but the upright edges lean as if the ground were tilted
  // 20 degrees across the frame: the level groups cannot be level.
  const g = scene([{ x: -300, y: 100 }], { x: 800 + 3300, y: 500 + 9100 });
  const r = autoHorizon(g, W, H, { regions: false });
  assert.deepEqual(r.flagged, []);
  assert.notEqual(r.status, 'bad');
});

test('a slope along a heading the scene also shows level is not a lead', () => {
  // Straight above the point at x=1250: a ramp or a street rising that way.
  const r = autoHorizon(scene([{ x: 1250, y: 100 }]), W, H, { regions: false });
  assert.deepEqual(r.flagged, []);
});

test('no lead when another level direction misses the horizon too', () => {
  const r = autoHorizon(scene([{ x: -300, y: 100 }, { x: 2400, y: 900 }]), W, H, { regions: false });
  assert.deepEqual(r.flagged, []);
});
