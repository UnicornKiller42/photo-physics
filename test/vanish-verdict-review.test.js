// Review of the automatic perspective verdict's words: the lead names as
// sharing the horizon only groups that do, and "no horizon test" says the
// reason the measurement gave. autoItems and syncAutoHorizon are lifted from
// src/app.js and run with the real autoHorizon on a synthetic scene, as in
// review-auto-groups.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { autoHorizon } from '../src/vanish.js';
import { undistortSegments } from '../src/lens.js';
import { normalizer, vanishingPointH } from '../src/perspective.js';
import { plainCard } from '../src/cards.js';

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
const HZ = 430;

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

/** Upright A; B, C and D on the horizon; E far off it (flagged); F, a small group of 8 edges, far off too. */
function detect({ small = true } = {}) {
  const groups = [
    group({ x: 800, y: 500 + 640000 / 70 }, { vertical: true, n: 40, seed: 9 }),
    ...[{ x: -1400, y: HZ }, { x: 3000, y: HZ }, { x: 1250, y: HZ }].map((vp, i) => group(vp, { seed: i + 2 })),
    group({ x: -300, y: 100 }, { seed: 20 }),
    ...(small ? [group({ x: 2600, y: -900 }, { n: 8, seed: 31 })] : []),
  ].map((g, i) => ({ ...g, name: 'ABCDEF'[i], flat: false }));
  const horizon = autoHorizon(groups, W, H, { regions: false });
  horizon.regions = [];
  groups.forEach((g, i) => { g.flagged = horizon.flagged.includes(i); });
  return { groups, horizon, segCount: 200, lens: null };
}

function app(auto) {
  const env = {
    state: { auto, autoStrict: null, w: W, h: H },
    vanishMod: { autoHorizon },
    lensMod: { undistortSegments },
    joinList: (a) => (a.length <= 1 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`),
    groupBox: (g) => g.name,
    lensItem: () => null,
  };
  const code = slice('// The automatic leads name the view', '\n  return items;\n}\n') + slice('function syncAutoHorizon() {', '\n}\n');
  return lift(code, 'autoItems, syncAutoHorizon', env);
}

function remove(a, name) {
  a.found ||= a.groups.slice();
  a.groups.splice(a.groups.findIndex((g) => g.name === name), 1);
}

const persp = (items) => items.filter((x) => x.check === 'perspective');
const cardOf = (items) => plainCard('perspective', persp(items));

test('bug: a small group far off the horizon is not named as sharing it', () => {
  const a = detect();
  // F is too small to raise a lead, but it is far off the horizon all the same.
  assert.deepEqual(a.horizon.flagged, [4]);
  assert.ok(a.horizon.errors[a.horizon.flat.indexOf(5)] > 20, 'F is far off');
  const lead = app(a).autoItems().find((x) => x.key === 'flag');
  assert.match(lead.text, /off the horizon that B, C and D share/);
  assert.doesNotMatch(lead.text, /\bF\b/);
});

test('without the small group, the lead still names every group on the horizon', () => {
  const lead = app(detect({ small: false })).autoItems().find((x) => x.key === 'flag');
  assert.match(lead.text, /off the horizon that B, C and D share/);
});

test('bug: with no upright edges, the card says that is why, not "too few level directions"', () => {
  const a = detect();
  const { autoItems, syncAutoHorizon } = app(a);
  remove(a, 'A');
  syncAutoHorizon();
  assert.equal(a.horizon.reason, 'no-vertical');
  const items = autoItems();
  const nohz = items.find((x) => x.key === 'nohz');
  assert.match(nohz.text, /no upright structure/);
  const body = cardOf(items).body.join(' ');
  // Four level directions were found: the card must not say there are too few.
  assert.doesNotMatch(body, /not enough level ones in different directions/);
  assert.match(body, /upright/);
});

test('the not-square reason reaches the card too, and the plain shortage keeps its words', () => {
  const sq = plainCard('perspective', [{ check: 'perspective', key: 'nohz', status: 'info', data: { why: 'not-square' } }]);
  assert.match(sq.body.join(' '), /square to the upright edges/);
  assert.doesNotMatch(sq.body.join(' '), /not enough level ones/);
  const few = plainCard('perspective', [{ check: 'perspective', key: 'nohz', status: 'info' }]);
  assert.equal(few.summary, 'Not enough level lines to judge.');
  assert.match(few.body.join(' '), /not enough level ones in different directions/);
});

test('the "no horizon test" words never say "safe"', () => {
  for (const why of [null, 'no-vertical', 'not-square']) {
    const c = plainCard('perspective', [{ check: 'perspective', key: 'nohz', status: 'info', data: { why } }]);
    assert.doesNotMatch([c.summary, ...c.body].join(' '), /\bsafe/i);
  }
});
