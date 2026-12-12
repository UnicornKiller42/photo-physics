// Group detected line segments by vanishing point, without any marking.
//
// Sequential RANSAC: pick two long segments, take the point where their
// lines meet as a candidate vanishing point, count how much segment length
// points at it, keep the best candidate, refit it by least squares, remove
// its segments, and repeat. Lines that are parallel in the scene and lie in
// the ground plane (or any level plane) end up in groups whose vanishing
// points share one horizon; that is what the horizon check then tests.

import { normalizer, lineThrough, cross, vanishingPointH, angleToVP, smallestNull } from './perspective.js';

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

/** Runs a generator of steps to its end and returns its result. */
function drain(steps) {
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
  }
}

/**
 * @param {Array<{a,b,length}>} segs detected segments, image pixels
 * @param {number} w image width
 * @param {number} h image height
 * @param {{inlierDeg?: number, maxGroups?: number, iterations?: number}} [opt]
 * @returns {Array<{segments: Array, vph: number[], vp: object, vertical: boolean, support: number}>}
 */
export function groupByVanishingPoint(segs, w, h, opt = {}) {
  return drain(groupSteps(segs, w, h, opt));
}

/** groupByVanishingPoint in steps of a few milliseconds at most: a
 *  generator that yields between them and returns the groups, so a caller
 *  can let the page respond in between. Same result, to the bit. */
export function* groupSteps(segs, w, h, opt = {}) {
  const inlierDeg = opt.inlierDeg ?? 1.5;
  const maxGroups = opt.maxGroups ?? 5;
  const iterations = opt.iterations ?? 600;
  const N = normalizer(w, h);
  const diag = Math.hypot(w, h);
  const minSupport = opt.minSupport ?? diag * 0.3; // total line length a group needs
  const minCount = opt.minCount ?? 4;
  const rand = rng(12345);

  // Per-segment values for the inner loop, computed once. The loop compares
  // squared cosines instead of angles (angleToVP), which decides the same.
  // A segment without length or with non-finite ends has no direction:
  // angleToVP calls it 0 degrees off every point, so it would join every
  // group and count towards minCount. Such segments only end up unassigned.
  const usable = (s) => s.length > 0 && Number.isFinite(s.length) && Number.isFinite(s.a.x + s.a.y + s.b.x + s.b.y);
  const skipped = segs.filter((s) => !usable(s));
  let pool = segs.filter(usable).map((s) => {
    const dx = s.b.x - s.a.x, dy = s.b.y - s.a.y;
    return { ...s, line: lineThrough(N.to(s.a), N.to(s.b)), mx: (s.a.x + s.b.x) / 2, my: (s.a.y + s.b.y) / 2, dx, dy, dd: dx * dx + dy * dy };
  });
  const COS2 = Math.cos((inlierDeg * Math.PI) / 180) ** 2;
  const strip = ({ line, mx, my, dx, dy, dd, ...s }) => s;
  const groups = [];
  // Edges of best points whose refit fell apart, and how many times.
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
    // The same values in flat arrays: the loop below reads them 600 times.
    const n = pool.length;
    const MX = new Float64Array(n), MY = new Float64Array(n), DX = new Float64Array(n), DY = new Float64Array(n);
    const DD = new Float64Array(n), LEN = new Float64Array(n);
    for (let q = 0; q < n; q++) {
      const s = pool[q];
      MX[q] = s.mx; MY[q] = s.my; DX[q] = s.dx; DY[q] = s.dy; DD[q] = s.dd; LEN[q] = s.length;
    }
    let best = null;
    for (let it = 0; it < iterations; it++) {
      if ((it & 63) === 63) yield;
      const i = pick();
      const j = pick();
      if (i === j) continue;
      const v = cross(pool[i].line, pool[j].line);
      if (Math.hypot(v[0], v[1], v[2]) < 1e-12) continue;
      const vp = N.from(v);
      let support = 0, count = 0;
      if (vp.infinite) {
        const ux = vp.dx, uy = vp.dy, uu = ux * ux + uy * uy;
        for (let q = 0; q < n; q++) {
          const dot = DX[q] * ux + DY[q] * uy;
          if (dot * dot >= COS2 * DD[q] * uu) { support += LEN[q]; count++; }
        }
      } else {
        const x = vp.x, y = vp.y;
        for (let q = 0; q < n; q++) {
          const ux = x - MX[q], uy = y - MY[q];
          const dot = DX[q] * ux + DY[q] * uy;
          if (dot * dot >= COS2 * DD[q] * (ux * ux + uy * uy)) { support += LEN[q]; count++; }
        }
      }
      // A point met by fewer than minCount edges cannot become a group, and
      // the search below stops at the first best point that fails. Without
      // this, a few very long edges (three kerbs, say) would win on length,
      // fail the count and hide every group after them.
      if (count < minCount) continue;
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
    if (members.length < minCount || support < minSupport) {
      // The refit lost its edges. Set the sampled point's edges aside and
      // go on, as for the count check above, so later groups still form.
      if (++misses > maxGroups || !first.length) break;
      const out = new Set(first);
      aside.push(...first);
      pool = pool.filter((s) => !out.has(s));
      continue;
    }
    const set = new Set(members);
    pool = pool.filter((s) => !set.has(s));
    groups.push({
      segments: members.map(strip),
      vph,
      vp,
      support,
      vertical: isVertical(members, vp, w, h),
    });
  }
  const out = mergeClose(groups, N, opt.mergeDeg ?? 3);
  // Segments no group took, for the local (one object) check in autoHorizon.
  // Not enumerable, so the array still looks and serialises like before.
  Object.defineProperty(out, 'unassigned', { value: pool.concat(aside).map(strip).concat(skipped), enumerable: false });
  return out;
}

