// Many or degenerate hand-made marks: up to the mark limits, every mark the
// same, marks of zero length, marks along one line and marks far outside the
// photo. The checks must stay quick while a point is dragged, give finite
// numbers, and keep the findings short. A drag re-fits only the group that
// changed: fitGroup hands back the last result for a group whose marks are
// as before, and that result is the one a fresh fit gives. The app.js pieces
// are lifted from its source and run against the real analysis.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as realPersp from '../src/perspective.js';
import * as solverMod from '../src/solver.js';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');

function slice(from, to) {
  const a = src.indexOf(from);
  assert.ok(a >= 0, `src/app.js contains ${from}`);
  const b = src.indexOf(to, a);
  assert.ok(b > a, `src/app.js contains ${to} after ${from}`);
  return src.slice(a, b + to.length);
}

// Free names not in env become no-op functions, as in coincident-counts.test.js.
function lift(code, names, env) {
  const scope = new Proxy(env, {
    has: (t, k) => typeof k === 'string' && (k in t || !(k in globalThis)),
    get: (t, k) => (k in t ? t[k] : k === Symbol.unscopables ? undefined : () => {}),
    set: (t, k, v) => { t[k] = v; return true; },
  });
  return new Function('scope', `with (scope) { return (function () { ${code}\n return { ${names} }; })(); }`)(scope);
}

const W = 4000, H = 3000;

// fitGroup as it was before the cache: a fresh fit on every call.
function freshFit(state, segs) {
  const r = realPersp.analyzeGroup(segs, state.w, state.h, { oriented: segs === state.reflections, size: Math.max(state.w, state.h) });
  r.dead = segs.map((sg, i) => (Math.hypot(sg.b.x - sg.a.x, sg.b.y - sg.a.y) > 1e-9 ? -1 : i)).filter((i) => i >= 0);
  return r;
}

// compute() and fitGroup from app.js, with analyzeGroup counted.
function kit(state) {
  const calls = [];
  const perspMod = { ...realPersp, analyzeGroup: (...a) => { calls.push(a[0]); return realPersp.analyzeGroup(...a); } };
  const code = `${slice('function fitGroup(segs) {', '\n}\n')}
    ${slice('const QUICK_SHADOWS = ', ';\n')}
    let quickRun = true;
    let fullShadowKey = '';
    ${slice('function quickShadows(sr, prev) {', '\n}\n')}
    ${slice('function compute() {', '\n}\n')}`;
  const api = lift(code, 'compute, fitGroup', { state, perspMod, solverMod });
  return { ...api, calls };
}

function rng(seed) {
  let s = seed;
  return () => ((s = (s * 1103515245 + 12345) >>> 0) / 4294967296);
}
const pt = (x, y) => ({ x, y });
const randomLines = (rnd, n, deg = 1) => Array.from({ length: n }, () => ({ a: pt(rnd() * W, rnd() * H), b: pt(rnd() * W, rnd() * H), deg }));
// Lines towards one point, `noise` degrees off at most, the first `bad` turned 10 degrees.
function towards(rnd, n, vp, noise, bad = 0, deg = 1) {
  return Array.from({ length: n }, (_, i) => {
    const th = rnd() * 2 * Math.PI;
    const r0 = 300 + rnd() * 1500;
    const a = pt(vp.x + r0 * Math.cos(th), vp.y + r0 * Math.sin(th));
    const ang = ((i < bad ? 10 : (rnd() * 2 - 1) * noise) * Math.PI) / 180;
    const k = 100 + rnd() * 200;
    const ux = -Math.cos(th), uy = -Math.sin(th);
    const c = Math.cos(ang), s = Math.sin(ang);
    return { a, b: pt(a.x + k * (ux * c - uy * s), a.y + k * (ux * s + uy * c)), deg };
  });
}
// Reflection pairs straight down, the first `rev` marked reflection first.
function pairs(rnd, n, rev = 0) {
  return Array.from({ length: n }, (_, i) => {
    const a = pt(rnd() * W, 500 + rnd() * 1000);
    const b = pt(a.x + (rnd() - 0.5) * 4, a.y + 300 + rnd() * 500);
    return i < rev ? { a: b, b: a, deg: 2 } : { a, b, deg: 2 };
  });
}
// Attached shadows facing a light at (2000, -2000), the last one turned round.
function attached(rnd, n, bad = true) {
  return Array.from({ length: n }, (_, i) => {
    const p = pt(rnd() * W, rnd() * H);
    const d = Math.hypot(2000 - p.x, -2000 - p.y);
    const ux = (2000 - p.x) / d, uy = (-2000 - p.y) / d;
    const a = rnd() - 0.5;
    let q = pt(p.x + 500 * (ux * Math.cos(a) - uy * Math.sin(a)), p.y + 500 * (ux * Math.sin(a) + uy * Math.cos(a)));
    if (bad && i === n - 1) q = pt(2 * p.x - q.x, 2 * p.y - q.y);
    return { type: 'attached', p, n: q, deg: 5 };
  });
}

