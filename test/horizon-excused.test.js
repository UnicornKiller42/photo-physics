// A large line group that points far off the shared horizon but is not
// counted as a lead (it shares a heading with another group, the others miss
// too, or the horizon is weakly set), or that could not be checked at all, is
// recorded on autoHorizon's result as excused, and the Perspective card's pass
// says so instead of claiming no large group points far off. With nothing
// excused, the old sentence stays word for word. The status is unchanged.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { autoHorizon } from '../src/vanish.js';
import { normalizer, vanishingPointH } from '../src/perspective.js';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');

function slice(from, to) {
  const a = src.indexOf(from);
  assert.ok(a >= 0, `src/app.js contains ${from}`);
  const b = src.indexOf(to, a);
  assert.ok(b > a, `src/app.js contains ${to} after ${from}`);
  return src.slice(a, b + to.length);
}

function lift(code, names, env) {
  const scope = new Proxy(env, {
    has: (t, k) => typeof k === 'string' && (k in t || !(k in globalThis)),
    get: (t, k) => (k in t ? t[k] : k === Symbol.unscopables ? undefined : () => {}),
    set: (t, k, v) => { t[k] = v; return true; },
  });
  return new Function('scope', `with (scope) { return (function () { ${code}\n return { ${names} }; })(); }`)(scope);
}

const W = 1600;
const H = 1000;
const N = normalizer(W, H);

