// The local check in autoHorizon: a small object drawn with another camera
// (two directions from one compact region, both off the scene's horizon).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupByVanishingPoint, autoHorizon } from '../src/vanish.js';

const W = 1600;
const H = 1000;
const HORIZON = 430;

// Deterministic jitter of a pixel or so, as a line detector would leave.
function jitter(seed) {
  let s = seed;
  return () => ((s = (s * 16807) % 2147483647) / 2147483647 - 0.5) * 1.2;
}

const lerp = (p, q, t) => ({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
function intersect(p1, p2, p3, p4) {
  const d = (p1.x - p2.x) * (p3.y - p4.y) - (p1.y - p2.y) * (p3.x - p4.x);
  const a = p1.x * p2.y - p1.y * p2.x;
  const b = p3.x * p4.y - p3.y * p4.x;
  return { x: (a * (p3.x - p4.x) - (p1.x - p2.x) * b) / d, y: (a * (p3.y - p4.y) - (p1.y - p2.y) * b) / d };
}

/** The demo scene's geometry as line segments: paving joints and guide
 *  stripes towards three points on the horizon, upright posts, and a crate
 *  whose edges run to the two given vanishing points (or another object,
 *  drawn by `object`). */
function scene(crateR, crateL, object = crate) {
  const j = jitter(11);
  const segs = [];
  const add = (a, b) => {
    const p = { x: a.x + j(), y: a.y + j() }, q = { x: b.x + j(), y: b.y + j() };
    segs.push({ a: p, b: q, length: Math.hypot(q.x - p.x, q.y - p.y) });
  };
  const atY = (vp, p, y) => lerp(vp, p, (y - vp.y) / (p.y - vp.y));
  for (const vp of [{ x: -1400, y: HORIZON }, { x: 3000, y: HORIZON }]) {
    for (let x = -2400; x <= 4000; x += 230) {
      const top = atY(vp, { x, y: H }, 560);
      // The stretch inside the frame, between y=580 and y=990.
      const bottom = { x, y: H };
      const clip = (t) => Math.max(0.05, Math.min(0.97, t));
      const tx = (xx) => (xx - top.x) / (bottom.x - top.x);
      let t0 = 0.05, t1 = 0.97;
      if (bottom.x !== top.x) {
        const [u, v] = [tx(20), tx(W - 20)].sort((p, q) => p - q);
        t0 = clip(Math.max(t0, u)); t1 = clip(Math.min(t1, v));
      }
      const a = lerp(top, bottom, t0), b = lerp(top, bottom, t1);
      if (t1 > t0 && Math.hypot(b.x - a.x, b.y - a.y) > 100) add(a, b);
    }
  }
  for (const x of [880, 1000, 1120, 1380, 1500]) add(atY({ x: 1250, y: HORIZON }, { x, y: H }, 600), { x, y: H - 10 });
  for (const p of [[330, 760, 300], [560, 640, 190], [860, 860, 360], [1180, 700, 230], [1420, 820, 280]]) {
    add({ x: p[0] - 12, y: p[1] }, { x: p[0] - 12, y: p[1] - p[2] });
    add({ x: p[0] + 12, y: p[1] }, { x: p[0] + 12, y: p[1] - p[2] });
  }
  return { segs, box: object(add, crateR, crateL) };
}

function crate(add, crateR, crateL) {
  const F0 = { x: 560, y: 930 };
  const R = lerp(F0, crateR, 0.1);
  const Lc = lerp(F0, crateL, 0.09);
  const T0 = { x: F0.x, y: F0.y - 110 };
  const Rt = intersect(T0, crateR, R, { x: R.x, y: R.y - 100 });
  const Lt = intersect(T0, crateL, Lc, { x: Lc.x, y: Lc.y - 100 });
  const Back = intersect(Rt, crateL, Lt, crateR);
  add(F0, R); add(T0, Rt); add(Lt, Back); // towards crateR
  add(F0, Lc); add(T0, Lt); add(Rt, Back); // towards crateL
  for (const t of [0.25, 0.5, 0.75]) { // plank lines, as on the drawn crate
    add(lerp(Lc, Lt, t), lerp(F0, T0, t));
    add(lerp(F0, T0, t), lerp(R, Rt, t));
  }
  add(F0, T0); add(R, Rt); add(Lc, Lt); // upright edges
  return { x0: Math.min(Lc.x, Lt.x), x1: Math.max(R.x, Rt.x), y0: Math.min(Back.y, Rt.y, Lt.y), y1: F0.y };
}

/** A wedge on the ground that rises towards `level`: its bottom edges are
 *  level, its sloped edges and the planks on its top run to `up`, a point
 *  straight above `level`, and two upright edges hold up its high end. */
function ramp(add, level, cross, up) {
  const F0 = { x: 560, y: 930 };
  const Rb = lerp(F0, level, 0.1);
  const Lc = lerp(F0, cross, 0.09);
  const Bb = intersect(Rb, cross, Lc, level);
  const Rt = intersect(F0, up, Rb, { x: Rb.x, y: Rb.y - 100 });
  const Bt = intersect(Lc, up, Bb, { x: Bb.x, y: Bb.y - 100 });
  add(F0, Rb); add(Lc, Bb); add(F0, Lc); add(Rb, Bb); // on the ground
  add(F0, Rt); add(Lc, Bt); add(Rt, Bt); // sloped edges and the high end
  for (const t of [0.25, 0.5, 0.75]) add(lerp(F0, Lc, t), lerp(Rt, Bt, t)); // planks up the slope
  add(Rb, Rt); add(Bb, Bt); // upright edges
  return { x0: Lc.x, x1: Rb.x, y0: Math.min(Rt.y, Bt.y), y1: F0.y };
}

function run(segs) {
  const groups = groupByVanishingPoint(segs, W, H);
  return { groups, horizon: autoHorizon(groups, W, H) };
}

test('a crate drawn with another camera is outlined as a region', () => {
  const { segs, box } = scene({ x: 2400, y: 200 }, { x: -1500, y: 260 });
  const { horizon } = run(segs);
  assert.equal(horizon.status, 'ok');
  assert.equal(horizon.regions.length, 1, JSON.stringify(horizon.regions.map(({ groups, ...r }) => r)));
  const r = horizon.regions[0];
  const pad = 5;
  assert.ok(r.x0 >= box.x0 - pad && r.x1 <= box.x1 + pad && r.y0 >= box.y0 - pad && r.y1 <= box.y1 + pad, JSON.stringify(r));
  assert.ok((r.x1 - r.x0) > 0.8 * (box.x1 - box.x0), 'covers the crate');
  assert.equal(r.groups.length, 2);
  assert.equal(r.errors.length, 2);
  for (const e of r.errors) assert.ok(e > 2);
  assert.ok(r.shift > 6, `shift ${r.shift}`);
  // Both directions point at the crate's own vanishing points.
  const near = (vp, want) => Math.hypot(vp.x - want.x, vp.y - want.y) < 150;
  const vps = r.groups.map((g) => g.vp);
  assert.ok(vps.some((v) => near(v, { x: 2400, y: 200 })) && vps.some((v) => near(v, { x: -1500, y: 260 })), JSON.stringify(vps));
});

test('a crate that shares the scene horizon raises nothing', () => {
  const { segs } = scene({ x: 2600, y: HORIZON }, { x: -1700, y: HORIZON });
  const { horizon } = run(segs);
  assert.equal(horizon.status, 'ok');
  assert.deepEqual(horizon.regions, []);
  assert.deepEqual(horizon.flagged, []);
});

test('a crate with one face off the horizon is outlined as a face', () => {
  // Its edges across the street meet on the horizon; its edges along the
  // street, top and bottom of an upright face, meet far above it.
  const { segs, box } = scene({ x: 2400, y: 0 }, { x: -1700, y: HORIZON });
  const { horizon } = run(segs);
  assert.equal(horizon.status, 'ok');
  assert.equal(horizon.regions.length, 1, JSON.stringify(horizon.regions.map(({ groups, ...r }) => r)));
  const r = horizon.regions[0];
  assert.equal(r.kind, 'face');
  const pad = 5;
  assert.ok(r.x0 >= box.x0 - pad && r.x1 <= box.x1 + pad && r.y0 >= box.y0 - pad && r.y1 <= box.y1 + pad, JSON.stringify(r));
  assert.equal(r.groups.length, 1);
  assert.ok(r.errors[0] > 6 && r.errors[0] > 3 * r.sigmas[0], JSON.stringify(r.errors));
  const vp = r.groups[0].vp;
  assert.ok(Math.hypot(vp.x - 2400, vp.y) < 300, JSON.stringify(vp));
  assert.deepEqual(autoHorizon(groupByVanishingPoint(segs, W, H), W, H, { faces: false }).regions, []);
});

test('edges that stop at an outline running on past them are not a face', () => {
  // The same crate, but its front upright edge runs on above the top corner,
  // as the outline of a tall object does where lines behind it stop.
  const { segs } = scene({ x: 2400, y: 0 }, { x: -1700, y: HORIZON });
  const front = segs.find((s) => Math.hypot(s.a.x - 560, s.a.y - 930) < 3 && Math.abs(s.b.x - s.a.x) < 0.2 * Math.abs(s.b.y - s.a.y));
  assert.ok(front);
  const up = { x: front.b.x - front.a.x, y: front.b.y - front.a.y };
  const a = front.b, b = { x: a.x + up.x * 0.8, y: a.y + up.y * 0.8 };
  segs.push({ a, b, length: Math.hypot(b.x - a.x, b.y - a.y) });
  const { horizon } = run(segs);
  assert.deepEqual(horizon.regions.filter((r) => r.kind === 'face'), []);
});

test('a face less than 6 degrees off the horizon raises nothing', () => {
  const { segs } = scene({ x: 2400, y: 250 }, { x: -1700, y: HORIZON });
  const { horizon } = run(segs);
  assert.deepEqual(horizon.regions, []);
});

test('a face just over 6 degrees off, from a few clean edges, is measured firmly', () => {
  // Six clean edges meet about 7 degrees above the horizon. Resampling them
  // used to draw sets of only one or two different edges, which say nothing
  // about where the edges meet, and that noise hid the face.
  const { segs } = scene({ x: 2400, y: 200 }, { x: -1700, y: HORIZON });
  const { horizon } = run(segs);
  assert.equal(horizon.regions.length, 1, JSON.stringify(horizon.regions.map(({ groups, ...r }) => r)));
  const r = horizon.regions[0];
  assert.equal(r.kind, 'face');
  assert.ok(r.errors[0] > 6 && r.errors[0] < 8, JSON.stringify(r.errors));
  assert.ok(r.errors[0] > 3 * r.sigmas[0], JSON.stringify(r.sigmas));
});

test('a face whose edges point at one of the scene\'s own points is not a lead', () => {
  // The face is reported while its edges miss the scene's points on the
  // horizon by sceneMiss degrees (median edge). With a looser idea of what
  // the scene explains, the same edges count as a scene direction fitted
  // badly, and nothing is reported.
  const { segs } = scene({ x: 2400, y: 0 }, { x: -1700, y: HORIZON });
  const groups = groupByVanishingPoint(segs, W, H);
  const face = autoHorizon(groups, W, H).regions.find((r) => r.kind === 'face');
  assert.ok(face && face.sceneMiss > 2, JSON.stringify(face && face.sceneMiss));
  const loose = autoHorizon(groups, W, H, { regionExplainDeg: face.sceneMiss + 0.1 });
  assert.deepEqual(loose.regions.filter((r) => r.kind === 'face'), []);
  const tight = autoHorizon(groups, W, H, { regionExplainDeg: face.sceneMiss - 0.1 });
  assert.equal(tight.regions.filter((r) => r.kind === 'face').length, 1);
});

test('a face records how far the object\'s other direction sits from the horizon', () => {
  const { segs } = scene({ x: 2400, y: 0 }, { x: -1700, y: HORIZON });
  const face = autoHorizon(groupByVanishingPoint(segs, W, H), W, H).regions.find((r) => r.kind === 'face');
  assert.ok(face, 'the face is found');
  assert.ok(face.otherMiss >= 0 && face.otherMiss <= 6, JSON.stringify(face.otherMiss));
});

test('a ramp (sloped edges ending on level ones) is not a lead', () => {
  const { segs } = scene({ x: 2600, y: HORIZON }, { x: -1700, y: HORIZON }, (add, level, cross) => ramp(add, level, cross, { x: 2600, y: 0 }));
  const { horizon } = run(segs);
  assert.equal(horizon.status, 'ok');
  assert.deepEqual(horizon.regions, []);
});

test('segments no group took are kept, without changing the groups array', () => {
  const { segs } = scene({ x: 2400, y: 200 }, { x: -1500, y: 260 });
  const groups = groupByVanishingPoint(segs, W, H);
  assert.ok(Array.isArray(groups.unassigned) && groups.unassigned.length > 0);
  assert.ok(!Object.keys(groups).includes('unassigned'));
  const used = groups.reduce((n, g) => n + g.segments.length, 0);
  assert.equal(used + groups.unassigned.length, segs.length);
  assert.ok(!('line' in groups.unassigned[0]));
});

test('the local check can be switched off and needs a tested horizon', () => {
  const { segs } = scene({ x: 2400, y: 200 }, { x: -1500, y: 260 });
  const groups = groupByVanishingPoint(segs, W, H);
  assert.deepEqual(autoHorizon(groups, W, H, { regions: false }).regions, []);
  const g = (vph) => ({ vph, vertical: false, segments: [{ a: { x: 0, y: 0 }, b: { x: 1, y: 0 }, length: 1 }] });
  const r = autoHorizon([g([1, 0, 0]), g([-1, 0.2, 1]), g([1, 0.2, 1])], 800, 600);
  assert.equal(r.status, 'no-test');
  assert.deepEqual(r.regions, []);
});
