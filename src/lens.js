// Lens distortion from long straight edges.
//
// Wide-angle lenses bend straight lines: barrel distortion bows them
// outwards, pincushion inwards. Bent lines move vanishing points and the
// horizon, so the perspective check would judge a lens, not a scene.
//
// Method: detected segments that continue one another are linked into long
// edge chains, and points along each chain are located on the real edge to a
// fraction of a pixel. A one-parameter division model (Fitzgibbon 2001),
//   p_u = c + (p_d - c) / (1 + k1 r_d^2),
// with c the image centre and r_d measured in half-diagonals, is fitted by
// searching for the k1 that makes the chains straightest. Barrel distortion
// gives k1 < 0, pincushion k1 > 0. Each chain's misfit is capped, so edges
// that are curved in the world (arches, cables, car bodies) cannot pull the
// estimate far; a bootstrap over chains gives its uncertainty.
//
// Pure functions, no DOM.

import { blurSteps } from './segments.js';

const DEG = Math.PI / 180;

function frame(w, h) {
  return { cx: w / 2, cy: h / 2, R: Math.hypot(w, h) / 2 || 1 };
}

/** Distorted (image) point to undistorted point, division model. */
export function undistort(p, k1, w, h) {
  const { cx, cy, R } = frame(w, h);
  const x = (p.x - cx) / R, y = (p.y - cy) / R;
  const f = 1 + k1 * (x * x + y * y);
  if (f <= 1e-6) return { x: Infinity, y: Infinity };
  return { x: cx + (x / f) * R, y: cy + (y / f) * R };
}

/** Undistorted point back to the image (inverse of undistort). Points that
 *  have no image (beyond the lens's field) come back as null. */
export function distort(p, k1, w, h) {
  const { cx, cy, R } = frame(w, h);
  const x = (p.x - cx) / R, y = (p.y - cy) / R;
  const ru = Math.hypot(x, y);
  if (ru < 1e-12 || Math.abs(k1) < 1e-12) return { x: p.x, y: p.y };
  // k1 ru rd^2 - rd + ru = 0, the root that tends to rd = ru as k1 -> 0.
  const disc = 1 - 4 * k1 * ru * ru;
  if (disc < 0) return null;
  const rd = (2 * ru) / (1 + Math.sqrt(disc));
  return { x: cx + (x / ru) * rd * R, y: cy + (y / ru) * rd * R };
}

/** How far a straight edge running across the frame near its top bows, as a
 *  fraction of the image height, for a given k1. Positive is barrel. */
export function bowFraction(k1, w, h) {
  const top = undistort({ x: w / 2, y: 0.1 * h }, k1, w, h);
  // Points on the undistorted horizontal line through `top`, mapped back.
  let best = null;
  for (let i = 0; i <= 400; i++) {
    const x = top.x + (i / 400) * w * 1.5;
    const d = distort({ x, y: top.y }, k1, w, h);
    if (!d || d.x > w) break;
    best = d;
  }
  if (!best) return 0;
  // The edge meets the side of the frame at `best`; the chord from there to
  // its mirror image is horizontal, the edge's middle is at 0.1 h.
  return (best.y - 0.1 * h) / h;
}

// ---------- chains ----------

const dirOf = (s) => {
  const dx = s.b.x - s.a.x, dy = s.b.y - s.a.y, n = Math.hypot(dx, dy) || 1;
  return { x: dx / n, y: dy / n };
};

/**
 * Link segments that continue one another (end to end, nearly the same
 * direction, small sideways step) into chains. Only mutual best matches are
 * linked, so a chain never forks.
 * @returns {Array<Array<{a,b,length}>>} chains, segments in order, each
 *   segment oriented along the chain
 */
export function linkChains(segs, w, h, opt = {}) {
  const steps = linkChainSteps(segs, w, h, opt);
  for (;;) { const r = steps.next(); if (r.done) return r.value; }
}

// Segment ends per step of linkChainSteps when matching ends: a few hundred
// microseconds on a laptop.
const END_STEP = 256;