function rng(seed) {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

function group(vp, { n = 30, vertical = false, seed = 1 } = {}) {
  const r = rng(seed);
  const segments = [];
  for (let i = 0; i < n; i++) {
    const m = { x: 100 + r() * (W - 200), y: 100 + r() * (H - 200) };
    const t = Math.atan2(vp.y - m.y, vp.x - m.x) + (r() - 0.5) * 0.004;
    const d = { x: 60 * Math.cos(t), y: 60 * Math.sin(t) };
    segments.push({ a: { x: m.x - d.x, y: m.y - d.y }, b: { x: m.x + d.x, y: m.y + d.y }, length: 120 });
  }
  const vph = vanishingPointH(segments, N);
  return { segments, vph, vp: N.from(vph), vertical, support: n * 120 };
}

const HZ = 430;
const level = [{ x: -1400, y: HZ }, { x: 3000, y: HZ }, { x: 1250, y: HZ }];
const scene = (extra) => [
  group({ x: 800, y: 500 + 640000 / 70 }, { vertical: true, n: 40, seed: 9 }),
  ...level.map((vp, i) => group(vp, { seed: i + 2 })),
  ...extra.map((vp, i) => group(vp, { seed: i + 20 })),
].map((g, i) => ({ ...g, name: 'ABCDEF'[i] }));

function okText(groups) {
  const horizon = autoHorizon(groups, W, H, { regions: false });
  const auto = { groups, horizon, segCount: 160, lens: null };
  const env = {
    state: { auto, autoStrict: null, w: W, h: H },
    joinList: (a) => a.join(', '),
    groupBox: (g) => g.name,
    lensItem: () => null,
  };
  const { autoItems } = lift(slice('// The automatic leads name the view', '\n  return items;\n}\n'), 'autoItems', env);
  const items = autoItems().filter((x) => x.check === 'perspective');
  return { horizon, items, ok: items.find((x) => x.key === 'ok') };
}

const OLD = 'Perspective (automatic): no large line group points far off the horizon the main directions share. Small groups of a few edges are not judged; they can meet by chance.';

test('nothing excused: the pass keeps the old sentence', () => {
  const { horizon, ok } = okText(scene([]));
  assert.equal(horizon.status, 'ok');
  assert.deepEqual(horizon.excused, []);
  assert.equal(ok.text, OLD);
});

test('a ramp along a level heading: status ok, excused as same heading, and the pass says so', () => {
  const { horizon, ok } = okText(scene([{ x: 1250, y: 100 }]));
  assert.equal(horizon.status, 'ok');
  assert.deepEqual(horizon.flagged, []);
  assert.equal(horizon.excused.length, 1);
  const [x] = horizon.excused;
  assert.equal(x.group, 4);
  assert.equal(x.why, 'same heading');
  assert.ok(x.deg > 10, `deg ${x.deg}`);
  assert.equal(ok.status, 'ok');
  assert.notEqual(ok.text, OLD);
  assert.match(ok.text, new RegExp(`^Perspective \\(automatic\\): lines in E point ${x.deg.toFixed(1)}° off the horizon the main directions share, but that is not counted as a lead: they run the same way as another group`));
  assert.match(ok.text, /slope/);
  assert.match(ok.text, /No other large group points far off it\./);
  assert.doesNotMatch(ok.text, /no large line group points far off/);
});

test('each reason has its own plain wording', () => {
  // The wording branches, fed directly with one excused group each.
  const groups = scene([{ x: 1250, y: 100 }]);
  const base = autoHorizon(groups, W, H, { regions: false });
  const text = (excused) => {
    const auto = { groups, horizon: { ...base, excused }, segCount: 160, lens: null };
    const env = { state: { auto, autoStrict: null, w: W, h: H }, joinList: (a) => a.join(', '), groupBox: (g) => g.name, lensItem: () => null };
    const { autoItems } = lift(slice('// The automatic leads name the view', '\n  return items;\n}\n'), 'autoItems', env);
    return autoItems().find((x) => x.key === 'ok').text;
  };
  assert.match(text([{ group: 4, deg: 19.2, why: 'others miss too' }]), /E point 19\.2° off .* other large groups miss that horizon too/);
  assert.match(text([{ group: 4, deg: 19.2, why: 'weak horizon' }]), /E point 19\.2° off .* too small to set it firmly/);
  const ns = text([{ group: 4, deg: 3, why: 'not-square' }]);
  assert.match(ns, /^Perspective \(automatic\): E could not be checked, because the horizon the other groups give does not sit square to the upright edges\./);
  assert.doesNotMatch(ns, /°/);
  assert.match(text([{ group: 4, deg: null, why: 'no-horizon' }]), /E could not be checked, because the other groups' vanishing points are too close together/);
  // Several: the strongest off-horizon one is named, the rest counted.
  const many = text([{ group: 1, deg: 4, why: 'not-square' }, { group: 4, deg: 19.2, why: 'same heading' }, { group: 2, deg: 8, why: 'weak horizon' }]);
  assert.match(many, /lines in E point 19\.2°/);
  assert.match(many, /2 other large groups were left out too\./);
  assert.doesNotMatch(many, /No other large group/);
});

test('others miss too and a weak horizon are recorded with the group and its angle', () => {
  const two = autoHorizon(scene([{ x: -300, y: 100 }, { x: 2400, y: 900 }]), W, H, { regions: false });
  assert.equal(two.status, 'ok');
  assert.deepEqual(two.excused.map((x) => [x.group, x.why]), [[4, 'others miss too'], [5, 'same heading']]);
  assert.ok(two.excused.every((x) => x.deg === two.errors[two.flat.indexOf(x.group)]));
  const weak = autoHorizon([
    group({ x: 800, y: 500 + 640000 / 70 }, { vertical: true, n: 40, seed: 9 }),
    group({ x: -300, y: 100 }, { n: 40, seed: 20 }),
    ...level.map((vp, i) => group(vp, { n: 8, seed: i + 2 })),
  ], W, H, { regions: false });
  assert.equal(weak.status, 'ok');
  assert.deepEqual(weak.excused.map((x) => [x.group, x.why]), [[1, 'weak horizon']]);
});

// The plain card follows the item: a hedged pass when a group was left out,
// the old wording word for word when nothing was.
test('the plain Perspective card hedges when a large group was left out', async () => {
  const { plainCard } = await import('../src/cards.js');
  const none = okText(scene([])).ok;
  assert.deepEqual(none.data, { excused: 0, why: undefined });
  const c0 = plainCard('perspective', [none]);
  assert.equal(c0.summary, 'Straight edges agree on one horizon.');
  assert.deepEqual(c0.body, ['The straight edges in the photo meet where one camera would put them. Small groups of a few edges are not judged, because they can meet by chance.']);
  const ramp = okText(scene([{ x: 1250, y: 100 }])).ok;
  assert.deepEqual(ramp.data, { excused: 1, why: 'same heading' });
  const c1 = plainCard('perspective', [ramp]);
  assert.equal(c1.status, 'ok');
  assert.equal(c1.summary, 'No line group was counted as off the horizon.');
  assert.match(c1.body[0], /^A large group of lines points away from the horizon but was not counted, because it runs the same way as another group, so one of the two may simply lie on a slope\. Details names it\.$/);
  assert.doesNotMatch(c1.body.join(' '), /agree on one horizon|meet where one camera/);
  const card = (data) => plainCard('perspective', [{ check: 'perspective', key: 'ok', status: 'ok', data }]);
  assert.match(card({ excused: 1, why: 'others miss too' }).body[0], /other large groups miss that horizon too\./);
  assert.match(card({ excused: 1, why: 'weak horizon' }).body[0], /too small to set it firmly\./);
  assert.match(card({ excused: 2, why: 'not-square' }).body[0], /^A large group of lines could not be checked, .* Details names it and the others left out\.$/);
  assert.match(card({ excused: 1, why: 'no-horizon' }).body[0], /could not be checked/);
  assert.equal(card({ excused: 0 }).summary, 'Straight edges agree on one horizon.');
});
