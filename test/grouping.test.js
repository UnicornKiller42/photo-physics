// groupByVanishingPoint compares squared cosines in its RANSAC loop instead
// of angles. A copy of the earlier version (angleToVP in the loop) is kept
// here as the reference: both must give the same groups on random scenes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupByVanishingPoint } from '../src/vanish.js';
import { normalizer, lineThrough, cross, vanishingPointH, angleToVP } from '../src/perspective.js';

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function reference(segs, w, h, opt = {}) {
  const inlierDeg = opt.inlierDeg ?? 1.5;
  const maxGroups = opt.maxGroups ?? 5;
  const iterations = opt.iterations ?? 600;
  const N = normalizer(w, h);
  const diag = Math.hypot(w, h);
  const minSupport = opt.minSupport ?? diag * 0.3; // total line length a group needs
  const minCount = opt.minCount ?? 4;
  const rand = rng(12345);

  let pool = segs.map((s) => ({ ...s, line: lineThrough(N.to(s.a), N.to(s.b)) }));
  const groups = [];
  const aside = [];
  let misses = 0;
  while (groups.length < maxGroups && pool.length >= minCount) {
    // Sample longer segments more often: they constrain the point better.
    const cum = [];
    let tot = 0;
    for (const s of pool) { tot += s.length; cum.push(tot); }
    const pick = () => {
      const r = rand() * tot;
      let lo = 0, hi = cum.length - 1;
      while (lo < hi) { const m = (lo + hi) >> 1; if (cum[m] < r) lo = m + 1; else hi = m; }
      return lo;
    };
    let best = null;
    for (let it = 0; it < iterations; it++) {
      const i = pick();
      const j = pick();
      if (i === j) continue;
      const v = cross(pool[i].line, pool[j].line);
      if (Math.hypot(...v) < 1e-12) continue;
      const vp = N.from(v);
      let support = 0, count = 0;
      for (const s of pool) if (angleToVP(s, vp) <= inlierDeg) { support += s.length; count++; }
      if (count < minCount) continue; // as in vanish.js
      if (!best || support > best.support) best = { v, support };
    }
    if (!best || best.support < minSupport) break;

    // Refit on the inliers, then take the inliers of the refit point.
    let members = pool.filter((s) => angleToVP(s, N.from(best.v)) <= inlierDeg);
    const first = members;
    for (let k = 0; k < 2 && members.length >= 2; k++) {
      const vph = vanishingPointH(members, N);
      const vp = N.from(vph);
      members = pool.filter((s) => angleToVP(s, vp) <= inlierDeg);
    }
    const vph = vanishingPointH(members, N);
    const vp = N.from(vph);
    const support = members.reduce((a, s) => a + s.length, 0);
    // A refit that loses its edges sets them aside (as in vanish.js).
    if (members.length < minCount || support < minSupport) {
      if (++misses > maxGroups || !first.length) break;
      const out = new Set(first);
      aside.push(...first);
      pool = pool.filter((s) => !out.has(s));
      continue;
    }
    const set = new Set(members);
    pool = pool.filter((s) => !set.has(s));
    groups.push({
      segments: members.map(({ line, ...s }) => s),
      vph,
      vp,
      support,
      vertical: isVertical(members, vp, w, h),
    });
  }
  const out = mergeClose(groups, N, opt.mergeDeg ?? 3);
  // Segments no group took, for the local (one object) check in autoHorizon.
  // Not enumerable, so the array still looks and serialises like before.
  Object.defineProperty(out, 'unassigned', { value: pool.concat(aside).map(({ line, ...s }) => s), enumerable: false });
  return out;
}

/** Angle in degrees between two vanishing points seen from the camera. */
function vpAngle(v1, v2) {
  const d = Math.abs(v1[0] * v2[0] + v1[1] * v2[1] + v1[2] * v2[2]);
  const n = Math.hypot(...v1) * Math.hypot(...v2) || 1;
  return (Math.acos(Math.min(1, d / n)) * 180) / Math.PI;
}

