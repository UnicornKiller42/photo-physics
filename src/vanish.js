// Group detected line segments by vanishing point, without any marking.
//
// Sequential RANSAC: pick two long segments, take the point where their
// lines meet as a candidate vanishing point, count how much segment length
// points at it, keep the best candidate, refit it by least squares, remove
// its segments, and repeat. Lines that are parallel in the scene and lie in
// the ground plane (or any level plane) end up in groups whose vanishing
// points share one horizon; that is what the horizon check then tests.

import { normalizer, lineThrough, cross, vanishingPointH, angleToVP } from './perspective.js';

/** Small deterministic PRNG, so results do not change between runs. */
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

/**
 * @param {Array<{a,b,length}>} segs detected segments, image pixels
 * @param {number} w image width
 * @param {number} h image height
 * @param {{inlierDeg?: number, maxGroups?: number, iterations?: number}} [opt]
 * @returns {Array<{segments: Array, vph: number[], vp: object, vertical: boolean, support: number}>}
 */
export function groupByVanishingPoint(segs, w, h, opt = {}) {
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
      let support = 0;
      for (const s of pool) if (angleToVP(s, vp) <= inlierDeg) support += s.length;
      if (!best || support > best.support) best = { v, support };
    }
    if (!best || best.support < minSupport) break;

    // Refit on the inliers, then take the inliers of the refit point.
    let members = pool.filter((s) => angleToVP(s, N.from(best.v)) <= inlierDeg);
    for (let k = 0; k < 2 && members.length >= 2; k++) {
      const vph = vanishingPointH(members, N);
      const vp = N.from(vph);
      members = pool.filter((s) => angleToVP(s, vp) <= inlierDeg);
    }
    if (members.length < minCount) break;
    const vph = vanishingPointH(members, N);
    const vp = N.from(vph);
    const support = members.reduce((a, s) => a + s.length, 0);
    if (support < minSupport) break;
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
  return mergeClose(groups, N, opt.mergeDeg ?? 3);
}

/** Angle in degrees between two vanishing points seen from the camera. */
export function vpAngle(v1, v2) {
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

function unit(v) {
  const n = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / n, v[1] / n, v[2] / n];
}

/** Plane through the camera that best contains a set of vanishing points. */
function fitHorizon(vphs) {
  const u = vphs.map(unit);
  let l;
  if (u.length === 2) l = cross(u[0], u[1]);
  else {
    // Smallest eigenvector of sum(v v^T), via the helper in perspective.js.
    l = smallestNullLocal(u);
  }
  const n = Math.hypot(l[0], l[1], l[2]) || 1;
  return [l[0] / n, l[1] / n, l[2] / n];
}

function smallestNullLocal(rows) {
  // Power iteration on (trace*I - M) finds the smallest eigenvector of M.
  const M = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const r of rows) for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) M[i][j] += r[i] * r[j];
  const tr = M[0][0] + M[1][1] + M[2][2];
  let v = [0.3, 0.5, 0.8];
  for (let k = 0; k < 200; k++) {
    const nv = [0, 1, 2].map((i) => tr * v[i] - (M[i][0] * v[0] + M[i][1] * v[1] + M[i][2] * v[2]));
    const n = Math.hypot(...nv) || 1;
    v = nv.map((x) => x / n);
  }
  return v;
}

/** Angle in degrees between a vanishing point and a horizon plane. */
export function offHorizon(vph, line) {
  const u = unit(vph);
  return (Math.asin(Math.min(1, Math.abs(u[0] * line[0] + u[1] * line[1] + u[2] * line[2]))) * 180) / Math.PI;
}

/**
 * Test whether the level line groups share one horizon, allowing for how
 * precisely each vanishing point is known. Each group is judged against the
 * horizon of the other groups. Its own uncertainty comes from resampling its
 * lines (bootstrap), so a group of a few short, nearly parallel lines is not
 * flagged for a miss it cannot measure.
 * @param {Array} groups output of groupByVanishingPoint
 * @returns {{status:'need-more'|'ok'|'bad', line:number[]|null, flat:number[], flagged:number[], errors:number[], sigmas:number[]}}
 */
