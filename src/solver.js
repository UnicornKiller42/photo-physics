// Geometry for shadow consistency checks.
//
// Method: Kee, O'Brien & Farid, "Exposing Photo Manipulation with
// Inconsistent Shadows", ACM Transactions on Graphics 32(3), 2013.
//
// In the image plane, a point on a cast shadow, the point on the object that
// casts it, and the projected light source all lie on one line. Because a
// user can never match the two points exactly, each match is a wedge: the
// light must lie inside a narrow angle that opens from the shadow point
// through the object point. If no single point lies inside every wedge, the
// shadows cannot all come from one light source.
//
// A light behind the camera projects to the opposite side, which flips every
// wedge. So a scene is consistent if either all wedges (front case) or all
// flipped wedges (behind case) share a point.

/** Half of the side length of the search area, in image pixels. Large enough
 *  that a distant light (the sun) with a few degrees of uncertainty still
 *  lands inside it. */
export const BIG = 1e7;

/** Smallest allowed half-angle in degrees. Smaller values push the meeting
 *  point of nearly parallel wedges beyond BIG. */
export const MIN_DEG = 0.5;

/** Largest allowed half-angle. A wedge wider than 180 degrees is not convex. */
export const MAX_DEG = 60;

/**
 * Turn one shadow-to-object match into two half-planes {nx, ny, c}, each
 * meaning nx*x + ny*y <= c. Together they form the wedge.
 * @param {{x:number,y:number}} s point on the shadow
 * @param {{x:number,y:number}} o matching point on the object
 * @param {number} deg half-angle of the wedge, in degrees
 * @param {boolean} flip true for a light behind the camera
 */
export function wedgeHalfPlanes(s, o, deg, flip = false) {
  let dx = o.x - s.x;
  let dy = o.y - s.y;
  if (flip) { dx = -dx; dy = -dy; }
  const len = Math.hypot(dx, dy);
  if (len < 1e-9) return [];
  dx /= len; dy /= len;
  const t = (clampDeg(deg) * Math.PI) / 180;
  const c = Math.cos(t), sn = Math.sin(t);
  // The two edges of the wedge: d turned by +t and by -t.
  const r1 = { x: dx * c - dy * sn, y: dx * sn + dy * c };
  const r2 = { x: dx * c + dy * sn, y: -dx * sn + dy * c };
  // Inside means: on the inner side of r1 (cross(r1, p - s) <= 0)
  // and on the inner side of r2 (cross(r2, p - s) >= 0).
  const h1 = { nx: -r1.y, ny: r1.x };
  const h2 = { nx: r2.y, ny: -r2.x };
  h1.c = h1.nx * s.x + h1.ny * s.y;
  h2.c = h2.nx * s.x + h2.ny * s.y;
  return [h1, h2];
}

export function clampDeg(deg) {
  return Math.min(MAX_DEG, Math.max(MIN_DEG, Number(deg) || MIN_DEG));
}

/** Square search area centred on a point. */
export function bigBox(cx = 0, cy = 0) {
  return [
    { x: cx - BIG, y: cy - BIG },
    { x: cx + BIG, y: cy - BIG },
    { x: cx + BIG, y: cy + BIG },
    { x: cx - BIG, y: cy + BIG },
  ];
}

/** Keep the part of a convex polygon where nx*x + ny*y <= c. */
export function clipPolygon(poly, h) {
  const out = [];
  const n = poly.length;
  if (n === 0) return out;
  // Tolerance scaled to the size of the numbers involved.
  const eps = 1e-9 * (Math.abs(h.c) + 1);
  const side = (p) => h.nx * p.x + h.ny * p.y - h.c;
  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    const sa = side(a);
    const sb = side(b);
    const aIn = sa <= eps;
    const bIn = sb <= eps;
    if (aIn) out.push(a);
    if (aIn !== bIn) {
      // A point kept by the tolerance can sit just outside the line, which
      // puts the true crossing beyond the segment; clamp so a near-parallel
      // edge cannot throw a vertex far outside the polygon.
      const t = Math.min(1, Math.max(0, sa / (sa - sb)));
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    }
  }
  return out;
}