/** Angle in degrees between two vanishing points seen from the camera. */
export function vpAngle(v1, v2) {
  const d = Math.abs(v1[0] * v2[0] + v1[1] * v2[1] + v1[2] * v2[2]);
  const n = Math.hypot(v1[0], v1[1], v1[2]) * Math.hypot(v2[0], v2[1], v2[2]) || 1;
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

/** Angle in degrees between two image lines given in normalized coordinates. */
function tiltBetween(l1, l2) {
  const a1 = Math.atan2(l1[1], l1[0]), a2 = Math.atan2(l2[1], l2[0]);
  let d = Math.abs(a1 - a2) % Math.PI;
  if (d > Math.PI / 2) d = Math.PI - d;
  return (d * 180) / Math.PI;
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
    // Smallest eigenvector of sum(v v^T). Jacobi, not power iteration: the
    // latter converges too slowly when the points lie close together.
    l = smallestNull(u);
  }
  const n = Math.hypot(l[0], l[1], l[2]) || 1;
  return [l[0] / n, l[1] / n, l[2] / n];
}

/** Angle in degrees between a vanishing point and a horizon plane. */
export function offHorizon(vph, line) {
  const u = unit(vph);
  return (Math.asin(Math.min(1, Math.abs(u[0] * line[0] + u[1] * line[1] + u[2] * line[2]))) * 180) / Math.PI;
}

/** The scene's upright direction, from its strongest vertical group: the
 *  direction from the image centre to that group's vanishing point, and how
 *  far a horizon may turn from square to it. Level planes are square to the
 *  upright, so the horizon runs at right angles to that direction. Where the
 *  point is near the frame (a camera tilted well up or down), a crop or a
 *  shifted lens moves the true centre and turns the direction a little more. */
function uprightOf(groups, opt = {}) {
  const v = groups.filter((g) => g.vertical).sort((p, q) => q.support - p.support)[0];
  if (!v) return null;
  const [x, y, z] = v.vph;
  const d = Math.hypot(x, y) || 1;
  const far = Math.abs(z) < 1e-12 ? Infinity : d / Math.abs(z); // distance from centre, half-widths
  const tol = (opt.rollDeg ?? 4) + (Math.atan2(opt.centreSlack ?? 0.15, far) * 180) / Math.PI;
  return { dir: [x / d, y / d], tol, vph: v.vph };
}

/** Angle in degrees by which a horizon turns away from square to the upright. */
function rollOff(line, upright) {
  if (!upright) return 0;
  const n = Math.hypot(line[0], line[1]) || 1;
  const c = Math.abs(line[0] * upright.dir[0] + line[1] * upright.dir[1]) / n;
  return (Math.acos(Math.min(1, c)) * 180) / Math.PI;
}

function level(line, upright) {
  return !upright || rollOff(line, upright) <= upright.tol;
}

/** The strongest pair of level groups (by line support, among the first
 *  five) far enough apart, as seen from the camera, to fix the horizon's
 *  direction, plus any further strong groups that agree with that pair. */
function consensus(idx, groups) {
  const others = idx.slice(0, 5);
  let pair = null;
  for (let p = 0; p < others.length && !pair; p++) {
    for (let q = p + 1; q < others.length; q++) {
      if (vpAngle(groups[others[p]].vph, groups[others[q]].vph) >= 30) { pair = [others[p], others[q]]; break; }
    }
  }
  if (!pair) return null;
  const base = fitHorizon(pair.map((i) => groups[i].vph));
  return [...pair, ...others.filter((i) => !pair.includes(i) && offHorizon(groups[i].vph, base) <= 1.5)];
}

/**
 * Test whether the level line groups share one horizon, allowing for how
 * precisely each vanishing point is known. Each group is judged against the
 * horizon of the other groups. Its own uncertainty comes from resampling its
 * lines (bootstrap), so a group of a few short, nearly parallel lines is not
 * flagged for a miss it cannot measure. Genuine photos are full of lines that
 * are not level, so a miss is a lead only when
 * - the others' horizon runs square to the upright edges (otherwise those
 *   lines are not level: roofs, rolling ground, patterns, or a wrong upright);
 * - no other level group has the same heading (seen from above): a heading
 *   seen both level and sloped is a ramp, a rising street or a roof;
 * - every other substantial level group sits on that horizon, and on the
 *   horizon the remaining groups give without it (and without the accused);
 * - the two groups that fix the horizon are themselves substantial.
 * @param {Array} groups output of groupByVanishingPoint
 * @returns {{status:'need-more'|'ok'|'bad'|'no-test', reason, detail, line:number[]|null, flat:number[], flagged:number[], errors:number[], sigmas:number[], regions:Array}}
 */
export function autoHorizon(groups, w, h, opt = {}) {
  return drain(horizonSteps(groups, w, h, opt));
}

/** autoHorizon in steps (the local checks are most of the work): a
 *  generator that yields between them and returns the result. */
