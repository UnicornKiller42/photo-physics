// Geometry for perspective consistency checks.
//
// World-parallel lines meet at one vanishing point (possibly at infinity).
// Vanishing points of directions in one plane fall on one line; for the
// ground, the horizon. Pasted objects bring their own perspective, and
// generated images get this only roughly right (Farid 2022; Sarkar et al. 2024).
//
// Fitting uses normalized coordinates (centred, about -1..1) for conditioning.

/** Default angular tolerance for a drawn line, in degrees. */
export const LINE_DEG = 1;

/** Normalization for an image of the given size. */
export function normalizer(w, h) {
  const cx = w / 2;
  const cy = h / 2;
  const s = Math.max(w, h) / 2 || 1;
  return {
    cx, cy, s,
    to: (p) => [(p.x - cx) / s, (p.y - cy) / s, 1],
    // Homogeneous normalized point to {x, y}, or {dx, dy, infinite: true}.
    from: (v) => {
      const len = Math.hypot(v[0], v[1], v[2]) || 1;
      if (Math.abs(v[2]) / len < 1e-9) {
        const d = Math.hypot(v[0], v[1]) || 1;
        return { infinite: true, dx: v[0] / d, dy: v[1] / d };
      }
      return { x: (v[0] / v[2]) * s + cx, y: (v[1] / v[2]) * s + cy };
    },
  };
}

export function cross(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

/** Line through two normalized points, scaled so (a, b) is a unit normal. */
export function lineThrough(p, q) {
  const l = cross(p, q);
  const n = Math.hypot(l[0], l[1]) || 1;
  return [l[0] / n, l[1] / n, l[2] / n];
}

/**
 * Eigen-decomposition of a symmetric 3x3 matrix by Jacobi rotations.
 * @returns {{values:number[], vectors:number[][]}} vectors[k] belongs to values[k]
 */
export function eigSym3(m) {
  const a = m.map((r) => r.slice());
  const v = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let sweep = 0; sweep < 50; sweep++) {
    const off = Math.abs(a[0][1]) + Math.abs(a[0][2]) + Math.abs(a[1][2]);
    if (off < 1e-15) break;
    for (const [p, q] of [[0, 1], [0, 2], [1, 2]]) {
      if (Math.abs(a[p][q]) < 1e-18) continue;
      const theta = (a[q][q] - a[p][p]) / (2 * a[p][q]);
      const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
      const c = 1 / Math.sqrt(t * t + 1);
      const s = t * c;
      for (let k = 0; k < 3; k++) {
        const akp = a[k][p];
        const akq = a[k][q];
        a[k][p] = c * akp - s * akq;
        a[k][q] = s * akp + c * akq;
      }
      for (let k = 0; k < 3; k++) {
        const apk = a[p][k];
        const aqk = a[q][k];
        a[p][k] = c * apk - s * aqk;
        a[q][k] = s * apk + c * aqk;
      }
      for (let k = 0; k < 3; k++) {
        const vkp = v[k][p];
        const vkq = v[k][q];
        v[k][p] = c * vkp - s * vkq;
        v[k][q] = s * vkp + c * vkq;
      }
    }
  }
  const values = [a[0][0], a[1][1], a[2][2]];
  const vectors = [0, 1, 2].map((k) => [v[0][k], v[1][k], v[2][k]]);
  return { values, vectors };
}

/** Unit vector minimizing sum((r . x)^2) over the given rows. */
export function smallestNull(rows) {
  const m = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const r of rows) {
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) m[i][j] += r[i] * r[j];
  }
  const { values, vectors } = eigSym3(m);
  let k = 0;
  for (let i = 1; i < 3; i++) if (values[i] < values[k]) k = i;
  return vectors[k];
}

/** Least-squares vanishing point of segments {a:{x,y}, b:{x,y}}, normalized homogeneous. */
export function vanishingPointH(segments, N) {
  const lines = segments.map((sg) => lineThrough(N.to(sg.a), N.to(sg.b)));
  return smallestNull(lines);
}

