// autoHorizon bootstraps each level group to get its sigma. A resample of a
// small group often holds fewer than 3 different edges, which fix no point:
// one edge allows any point on its line, two just their crossing. Those draws
// are redrawn, so a small but clean group keeps a small sigma and adding it
// to a scene does not change which group is named the odd one out.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoHorizon } from '../src/vanish.js';
import { vanishingPointH, normalizer } from '../src/perspective.js';

const W = 1600, H = 1200, f = 1100;
const N = normalizer(W, H);
const pitch = 0.12, yaw = 0.3;
const proj = ([x, y, z]) => {
  const x1 = x * Math.cos(yaw) - z * Math.sin(yaw), z1 = x * Math.sin(yaw) + z * Math.cos(yaw);
  const y2 = y * Math.cos(pitch) - z1 * Math.sin(pitch), z2 = y * Math.sin(pitch) + z1 * Math.cos(pitch);
  return { x: W / 2 + (f * x1) / z2, y: H / 2 - (f * y2) / z2, z: z2 };
};

// A rendered street scene: two level directions, a vertical one, a rogue
// direction tilted by `tilt`, and optionally a clean level group of 4 edges.
function scene(seed, tilt, small) {
  let s = seed;
  const r = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  const grp = (d, count, Lmin, Lmax, vertical = false) => {
    const segments = [];
    for (let guard = 0; segments.length < count && guard < 50000; guard++) {
      const c = [(r() - 0.5) * 40, (r() - 0.2) * 6, 15 + r() * 40];
      const L = Lmin + r() * (Lmax - Lmin);
      const a = proj(c), b = proj([c[0] + d[0] * L, c[1] + d[1] * L, c[2] + d[2] * L]);
      if (a.z < 1 || b.z < 1) continue;
      const n = () => (r() - 0.5) * 1.5;
      const A = { x: a.x + n(), y: a.y + n() }, B = { x: b.x + n(), y: b.y + n() };
      if ([A, B].some((p) => p.x < 0 || p.y < 0 || p.x > W || p.y > H)) continue;
      segments.push({ a: A, b: B, length: Math.hypot(B.x - A.x, B.y - A.y) });
    }
    const vph = vanishingPointH(segments, N);
    return { segments, vph, vp: N.from(vph), vertical, support: segments.reduce((t, x) => t + x.length, 0) };
  };
  const groups = [grp([1, 0, 0], 40, 1, 4), grp([0, 0, 1], 40, 1, 4), grp([0, 1, 0], 40, 1, 4, true), grp([1, tilt, -1], 30, 1, 4)];
  const four = grp([1, 0, 1], 4, 3, 6);
  if (small) groups.push(four);
  return groups;
}

test('a clean 4-edge level group gets a small sigma', () => {
  for (const seed of [1, 2, 3]) {
    const hz = autoHorizon(scene(seed, 0.12, true), W, H, { regions: false });
    const sigma = hz.sigmas[hz.flat.indexOf(4)];
    assert.ok(sigma < 1, `seed ${seed}: sigma ${sigma.toFixed(2)}° for a clean 4-edge group`);
  }
});

test('adding a small clean group does not change the flagged group', () => {
  const without = autoHorizon(scene(5, 0.15, false), W, H, { regions: false });
  const withSmall = autoHorizon(scene(5, 0.15, true), W, H, { regions: false });
  assert.equal(without.status, 'bad');
  assert.deepEqual(without.flagged, [3]);
  assert.equal(withSmall.status, without.status);
  assert.deepEqual(withSmall.flagged, without.flagged);
});