export function autoHorizon(groups, w, h, opt = {}) {
  const minDeg = opt.minDeg ?? 6; // real level lines scatter a few degrees (sagging, curving streets)
  const k = opt.k ?? 3;
  const N = normalizer(w, h);
  const flat = groups.map((g, i) => (g.vertical ? -1 : i)).filter((i) => i >= 0);
  if (flat.length < 2) return { status: 'need-more', line: null, flat, flagged: [], errors: [], sigmas: [] };
  const rand = rng(777);
  const boot = (g) => {
    const out = [];
    for (let b = 0; b < 40; b++) {
      const s = g.segments.map(() => g.segments[Math.floor(rand() * g.segments.length)]);
      out.push(vanishingPointH(s, N));
    }
    return out;
  };
  const samples = flat.map((i) => boot(groups[i]));
  if (flat.length === 2) {
    return { status: 'need-more', line: fitHorizon(flat.map((i) => groups[i].vph)), flat, flagged: [], errors: [0, 0], sigmas: [0, 0] };
  }
  // The test needs an upright world: without a vertical group (buildings,
  // posts, door frames) the level directions are unknown, as on an aircraft
  // in flight or a close-up of an object.
  if (!groups.some((g) => g.vertical) && !opt.noVerticalNeeded) {
    return { status: 'no-test', reason: 'no-vertical', line: null, flat, flagged: [], errors: [], sigmas: [] };
  }
  const errors = [];
  const sigmas = [];
  const flagged = [];
  flat.forEach((gi, a) => {
    // The horizon this group is judged against comes from the strongest other
    // level groups: the first pair (by line support) far enough apart, as seen
    // from the camera, to fix the horizon's direction, plus any further strong
    // groups that agree with that pair.
    const others = flat.filter((_, b) => b !== a).slice(0, 5);
    let pair = null;
    for (let p = 0; p < others.length && !pair; p++) {
      for (let q = p + 1; q < others.length; q++) {
        if (vpAngle(groups[others[p]].vph, groups[others[q]].vph) >= 30) { pair = [others[p], others[q]]; break; }
      }
    }
    if (!pair) { errors.push(0); sigmas.push(Infinity); return; }
    const base = fitHorizon(pair.map((i) => groups[i].vph));
    const rest = [...pair, ...others.filter((i) => !pair.includes(i) && offHorizon(groups[i].vph, base) <= 1.5)];
    const line = fitHorizon(rest.map((i) => groups[i].vph));
    const e = offHorizon(groups[gi].vph, line);
    // Spread of this group's point, and of the others' horizon, relative to each other.
    const own = samples[a].map((v) => offHorizon(v, line));
    const rs = [];
    for (let b = 0; b < 40; b++) {
      const l2 = fitHorizon(rest.map((i) => samples[flat.indexOf(i)][b]));
      rs.push(offHorizon(groups[gi].vph, l2));
    }
    const sd = (xs) => { const m = xs.reduce((p, q) => p + q, 0) / xs.length; return Math.sqrt(xs.reduce((p, q) => p + (q - m) ** 2, 0) / xs.length); };
    const sigma = Math.hypot(sd(own), sd(rs));
    errors.push(e);
    sigmas.push(sigma);
    // Only a substantial group may raise a lead: a handful of short edges
    // from differently turned objects can meet near one point by chance.
    const strongest = Math.max(...flat.map((i) => groups[i].support));
    const solid = groups[gi].segments.length >= (opt.minLeadLines ?? 20) && groups[gi].support >= 0.3 * strongest;
    if (solid && e > minDeg && e > k * sigma) flagged.push(gi);
  });
  // If every group "misses" the others, there is no common horizon to speak
  // of (for example, no level structure at all); report only the worst one
  // when it clearly stands out, otherwise nothing.
  let fl = flagged;
  if (fl.length > 1) {
    const ranked = fl.map((gi) => ({ gi, z: errors[flat.indexOf(gi)] / Math.max(0.1, sigmas[flat.indexOf(gi)]) })).sort((p, q) => q.z - p.z);
    fl = [ranked[0].gi];
  }
  const keep = flat.filter((i) => !fl.includes(i));
  const tested = sigmas.some((x) => Number.isFinite(x));
  return {
    status: fl.length ? 'bad' : tested ? 'ok' : 'no-test',
    reason: tested ? null : 'weak-horizon',
    line: fitHorizon(keep.map((i) => groups[i].vph)),
    flat,
    flagged: fl,
    errors,
    sigmas,
  };
}