export function polygonArea(poly) {
  if (poly.length < 3) return 0;
  // Measured from the first vertex: far from the origin (the search area
  // reaches 1e7 px) the plain shoelace products lose about 0.01 px^2 to
  // rounding, more than the 1e-3 px^2 below which a region counts as empty.
  const o = poly[0];
  let a = 0;
  for (let i = 1; i < poly.length - 1; i++) {
    const p = poly[i];
    const q = poly[i + 1];
    a += (p.x - o.x) * (q.y - o.y) - (q.x - o.x) * (p.y - o.y);
  }
  return Math.abs(a) / 2;
}

/** True when every corner of the polygon satisfies the half-plane. */
function within(poly, h) {
  const eps = 1e-9 * (Math.abs(h.c) + 1);
  return poly.every((p) => h.nx * p.x + h.ny * p.y - h.c <= eps);
}

/**
 * Attached shadows (Kee, O'Brien & Farid 2013, section 4): at a point p on a
 * terminator, the light lies on the lit side, i.e. in the half-plane
 * n . (L - p) >= 0, where n points from p towards the lit side. With an
 * angular tolerance the normal can turn by up to +-deg. Every such
 * half-plane lies inside the union of the two extreme ones, so the
 * tolerant constraint is exactly that union of two half-planes.
 * @param {{p:{x,y}, n:{x,y}, deg:number}} k  n is a point towards the lit side
 * @returns {Array} two half-planes; the light must satisfy at least one
 */
export function attachedHalfPlanes(k, flip = false) {
  let nx = k.n.x - k.p.x;
  let ny = k.n.y - k.p.y;
  if (flip) { nx = -nx; ny = -ny; }
  const len = Math.hypot(nx, ny);
  if (len < 1e-9) return [];
  nx /= len; ny /= len;
  const t = (clampDeg(k.deg) * Math.PI) / 180;
  return [t, -t].map((a) => {
    const rx = nx * Math.cos(a) - ny * Math.sin(a);
    const ry = nx * Math.sin(a) + ny * Math.cos(a);
    // n . L >= n . p   <=>   (-n) . L <= -(n . p)
    return { nx: -rx, ny: -ry, c: -(rx * k.p.x + ry * k.p.y) };
  });
}

const isAttached = (k) => k.type === 'attached';

/**
 * All pieces of the feasible light region. Cast shadows intersect convex
 * wedges; each attached shadow splits the search in two (its union of two
 * half-planes), so the result is a list of convex polygons.
 *
 * The two branches are kept apart (the first half-plane, then the second
 * minus the first), and a piece that already lies inside either half-plane
 * is not split at all. Overlapping branches would double the pieces with
 * every attached shadow (2^k); disjoint pieces are cells of the line
 * arrangement, so their number grows only polynomially.
 */
export function feasibleRegions(constraints, flip = false, center = { x: 0, y: 0 }) {
  let poly = bigBox(center.x, center.y);
  for (const k of constraints) {
    if (isAttached(k)) continue;
    for (const h of wedgeHalfPlanes(k.s, k.o, k.deg, flip)) {
      poly = clipPolygon(poly, h);
      if (poly.length < 3) return [];
    }
  }
  const attached = constraints.filter(isAttached);
  const out = [];
  const walk = (pg, j) => {
    if (pg.length < 3 || polygonArea(pg) <= 1e-3) return;
    if (j === attached.length) { out.push(pg); return; }
    const hs = attachedHalfPlanes(attached[j], flip);
    if (!hs.length || within(pg, hs[0]) || within(pg, hs[1])) { walk(pg, j + 1); return; }
    const [h1, h2] = hs;
    walk(clipPolygon(pg, h1), j + 1);
    walk(clipPolygon(clipPolygon(pg, h2), { nx: -h1.nx, ny: -h1.ny, c: -h1.c }), j + 1);
  };
  walk(poly, 0);
  return out;
}

/**
 * Where the light can be, given a list of shadow constraints.
 * @param {Array} constraints cast {s, o, deg} or attached {type:'attached', p, n, deg}
 * @param {boolean} flip true for a light behind the camera
 * @param {{x:number,y:number}} [center] centre of the search area
 * @returns {Array<{x,y}>} the largest feasible polygon, empty if there is none
 */
