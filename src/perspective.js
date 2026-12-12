// Geometry for perspective consistency checks.
//
// Lines that are parallel in the world meet at one vanishing point in the
// image (or stay parallel if the vanishing point is at infinity). Vanishing
// points of all directions that lie in one plane, such as the ground, fall on
// one line: for the ground, that line is the horizon. An object pasted in from
// another photo usually brings its own perspective, and generated images often
// get these rules only roughly right (Farid 2022; Sarkar et al. 2024).
//
// All fitting happens in normalized coordinates (centred, scaled so the image
// spans about -1..1), which keeps the least-squares problems well conditioned.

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
    // Homogeneous normalized point back to the image. Returns
    // {x, y} for a finite point or {dx, dy, infinite: true} for a direction.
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
 * @param {{oriented?: boolean}} [opt] oriented: each segment runs from an
 *   object point (a) to its reflection (b), and all must head to the same
 *   side of the meeting point (see orient below)
 * @returns {{status:'need-more'|'ok'|'bad', vp, vph, errors:number[], bad:number[], outliers:number[], reversed?:number[], why?:'same-line', more?:number}}
 *   why 'same-line': enough segments, but some lie along one line, so fewer
 *   than three distinct lines remain; more says how many are still missing
 */
export function analyzeGroup(segments, w, h, opt = {}) {
  const r = analyzeLines(segments, w, h);
  if (!opt.oriented || (r.status !== 'ok' && r.status !== 'bad')) return r;
  return r.status === 'ok' ? orient(r, segments, normalizer(w, h)) : missHeadings(r, segments, normalizer(w, h));
}

const live = (sg) => Math.hypot(sg.b.x - sg.a.x, sg.b.y - sg.a.y) > 1e-9;

function analyzeLines(segments, w, h) {
  const N = normalizer(w, h);
  // A line whose two ends coincide has no direction: it fits any point, so
  // it must not count towards the lines a test needs.
  const realSegs = segments.filter((sg) => Math.hypot(sg.b.x - sg.a.x, sg.b.y - sg.a.y) > 1e-9);
  const real = realSegs.length;
  // Pieces of one edge, or edges a few pixels apart, fit points far apart
  // along their common line equally well: they cannot say where they meet,
  // and a point picked among those would mislead the horizon test.
  if (real >= 2 && together(realSegs, N)) {
    return { status: 'need-more', together: true, vph: null, vp: null, errors: segments.map(() => 0), bad: [], outliers: [] };
  }
  // Two pieces of one edge plus another line are only two lines, and any two
  // lines meet, so their agreement proves nothing. Count each edge once.
  // Judged at a drawn line's tolerance: at a wider one, as reflection pairs
  // carry, two distinct pairs heading to a nearby point would pass as one.
  // Distinct edges, counted up to four: the odd-one-out search below needs
  // four, or leaving one out can leave two edges, which always meet.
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
    const vph = real === 2 ? vanishingPointH(segments, N) : null;
    return {
      status: 'need-more',
      vph,
      vp: vph ? N.from(vph) : null,
      errors: segments.map(() => 0),
      bad: [],
      outliers: [],
    };
  }
  const vph = vanishingPointH(segments, N);
  const vp = N.from(vph);
  const errors = segments.map((sg) => angleToVP(sg, vp));
  const bad = errors.map((e, i) => (e > tol(segments[i]) ? i : -1)).filter((i) => i >= 0);
  // The least-squares point minimizes squared distances, not angles, so it
  // can sit where a few honest lines miss by more than their tolerance while
  // another point fits them all. The group is only off when no point does.
  if (bad.length) {
    const mm = minimaxPoint(realSegs, N, vph);
    if (mm) {
      const mvp = N.from(mm.vph);
      const merrors = segments.map((sg) => angleToVP(sg, mvp));
      if (merrors.every((e, i) => e <= tol(segments[i]))) {
        return {
          status: 'ok', vph: mm.vph, vp: mvp, errors: merrors, bad: [], outliers: [],
          looErrors: segments.map(() => 0), minimax: true,
        };
      }
    }
  }
  // Leave-one-out: fit without each line, then see how far that line misses.
  // A line whose removal makes the rest agree is a candidate odd one out;
  // candidates are ranked by how badly they miss the others' vanishing point.
  // The others agree when some point fits them all: their least-squares
  // point, or else their minimax point (the same rule as for the group).
  let outliers = [];
  const looErrors = segments.map(() => 0);
  const looVph = segments.map(() => null);
  if (bad.length && distinct >= 4) {
    const cand = [];
    for (let i = 0; i < segments.length; i++) {
      const rest = segments.filter((_, j) => j !== i);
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
    // One bad line drags a least-squares fit and can make good lines look
    // wrong. Re-judge every line against the point the others agree on.
    const odd = outliers[0];
    const rvph = looVph[odd];
    const rvp = N.from(rvph);
    const rerrors = segments.map((sg) => angleToVP(sg, rvp));
    const rbad = rerrors.map((e, i) => (e > tol(segments[i]) ? i : -1)).filter((i) => i >= 0);
    // The odd one out can still fit the point the others meet at; then no
    // line is off and the group passes.
    if (!rbad.length) return { status: 'ok', vph: rvph, vp: rvp, errors: rerrors, bad: rbad, outliers: [], looErrors, refit: true };
    return { status: 'bad', vph: rvph, vp: rvp, errors: rerrors, bad: rbad, outliers, looErrors, refit: true };
  }
  // No one line explains the miss. Two bad lines drag the least-squares
  // point, and lines that do meet then look off while others like them do
  // not. If leaving out exactly one pair lets the rest (three or more) meet,
  // judge every line against that point instead. Nobody is named as the odd
  // one out. Bounded: the pairs grow with the square of the lines.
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
      const perrors = segments.map((sg) => angleToVP(sg, pvp));
      const pbad = perrors.map((e, i) => (e > tol(segments[i]) ? i : -1)).filter((i) => i >= 0);
      return { status: 'bad', vph: found, vp: pvp, errors: perrors, bad: pbad, outliers: [], looErrors, refit: true };
    }
  }
  return { status: bad.length ? 'bad' : 'ok', vph, vp, errors, bad, outliers, looErrors };
}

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
 * Oriented angle in degrees, 0 to 180, between a segment run from a to b
 * and the direction from its midpoint to the homogeneous point v, with the
 * sign of v kept: v and -v are the same image point, but -v lies on the
 * other side (behind the camera, as a direction). 0 for a zero-length one.
 */
