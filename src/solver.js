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
      const t = sa / (sa - sb);
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    }
  }
  return out;
}

export function polygonArea(poly) {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    a += p.x * q.y - q.x * p.y;
  }
  return Math.abs(a) / 2;
}

/**
 * Where the light can be, given a list of shadow constraints.
 * @param {Array<{s:{x,y}, o:{x,y}, deg:number}>} constraints
 * @param {boolean} flip true for a light behind the camera
 * @param {{x:number,y:number}} [center] centre of the search area
 * @returns {Array<{x,y}>} the feasible polygon, empty if there is none
 */
export function feasibleRegion(constraints, flip = false, center = { x: 0, y: 0 }) {
  let poly = bigBox(center.x, center.y);
  for (const k of constraints) {
    for (const h of wedgeHalfPlanes(k.s, k.o, k.deg, flip)) {
      poly = clipPolygon(poly, h);
      if (poly.length < 3) return [];
    }
  }
  // A sliver thinner than about a thousandth of a pixel is numerical noise.
  return polygonArea(poly) > 1e-3 ? poly : [];
}

/**
 * Check a whole set of shadow constraints.
 * @returns {{consistent:boolean, front:Array, behind:Array, conflict:number[]|null}}
 *   front / behind: feasible regions for a light in front of or behind the
 *   camera. conflict: indices of a smallest set of constraints that cannot
 *   all hold together (null when consistent).
 */
export function analyzeShadows(constraints, center = { x: 0, y: 0 }) {
  const front = feasibleRegion(constraints, false, center);
  const behind = feasibleRegion(constraints, true, center);
  const consistent = constraints.length === 0 || front.length > 0 || behind.length > 0;
  return {
    consistent,
    front,
    behind,
    conflict: consistent ? null : minimalConflict(constraints, center),
    outliers: consistent ? [] : outliers(constraints, center),
  };
}

/**
 * Constraints whose removal alone makes all the others agree. With three or
 * more matches left over, these are the likeliest odd ones out.
 */
export function outliers(constraints, center = { x: 0, y: 0 }) {
  if (constraints.length < 4) return [];
  const out = [];
  for (let i = 0; i < constraints.length; i++) {
    const rest = constraints.filter((_, j) => j !== i);
    if (feasibleEither(rest, center)) out.push(i);
  }
  return out;
}

function feasibleEither(list, center) {
  return feasibleRegion(list, false, center).length > 0 ||
    feasibleRegion(list, true, center).length > 0;
}

/**
 * Deletion filter: drop each constraint in turn, and keep it out if the rest
 * still conflict. What remains is a set in which every member is needed for
 * the conflict (an irreducible inconsistent subset).
 */
export function minimalConflict(constraints, center = { x: 0, y: 0 }) {
  let keep = constraints.map((_, i) => i);
  if (feasibleEither(constraints, center)) return null;
  for (const i of [...keep]) {
    const trial = keep.filter((j) => j !== i);
    if (!feasibleEither(trial.map((j) => constraints[j]), center)) keep = trial;
  }
  return keep;
}