export function feasibleRegion(constraints, flip = false, center = { x: 0, y: 0 }) {
  const all = feasibleRegions(constraints, flip, center);
  if (!all.length) return [];
  return all.reduce((a, b) => (polygonArea(b) > polygonArea(a) ? b : a));
}

/** A mark with both points on one spot has no direction and constrains nothing. */
function isDead(k) {
  const a = isAttached(k) ? k.p : k.s;
  const b = isAttached(k) ? k.n : k.o;
  return !(Math.hypot(b.x - a.x, b.y - a.y) >= 1e-9);
}

/**
 * Check a whole set of shadow constraints.
 * @returns {{consistent:boolean, front:Array, behind:Array, frontAll:Array, behindAll:Array,
 *   conflict:number[]|null, outliers:number[], dead:number[]}}
 *   front / behind: largest feasible region for a light in front of or
 *   behind the camera (frontAll / behindAll: every piece). conflict: indices
 *   of a smallest set of constraints that cannot all hold together. dead:
 *   indices of marks with both points on one spot, which are left out.
 *   distinct: live marks on different lines, counted up to 3; below 3 with
 *   three or more live marks, why is 'same-line' and more how many lack.
 *   With `quick`, a conflict is not searched for (conflict null, outliers
 *   empty): the search tests the marks one at a time, too slow for a drag.
 */
export function analyzeShadows(constraints, center = { x: 0, y: 0 }, { quick = false } = {}) {
  const dead = [];
  const ix = [];
  constraints.forEach((k, i) => (isDead(k) ? dead : ix).push(i));
  // The search box and the empty-area cut are in pixels, so marks only a few
  // pixels across (a tiny image) are blown up around the centre first: the
  // geometry does not change with scale, the verdict must not either.
  const f = upscale(ix.map((i) => constraints[i]), center);
  const live = ix.map((i) => scaleMark(constraints[i], center, f));
  const back = (all) => all.map((pg) => pg.map((p) => ({ x: center.x + (p.x - center.x) / f, y: center.y + (p.y - center.y) / f })));
  const frontAll = back(feasibleRegions(live, false, center));
  const behindAll = back(feasibleRegions(live, true, center));
  const pick = (all) => (all.length ? all.reduce((a, b) => (polygonArea(b) > polygonArea(a) ? b : a)) : []);
  const consistent = live.length === 0 || frontAll.length > 0 || behindAll.length > 0;
  const search = !consistent && !quick;
  const distinct = distinctMarks(live);
  return {
    consistent,
    distinct,
    // Enough marks, but some along one line: agreement proves too little yet.
    ...(consistent && live.length >= 3 && distinct < 3 ? { why: 'same-line', more: 3 - distinct } : {}),
    front: pick(frontAll),
    behind: pick(behindAll),
    frontAll,
    behindAll,
    conflict: search ? minimalConflict(live, center).map((j) => ix[j]) : null,
    outliers: search ? outliers(live, center).map((j) => ix[j]) : [],
    dead,
  };
}

/** Angle (degrees) at a between the line a-b and the point p, folded to 0..90. */
function offLine(a, b, p) {
  const ux = b.x - a.x, uy = b.y - a.y, vx = p.x - a.x, vy = p.y - a.y;
  if (Math.hypot(vx, vy) < 1e-6) return 0;
  const t = Math.abs(Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy)) * 180 / Math.PI;
  return Math.min(t, 180 - t);
}

/** True when two marks say the same thing about the light. Two cast pairs
 *  along one line never contradict each other, whichever way they point:
 *  their wedges always share that line, in front of or behind the camera.
 *  Attached marks are the same when they share the boundary and lit side. */