/** linkChains as a generator of short steps (matching the ends is the slow
 *  part); same result. */
export function* linkChainSteps(segs, w, h, opt = {}) {
  const diag = Math.hypot(w, h);
  const maxGap = opt.maxGap ?? diag * 0.03;
  const maxTurn = (opt.maxTurnDeg ?? 10) * DEG;
  const cosTurn = Math.cos(maxTurn);
  const n = segs.length;
  // Endpoint e = 2i (a) or 2i+1 (b); outward direction points away from the
  // segment at that end.
  const ends = [];
  for (let i = 0; i < n; i++) {
    const s = segs[i], d = dirOf(s);
    ends.push({ i, p: s.a, o: { x: -d.x, y: -d.y } }, { i, p: s.b, o: d });
  }
  const cell = Math.max(1, maxGap);
  const grid = new Map();
  const key = (x, y) => `${Math.floor(x / cell)},${Math.floor(y / cell)}`;
  ends.forEach((e, k) => {
    const kk = key(e.p.x, e.p.y);
    if (!grid.has(kk)) grid.set(kk, []);
    grid.get(kk).push(k);
  });
  const best = new Array(ends.length).fill(-1);
  const bestScore = new Array(ends.length).fill(Infinity);
  for (let k = 0; k < ends.length; k++) {
    if (k % END_STEP === END_STEP - 1) yield;
    const e = ends[k];
    const gx = Math.floor(e.p.x / cell), gy = Math.floor(e.p.y / cell);
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      for (const m of grid.get(`${gx + dx},${gy + dy}`) || []) {
        const f = ends[m];
        if (f.i === e.i) continue;
        // Opposite outward directions: the two segments face each other.
        const c = -(e.o.x * f.o.x + e.o.y * f.o.y);
        if (c < cosTurn) continue;
        const gxv = f.p.x - e.p.x, gyv = f.p.y - e.p.y;
        const gap = Math.hypot(gxv, gyv);
        if (gap > maxGap) continue;
        const along = gxv * e.o.x + gyv * e.o.y;
        if (along < -Math.max(3, 0.004 * diag)) continue; // overlapping, not continuing
        const side = Math.abs(gxv * -e.o.y + gyv * e.o.x);
        if (side > 1.5 + 0.12 * Math.abs(along)) continue;
        const score = gap + side * 4 + Math.acos(Math.min(1, c)) * diag * 0.05;
        if (score < bestScore[k]) { bestScore[k] = score; best[k] = m; }
      }
    }
  }
  const link = new Array(ends.length).fill(-1);
  for (let k = 0; k < ends.length; k++) if (best[k] >= 0 && best[best[k]] === k) link[k] = best[k];

  const seen = new Uint8Array(n);
  const chains = [];
  const walk = (startEnd) => {
    // Enter a segment at startEnd, leave by its other end.
    const out = [];
    let k = startEnd;
    while (k >= 0) {
      const i = ends[k].i;
      if (seen[i]) break;
      seen[i] = 1;
      const s = segs[i];
      out.push(k % 2 === 0 ? s : { ...s, a: s.b, b: s.a });
      const exit = k % 2 === 0 ? k + 1 : k - 1;
      k = link[exit];
    }
    return out;
  };
  // Start from chain ends (segments with an unlinked end) first.
  for (let i = 0; i < n; i++) {
    if (seen[i]) continue;
    if (link[2 * i] < 0) chains.push(walk(2 * i));
    else if (link[2 * i + 1] < 0) chains.push(walk(2 * i + 1));
  }
  for (let i = 0; i < n; i++) if (!seen[i]) chains.push(walk(2 * i)); // loops
  return chains;
}

// ---------- edge points ----------

function sampler(img, w, h) {
  return (x, y) => {
    if (x < 0 || y < 0 || x > w - 1.001 || y > h - 1.001) return NaN;
    const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0, i = y0 * w + x0;
    return (img[i] * (1 - fx) + img[i + 1] * fx) * (1 - fy) + (img[i + w] * (1 - fx) + img[i + w + 1] * fx) * fy;
  };
}