export function* horizonSteps(groups, w, h, opt = {}) {
  const minDeg = opt.minDeg ?? 6; // real level lines scatter a few degrees (sagging, curving streets)
  const k = opt.k ?? 3;
  const N = normalizer(w, h);
  const flat = groups.map((g, i) => (g.vertical ? -1 : i)).filter((i) => i >= 0);
  if (flat.length < 2) return { status: 'need-more', line: null, flat, flagged: [], errors: [], sigmas: [], regions: [] };
  const rand = rng(777);
  const boot = (g) => {
    const out = [];
    for (let b = 0; b < 40; b++) {
      const s = g.segments.map(() => g.segments[Math.floor(rand() * g.segments.length)]);
      out.push(vanishingPointH(s, N));
    }
    return out;
  };
  // One group's bootstrap at a time: a large group's is a few milliseconds.
  const samples = [];
  for (const i of flat) { samples.push(boot(groups[i])); yield; }
  if (flat.length === 2) {
    return { status: 'need-more', line: fitHorizon(flat.map((i) => groups[i].vph)), flat, flagged: [], errors: [0, 0], sigmas: [0, 0], regions: [] };
  }
  // The test needs an upright world: without a vertical group (buildings,
  // posts, door frames) the level directions are unknown, as on an aircraft
  // in flight or a close-up of an object.
  if (!groups.some((g) => g.vertical) && !opt.noVerticalNeeded) {
    return { status: 'no-test', reason: 'no-vertical', line: null, flat, flagged: [], errors: [], sigmas: [], regions: [] };
  }
  const errors = [];
  const sigmas = [];
  const flagged = [];
  const upright = uprightOf(groups, opt);
  let notSquare = 0; // groups whose reference horizon was not square to the upright
  // Large groups that were not checked, or that point off the horizon but
  // were not counted as a lead, and why; the status does not change.
  const excused = [];
  const strongest = Math.max(...flat.map((i) => groups[i].support));
  const isSolid = (i) => groups[i].segments.length >= (opt.minLeadLines ?? 20) && groups[i].support >= 0.3 * strongest;
  if (opt.horizonDebug) opt.horizonDebug.upright = upright;
  const judgeGroup = (gi, a) => {
    // The horizon this group is judged against comes from the strongest other
    // level groups: the first pair (by line support) far enough apart, as seen
    // from the camera, to fix the horizon's direction, plus any further strong
    // groups that agree with that pair.
    const rest = consensus(flat.filter((_, b) => b !== a), groups);
    if (!rest) {
      errors.push(0); sigmas.push(Infinity);
      if (isSolid(gi)) excused.push({ group: gi, deg: null, why: 'no-horizon' });
      return;
    }
    const line = fitHorizon(rest.map((i) => groups[i].vph));
    const e = offHorizon(groups[gi].vph, line);
    if (opt.horizonDebug) (opt.horizonDebug.roll ||= []).push({ gi, rest, roll: rollOff(line, upright), tol: upright?.tol });
    // A horizon that does not run square to the upright direction comes from
    // edges that are not level (roofs, ramps, rolling ground, patterns).
    if (!level(line, upright)) {
      errors.push(e); sigmas.push(Infinity); notSquare++;
      if (isSolid(gi)) excused.push({ group: gi, deg: e, why: 'not-square' });
      return;
    }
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
    if (!isSolid(gi) || e <= minDeg || e <= k * sigma) return;
    const why = (r, x = {}) => {
      excused.push({ group: gi, deg: e, why: r });
      if (opt.horizonDebug) (opt.horizonDebug.why ||= []).push({ gi, why: r, ...x });
    };
    // The pair of groups that fixes the horizon must be as substantial as a
    // group has to be to raise a lead: a strong group is not outvoted by a
    // few short edges (light flares, a handful of logs) that happen to meet.
    if (!rest.slice(0, 2).every(isSolid)) { why('weak horizon'); return; }
    // The same heading seen level and sloped (a street and a ramp along it,
    // gable edges and the roof above them): one of the two slopes, and the
    // lines cannot say which.
    const vert = upright && upright.vph;
    const heading = (vph) => cross(vert, vph);
    if (vert && flat.some((j) => j !== gi && vpAngle(heading(groups[j].vph), heading(groups[gi].vph)) < (opt.headingDeg ?? 10))) {
      why('same heading');
      return;
    }
    // A lead needs the other level directions to agree on their horizon. If
    // another substantial one misses it too, the level structure is not
    // reliable (rolling ground, curved or leaning structure, clutter).
    const others = flat.filter((j) => j !== gi && groups[j].support >= 0.3 * strongest);
    const misses = others.filter((j) => {
      const ej = offHorizon(groups[j].vph, line);
      if (ej > minDeg && ej > k * sd(samples[flat.indexOf(j)].map((v) => offHorizon(v, line)))) return true;
      // A group that helped fit that horizon sits on it by construction (two
      // groups always fit exactly), so each is also judged against the
      // horizon of the groups left without it and without the accused one,
      // when they give one.
      const r2 = consensus(flat.filter((i) => i !== gi && i !== j), groups);
      if (!r2) return false;
      const l2 = fitHorizon(r2.map((i) => groups[i].vph));
      if (!level(l2, upright)) return false;
      const e2 = offHorizon(groups[j].vph, l2);
      const own2 = samples[flat.indexOf(j)].map((v) => offHorizon(v, l2));
      const rs2 = [];
      for (let b = 0; b < 40; b++) rs2.push(offHorizon(groups[j].vph, fitHorizon(r2.map((i) => samples[flat.indexOf(i)][b]))));
      const s2 = Math.hypot(sd(own2), sd(rs2));
      if (opt.horizonDebug) (opt.horizonDebug.loo ||= []).push({ gi, j, rest: r2, error: e2, sigma: s2 });
      return e2 > minDeg && e2 > k * s2;
    });
    if (misses.length) {
      why('others miss too', { misses });
      return;
    }
    flagged.push(gi);
  };
  // Each group's test (its own and the other groups' bootstraps) in a step.
  for (let a = 0; a < flat.length; a++) { judgeGroup(flat[a], a); yield; }
  // When several groups are flagged, report only the one that misses the
  // others' horizon by the most sigmas; the rest are not reported.
  let fl = flagged;
  if (fl.length > 1) {
    const ranked = fl.map((gi) => ({ gi, z: errors[flat.indexOf(gi)] / Math.max(0.1, sigmas[flat.indexOf(gi)]) })).sort((p, q) => q.z - p.z);
    fl = [ranked[0].gi];
  }
  const keep = flat.filter((i) => !fl.includes(i));
  const tested = sigmas.some((x) => Number.isFinite(x));
  const hline = fitHorizon(keep.map((i) => groups[i].vph));
  // The local check is judged against the horizon of the strongest
  // well-separated pair and the groups that agree with it, as each group is
  // above, so weak or stray groups cannot tilt it. Bootstrap copies give its
  // uncertainty.
  let regions = [];
  if (tested && opt.regions !== false) {
    const rest = consensus(keep, groups);
    const rline = rest && fitHorizon(rest.map((i) => groups[i].vph));
    if (rest && level(rline, upright)) {
      const hboot = [];
      for (let b = 0; b < 40; b++) hboot.push(fitHorizon(rest.map((i) => samples[flat.indexOf(i)][b])));
      yield;
      regions = yield* regionSteps(groups, rline, hboot, w, h, opt);
      if (opt.faces !== false) {
        yield;
        for (const f of yield* faceSteps(groups, rline, hboot, w, h, opt)) {
          const ov = regions.some((o) => Math.min(o.x1, f.x1) > Math.max(o.x0, f.x0) && Math.min(o.y1, f.y1) > Math.max(o.y0, f.y0));
          if (!ov) regions.push(f);
        }
      }
    }
  }
  return {
    status: fl.length ? 'bad' : tested ? 'ok' : 'no-test',
    reason: tested ? null : 'weak-horizon',
    // Why the horizon was weak: 'not-square' when the level groups' horizon
    // does not run square to the upright edges.
    detail: tested ? null : notSquare ? 'not-square' : 'too-close',
    line: hline,
    flat,
    flagged: fl,
    errors,
    sigmas,
    regions,
    excused,
  };
}