/** N with its origin moved to image point (mx, my), same scale. */
function shifted(N, mx, my) {
  const n = normalizer(2 * mx, 2 * my);
  n.s = N.s;
  n.to = (p) => [(p.x - mx) / N.s, (p.y - my) / N.s, 1];
  n.from = (v) => {
    const len = Math.hypot(v[0], v[1], v[2]) || 1;
    if (Math.abs(v[2]) / len < 1e-9) {
      const d = Math.hypot(v[0], v[1]) || 1;
      return { infinite: true, dx: v[0] / d, dy: v[1] / d };
    }
    return { x: (v[0] / v[2]) * N.s + mx, y: (v[1] / v[2]) * N.s + my };
  };
  return n;
}

/**
 * Angle in degrees between a segment and the direction from its midpoint to
 * a vanishing point (image coordinates, as returned by N.from).
 */
export function angleToVP(sg, vp) {
  const dx = sg.b.x - sg.a.x;
  const dy = sg.b.y - sg.a.y;
  let ux;
  let uy;
  if (vp.infinite) {
    ux = vp.dx; uy = vp.dy;
  } else {
    ux = vp.x - (sg.a.x + sg.b.x) / 2;
    uy = vp.y - (sg.a.y + sg.b.y) / 2;
  }
  const d = Math.hypot(dx, dy) * Math.hypot(ux, uy);
  if (d < 1e-12) return 0;
  const c = Math.min(1, Math.abs(dx * ux + dy * uy) / d);
  return (Math.acos(c) * 180) / Math.PI;
}

/**
 * Check one group of segments that should be parallel in the world.
 * @param {Array<{a,b,deg?}>} segments
 * @param {{oriented?: boolean}} [opt] oriented: segments run object (a) to
 *   reflection (b) and must all head the same way (see orient)
 * @returns {{status:'need-more'|'ok'|'bad', vp, vph, errors:number[], bad:number[], outliers:number[], reversed?:number[], why?:'same-line', more?:number}}
 *   why 'same-line': fewer than three distinct lines; more: how many lack
 *   why 'between' (plain groups): the point lies inside the drawn length of
 *   the lines in bad (see inside)
 */
export function analyzeGroup(segments, w, h, opt = {}) {
  const r = analyzeLines(segments, w, h);
  if (!opt.oriented) return r.status === 'ok' ? inside(r, segments) : r;
  if (r.status !== 'ok' && r.status !== 'bad') return r;
  return r.status === 'ok' ? orient(r, segments, normalizer(w, h)) : missHeadings(r, segments, normalizer(w, h));
}

// A zero-length line fits any point; a non-finite one (NaN, Infinity) would
// turn every fit and error to NaN, and NaN > tol is false: bad lines would pass.
const live = (sg) => Number.isFinite(sg.a.x + sg.a.y + sg.b.x + sg.b.y) && Math.hypot(sg.b.x - sg.a.x, sg.b.y - sg.a.y) > 1e-9;