// Every number in a result, with its path, that is NaN or infinite.
function nonFinite(o, path = '', out = []) {
  if (typeof o === 'number') { if (!Number.isFinite(o)) out.push(`${path}=${o}`); return out; }
  if (o && typeof o === 'object') for (const k of Object.keys(o)) nonFinite(o[k], `${path}.${k}`, out);
  return out;
}

// Representative sets of up to 12 marks a kind: good, one off, two off,
// random, reversed pairs, zero-length and identical marks.
function normalSets(rnd) {
  const dot = { a: pt(200, 200), b: pt(200, 200), deg: 1 };
  const same = { a: pt(100, 100), b: pt(900, 400), deg: 1 };
  return [
    towards(rnd, 3, pt(9000, 1200), 0.5),
    towards(rnd, 5, pt(9000, 1200), 0.8, 1),
    towards(rnd, 8, pt(2000, 1500), 1.3, 2),
    towards(rnd, 12, pt(-6000, 800), 0.9, 1),
    towards(rnd, 12, pt(2000, 1500), 3),
    randomLines(rnd, 4),
    randomLines(rnd, 12),
    [dot, ...towards(rnd, 3, pt(9000, 1200), 0.5)],
    [same, same, same, same],
    [dot, dot, dot],
  ];
}

test('at normal counts a cached fit is the fit a fresh run gives, through a drag', () => {
  const rnd = rng(5);
  const groups = normalSets(rnd).map((segments, i) => ({ name: String.fromCharCode(65 + i), flat: i % 2 === 0, segments }));
  const reflSets = [pairs(rnd, 3), pairs(rnd, 6, 1), pairs(rnd, 12, 2), pairs(rnd, 12, 6), towards(rnd, 12, pt(2000, 1500), 2.6, 1, 2)];
  for (const reflections of reflSets) {
    const state = { w: W, h: H, constraints: attached(rnd, 12), reflections, groups, shadowResult: null, auto: null };
    const k = kit(state);
    const check = () => {
      assert.deepEqual(state.reflResult, freshFit(state, state.reflections));
      state.groups.forEach((g, i) => assert.deepEqual(state.groupResults[i], freshFit(state, g.segments)));
    };
    k.compute();
    check();
    // Drag one point of each group in turn, in place as the app does, and
    // back again; then a tolerance; then the reflections.
    for (const g of groups) {
      const p = g.segments[g.segments.length - 1].b;
      for (const dx of [7, -3, -4]) {
        p.x += dx;
        k.compute();
        check();
      }
    }
    groups[2].segments[1].deg = 2.5;
    k.compute();
    check();
    groups[2].segments[1].deg = 1;
    reflections[0].a.y += 11;
    k.compute();
    check();
    reflections[0].a.y -= 11;
    k.compute();
    check();
  }
});

test('a group fits again when the photo size or its kind changes, not only its marks', () => {
  const rnd = rng(8);
  const segs = pairs(rnd, 6, 1);
  const state = { w: W, h: H, constraints: [], reflections: [], groups: [{ name: 'A', segments: segs }], shadowResult: null, auto: null };
  const k = kit(state);
  k.compute();
  assert.deepEqual(state.groupResults[0], freshFit(state, segs));
  assert.equal(state.groupResults[0].reversed, undefined, 'as lines, direction does not count');
  state.w = 2000;
  k.compute();
  assert.deepEqual(state.groupResults[0], freshFit(state, segs));
  // The same marks as reflection pairs are checked for their direction too.
  state.groups = [];
  state.reflections = segs.map((sg) => ({ a: { ...sg.a }, b: { ...sg.b }, deg: sg.deg }));
  k.compute();
  assert.deepEqual(state.reflResult, freshFit(state, state.reflections));
  assert.deepEqual(state.reflResult.reversed, [0]);
});

test('a drag re-fits only the group that moved, even at the line limit', () => {
  const rnd = rng(11);
  // Ten groups of thirty lines that do not meet: about 25 ms each to fit.
  const groups = Array.from({ length: 10 }, (_, i) => ({ name: `G${i}`, flat: true, segments: randomLines(rnd, 30) }));
  const state = { w: W, h: H, constraints: [], reflections: pairs(rnd, 40, 3), groups, shadowResult: null, auto: null };
  const k = kit(state);
  k.compute();
  assert.equal(k.calls.length, 11);
  for (let f = 0; f < 5; f++) {
    groups[3].segments[4].a.x += 1;
    k.compute();
  }
  assert.equal(k.calls.length, 16, 'one fit a frame');
  state.constraints = attached(rnd, 150);
  k.compute();
  assert.equal(k.calls.length, 16, 'a shadow drag fits no group');
  // Two hundred groups stay cached too.
  state.groups = Array.from({ length: 200 }, (_, i) => ({ name: `H${i}`, segments: randomLines(rnd, i < 100 ? 2 : 1) }));
  k.compute();
  const after = k.calls.length;
  state.groups[150].segments[0].b.y += 1;
  k.compute();
  k.compute();
  assert.equal(k.calls.length, after + 1);
});

