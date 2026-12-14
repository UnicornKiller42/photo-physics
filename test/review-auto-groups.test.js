// Removing a detected group (× under Detected lines) leaves it out of the
// test: the automatic horizon is worked out again from the groups still
// shown, the lead names the right group, and Undo brings the detection's own
// result back. autoItems and syncAutoHorizon are lifted from src/app.js and
// run with the real autoHorizon on a synthetic scene (as in horizon.test.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { autoHorizon } from '../src/vanish.js';
import { undistortSegments } from '../src/lens.js';
import { normalizer, vanishingPointH } from '../src/perspective.js';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');

function slice(from, to) {
  const a = src.indexOf(from);
  assert.ok(a >= 0, `src/app.js contains ${from}`);
  const b = src.indexOf(to, a);
  assert.ok(b > a, `src/app.js contains ${to} after ${from}`);
  return src.slice(a, b + to.length);
}

// Names the code uses but the stand-in leaves out become no-op functions.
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

// An upright group, three level directions on a horizon at y=430 and one
// group (E) far off it: the detection flags E.
const HZ = 430;
function detect() {
  const groups = [
    group({ x: 800, y: 500 + 640000 / 70 }, { vertical: true, n: 40, seed: 9 }),
    ...[{ x: -1400, y: HZ }, { x: 3000, y: HZ }, { x: 1250, y: HZ }].map((vp, i) => group(vp, { seed: i + 2 })),
    group({ x: -300, y: 100 }, { seed: 20 }),
  ].map((g, i) => ({ ...g, name: 'ABCDE'[i], flat: false }));
  const horizon = autoHorizon(groups, W, H, { regions: false });
  horizon.regions = [];
  groups.forEach((g, i) => { g.flagged = horizon.flagged.includes(i); });
  return { groups, horizon, segCount: 160, lens: null };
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
  const code = slice('// The automatic leads name the view', '\n  return items;\n}\n')
    + (src.includes('function syncAutoHorizon() {') ? slice('function syncAutoHorizon() {', '\n}\n') : '');
  return lift(code, 'autoItems, syncAutoHorizon: typeof syncAutoHorizon === "function" ? syncAutoHorizon : () => {}', env);
}

/** What the × beside a detected group does to the list (renderAutoGroups). */
function remove(a, name) {
  a.found ||= a.groups.slice();
  a.groups.splice(a.groups.findIndex((g) => g.name === name), 1);
}

const persp = (items) => items.filter((x) => x.check === 'perspective');

test('the detection flags E against the horizon the others share', () => {
  const a = detect();
  assert.deepEqual(a.horizon.flagged, [4]);
  const lead = app(a).autoItems().find((x) => x.key === 'flag');
  assert.match(lead.text, /^Lead: lines in detected group E point .* off the horizon that B, C and D share/);
  assert.equal(lead.box, 'E');
});

test('removing a level group that is not flagged: the lead still names E, and only the groups shown', () => {
  const a = detect();
  const { autoItems, syncAutoHorizon } = app(a);
  remove(a, 'B');
  syncAutoHorizon();
  let items;
  assert.doesNotThrow(() => { items = autoItems(); });
  const lead = items.find((x) => x.key === 'flag');
  assert.ok(lead, 'E is still off the horizon C and D share');
  assert.match(lead.text, /^Lead: lines in detected group E point .* off the horizon that C and D share/);
  assert.equal(lead.box, 'E');
  assert.doesNotMatch(lead.text, /\bB\b/);
});

test('removing the flagged group leaves it out of the test: no lead, and the horizon is worked out again', () => {
  const a = detect();
  const { autoItems, syncAutoHorizon } = app(a);
  remove(a, 'E');
  syncAutoHorizon();
  const items = persp(autoItems());
  assert.ok(!items.some((x) => x.key === 'flag'), items.map((x) => x.text).join('\n'));
  assert.ok(items.some((x) => x.key === 'ok'), items.map((x) => x.text).join('\n'));
  assert.ok(!items.some((x) => /\bE\b/.test(x.text)));
  assert.ok(a.groups.every((g) => !g.flagged), 'no group drawn as flagged');
  // The test ran on B, C and D alone (indices into the detection's list),
  // and the horizon drawn is the one they share.
  assert.equal(a.horizon.status, 'ok');
  assert.deepEqual(a.horizon.flat, [1, 2, 3]);
  const [, q, r] = a.horizon.line;
  const y = N.from([0, -r / q, 1]).y;
  assert.ok(Math.abs(y - HZ) < 5, `horizon at y=${y}`);
});

test('removing enough groups that no test is left says so, without throwing', () => {
  const a = detect();
  const { autoItems, syncAutoHorizon } = app(a);
  remove(a, 'B');
  remove(a, 'C');
  remove(a, 'D');
  syncAutoHorizon();
  const items = persp(autoItems());
  assert.ok(!items.some((x) => x.key === 'flag'));
  assert.ok(items.some((x) => x.key === 'nohz'), items.map((x) => x.text).join('\n'));
});

test('Undo of a removal brings the detection result back', () => {
  const a = detect();
  const first = a.horizon;
  const { autoItems, syncAutoHorizon } = app(a);
  remove(a, 'E');
  syncAutoHorizon();
  assert.notEqual(a.horizon, first);
  // restoreMarks puts the groups back in the detection's order.
  a.groups = a.found.filter(() => true);
  syncAutoHorizon();
  assert.equal(a.horizon, first);
  assert.ok(a.groups[4].flagged);
  assert.match(autoItems().find((x) => x.key === 'flag').text, /lines in detected group E point/);
});

test('the × handler and restoreMarks work the automatic horizon out again', () => {
  assert.match(slice("li.append(deleteButton(`Remove group ${g.name}`", '\n    }));'), /syncAutoHorizon\(\);[\s\S]*analyze\(\);/);
  assert.match(slice('function restoreMarks(m) {', '\n}\n'), /syncAutoHorizon\(\);/);
});