function analyzeLines(segments, w, h) {
  const N = normalizer(w, h);
  // Zero-length and non-finite lines must not count (see live).
  const realSegs = segments.filter(live);
  const real = realSegs.length;
  // Near-coincident edges fit any point along their common line equally: no
  // meeting point, which would mislead the horizon test.
  if (real >= 2 && together(realSegs, N)) {
    return { status: 'need-more', together: true, vph: null, vp: null, errors: segments.map(() => 0), bad: [], outliers: [] };
  }
  // Any two lines meet, so count each edge once, at a drawn line's tolerance
  // (a wider one would merge distinct pairs aimed at a nearby point). Up to
  // four: leaving one out of fewer can leave two edges, which always meet.
  let distinct = real;
  if (real >= 3) {
    const one = (sg) => ({ a: sg.a, b: sg.b, deg: Math.min(tol(sg), LINE_DEG) });
    const kept = [];
    for (const sg of realSegs) {
      if (!kept.some((k) => together([one(k), one(sg)], N))) kept.push(sg);
      if (kept.length === 4) break;
    }
    distinct = kept.length;
    if (kept.length < 3) {
      const vph = kept.length === 2 ? vanishingPointH(kept, N) : null;
      return { status: 'need-more', why: 'same-line', more: 3 - kept.length, vph, vp: vph ? N.from(vph) : null, errors: segments.map(() => 0), bad: [], outliers: [] };
    }
  }
  if (real < 3) {
    const vph = real === 2 ? vanishingPointH(realSegs, N) : null;
    return {
      status: 'need-more',
      vph,
      vp: vph ? N.from(vph) : null,
      errors: segments.map(() => 0),
      bad: [],
      outliers: [],
    };
  }
  const vph = vanishingPointH(realSegs, N);
  const vp = N.from(vph);
  // Each line's miss at an image point; lines that do not count miss by 0.
  const errs = (p) => segments.map((sg) => (live(sg) ? angleToVP(sg, p) : 0));
  const errors = errs(vp);
  const bad = errors.map((e, i) => (e > tol(segments[i]) ? i : -1)).filter((i) => i >= 0);
  // Least squares minimizes distances, not angles, so honest lines can miss it
  // while another point fits all. The group is off only when none does.
  if (bad.length) {
    const mm = minimaxPoint(realSegs, N, vph);
    if (mm) {
      const mvp = N.from(mm.vph);
      const merrors = errs(mvp);
      if (merrors.every((e, i) => e <= tol(segments[i]))) {
        return {
          status: 'ok', vph: mm.vph, vp: mvp, errors: merrors, bad: [], outliers: [],
          looErrors: segments.map(() => 0), minimax: true,
        };
      }
    }
  }
  // Leave-one-out: a line whose removal makes the rest agree (least-squares
  // or minimax point, as for the group) is a candidate, ranked by its miss.
  let outliers = [];
  const looErrors = segments.map(() => 0);
  const looVph = segments.map(() => null);
  if (bad.length && distinct >= 4) {
    const cand = [];
    for (let i = 0; i < segments.length; i++) {
      if (!live(segments[i])) continue;
      const rest = realSegs.filter((sg) => sg !== segments[i]);
      let rv = vanishingPointH(rest, N);
      let v = N.from(rv);
      let fits = rest.every((sg) => angleToVP(sg, v) <= tol(sg));
      if (!fits) {
        const mm = minimaxPoint(realSegs.filter((sg) => sg !== segments[i]), N, rv);
        if (mm) {
          const mv = N.from(mm.vph);
          if (rest.every((sg) => angleToVP(sg, mv) <= tol(sg))) {
            rv = mm.vph;
            v = mv;
            fits = true;
          }
        }
      }
      looVph[i] = rv;
      looErrors[i] = angleToVP(segments[i], v);
      if (fits) cand.push(i);
    }
    outliers = cand.sort((p, q) => looErrors[q] - looErrors[p]);
  }
  if (outliers.length) {
    // One bad line drags the fit: re-judge all against the others' point.
    const odd = outliers[0];
    const rvph = looVph[odd];
    const rvp = N.from(rvph);
    const rerrors = errs(rvp);
    const rbad = rerrors.map((e, i) => (e > tol(segments[i]) ? i : -1)).filter((i) => i >= 0);
    // If the odd one out still fits the others' point, the group passes.
    if (!rbad.length) return { status: 'ok', vph: rvph, vp: rvp, errors: rerrors, bad: rbad, outliers: [], looErrors, refit: true };
    return { status: 'bad', vph: rvph, vp: rvp, errors: rerrors, bad: rbad, outliers, looErrors, refit: true };
  }
  // No one line explains the miss. Two bad lines drag the fit; if leaving out
  // one pair lets three or more meet, judge all against that point, naming
  // no odd one out. Pairs grow with the square of the lines.
  if (bad.length && real >= 5 && real <= 10) {
    const live2 = segments.map((sg, i) => (live(sg) ? i : -1)).filter((i) => i >= 0);
    let found = null;
    let count = 0;
    for (let p = 0; p < live2.length && count < 2; p++) {
      for (let q = p + 1; q < live2.length && count < 2; q++) {
        const rest = realSegs.filter((sg) => sg !== segments[live2[p]] && sg !== segments[live2[q]]);
        const v = fitAll(rest, N);
        if (v) {
          count++;
          found = v;
        }
      }
    }
    if (count === 1) {
      const pvp = N.from(found);
      const perrors = errs(pvp);
      const pbad = perrors.map((e, i) => (e > tol(segments[i]) ? i : -1)).filter((i) => i >= 0);
      return { status: 'bad', vph: found, vp: pvp, errors: perrors, bad: pbad, outliers: [], looErrors, refit: true };
    }
  }
  return { status: bad.length ? 'bad' : 'ok', vph, vp, errors, bad, outliers, looErrors };
}