test('identical, zero-length, collinear and far-away marks give finite results', () => {
  const rnd = rng(13);
  const many = (n, f) => Array.from({ length: n }, (_, i) => f(i));
  const cases = {
    identical: {
      constraints: many(200, () => ({ s: pt(10, 10), o: pt(20, 50), deg: 2 })),
      reflections: many(40, () => ({ a: pt(1, 1), b: pt(1, 90), deg: 2 })),
      groups: many(10, (g) => ({ name: `G${g}`, flat: true, segments: many(30, () => ({ a: pt(1, 1), b: pt(50, 9), deg: 1 })) })),
    },
    zero: {
      constraints: many(200, () => ({ s: pt(10, 10), o: pt(10, 10), deg: 2 })),
      reflections: many(40, () => ({ a: pt(1, 1), b: pt(1, 1), deg: 2 })),
      groups: many(10, (g) => ({ name: `G${g}`, flat: true, segments: many(30, () => ({ a: pt(5, 5), b: pt(5, 5), deg: 1 })) })),
    },
    collinear: {
      constraints: many(200, (i) => ({ s: pt(i * 10, 100), o: pt(i * 10 + 5, 100), deg: 2 })),
      reflections: many(40, (i) => ({ a: pt(i * 9, 100), b: pt(i * 9 + 50, 100), deg: 2 })),
      groups: many(10, (g) => ({ name: `G${g}`, flat: true, segments: many(30, (i) => ({ a: pt(i * 9, 100 + g), b: pt(i * 9 + 5, 100 + g), deg: 1 })) })),
    },
    far: {
      constraints: attached(rnd, 200).map((k) => ({ ...k, p: pt(k.p.x * 1e5, k.p.y * 1e5), n: pt(k.n.x * 1e5 + 7, k.n.y * 1e5) })),
      reflections: towards(rnd, 40, pt(2e6, -3e6), 2.6, 2, 2),
      groups: many(10, (g) => ({ name: `G${g}`, flat: true, segments: towards(rnd, 30, pt(-5e6, 1500), 1.3, 1).map((q) => ({ a: pt(q.a.x * 1e3, q.a.y * 1e3), b: pt(q.b.x * 1e3 + 1, q.b.y * 1e3), deg: 1 })) })),
    },
  };
  for (const [name, m] of Object.entries(cases)) {
    const state = { w: W, h: H, shadowResult: null, auto: null, ...m };
    kit(state).compute();
    const bad = nonFinite({ s: state.shadowResult, r: state.reflResult, g: state.groupResults, h: state.horizonResult });
    assert.deepEqual(bad, [], `${name}: ${bad.slice(0, 4).join(' ')}`);
  }
});

test('the findings for many marks stay short and say no NaN or Infinity', () => {
  const rnd = rng(17);
  const groups = Array.from({ length: 30 }, (_, i) => ({ name: `G${i + 1}`, flat: true, segments: randomLines(rnd, 10) }));
  const state = { w: W, h: H, constraints: [...attached(rnd, 199), { s: pt(5, 5), o: pt(5, 5), deg: 2 }], reflections: pairs(rnd, 40, 15), groups, shadowResult: null, auto: null };
  kit(state).compute();
  const code = `const items = [];
    ${slice('  const sr = state.shadowResult;\n', "box: shadowBox(sr.conflict) });\n  }\n")}
    ${slice('  state.groups.forEach((g, gi) => {', '\n  });\n')}
    ${slice('  const rr = state.reflResult;\n  if (rr) {', '\n  }\n')}
    ${slice('  const hr = state.horizonResult;\n  if (hr) {', '\n  }\n  return items;')}`;
  const env = { state, REFL_SIDE: '', groupBox: () => null, segBox: () => null, shadowBox: () => null, shadowLightBox: () => null };
  Object.assign(env, lift(`${slice('function joinList(a, max = 8) {', '\n}\n')}${slice('function wrongSide(rev, directed) {', '\n}\n')}`, 'joinList, wrongSide', { }));
  env.label = (n) => `S${n + 1}`;
  // The horizon part ends with verdictItems' own return of the list.
  const items = lift(code, 'items', env);
  assert.ok(items.length >= 30);
  for (const it of items) {
    assert.doesNotMatch(it.text, /NaN|Infinity|undefined/, it.text);
    assert.ok(it.text.length < 600, `${it.text.length} characters: ${it.text}`);
    // Names past the eighth are counted, not listed.
    assert.ok((it.text.match(/\b(S|R|G\d+-?)\d+\b/g) || []).length <= 12, it.text);
  }
});