/** One set of parallel lines can be split by RANSAC into several groups with
 *  nearly the same point. Merge groups whose points are close as seen from
 *  the camera, and refit. */
function mergeClose(groups, N, deg) {
  const out = [];
  for (const g of groups) {
    const near = out.find((o) => vpAngle(o.vph, g.vph) < deg);
    if (!near) { out.push(g); continue; }
    near.segments = near.segments.concat(g.segments);
    near.vph = vanishingPointH(near.segments, N);
    near.vp = N.from(near.vph);
    near.support += g.support;
    near.vertical = isVertical(near.segments, near.vp, N.cx * 2, N.cy * 2);
  }
  return out.sort((a, b) => b.support - a.support);
}

/** A group is vertical if its vanishing point lies far above or below the
 *  image centre (a camera tilted up or down makes upright edges converge
 *  there, and near the frame's sides they can lean well past 20 degrees),
 *  or, failing that, if its lines are on average within 20 degrees of upright. */
function isVertical(members, vp, w, h) {
  const T = Math.tan((20 * Math.PI) / 180);
  if (vp && w && h) {
    if (vp.infinite) { if (Math.abs(vp.dx) < T * Math.abs(vp.dy)) return true; }
    else {
      const rx = vp.x - w / 2, ry = vp.y - h / 2;
      if (Math.abs(rx) < T * Math.abs(ry) && Math.abs(ry) > 0.6 * Math.max(w, h)) return true;
    }
  }
  let sum = 0, wsum = 0;
  for (const s of members) {
    const a = Math.atan2(Math.abs(s.b.x - s.a.x), Math.abs(s.b.y - s.a.y)); // 0 = upright
    sum += a * s.length;
    wsum += s.length;
  }
  return (sum / wsum) * (180 / Math.PI) < 20;
}

function rand(seed) {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

/** Segments aimed at a few random points (some at infinity), with angular
 *  noise around the inlier tolerance, plus random clutter. */
function scene(seed, w, h) {
  const r = rand(seed);
  const segs = [];
  const nvp = 2 + Math.floor(r() * 4);
  for (let v = 0; v < nvp; v++) {
    const inf = r() < 0.25;
    const vp = { x: (r() * 4 - 1.5) * w, y: (r() * 4 - 1.5) * h };
    const dir = r() * Math.PI;
    const n = 10 + Math.floor(r() * 60);
    for (let i = 0; i < n; i++) {
      const m = { x: r() * w, y: r() * h };
      const t = (inf ? dir : Math.atan2(vp.y - m.y, vp.x - m.x)) + (r() - 0.5) * 0.06;
      const L = 10 + r() * 200;
      const d = { x: (L / 2) * Math.cos(t), y: (L / 2) * Math.sin(t) };
      segs.push({ a: { x: m.x - d.x, y: m.y - d.y }, b: { x: m.x + d.x, y: m.y + d.y }, length: L });
    }
  }
  for (let i = 0; i < 40 + r() * 200; i++) {
    const a = { x: r() * w, y: r() * h };
    const t = r() * Math.PI, L = 10 + r() * 150;
    segs.push({ a, b: { x: a.x + L * Math.cos(t), y: a.y + L * Math.sin(t) }, length: L });
  }
  return segs;
}

test('the faster grouping gives exactly the groups of the reference', () => {
  for (let seed = 1; seed <= 40; seed++) {
    const w = 800 + (seed % 3) * 300, h = 600 + (seed % 4) * 150;
    const segs = scene(seed * 7919, w, h);
    const a = groupByVanishingPoint(segs, w, h, { iterations: 200 });
    const b = reference(segs, w, h, { iterations: 200 });
    assert.equal(JSON.stringify(a), JSON.stringify(b), `seed ${seed}`);
    assert.equal(JSON.stringify(a.unassigned), JSON.stringify(b.unassigned), `seed ${seed}, unassigned`);
  }
});