/**
 * Edges parallel in the scene meet beyond both ends of each drawn piece, or at
 * infinity, never inside one. A point more than INSIDE of a line's length (and
 * PLACE_PX) inside both its ends makes an 'ok' plain group bad, why 'between',
 * naming those lines. Not for automatic edges, which angleToVP also serves.
 */
function inside(r, segments) {
  const v = r.vp;
  if (!v || v.infinite || !Number.isFinite(v.x + v.y)) return r;
  const bad = [];
  segments.forEach((sg, i) => {
    if (!live(sg)) return;
    const dx = sg.b.x - sg.a.x;
    const dy = sg.b.y - sg.a.y;
    const len = Math.hypot(dx, dy);
    // Distance along the line from a, in pixels.
    const t = ((v.x - sg.a.x) * dx + (v.y - sg.a.y) * dy) / len;
    const m = Math.max(INSIDE * len, PLACE_PX);
    if (t > m && t < len - m) bad.push(i);
  });
  return bad.length ? { ...r, status: 'bad', why: 'between', bad, outliers: [] } : r;
}

/** Share of a line's length the meeting point must lie inside both ends. */
const INSIDE = 0.05;

/** A point all the (non-zero) segments meet within tolerance, or null. */
function fitAll(segs, N) {
  const lv = vanishingPointH(segs, N);
  const v = N.from(lv);
  if (segs.every((sg) => angleToVP(sg, v) <= tol(sg))) return lv;
  const mm = minimaxPoint(segs, N, lv);
  if (!mm) return null;
  const mv = N.from(mm.vph);
  return segs.every((sg) => angleToVP(sg, mv) <= tol(sg)) ? mm.vph : null;
}

/**
 * Oriented angle (0 to 180 degrees) between a segment a to b and the direction
 * from its midpoint to v, keeping v's sign (-v is behind the camera). 0 for a
 * zero-length one.
 */
function orientedAngle(sg, v, N) {
  if (!live(sg)) return 0;
  const { n, e } = sides(sg, N);
  return (Math.atan2(Math.abs(dot(n, v)), dot(e, v)) * 180) / Math.PI;
}

/** A segment's linear forms: n . v is v's distance across the line, e . v
 *  along it from the midpoint, both scaled by v[2]. */
function sides(sg, N) {
  const a = N.to(sg.a);
  const b = N.to(sg.b);
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const d = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
  const mx = (a[0] + b[0]) / 2;
  const my = (a[1] + b[1]) / 2;
  return { n: [-d[1], d[0], d[1] * mx - d[0] * my], e: [d[0], d[1], -(d[0] * mx + d[1] * my)] };
}

/**
 * Reflections in one flat surface: object to reflection is always -n, so all
 * pairs head towards the oriented vanishing point of -n (or all away). A pair
 * the other way round was swapped or belongs elsewhere, though as a line it
 * meets the point. r is an 'ok' result of analyzeLines.
 */