/**
 * A small object drawn with another camera (a pasted box, building or car)
 * has its own vanishing points, but its few short edges are too few to form
 * a substantial group in the global pass. Look in compact windows (radius
 * 12% of the diagonal) for two sets of edges, not explained by the scene's
 * vanishing points, that meet at two different points, both off the scene's
 * horizon on the same side, whose own horizon runs parallel to the scene's
 * but tilted away from it by more than minDeg (6) and 3 bootstrap sigmas.
 * One region and two independent directions that both miss is strong
 * evidence; a single direction is not (sloped roofs, ramps and leaning
 * objects do that). Corners shared by the two edge sets are required, which
 * rules out the converging texture of paving and foliage.
 * @param {Array} groups output of groupByVanishingPoint (uses groups.unassigned)
 * @param {number[]} line the scene's horizon, normalized coordinates
 * @param {number[][]} hboot bootstrap copies of that horizon
 * @returns {Array<{x0,y0,x1,y1, groups: Array<{segments, vph, vp, support}>,
 *   errors: number[], sigmas: number[], shift: number, shiftSigma: number}>}
 *   errors are each direction's angle off the horizon; shift is the angle
 *   between the object's horizon plane and the scene's (degrees).
 */
export function findRegions(groups, line, hboot, w, h, opt = {}) {
  return drain(regionSteps(groups, line, hboot, w, h, opt));
}