/**
 * Points on the real edge along a segment, to sub-pixel accuracy: at steps
 * along the segment, the strongest step in brightness across it (with the
 * segment's own polarity), refined with a parabola.
 */
export function edgePoints(at, seg, opt = {}) {
  const step = opt.step ?? 3;
  const reach = opt.reach ?? 3;
  const minStep = opt.minStep ?? 3;
  const d = dirOf(seg);
  const nx = -d.y, ny = d.x;
  const L = Math.hypot(seg.b.x - seg.a.x, seg.b.y - seg.a.y);
  // Segment ends use edge coordinates, where pixel x covers x to x + 1; the
  // sampler indexes pixel centres, which sit half a pixel further in.
  const ax = seg.a.x - 0.5, ay = seg.a.y - 0.5;
  const prof = (px, py) => {
    const v = [];
    for (let o = -reach; o <= reach + 1e-9; o += 0.5) {
      v.push(at(px + (o + 0.5) * nx, py + (o + 0.5) * ny) - at(px + (o - 0.5) * nx, py + (o - 0.5) * ny));
    }
    return v;
  };
  // Polarity from the middle of the segment.
  const mid = prof(ax + d.x * L / 2, ay + d.y * L / 2);
  let pol = 0;
  for (const v of mid) if (Number.isFinite(v) && Math.abs(v) > Math.abs(pol)) pol = v;
  const sgn = Math.sign(pol) || 1;
  const pts = [];
  for (let t = step; t <= L - step; t += step) {
    const px = ax + d.x * t, py = ay + d.y * t;
    const v = prof(px, py);
    let j = -1, m = -Infinity;
    for (let q = 0; q < v.length; q++) if (sgn * v[q] > m) { m = sgn * v[q]; j = q; }
    if (!(m >= minStep) || j <= 0 || j >= v.length - 1) continue;
    const y0 = sgn * v[j - 1], y1 = m, y2 = sgn * v[j + 1];
    const den = y0 - 2 * y1 + y2;
    const sub = den < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (y0 - y2)) / den)) : 0;
    const o = -reach + (j + sub) * 0.5;
    pts.push({ x: px + o * nx + 0.5, y: py + o * ny + 0.5 });
  }
  return pts;
}

// ---------- fit ----------

/** Mean squared distance of points from their best (total least squares) line. */
function lineMisfit(xs, ys) {
  const n = xs.length;
  let mx = 0, my = 0;
  for (let i = 0; i < n; i++) { mx += xs[i]; my += ys[i]; }
  mx /= n; my /= n;
  let sxx = 0, syy = 0, sxy = 0;
  for (let i = 0; i < n; i++) {
    const x = xs[i] - mx, y = ys[i] - my;
    sxx += x * x; syy += y * y; sxy += x * y;
  }
  const tr = sxx + syy, det = sxx * syy - sxy * sxy;
  const lmin = tr / 2 - Math.sqrt(Math.max(0, (tr * tr) / 4 - det));
  return lmin / n;
}

/** Misfit of one chain of points (image pixels) after undistorting with k1. */
function chainMisfit(pts, k1, fr) {
  const xs = new Float64Array(pts.length), ys = new Float64Array(pts.length);
  for (let i = 0; i < pts.length; i++) {
    const x = (pts[i].x - fr.cx) / fr.R, y = (pts[i].y - fr.cy) / fr.R;
    const f = 1 + k1 * (x * x + y * y);
    xs[i] = (x / f) * fr.R;
    ys[i] = (y / f) * fr.R;
  }
  return lineMisfit(xs, ys);
}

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
 * Estimate k1 from chains of edge points.
 * @param {Array<Array<{x,y}>>} chains points along edges that are straight in the world
 * @param {number} w
 * @param {number} h
 * @param {{kMax?:number, cap?:number}} [opt] cap: largest RMS misfit (px)
 *   a chain may contribute
 * @returns {{k1:number, sigma:number, used:number, chains:number, atBound:boolean, flat?:boolean}}
 *   flat: no k1 in the range fits any chain better than another, so there
 *   is no estimate (k1 0, sigma Infinity, used 0).
 *   atBound: the best k1 is the end of the range [-kMax, kMax], so the true
 *   value may lie beyond it; sigma is then Infinity, since the spread of
 *   fits pinned to the same end says nothing about how far beyond.
 */