function orientedAngle(sg, v, N) {
  if (!live(sg)) return 0;
  const { n, e } = sides(sg, N);
  return (Math.atan2(Math.abs(dot(n, v)), dot(e, v)) * 180) / Math.PI;
}

/** The two linear forms of a segment used by the minimax search: n . v is
 *  the image distance of v across the line, e . v along it from the
 *  midpoint, both scaled by v's third coordinate. */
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
 * Reflections in one flat surface. The reflection of a point lies on the
 * surface's normal through it, behind the surface: from object P to its
 * reflection P' is the direction -n into the surface, the same for every
 * pair, and both points lie in front of the camera. So in the image every
 * object-to-reflection line heads towards the same oriented vanishing point
 * of -n: all towards it, or (when -n points back towards the camera) all
 * away from it. A pair heading the other way round was marked with object
 * and reflection swapped, or does not belong to this surface, though as a
 * line it meets the point. r is an 'ok' result of analyzeLines.
 */
function orient(r, segments, N) {
  // Only pairs long enough to show their direction take part (see directed);
  // the others count as lines through the point, as they did in r.
  const idx = segments.map((sg, i) => (directed(sg) ? i : -1)).filter((i) => i >= 0);
  // The error of each pair at v: oriented for a directed pair, as a line
  // for one too short to have a direction.
  const angles = (v) => {
    const p = N.from(v);
    return segments.map((sg) => (directed(sg) ? orientedAngle(sg, v, N) : angleToVP(sg, p)));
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
  // Another point may fit every pair with all heading the same way. The
  // short pairs take part in the search as lines, so a point they all fit
  // is not missed; zero-length ones say nothing and stay out.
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
  // The others all fit the point and head one way, so a single reversed
  // pair among four or more is the odd one out (with three, two against one
  // is not a test, as for lines).
  const outliers = idx.length >= 4 && reversed.length === 1 && !between.length ? reversed : [];
  return { status: 'bad', vph: v, vp: N.from(v), errors, bad, outliers, reversed, between, looErrors: segments.map(() => 0), directed: directedN };
}

/**
 * Pairs that already miss as lines skip orient, but one of them may also be
 * marked the wrong way round, which is a useful clue to why it misses. That
 * only means something if the pairs that do fit r's point clearly head one
 * way, so their direction is the one the others are measured against. A missing
 * pair counts only while its line still points within 45 degrees of the
 * point; further off, towards and away are a guess. The verdict (status,
 * bad, outliers) is left as the lines gave it; the names go in missReversed
 * and missBetween, kept apart from orient's reversed and between, whose
 * wording says the pairs do meet as lines.
 */
function missHeadings(r, segments, N) {
  if (!r.vph) return r;
  const idx = segments.map((sg, i) => (directed(sg) ? i : -1)).filter((i) => i >= 0);
  const fit = idx.filter((i) => r.errors[i] <= tol(segments[i]));
  // A reversed pair can still fit the point as a line, so the fitting pairs
  // need not all agree. Two more heading one way than not is enough to say
  // which way is right; a closer split leaves nothing to measure against.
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

const tol = (sg) => (sg.deg == null ? LINE_DEG : sg.deg);

/**
 * Does the homogeneous point v lie ahead of both ends of a directed pair,
 * as seen along it from object to reflection? Both points lie in front of
 * the camera, so the meeting point never falls between them in the image:
 * a pair that straddles it fits it as a line, yet no flat surface made it.
 * Each end may be PLACE_PX off, so v may lie that far inside the pair. At
 * infinity this is just the pair's direction; the half length (from the
 * midpoint, as e measures) only counts for a finite point.
 */
function beyond(sg, v, N) {
  const reach = (Math.hypot(sg.b.x - sg.a.x, sg.b.y - sg.a.y) / 2 - PLACE_PX) / N.s;
  return dot(sides(sg, N).e, v) >= Math.abs(v[2]) * reach;
}

/** How far a marked point can sit from the spot it was meant for, in image
 *  pixels: a tap or click a pixel or two off, or a snap to a nearby edge. */
const PLACE_PX = 3;

/**
 * Does a reflection pair show which way it runs? Its two points can each be
 * up to PLACE_PX off, so along the pair the error can reach 2 * PLACE_PX: a
 * pair no longer than that may come out the other way round from a slip of
 * the finger (an object right at the waterline, its reflection a pixel or
 * two below). Such a pair still says on which line the meeting point lies,
 * so it is checked as a line, but it is not counted as reversed and has no
 * say in which way the pairs head. Longer pairs keep the direction check:
 * reversing one takes a misplacement longer than the pair itself.
 */
const directed = (sg) => Math.hypot(sg.b.x - sg.a.x, sg.b.y - sg.a.y) > 2 * PLACE_PX;

/**
 * A point every segment meets within its tolerance, chosen to minimize the
 * largest error relative to tolerance (minimax), or null if none exists.
 *
 * Works on directions from the camera (normalized homogeneous points), so
 * points at infinity are ordinary. For a segment with midpoint m, unit
 * direction d and normal nu, a point v is within angle a when
 * |n . v| <= tan(a) * s * (e . v), with n = (nu, -nu.m), e = (d, -d.m) and
 * s = +-1 saying on which side of the midpoint the point lies. With the
 * sides fixed, every constraint is linear in v; v = v0 + x b1 + y b2 turns
 * them into half-planes in (x, y), whose intersection is clipped out of a
 * large square. Bisection on the scale of all tolerances gives the minimax
 * point. The sides are taken from a few starting points: the least-squares
 * point, each leave-one-out point and each pair's intersection.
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
    // Oriented: every such segment heads towards the point (see orient), so
    // its side is +1, and the start only picks the hemisphere searched (by a
    // vote of the oriented ones). An unoriented segment keeps the side the
    // start gives it, as a plain line.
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
        // An oriented pair must also have the point beyond both its ends
        // (see beyond): e . v >= |v[2]| * reach, as two half-planes.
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
 * Do the segments (all of non-zero length) fail to fix a vanishing point?
 * Lines that nearly coincide in the image fit every point along their common
 * line: the two best-fitting points of the least-squares problem span that
 * circle of directions from the camera. If the points on it that every
 * segment meets within its tolerance cover a quarter turn or more, the lines
 * do not say where they meet. (The least-squares point itself can then lie
 * off that arc, by several degrees, and call good lines bad.)
 */
function together(segments, N) {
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
 *   search (the leave-one-out fits below only need status and line; running
 *   the search inside them too made the cost grow factorially with the
 *   number of groups, and froze the page at about 15)
 * @returns {{status:'need-more'|'ok'|'bad', line:number[]|null, errors:number[], outliers?: number[]}}
 */
export function analyzeHorizon(vphs, w, h, tolDeg = 1.5, opt = {}) {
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
  // Angle between each vanishing point and the horizon, seen from the image
  // centre (the origin of normalized coordinates) at unit focal length.
  // Both are treated as directions from the camera: (x, y, 1) for a point and
  // (dx, dy, 0) for a point at infinity. The horizon is a plane through the
  // camera with normal (a, b, c); the angle to it is asin(|n . v| / |n||v|).
  const nn = Math.hypot(line[0], line[1], line[2]) || 1;
  const errors = unit.map((v) => {
    const dot = Math.abs(line[0] * v[0] + line[1] * v[1] + line[2] * v[2]);
    return (Math.asin(Math.min(1, dot / nn)) * 180) / Math.PI;
  });
  // Two vanishing points closer than twice the tolerance fix no horizon:
  // every line through the point midway between them passes within the
  // tolerance of both, so the tilt of the line through them is noise (two
  // kerbs of one street marked as two groups), and a third point is not
  // tested against them. The test needs three directions pairwise farther
  // apart; drawing a line needs two.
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
  // With four or more groups, a group whose removal leaves the rest on one
  // horizon is a candidate odd one out (three points can still disagree, so
  // the test means something). Ranked by how far each misses the others' line.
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