/** findRegions as a generator that yields between windows. */
function* regionSteps(groups, line, hboot, w, h, opt) {
  const N = normalizer(w, h);
  const diag = Math.hypot(w, h);
  const tol = opt.regionInlierDeg ?? 1;
  const minDeg = opt.regionMinDeg ?? 2; // each direction
  const explainDeg = opt.regionExplainDeg ?? 2;
  const leadDeg = opt.minDeg ?? 6; // at least one direction, as for whole groups
  const maxTilt = opt.regionMaxTilt ?? 6;
  const minFar = opt.regionMinFar ?? 2;
  const minCorners = opt.regionMinCorners ?? 2;
  const k = opt.k ?? 3;
  const minLines = opt.regionMinLines ?? 5; // distinct edges per direction (4 let paving plus one crate edge pose as an object)
  const R = (opt.regionRadius ?? 0.12) * diag;
  const sepPx = Math.max(3, diag * 0.004);
  // Directions the scene explains: upright ones and level ones on its
  // horizon. A small global group off the horizon may be the object itself
  // (its edges can be numerous enough to form a group of their own).
  const explained = groups.filter((g) => g.vertical || offHorizon(g.vph, line) <= leadDeg);
  const globals = explained.map((g) => g.vph);
  const verts = groups.filter((g) => g.vertical).map((g) => g.vp);
  const T = Math.tan((20 * Math.PI) / 180);
  const pool = [...groups.filter((g) => !g.vertical).flatMap((g) => g.segments), ...(groups.unassigned || [])]
    .filter((s) => Math.abs(s.b.x - s.a.x) > T * Math.abs(s.b.y - s.a.y)) // not near upright
    .filter((s) => !verts.some((v) => angleToVP(s, v) <= 1.5))
    // Edges the scene's own vanishing points explain say nothing local.
    .filter((s) => !explained.some((g) => !g.vertical && angleToVP(s, g.vp) <= explainDeg))
    .map((s) => ({
      ...s, mx: (s.a.x + s.b.x) / 2, my: (s.a.y + s.b.y) / 2, line: lineThrough(N.to(s.a), N.to(s.b)),
      dx: s.b.x - s.a.x, dy: s.b.y - s.a.y, len2: (s.b.x - s.a.x) ** 2 + (s.b.y - s.a.y) ** 2,
    }));
  const sin2 = Math.sin((tol * Math.PI) / 180) ** 2;
  if (pool.length < 2 * minLines) return [];

  // Distance (pixels) from a point to the image line through segment r.
  const distTo = (r, x, y) => {
    const dx = r.b.x - r.a.x, dy = r.b.y - r.a.y;
    return Math.abs(dx * (y - r.a.y) - dy * (x - r.a.x)) / (Math.hypot(dx, dy) || 1);
  };
  // Number of different lines in a set: pieces of one broken edge count once.
  const distinct = (set) => {
    const reps = [];
    for (const s of [...set].sort((p, q) => q.length - p.length)) {
      if (!reps.some((r) => distTo(r, s.a.x, s.a.y) < sepPx && distTo(r, s.b.x, s.b.y) < sepPx)) reps.push(s);
    }
    return reps.length;
  };
  const inliersOf = (set, vp) => set.filter((s) => angleToVP(s, vp) <= tol);
  const isGlobal = (vph) => globals.some((g) => vpAngle(g, vph) < 3);
  const rand = rng(4242);
  const sd = (xs) => { const m = xs.reduce((p, q) => p + q, 0) / xs.length; return Math.sqrt(xs.reduce((p, q) => p + (q - m) ** 2, 0) / xs.length); };

  // Refit a local direction and judge it against the horizon.
  const judge = (set, v) => {
    let inl = inliersOf(set, N.from(v));
    for (let it = 0; it < 2 && inl.length >= 2; it++) inl = inliersOf(set, N.from(vanishingPointH(inl, N)));
    if (inl.length < minLines || distinct(inl) < minLines) return null;
    const vph = vanishingPointH(inl, N);
    if (isGlobal(vph)) return null;
    const e = offHorizon(vph, line);
    if (e <= minDeg) return null;
    return { segments: inl, vph, vp: N.from(vph), support: inl.reduce((a, s) => a + s.length, 0), error: e, sigma: null };
  };
  // Is the miss larger than its uncertainty? Run last: the bootstrap is the
  // expensive part.
  const firm = (d) => {
    if (d.sigma !== null) return d.error > k * d.sigma;
    const inl = d.segments, vph = d.vph;
    const own = [], hs = [];
    for (let b = 0; b < 40; b++) {
      const s = inl.map(() => inl[Math.floor(rand() * inl.length)]);
      own.push(offHorizon(vanishingPointH(s, N), line));
      if (hboot.length) hs.push(offHorizon(vph, hboot[b]));
    }
    d.sigma = Math.hypot(sd(own), hs.length ? sd(hs) : 0);
    return d.error > k * d.sigma;
  };

  const debug = opt.regionDebug; // array to collect every pair considered, for tuning
  const boxOf = (segs) => ({
    x0: Math.min(...segs.map((s) => Math.min(s.a.x, s.b.x))),
    y0: Math.min(...segs.map((s) => Math.min(s.a.y, s.b.y))),
    x1: Math.max(...segs.map((s) => Math.max(s.a.x, s.b.x))),
    y1: Math.max(...segs.map((s) => Math.max(s.a.y, s.b.y))),
  });
  const overlap = (p, q) => {
    const ix = Math.max(0, Math.min(p.x1, q.x1) - Math.max(p.x0, q.x0));
    const iy = Math.max(0, Math.min(p.y1, q.y1) - Math.max(p.y0, q.y0));
    const ar = (b) => Math.max(1, (b.x1 - b.x0) * (b.y1 - b.y0));
    return (ix * iy) / Math.min(ar(p), ar(q));
  };
  // How far the point is from its edges, in units of the edges' extent:
  // converging texture or curved edges meet close by; parallel edges far off.
  const farness = (d) => {
    const b = boxOf(d.segments);
    const size = Math.hypot(b.x1 - b.x0, b.y1 - b.y0) || 1;
    if (d.vp.infinite) return Infinity;
    return Math.hypot(d.vp.x - (b.x0 + b.x1) / 2, d.vp.y - (b.y0 + b.y1) / 2) / size;
  };
  // Corners: an edge of one direction ending where an edge of the other ends.
  const cornerPx = Math.max(4, diag * 0.006);
  const corners = (P, Q) => {
    const pts = [];
    for (const p of P) for (const q of Q) {
      for (const u of [p.a, p.b]) for (const v of [q.a, q.b]) {
        if (Math.hypot(u.x - v.x, u.y - v.y) <= cornerPx) {
          const c = { x: (u.x + v.x) / 2, y: (u.y + v.y) / 2 };
          if (!pts.some((o) => Math.hypot(o.x - c.x, o.y - c.y) <= cornerPx * 2)) pts.push(c);
        }
      }
    }
    return pts.length;
  };
  const sideOf = (vph) => { const u = unit(vph); return (u[0] * line[0] + u[1] * line[1] + u[2] * line[2]) * Math.sign(u[2] || 1); };
  // Do two local directions look like one rigid object (a box) standing
  // upright but seen from another camera? Then its own horizon, the line
  // through its two vanishing points, runs parallel to the scene's but sits
  // above or below it; both points lie on the same side of the scene's
  // horizon; at least one is clearly off; the two edge sets cover the same
  // area and meet at corners; and both points lie far from the edges (edges
  // that meet close by are curves or radial texture, not parallel lines).
  const looksLikeBox = (A, B) => {
    const st = {
      tilt: tiltBetween(cross(A.vph, B.vph), line),
      far: Math.min(farness(A), farness(B)),
      corners: corners(A.segments, B.segments),
      overlap: overlap(boxOf(A.segments), boxOf(B.segments)),
      same: Math.sign(sideOf(A.vph)) === Math.sign(sideOf(B.vph)),
      // Angle between the object's horizon plane and the scene's: for an
      // object from another camera, the difference in camera pitch.
      shift: vpAngle(cross(A.vph, B.vph), line),
    };
    const ok = st.same && st.tilt <= maxTilt && st.far >= minFar && st.corners >= minCorners &&
      st.overlap >= 0.5 && st.shift > leadDeg;
    if (debug) debug.push({ A: A.vp, B: B.vp, n: [A.segments.length, B.segments.length], e: [A.error, B.error], ok, ...st });
    return ok;
  };
  // Is the tilt between the two horizon planes larger than its uncertainty?
  const firmShift = (A, B) => {
    const xs = [];
    for (let b = 0; b < 40; b++) {
      const pa = A.segments.map(() => A.segments[Math.floor(rand() * A.segments.length)]);
      const pb = B.segments.map(() => B.segments[Math.floor(rand() * B.segments.length)]);
      xs.push(vpAngle(cross(vanishingPointH(pa, N), vanishingPointH(pb, N)), hboot.length ? hboot[b] : line));
    }
    const shift = vpAngle(cross(A.vph, B.vph), line);
    A.shift = shift;
    A.shiftSigma = sd(xs);
    return shift > k * A.shiftSigma;
  };
  const found = [];
  const step = R / 2;
  // The window's edges in flat arrays (at most 30), for the pair loop.
  const WX = new Float64Array(30), WY = new Float64Array(30), WDX = new Float64Array(30), WDY = new Float64Array(30);
  const WL2 = new Float64Array(30), WLEN = new Float64Array(30);
  for (let cy = 0; cy <= h + 1e-9; cy += step) {
    for (let cx = 0; cx <= w + 1e-9; cx += step) {
      if (cx > 0) yield; // a busy window is a few milliseconds
      const win = pool.filter((s) => (s.mx - cx) ** 2 + (s.my - cy) ** 2 <= R * R)
        .sort((p, q) => q.length - p.length).slice(0, 30);
      if (win.length < 2 * minLines) continue;
      // Every pair of edges proposes a point; keep the best supported ones
      // that are not a global vanishing point.
      const cands = [];
      const m = win.length;
      for (let q = 0; q < m; q++) {
        const s = win[q];
        WX[q] = s.mx; WY[q] = s.my; WDX[q] = s.dx; WDY[q] = s.dy; WL2[q] = s.len2; WLEN[q] = s.length;
      }
      // This loop dominates the cost. It inlines distTo, cross, N.from and
      // angleToVP (without the arccosine), each computed as there, and skips
      // a global point only once it has the support to matter.
      for (let i = 0; i < m; i++) {
        const p = win[i], pl = p.line, l0 = pl[0], l1 = pl[1], l2 = pl[2];
        const pax = p.a.x, pay = p.a.y, pdx = p.b.x - pax, pdy = p.b.y - pay;
        const ph = Math.hypot(pdx, pdy) || 1;
        for (let j = i + 1; j < m; j++) {
          const q = win[j];
          if (Math.abs(pdx * (q.a.y - pay) - pdy * (q.a.x - pax)) / ph < sepPx &&
            Math.abs(pdx * (q.b.y - pay) - pdy * (q.b.x - pax)) / ph < sepPx) continue; // same edge
          const ql = q.line;
          const v0 = l1 * ql[2] - l2 * ql[1], v1 = l2 * ql[0] - l0 * ql[2], v2 = l0 * ql[1] - l1 * ql[0];
          const len = Math.hypot(v0, v1, v2);
          if (len < 1e-12) continue;
          let n = 0, sup = 0;
          if (Math.abs(v2) / (len || 1) < 1e-9) {
            const d = Math.hypot(v0, v1) || 1;
            const ux = v0 / d, uy = v1 / d, uu = ux * ux + uy * uy;
            for (let r = 0; r < m; r++) {
              const cr = WDX[r] * uy - WDY[r] * ux;
              if (cr * cr <= sin2 * uu * WL2[r]) { n++; sup += WLEN[r]; }
            }
          } else {
            const x = (v0 / v2) * N.s + N.cx, y = (v1 / v2) * N.s + N.cy;
            for (let r = 0; r < m; r++) {
              const ux = x - WX[r], uy = y - WY[r];
              const cr = WDX[r] * uy - WDY[r] * ux;
              if (cr * cr <= sin2 * (ux * ux + uy * uy) * WL2[r]) { n++; sup += WLEN[r]; }
            }
          }
          if (n < minLines) continue;
          const v = [v0, v1, v2];
          if (!isGlobal(v)) cands.push({ v, sup });
        }
      }
      if (cands.length < 2) continue;
      cands.sort((p, q) => q.sup - p.sup);
      // Distinct proposals only, strongest first.
      const props = [];
      for (const c of cands) {
        if (props.length >= 12) break;
        if (!props.some((t) => vpAngle(t.v, c.v) < 2)) props.push(c);
      }
      let A = null, B = null;
      for (const ca of props) {
        A = judge(win, ca.v);
        if (!A) continue;
        if (farness(A) < minFar) { A = null; continue; }
        const rest = win.filter((s) => !A.segments.includes(s));
        for (const c of props) {
          if (vpAngle(c.v, A.vph) < 20) continue;
          B = judge(rest, c.v);
          if (B && vpAngle(B.vph, A.vph) >= 20 && looksLikeBox(A, B) && firm(A) && firm(B) && firmShift(A, B)) break;
          B = null;
        }
        if (B) break;
      }
      if (!A || !B) continue;
      found.push({ ...boxOf([...A.segments, ...B.segments]), A, B, shift: A.shift, shiftSigma: A.shiftSigma, score: A.support + B.support });
    }
    yield;
  }

  // Overlapping windows find the same object: keep the strongest of each.
  found.sort((p, q) => q.score - p.score);
  const out = [];
  for (const f of found) {
    const ov = out.some((o) => Math.min(o.x1, f.x1) > Math.max(o.x0, f.x0) && Math.min(o.y1, f.y1) > Math.max(o.y0, f.y0));
    if (ov) continue;
    const strip = ({ line: _l, mx, my, dx, dy, len2, ...s }) => s;
    const grp = (d) => ({ segments: d.segments.map(strip), vph: d.vph, vp: d.vp, support: d.support });
    out.push({ x0: f.x0, y0: f.y0, x1: f.x1, y1: f.y1, groups: [grp(f.A), grp(f.B)], errors: [f.A.error, f.B.error], sigmas: [f.A.sigma, f.B.sigma], shift: f.shift, shiftSigma: f.shiftSigma });
  }
  return out;
}