function orient(r, segments, N) {
  // Only directed pairs take part; the others count as lines, as in r.
  const idx = segments.map((sg, i) => (directed(sg) ? i : -1)).filter((i) => i >= 0);
  // Each pair's error at v: oriented if directed, else as a line.
  const angles = (v) => {
    const p = N.from(v);
    return segments.map((sg) => (directed(sg) ? orientedAngle(sg, v, N) : live(sg) ? angleToVP(sg, p) : 0));
  };
  const fwd = (v) => idx.filter((i) => beyond(segments[i], v, N));
  let v = r.vph;
  if (fwd(v.map((c) => -c)).length > fwd(v).length) v = v.map((c) => -c);
  const ahead = new Set(fwd(v));
  const behind = new Set(fwd(v.map((c) => -c)));
  // A pair the point lies between fits neither way round (see beyond).
  const reversed = idx.filter((i) => !ahead.has(i) && behind.has(i));
  const between = idx.filter((i) => !ahead.has(i) && !behind.has(i));
  // How many pairs had a say, for the wording (see wrongSide in app.js).
  const directedN = idx.length;
  if (!reversed.length && !between.length) return { ...r, vph: v, directed: directedN };
  // Another point may fit every pair heading one way. Short pairs join the
  // search as lines; zero-length ones stay out.
  const use = segments.map((sg, i) => (live(sg) ? i : -1)).filter((i) => i >= 0);
  const mm = minimaxPoint(use.map((i) => segments[i]), N, v, use.map((i) => directed(segments[i])));
  if (mm) {
    const errors = angles(mm.vph);
    if (errors.every((e, i) => e <= tol(segments[i])) && idx.every((i) => beyond(segments[i], mm.vph, N))) {
      return { status: 'ok', vph: mm.vph, vp: N.from(mm.vph), errors, bad: [], outliers: [], looErrors: segments.map(() => 0), minimax: true, directed: directedN };
    }
  }
  const errors = angles(v);
  const bad = errors.map((e, i) => (e > tol(segments[i]) || between.includes(i) ? i : -1)).filter((i) => i >= 0);
  // A single reversed pair among four or more is the odd one out (with three,
  // two against one is not a test).
  const outliers = idx.length >= 4 && reversed.length === 1 && !between.length ? reversed : [];
  return { status: 'bad', vph: v, vp: N.from(v), errors, bad, outliers, reversed, between, looErrors: segments.map(() => 0), directed: directedN };
}

/**
 * Pairs missing as lines skip orient, but one may also be reversed, a clue to
 * why. That counts only if the fitting pairs clearly head one way, and for a
 * missing pair within 45 degrees of the point. The verdict stays as the lines
 * gave it; names go in missReversed and missBetween, apart from orient's
 * reversed and between (whose wording says the pairs meet as lines).
 */
function missHeadings(r, segments, N) {
  if (!r.vph) return r;
  const idx = segments.map((sg, i) => (directed(sg) ? i : -1)).filter((i) => i >= 0);
  const fit = idx.filter((i) => r.errors[i] <= tol(segments[i]));
  // Fitting pairs need not agree (a reversed one fits as a line): a margin of
  // two decides the direction; a closer split decides nothing.
  const neg = r.vph.map((c) => -c);
  const agree = (u) => fit.filter((i) => beyond(segments[i], u, N));
  const v = [r.vph, neg].find((u) => agree(u).length >= 2 && 2 * agree(u).length - fit.length >= 2);
  if (!v) return r;
  const ahead = agree(v);
  // Fitting pairs that disagree are named along with the near misses.
  const near = idx.filter((i) => !ahead.includes(i) && r.errors[i] < 45 && !beyond(segments[i], v, N));
  const back = v.map((c) => -c);
  const missReversed = near.filter((i) => beyond(segments[i], back, N));
  const missBetween = near.filter((i) => !missReversed.includes(i));
  // A note naming most of the pairs would say the "rest" were the odd ones.
  if (!near.length || near.length >= ahead.length) return r;
  return { ...r, ...(missReversed.length && { missReversed }), ...(missBetween.length && { missBetween }) };
}

// A NaN tolerance would pass every line (e > NaN is false).
const tol = (sg) => (sg.deg == null || Number.isNaN(sg.deg) ? LINE_DEG : sg.deg);

/**
 * Does v lie ahead of both ends of a directed pair, from object to reflection?
 * The meeting point never falls between them: a straddling pair fits as a
 * line but no flat surface made it. Each end may be PLACE_PX off. At infinity
 * only the direction counts.
 */
function beyond(sg, v, N) {
  const reach = (Math.hypot(sg.b.x - sg.a.x, sg.b.y - sg.a.y) / 2 - PLACE_PX) / N.s;
  return dot(sides(sg, N).e, v) >= Math.abs(v[2]) * reach;
}

/** How far a marked point can be off, in image pixels (tap slip, edge snap). */
const PLACE_PX = 3;