export function fitK1(chains, w, h, opt = {}) {
  const steps = fitK1Steps(chains, w, h, opt);
  for (;;) { const r = steps.next(); if (r.done) return r.value; }
}

// Chains per step of the misfit table, and bootstrap rounds per step, in
// fitK1Steps: each is a few hundred microseconds at most on a laptop.
const TABLE_STEP = 4;
const BOOT_STEP = 4;

/** fitK1 as a generator of short steps (the misfit table and the bootstrap
 *  are the slow parts); same result. */
export function* fitK1Steps(chains, w, h, opt = {}) {
  const kMax = opt.kMax ?? 0.6;
  const steps = opt.steps ?? 120;
  const cap2 = (opt.cap ?? 1.5) ** 2;
  const fr = frame(w, h);
  const ks = [];
  for (let i = 0; i <= steps; i++) ks.push(-kMax + (2 * kMax * i) / steps);
  // Each chain's capped misfit on the grid, weighted by its number of points.
  const table = [];
  for (let c = 0; c < chains.length; c++) {
    const pts = chains[c];
    table.push(ks.map((k) => Math.min(cap2, chainMisfit(pts, k, fr))));
    if (c % TABLE_STEP === TABLE_STEP - 1) yield;
  }
  const wts = chains.map((pts) => pts.length);
  const argmin = (idx) => {
    let bi = 0, bv = Infinity;
    const tot = ks.map((_, j) => idx.reduce((a, c) => a + wts[c] * table[c][j], 0));
    for (let j = 0; j < ks.length; j++) if (tot[j] < bv) { bv = tot[j]; bi = j; }
    // Parabola through the neighbours for a finer value.
    if (bi > 0 && bi < ks.length - 1) {
      const y0 = tot[bi - 1], y1 = tot[bi], y2 = tot[bi + 1], den = y0 - 2 * y1 + y2;
      if (den > 0) return ks[bi] + (0.5 * (y0 - y2) / den) * (ks[1] - ks[0]);
    }
    return ks[bi];
  };
  const all = chains.map((_, i) => i);
  if (!all.length) return { k1: 0, sigma: Infinity, used: 0, chains: 0, atBound: false };
  // No chain's misfit changes over the range (each is capped everywhere:
  // edges curved in the world, or bent past what the model can undo): the
  // total has no minimum, and the first grid value would read as the bound.
  let lo = Infinity, hi = -Infinity;
  for (let j = 0; j < ks.length; j++) {
    const t = all.reduce((a, c) => a + wts[c] * table[c][j], 0);
    lo = Math.min(lo, t); hi = Math.max(hi, t);
  }
  if (hi - lo <= 1e-12 * Math.max(1, hi)) return { k1: 0, sigma: Infinity, used: 0, chains: chains.length, atBound: false, flat: true };
  const k1 = argmin(all);
  // An interior minimum is refined by the parabola, so it lies at least half
  // a step inside; only a minimum on the end of the grid returns the end.
  const atBound = Math.abs(k1) >= kMax;
  // Uncertainty: resample the chains (bootstrap) and fit again.
  const rand = rng(99);
  const boots = [];
  for (let b = 0; b < (opt.boot ?? 40); b++) {
    boots.push(argmin(all.map(() => all[Math.floor(rand() * all.length)])));
    if (b % BOOT_STEP === BOOT_STEP - 1) yield;
  }
  const m = boots.reduce((a, x) => a + x, 0) / boots.length;
  const sigma = atBound ? Infinity : Math.sqrt(boots.reduce((a, x) => a + (x - m) ** 2, 0) / boots.length);
  // Chains that are straight (within the cap) at the estimate.
  const used = chains.filter((pts) => chainMisfit(pts, k1, fr) < cap2 / 4).length;
  return { k1, sigma, used, chains: chains.length, atBound };
}