/**
 * The local check for one face. A near face-on box shows only one of its
 * level edge directions far from the horizon, which findRegions cannot use.
 * An upright face of a real object (a box side, a panel, a door) has level
 * top and bottom edges, so they meet on the horizon. Look for an upright
 * edge (on the scene's vertical point) whose top and bottom ends both start
 * an edge leaving to the same side, the two meeting far off the horizon.
 * Such a face is reported when
 * - at least minLines (5) distinct edges nearby meet at its point, more than
 *   minDeg (6) and 3 bootstrap sigmas off the horizon (draws of fewer than 3
 *   different edges are redrawn), and not at one of the scene's own points;
 * - the edges do not, for the most part, point at one of the scene's own
 *   level vanishing points on the horizon: the median edge must miss every one by
 *   more than 2 degrees. A face is a lead only if its direction disagrees
 *   both with the horizon and with the scene's own point for it;
 * - the object's other level direction is seen too (at least 3 distinct
 *   edges, 2 of them touching the face's edges) and is not itself off the
 *   horizon, so the horizon is right at this object;
 * - no strong level group of the scene lies on the object's own horizon (the
 *   line through its two points): if one does, the scene's horizon may be
 *   the wrong one (a tilted ground, a badly fixed horizon) or the edges are
 *   something that hangs at an angle, such as blind slats.
 * - neither end of the upright edge runs on along the same line: there the
 *   edges end because they pass behind an object's outline (a T-junction),
 *   not at a corner of the face.
 * Ramps and roofs do not raise it: their sloped edges end on level ones.
 * Upright panels that really slope (stair railings) would; none of the
 * genuine photos we tried has one.
 * @returns {Array} regions in the format of findRegions, with kind 'face'
 *   and one group; shift and shiftSigma are null; sceneMiss is the median
 *   angle (degrees) by which the face's edges miss the nearest of the
 *   scene's own level vanishing points.
 */