/**
 * Does a reflection pair show which way it runs? A pair no longer than
 * 2 * PLACE_PX may flip from a slip (an object at the waterline), so it is
 * checked only as a line: never reversed, no say in the heading.
 */
const directed = (sg) => Math.hypot(sg.b.x - sg.a.x, sg.b.y - sg.a.y) > 2 * PLACE_PX;

/**
 * The minimax point every segment meets within tolerance, or null.
 *
 * Uses homogeneous directions, so infinity is ordinary. v is within angle a of
 * a segment (midpoint m, direction d, normal nu) when
 * |n . v| <= tan(a) * s * (e . v), n = (nu, -nu.m), e = (d, -d.m), s = +-1 the
 * side. With sides fixed this is linear; v = v0 + x b1 + y b2 gives half-planes
 * clipped from a large square, and bisection on the tolerance scale finds the
 * point. Sides come from the least-squares, leave-one-out and pair points.
 */
function minimaxPoint(segments, N, vph, oriented = false) {
  const lines = segments.map((sg) => ({ ...sides(sg, N), deg: tol(sg), l: lineThrough(N.to(sg.a), N.to(sg.b)) }));
  const k = lines.length;
  // oriented: true for all segments, or one flag per segment.
  const ori = segments.map((_, i) => (Array.isArray(oriented) ? !!oriented[i] : oriented));
  const anyOri = ori.some(Boolean);
  const starts = [vph];
  for (let i = 0; i < k; i++) starts.push(smallestNull(lines.filter((_, j) => j !== i).map((ln) => ln.l)));
  for (let i = 0; i < k; i++) for (let j = i + 1; j < k; j++) starts.push(cross(lines[i].l, lines[j].l));
  const seen = new Set();
  let best = null;
  for (const st of starts) {
    const sl = Math.hypot(st[0], st[1], st[2]);
    if (!(sl > 1e-12)) continue;
    let v0 = [st[0] / sl, st[1] / sl, st[2] / sl];
    let side = lines.map((ln) => (dot(ln.e, v0) < 0 ? -1 : 1));
    // An oriented segment heads towards the point, so its side is +1 and the
    // start only picks the hemisphere (by vote). Others keep the start's side.
    if (anyOri ? side.reduce((x, c, i) => x + (ori[i] ? c : 0), 0) < 0 : side[0] < 0) {
      v0 = v0.map((c) => -c);
      side = side.map((c) => -c);
    }
    if (anyOri) side = side.map((c, i) => (ori[i] ? 1 : c));
    const key = anyOri ? `${v0.map((c) => c.toFixed(3)).join()}|${side.join('')}` : side.join('');
    if (seen.has(key)) continue;
    seen.add(key);
    const ax = Math.abs(v0[0]) < 0.6 ? [1, 0, 0] : [0, 1, 0];
    let b1 = cross(v0, ax);
    const bl = Math.hypot(b1[0], b1[1], b1[2]);
    b1 = [b1[0] / bl, b1[1] / bl, b1[2] / bl];
    const b2 = cross(v0, b1);
    const region = (scale) => {
      const R = 1e6;
      let poly = [[-R, -R], [R, -R], [R, R], [-R, R]];
      for (let i = 0; i < k && poly.length; i++) {
        const ln = lines[i];
        const t = Math.tan((Math.min(89.9, scale * ln.deg) * Math.PI) / 180) * side[i];
        for (const sgn of [-1, 1]) {
          const c = [0, 1, 2].map((q) => t * ln.e[q] + sgn * ln.n[q]);
          poly = clip(poly, dot(c, v0), dot(c, b1), dot(c, b2));
          if (!poly.length) break;
        }
        // Oriented pairs also need e . v >= |v[2]| * reach (see beyond).
        if (ori[i]) {
          const reach = (Math.hypot(segments[i].b.x - segments[i].a.x, segments[i].b.y - segments[i].a.y) / 2 - PLACE_PX) / N.s;
          for (const sgn of [-1, 1]) {
            const c = [ln.e[0], ln.e[1], ln.e[2] + sgn * reach];
            if (poly.length) poly = clip(poly, dot(c, v0), dot(c, b1), dot(c, b2));
          }
        }
      }
      return poly.length ? poly : null;
    };
    let poly = region(1);
    if (!poly) continue;
    let lo = 0;
    let hi = 1;
    for (let it = 0; it < 16; it++) {
      const mid = (lo + hi) / 2;
      const p = region(mid);
      if (p) {
        hi = mid;
        poly = p;
      } else lo = mid;
    }
    if (best && best.scale <= hi) continue;
    let x = 0;
    let y = 0;
    for (const p of poly) {
      x += p[0];
      y += p[1];
    }
    x /= poly.length;
    y /= poly.length;
    best = { scale: hi, vph: [0, 1, 2].map((q) => v0[q] + x * b1[q] + y * b2[q]) };
  }
  return best;
}

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Clip a convex polygon to c0 + c1 x + c2 y >= 0 (Sutherland-Hodgman). */
function clip(poly, c0, c1, c2) {
  const out = [];
  const f = (p) => c0 + c1 * p[0] + c2 * p[1];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    const fp = f(p);
    const fq = f(q);
    if (fp >= 0) out.push(p);
    if ((fp >= 0) !== (fq >= 0)) {
      const t = fp / (fp - fq);
      out.push([p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])]);
    }
  }
  return out;
}