/**
 * Measure lens distortion in an image from its detected segments.
 * @param {Array<{a,b,length}>} segs detected segments, in the grey image's pixels
 * @param {number} w
 * @param {number} h
 * @param {{gray?: Float32Array, minSpan?: number, minLines?: number, minK?: number}} [opt]
 *   gray: luminance used to locate edges precisely; without it, points are
 *   taken on the segments themselves
 * @returns {{status:'ok'|'info', measured:boolean, significant:boolean,
 *   k1:number|null, sigma:number|null, lines:number, chains:number,
 *   bow:number, reason:string, atBound?:boolean}}
 *   reason 'too-strong' (atBound: true): the fit reached the end of the
 *   model's range; k1 is that end, a limit rather than an estimate, and
 *   sigma is null.
 */
export function measureDistortion(segs, w, h, opt = {}) {
  const steps = distortionSteps(segs, w, h, opt);
  for (;;) { const r = steps.next(); if (r.done) return r.value; }
}

// Chains per step of distortionSteps: locating edge points along a chain is
// the slow part, a fraction of a millisecond each.
const CHAIN_STEP = 8;

/** measureDistortion as a generator of steps of a few milliseconds, so a
 *  caller can hand the page back between them; same result. */
export function* distortionSteps(segs, w, h, opt = {}) {
  const diag = Math.hypot(w, h);
  const minSpan = opt.minSpan ?? 0.15 * diag;
  const minLines = opt.minLines ?? 6;
  const minK = opt.minK ?? 0.03;
  const at = opt.gray ? sampler(yield* blurSteps(opt.gray, w, h, 1), w, h) : null;
  const fr = frame(w, h);
  const chains = [];
  const linked = yield* linkChainSteps(segs, w, h, opt);
  yield;
  // Keys to put the chains in a fixed order, so the result does not depend
  // on the order or drawing direction of the segments (the bootstrap draws
  // chains by their place in the list).
  const keys = [];
  let seen = 0;
  for (let ch of linked) {
    if (++seen % CHAIN_STEP === 0) yield;
    // Run each chain the same way whichever way its segments were drawn.
    const e0 = ch[0].a, e1 = ch[ch.length - 1].b;
    if (e0.x > e1.x || (e0.x === e1.x && e0.y > e1.y)) ch = ch.slice().reverse().map((s) => ({ ...s, a: s.b, b: s.a }));
    const a = ch[0].a, b = ch[ch.length - 1].b;
    const span = Math.hypot(b.x - a.x, b.y - a.y);
    if (span < minSpan) continue;
    // A chain that turns a lot is a curve, not a bent straight line.
    const d0 = dirOf(ch[0]), d1 = dirOf(ch[ch.length - 1]);
    if (d0.x * d1.x + d0.y * d1.y < Math.cos(35 * DEG)) continue;
    // A line through the centre is not bent by radial distortion; it says
    // nothing about k1 and only adds noise.
    const mx = (a.x + b.x) / 2 - fr.cx, my = (a.y + b.y) / 2 - fr.cy;
    const off = Math.abs(mx * (b.y - a.y) - my * (b.x - a.x)) / span;
    if (off < 0.08 * fr.R) continue;
    let pts = [];
    for (const s of ch) {
      if (at) pts.push(...edgePoints(at, s, opt));
      else {
        const n = Math.max(2, Math.round(s.length / 4));
        for (let i = 0; i <= n; i++) pts.push({ x: s.a.x + ((s.b.x - s.a.x) * i) / n, y: s.a.y + ((s.b.y - s.a.y) * i) / n });
      }
    }
    if (pts.length < 12) continue;
    if (pts.length > 160) { const st = pts.length / 160; pts = Array.from({ length: 160 }, (_, i) => pts[Math.floor(i * st)]); }
    chains.push(pts);
    keys.push([a.x + b.x, a.y + b.y, a.x, a.y]);
  }
  const order = chains.map((_, i) => i).sort((i, j) => {
    for (let q = 0; q < 4; q++) if (keys[i][q] !== keys[j][q]) return keys[i][q] - keys[j][q];
    return 0;
  });
  chains.splice(0, chains.length, ...order.map((i) => chains[i]));
  const base = { chains: chains.length, bow: 0 };
  if (chains.length < minLines) {
    return { ...base, status: 'info', measured: false, significant: false, k1: null, sigma: null, lines: chains.length, reason: 'too-few-lines' };
  }
  yield;
  const fit = yield* fitK1Steps(chains, w, h, opt);
  if (fit.flat) {
    return { ...base, status: 'info', measured: false, significant: false, k1: null, sigma: null, lines: 0, reason: 'inconsistent' };
  }
  const k1 = fit.k1;
  const bow = bowFraction(k1, w, h);
  if (fit.atBound) {
    return { ...base, status: 'info', measured: false, significant: false, k1, sigma: null, lines: fit.used, bow, reason: 'too-strong', atBound: true };
  }
  if (fit.used < minLines || fit.sigma > 0.05) {
    return { ...base, status: 'info', measured: false, significant: false, k1, sigma: fit.sigma, lines: fit.used, bow, reason: 'inconsistent' };
  }
  const significant = Math.abs(k1) >= minK && Math.abs(k1) > 3 * fit.sigma;
  // An estimate above minK that is too uncertain to correct with is not
  // "straight": the edges disagree (e.g. an off-centre crop, whose lens
  // centre is not the image centre the model assumes).
  if (!significant && Math.abs(k1) >= minK) {
    return { ...base, status: 'info', measured: false, significant: false, k1, sigma: fit.sigma, lines: fit.used, bow, reason: 'inconsistent' };
  }
  return {
    ...base,
    status: significant ? 'info' : 'ok',
    measured: true,
    significant,
    k1,
    sigma: fit.sigma,
    lines: fit.used,
    bow,
    reason: significant ? (k1 < 0 ? 'barrel' : 'pincushion') : 'straight',
  };
}