export function findFaces(groups, line, hboot, w, h, opt = {}) {
  return drain(faceSteps(groups, line, hboot, w, h, opt));
}

/** findFaces as a generator that yields before each upright edge, each
 *  candidate pair of edges at its ends, and each edge of the search for the
 *  object's other direction. */
function* faceSteps(groups, line, hboot, w, h, opt) {
  const N = normalizer(w, h);
  const diag = Math.hypot(w, h);
  const tol = opt.regionInlierDeg ?? 1;
  const leadDeg = opt.minDeg ?? 6;
  const k = opt.k ?? 3;
  const minLines = opt.faceMinLines ?? 5;
  const R = (opt.regionRadius ?? 0.12) * diag;
  const sepPx = Math.max(3, diag * 0.004);
  const cornerPx = Math.max(4, diag * 0.008);
  const minUp = 0.03 * diag; // upright edge of the face
  const explainDeg = opt.regionExplainDeg ?? 2;
  const median = (xs) => { const t = [...xs].sort((a, b) => a - b); return t[(t.length - 1) >> 1]; };
  const level = groups.filter((g) => !g.vertical);
  if (!level.length) return [];
  const strongest = Math.max(...level.map((g) => g.support));
  const strong = level.filter((g) => g.support >= 0.3 * strongest);
  // The scene's own level points: groups on its horizon. A level group off
  // it may be the object's own edges, numerous enough to form a group.
  const onHorizon = level.filter((g) => offHorizon(g.vph, line) <= leadDeg);
  const globals = groups.filter((g) => g.vertical || offHorizon(g.vph, line) <= leadDeg).map((g) => g.vph);
  const verts = groups.filter((g) => g.vertical).map((g) => g.vp);
  if (!verts.length) return [];
  const T = Math.tan((20 * Math.PI) / 180);
  const all = [...groups.flatMap((g) => g.segments), ...(groups.unassigned || [])].map((s) => ({
    ...s, mx: (s.a.x + s.b.x) / 2, my: (s.a.y + s.b.y) / 2, line: lineThrough(N.to(s.a), N.to(s.b)),
  }));
  const upright = (s) => verts.some((v) => angleToVP(s, v) <= 1.5);
  const ups = all.filter((s) => s.length >= minUp && upright(s));
  const flatish = all.filter((s) => Math.abs(s.b.x - s.a.x) > T * Math.abs(s.b.y - s.a.y) && !upright(s));
  const distTo = (r, x, y) => {
    const dx = r.b.x - r.a.x, dy = r.b.y - r.a.y;
    return Math.abs(dx * (y - r.a.y) - dy * (x - r.a.x)) / (Math.hypot(dx, dy) || 1);
  };
  const distinct = (set) => {
    const reps = [];
    for (const s of [...set].sort((p, q) => q.length - p.length)) {
      if (!reps.some((r) => distTo(r, s.a.x, s.a.y) < sepPx && distTo(r, s.b.x, s.b.y) < sepPx)) reps.push(s);
    }
    return reps.length;
  };
  const inliersOf = (set, vp) => set.filter((s) => angleToVP(s, vp) <= tol);
  const refit = (set, v) => {
    let inl = inliersOf(set, N.from(v));
    for (let it = 0; it < 2 && inl.length >= 2; it++) inl = inliersOf(set, N.from(vanishingPointH(inl, N)));
    return inl;
  };
  const isGlobal = (vph) => globals.some((g) => vpAngle(g, vph) < 3);
  const rand = rng(4243);
  const sd = (xs) => { const m = xs.reduce((p, q) => p + q, 0) / xs.length; return Math.sqrt(xs.reduce((p, q) => p + (q - m) ** 2, 0) / xs.length); };
  // Either difference alone over cornerPx puts the points too far apart
  // (hypot is never below the larger one), so most pairs skip the hypot.
  const near = (p, q) => {
    const dx = p.x - q.x, dy = p.y - q.y;
    return dx <= cornerPx && dx >= -cornerPx && dy <= cornerPx && dy >= -cornerPx && Math.hypot(dx, dy) <= cornerPx;
  };
  // Edges with one end at pt, with their other end.
  const leaving = (pt) => {
    const out = [];
    for (const s of flatish) {
      if (near(s.a, pt)) out.push({ s, far: s.b });
      else if (near(s.b, pt)) out.push({ s, far: s.a });
    }
    return out;
  };
  const debug = opt.faceDebug;
  const tried = new Set();
  const found = [];
  // Does the upright line run on past this end of u? Then the edges that end
  // there stop at it (lines behind an object's outline, a T-junction), and
  // that end is not a corner of a face.
  const uprights = all.filter(upright);
  const runsOn = (u, end, other) => {
    const L = Math.hypot(end.x - other.x, end.y - other.y) || 1;
    const tx = (end.x - other.x) / L, ty = (end.y - other.y) / L;
    return uprights.some((s) => {
      if (s === u || distTo(u, s.a.x, s.a.y) > sepPx || distTo(u, s.b.x, s.b.y) > sepPx) return false;
      const pa = (s.a.x - end.x) * tx + (s.a.y - end.y) * ty, pb = (s.b.x - end.x) * tx + (s.b.y - end.y) * ty;
      return Math.min(pa, pb) <= 2 * cornerPx && Math.max(pa, pb) > 2 * cornerPx;
    });
  };
  for (const u of ups) {
    yield;
    if (runsOn(u, u.a, u.b) || runsOn(u, u.b, u.a)) continue;
    const side =(pt) => Math.sign((u.b.x - u.a.x) * (pt.y - u.a.y) - (u.b.y - u.a.y) * (pt.x - u.a.x));
    const win = flatish.filter((s) => (s.mx - u.mx) ** 2 + (s.my - u.my) ** 2 <= R * R);
    for (const p of leaving(u.a)) for (const q of leaving(u.b)) {
      if (p.s === q.s || side(p.far) === 0 || side(p.far) !== side(q.far)) continue;
      const v = cross(p.s.line, q.s.line);
      if (Math.hypot(...v) < 1e-12 || offHorizon(v, line) <= leadDeg || isGlobal(v)) continue;
      yield; // each candidate pair's refit, bootstrap and search is a step
      const inl = refit(win, v);
      if (!inl.includes(p.s) || !inl.includes(q.s)) continue; // the face's own edges must belong
      if (inl.length < minLines || distinct(inl) < minLines) continue;
      const vph = vanishingPointH(inl, N);
      const key = inl.map((s) => all.indexOf(s)).sort((a, b) => a - b).join(',');
      if (tried.has(key)) continue;
      tried.add(key);
      const e = offHorizon(vph, line);
      const rec = { up: u, vp: N.from(vph), n: inl.length, e };
      if (debug) debug.push(rec);
      if (e <= leadDeg || isGlobal(vph)) continue;
      // The scene's own point for this direction: if most of the face's
      // edges point at one of the scene's level vanishing points (within
      // explainDeg, as edges the scene explains in findRegions), the face's
      // point is that scene direction fitted badly from a few short edges.
      rec.explained = Math.min(Infinity, ...onHorizon.map((g) => median(inl.map((s) => angleToVP(s, g.vp)))));
      if (rec.explained <= explainDeg) { rec.why = 'scene direction'; continue; }
      // Uncertainty by resampling the edges. A face has few edges, and a
      // draw of only one or two different edges does not test whether they
      // meet at one point (two lines always do); such draws only add noise
      // that hid the crate on some copies, so they are drawn again.
      const own = [], hs = [];
      for (let b = 0; b < 40; b++) {
        let s;
        for (let t = 0; t < 20; t++) {
          s = inl.map(() => inl[Math.floor(rand() * inl.length)]);
          if (new Set(s).size >= 3) break;
        }
        own.push(offHorizon(vanishingPointH(s, N), line));
        if (hboot.length) hs.push(offHorizon(vph, hboot[b]));
      }
      const sigma = Math.hypot(sd(own), hs.length ? sd(hs) : 0);
      rec.sigma = sigma;
      if (e <= k * sigma) continue;
      // The object's other level direction, from edges that meet this face.
      const ends = [...inl, u].flatMap((s) => [s.a, s.b]);
      const touches = (s) => ends.some((pt) => near(s.a, pt) || near(s.b, pt));
      const rest = win.filter((s) => !inl.includes(s)).sort((a, b) => b.length - a.length).slice(0, 60);
      let D = null;
      for (const a of rest.filter(touches)) {
        yield;
        for (const b of rest) {
          if (a === b) continue;
          const v2 = cross(a.line, b.line);
          if (Math.hypot(...v2) < 1e-12 || vpAngle(v2, vph) < 20) continue;
          const di = refit(rest, v2);
          if (di.length < 3 || distinct(di) < 3 || di.filter(touches).length < 2) continue;
          const sup = di.reduce((acc, s) => acc + s.length, 0);
          if (!D || sup > D.sup) D = { sup, segments: di };
        }
      }
      if (!D) { rec.why = 'no other direction'; continue; }
      D.vph = vanishingPointH(D.segments, N);
      D.error = offHorizon(D.vph, line);
      rec.D = D;
      if (D.error > leadDeg || vpAngle(D.vph, vph) < 20) { rec.why = 'other direction off too'; continue; }
      const own2 = fitHorizon([vph, D.vph]);
      rec.alt = strong.map((g) => offHorizon(g.vph, own2));
      if (rec.alt.some((x) => x <= leadDeg / 2)) { rec.why = 'scene agrees with its horizon'; continue; }
      rec.ok = true;
      const segs = [...inl, u];
      found.push({
        x0: Math.min(...segs.map((s) => Math.min(s.a.x, s.b.x))), y0: Math.min(...segs.map((s) => Math.min(s.a.y, s.b.y))),
        x1: Math.max(...segs.map((s) => Math.max(s.a.x, s.b.x))), y1: Math.max(...segs.map((s) => Math.max(s.a.y, s.b.y))),
        inl, vph, e, sigma, explained: rec.explained, score: inl.reduce((a, s) => a + s.length, 0),
      });
    }
  }
  found.sort((p, q) => q.score - p.score);
  const out = [];
  const strip = ({ line: _l, mx, my, ...s }) => s;
  for (const f of found) {
    if (out.some((o) => Math.min(o.x1, f.x1) > Math.max(o.x0, f.x0) && Math.min(o.y1, f.y1) > Math.max(o.y0, f.y0))) continue;
    out.push({
      kind: 'face', x0: f.x0, y0: f.y0, x1: f.x1, y1: f.y1,
      groups: [{ segments: f.inl.map(strip), vph: f.vph, vp: N.from(f.vph), support: f.score }],
      errors: [f.e], sigmas: [f.sigma], shift: null, shiftSigma: null, sceneMiss: f.explained,
    });
  }
  return out;
}