/**
 * Do the (non-zero) segments fail to fix a vanishing point? Near-coincident
 * lines fit every point on the circle spanned by the two best least-squares
 * directions; if the fitting arc covers a quarter turn or more, they do not
 * say where they meet (and the least-squares point may call good lines bad).
 */
function together(segments, N0) {
  // Sample the circle in a frame centred on the lines (photo scale kept):
  // centred on the photo, the same marks moved elsewhere would get another
  // answer.
  let mx = 0;
  let my = 0;
  for (const sg of segments) { mx += (sg.a.x + sg.b.x) / 2; my += (sg.a.y + sg.b.y) / 2; }
  mx /= segments.length;
  my /= segments.length;
  const N = shifted(N0, mx, my);
  const m = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const sg of segments) {
    const r = lineThrough(N.to(sg.a), N.to(sg.b));
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) m[i][j] += r[i] * r[j];
  }
  const { values, vectors } = eigSym3(m);
  const order = [0, 1, 2].sort((p, q) => values[p] - values[q]);
  const e1 = vectors[order[0]];
  const e2 = vectors[order[1]];
  let fit = 0;
  for (let d = 0; d < 180; d++) {
    const t = (d * Math.PI) / 180;
    const p = N.from([0, 1, 2].map((i) => Math.cos(t) * e1[i] + Math.sin(t) * e2[i]));
    if (segments.every((sg) => angleToVP(sg, p) <= tol(sg))) fit++;
  }
  return fit >= 90;
}

/**
 * Check that the vanishing points of groups lying in one plane (usually the
 * ground) fall on one line, the horizon.
 * @param {number[][]} vphs normalized homogeneous vanishing points
 * @param {number} [tolDeg] allowed angular miss, as seen from the image centre
 * @param {{outliers?: boolean}} [opt] outliers: false skips the odd-one-out
 *   search (nested in the leave-one-out fits it grows factorially)
 * @returns {{status:'need-more'|'ok'|'bad', line:number[]|null, errors:number[], outliers?: number[], skipped?: number[]}}
 */