// ---------- using a measured k1 ----------

/** Segments with undistorted ends for analysis; each keeps the detected
 *  segment as `orig` so results can be drawn where the edges really are. */
export function undistortSegments(segs, k1, w, h) {
  const out = [];
  for (const s of segs) {
    const a = undistort(s.a, k1, w, h), b = undistort(s.b, k1, w, h);
    // An end beyond the lens's field has no undistorted position.
    if (!Number.isFinite(a.x + a.y + b.x + b.y)) continue;
    out.push({ a, b, length: Math.hypot(b.x - a.x, b.y - a.y), orig: s });
  }
  return out;
}

/** Points along a horizon given in undistorted, normalized coordinates (as
 *  perspective.js uses, scale max(w, h) / 2), mapped into the image: the
 *  straight horizon of the corrected scene is a curve in the photo. */
export function horizonPath(line, k1, w, h, n = 160) {
  if (!line) return null;
  const [a, b, c] = line;
  const n2 = a * a + b * b;
  if (n2 < 1e-12) return null;
  const s = Math.max(w, h) / 2;
  const px = (-a * c) / n2, py = (-b * c) / n2;
  const dx = -b / Math.sqrt(n2), dy = a / Math.sqrt(n2);
  const out = [];
  const T = 4 * Math.hypot(w, h) / s;
  for (let i = 0; i <= n; i++) {
    const t = -T + (2 * T * i) / n;
    const p = distort({ x: (px + dx * t) * s + w / 2, y: (py + dy * t) * s + h / 2 }, k1, w, h);
    if (p && p.x > -0.2 * w && p.x < 1.2 * w && p.y > -0.2 * h && p.y < 1.2 * h) out.push(p);
  }
  return out.length >= 2 ? out : null;
}