function sameLine(j, k) {
  if (isAttached(j) !== isAttached(k)) return false;
  // Judged at a cast pair's usual uncertainty or tighter, so two distinct
  // pairs aimed at a nearby light are not taken for one.
  const tol = Math.min(clampDeg(j.deg), clampDeg(k.deg), 1);
  if (isAttached(j)) {
    const d = (m) => Math.atan2(m.n.y - m.p.y, m.n.x - m.p.x);
    const turn = Math.abs(((d(j) - d(k)) * 180 / Math.PI + 540) % 360 - 180);
    const edge = { x: j.p.x - (j.n.y - j.p.y), y: j.p.y + (j.n.x - j.p.x) };
    return turn <= tol && offLine(j.p, edge, k.p) <= tol;
  }
  return [k.s, k.o].every((p) => offLine(j.s, j.o, p) <= tol) &&
    [j.s, j.o].every((p) => offLine(k.s, k.o, p) <= tol);
}

/** How many marks lie on different lines, counted up to `cap` (three is all
 *  an agreement test needs). */
function distinctMarks(marks, cap = 3) {
  const kept = [];
  for (const k of marks) {
    if (!kept.some((j) => sameLine(j, k))) kept.push(k);
    if (kept.length === cap) break;
  }
  return kept.length;
}

/** Marks spanning less than this many pixels are scaled up to it. */
const MIN_SPAN = 100;

/** Scale factor (at least 1) that makes the marks span MIN_SPAN pixels,
 *  kept small enough that they stay well inside the search box. */
function upscale(marks, center) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, far = 0;
  for (const k of marks) {
    for (const p of isAttached(k) ? [k.p, k.n] : [k.s, k.o]) {
      x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x);
      y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y);
      far = Math.max(far, Math.abs(p.x - center.x), Math.abs(p.y - center.y));
    }
  }
  const span = Math.max(x1 - x0, y1 - y0);
  if (!(span > 0) || span >= MIN_SPAN) return 1;
  return Math.max(1, Math.min(MIN_SPAN / span, BIG / 2 / (far || 1)));
}

function scaleMark(k, center, f) {
  if (f === 1) return k;
  const sc = (p) => ({ x: center.x + (p.x - center.x) * f, y: center.y + (p.y - center.y) * f });
  return isAttached(k) ? { ...k, p: sc(k.p), n: sc(k.n) } : { ...k, s: sc(k.s), o: sc(k.o) };
}

function feasibleEither(list, center) {
  return feasibleRegions(list, false, center).length > 0 ||
    feasibleRegions(list, true, center).length > 0;
}

/**
 * Constraints whose removal alone makes all the others agree. With three or
 * more matches left over, these are the likeliest odd ones out.
 */
export function outliers(constraints, center = { x: 0, y: 0 }) {
  if (constraints.length < 4) return [];
  // Pairs along one line count once. With only three real pairs, leaving one
  // out is two against one, and a pair drawn twice must not tip that.
  if (distinctMarks(constraints, 4) < 4) return [];
  const out = [];
  for (let i = 0; i < constraints.length; i++) {
    const rest = constraints.filter((_, j) => j !== i);
    if (feasibleEither(rest, center)) out.push(i);
  }
  return out;
}

/** Up to this many marks, a conflict of more than two or three is checked
 *  against every pair and triple, so the set drawn in red is as small as
 *  possible. */
const SMALL_SEARCH = 20;

/**
 * Deletion filter: drop each constraint in turn, and keep it out if the rest
 * still conflict. What remains is a set in which every member is needed for
 * the conflict (an irreducible inconsistent subset). Such a set can still be
 * larger than needed (S3, S4 and S5 when S1 and S5 alone conflict), so a
 * smaller one is looked for among the pairs and then the triples.
 */
export function minimalConflict(constraints, center = { x: 0, y: 0 }) {
  let keep = constraints.map((_, i) => i);
  if (feasibleEither(constraints, center)) return null;
  for (const i of [...keep]) {
    const trial = keep.filter((j) => j !== i);
    if (!feasibleEither(trial.map((j) => constraints[j]), center)) keep = trial;
  }
  const n = constraints.length;
  if (n > SMALL_SEARCH) return keep;
  const clash = (ix) => !feasibleEither(ix.map((i) => constraints[i]), center);
  if (keep.length > 2) {
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) if (clash([i, j])) return [i, j];
  }
  if (keep.length > 3) {
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) for (let m = j + 1; m < n; m++) if (clash([i, j, m])) return [i, j, m];
  }
  return keep;
}