export function analyzeHorizon(vphs, w, h, tolDeg = 1.5, opt = {}) {
  // A vanishing point with a non-finite or all-zero coordinate fixes nothing:
  // it would turn the fitted line and every miss into NaN, and NaN > tol is
  // false, so the test would pass. Such points do not count; the result keeps
  // indices into vphs (their errors are 0, their indices in `skipped`).
  const good = (v) => !!v && v.length >= 3 && Number.isFinite(v[0]) && Number.isFinite(v[1]) && Number.isFinite(v[2]) &&
    (v[0] !== 0 || v[1] !== 0 || v[2] !== 0);
  if (!vphs.every(good)) {
    const keep = [], skipped = [];
    vphs.forEach((v, i) => (good(v) ? keep : skipped).push(i));
    const r = analyzeHorizon(keep.map((i) => vphs[i]), w, h, tolDeg, opt);
    const errors = vphs.map(() => 0);
    keep.forEach((i, j) => { if (Number.isFinite(r.errors[j])) errors[i] = r.errors[j]; });
    return { ...r, errors, outliers: (r.outliers || []).map((j) => keep[j]), skipped };
  }
  if (vphs.length < 2) return { status: 'need-more', line: null, errors: [] };
  const unit = vphs.map((v) => {
    const n = Math.hypot(v[0], v[1], v[2]) || 1;
    return [v[0] / n, v[1] / n, v[2] / n];
  });
  let line;
  if (unit.length === 2) line = cross(unit[0], unit[1]);
  else line = smallestNull(unit);
  const ln = Math.hypot(line[0], line[1]) || 1;
  line = [line[0] / ln, line[1] / ln, line[2] / ln];
  // Angle from each vanishing point to the horizon at unit focal length, as
  // camera directions ((x, y, 1) or (dx, dy, 0)); the horizon is a plane with
  // normal n, so the angle is asin(|n . v| / |n||v|).
  const nn = Math.hypot(line[0], line[1], line[2]) || 1;
  const errors = unit.map((v) => {
    const dot = Math.abs(line[0] * v[0] + line[1] * v[1] + line[2] * v[2]);
    return (Math.asin(Math.min(1, dot / nn)) * 180) / Math.PI;
  });
  // Two points closer than twice the tolerance fix no horizon (any line
  // through their midpoint fits both, e.g. two kerbs of one street), so a
  // third is not tested against them. The test needs three pairwise apart;
  // drawing a line needs two.
  const apart = (p, q) => (Math.acos(Math.min(1, Math.abs(dot(unit[p], unit[q])))) * 180) / Math.PI > 2 * tolDeg;
  let two = false;
  let three = false;
  for (let i = 0; i < unit.length && !three; i++) {
    for (let j = i + 1; j < unit.length && !three; j++) {
      if (!apart(i, j)) continue;
      two = true;
      for (let k = j + 1; k < unit.length && !three; k++) three = apart(i, k) && apart(j, k);
    }
  }
  if (!two) return { status: 'need-more', line: null, errors: unit.map(() => 0), outliers: [], close: true };
  const status = !three ? 'need-more' : errors.some((e) => e > tolDeg) ? 'bad' : 'ok';
  const close = unit.length >= 3 && !three;
  // With four or more groups, one whose removal leaves the rest on one horizon
  // is a candidate odd one out, ranked by its miss.
  let outliers = [];
  if (status === 'bad' && unit.length >= 4 && opt.outliers !== false) {
    const cand = [];
    for (let i = 0; i < unit.length; i++) {
      const rest = vphs.filter((_, j) => j !== i);
      const r = analyzeHorizon(rest, w, h, tolDeg, { outliers: false });
      if (r.status === 'ok') {
        const [a, b, c] = r.line;
        const v = unit[i];
        const miss = Math.asin(Math.min(1, Math.abs(a * v[0] + b * v[1] + c * v[2]) / (Math.hypot(a, b, c) || 1)));
        cand.push({ i, miss });
      }
    }
    outliers = cand.sort((p, q) => q.miss - p.miss).map((x) => x.i);
  }
  return close ? { status, line, errors, outliers, close } : { status, line, errors, outliers };
}

/** Horizon line in image coordinates as two far-apart points, or null. */
export function horizonSegment(line, w, h) {
  if (!line) return null;
  const N = normalizer(w, h);
  const [a, b, c] = line;
  // Point on the line closest to the origin, then go both ways along it.
  const n2 = a * a + b * b;
  if (n2 < 1e-12) return null;
  const px = (-a * c) / n2;
  const py = (-b * c) / n2;
  const dx = -b / Math.sqrt(n2);
  const dy = a / Math.sqrt(n2);
  const far = 1e4;
  const p = { x: (px - dx * far) * N.s + N.cx, y: (py - dy * far) * N.s + N.cy };
  const q = { x: (px + dx * far) * N.s + N.cx, y: (py + dy * far) * N.s + N.cy };
  return [p, q];
}
