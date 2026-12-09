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
  const out = mergeClose(groups, N, opt.mergeDeg ?? 3);
  // Segments no group took, for the local (one object) check in autoHorizon.
  // Not enumerable, so the array still looks and serialises like before.
  Object.defineProperty(out, 'unassigned', { value: pool.map(({ line, ...s }) => s), enumerable: false });
  return out;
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
 * flagged for a miss it cannot measure.
 * @param {Array} groups output of groupByVanishingPoint
 * @returns {{status:'need-more'|'ok'|'bad', line:number[]|null, flat:number[], flagged:number[], errors:number[], sigmas:number[]}}
 */
export function autoHorizon(groups, w, h, opt = {}) {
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
  const samples = flat.map((i) => boot(groups[i]));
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
  flat.forEach((gi, a) => {
    // The horizon this group is judged against comes from the strongest other
    // level groups: the first pair (by line support) far enough apart, as seen
    // from the camera, to fix the horizon's direction, plus any further strong
    // groups that agree with that pair.
    const rest = consensus(flat.filter((_, b) => b !== a), groups);
    if (!rest) { errors.push(0); sigmas.push(Infinity); return; }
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
  const hline = fitHorizon(keep.map((i) => groups[i].vph));
  // The local check is judged against the horizon of the strongest
  // well-separated pair and the groups that agree with it, as each group is
  // above, so weak or stray groups cannot tilt it. Bootstrap copies give its
  // uncertainty.
  let regions = [];
  if (tested && opt.regions !== false) {
    const rest = consensus(keep, groups);
    if (rest) {
      const rline = fitHorizon(rest.map((i) => groups[i].vph));
      const hboot = [];
      for (let b = 0; b < 40; b++) hboot.push(fitHorizon(rest.map((i) => samples[flat.indexOf(i)][b])));
      regions = findRegions(groups, rline, hboot, w, h, opt);
    }
  }
  return {
    status: fl.length ? 'bad' : tested ? 'ok' : 'no-test',
    reason: tested ? null : 'weak-horizon',
    line: hline,
    flat,
    flagged: fl,
    errors,
    sigmas,
    regions,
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
  for (let cy = 0; cy <= h + 1e-9; cy += step) {
    for (let cx = 0; cx <= w + 1e-9; cx += step) {
      const win = pool.filter((s) => (s.mx - cx) ** 2 + (s.my - cy) ** 2 <= R * R)
        .sort((p, q) => q.length - p.length).slice(0, 30);
      if (win.length < 2 * minLines) continue;
      // Every pair of edges proposes a point; keep the best supported ones
      // that are not a global vanishing point.
      const cands = [];
      for (let i = 0; i < win.length; i++) {
        for (let j = i + 1; j < win.length; j++) {
          const p = win[i], q = win[j];
          if (distTo(p, q.a.x, q.a.y) < sepPx && distTo(p, q.b.x, q.b.y) < sepPx) continue; // same edge
          const v = cross(p.line, q.line);
          if (Math.hypot(...v) < 1e-12 || isGlobal(v)) continue;
          // Inline angleToVP without the arccosine: this loop dominates the cost.
          const vp = N.from(v);
          let n = 0, sup = 0;
          for (const s of win) {
            const ux = vp.infinite ? vp.dx : vp.x - s.mx, uy = vp.infinite ? vp.dy : vp.y - s.my;
            const cr = s.dx * uy - s.dy * ux;
            if (cr * cr <= sin2 * (ux * ux + uy * uy) * s.len2) { n++; sup += s.length; }
          }
          if (n >= minLines) cands.push({ v, sup });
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
