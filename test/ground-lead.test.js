// Ticking On ground for the groups that agree used to hide the automatic lead
// about the one that does not: the strict test replaced the lead. The two now
// stand side by side when the ticked groups pass and the lead is about
// another group.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { autoHorizon } from '../src/vanish.js';
import { analyzeHorizon, normalizer, vanishingPointH } from '../src/perspective.js';
import { plainCard } from '../src/cards.js';
import { overall } from '../src/plain.js';
import { reportFindings, reportText } from '../src/report.js';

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

const W = 1600, H = 1000, N = normalizer(W, H);

function group(vp, { n = 30, vertical = false, seed = 1 } = {}) {
  let s = seed;
  const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const segments = Array.from({ length: n }, () => {
    const m = { x: 100 + r() * (W - 200), y: 100 + r() * (H - 200) };
    const t = Math.atan2(vp.y - m.y, vp.x - m.x) + (r() - 0.5) * 0.004;
    const d = { x: 60 * Math.cos(t), y: 60 * Math.sin(t) };
    return { a: { x: m.x - d.x, y: m.y - d.y }, b: { x: m.x + d.x, y: m.y + d.y }, length: 120 };
  });
  const vph = vanishingPointH(segments, N);
  return { segments, vph, vp: N.from(vph), vertical, support: n * 120 };
}

// Upright edges V1, level groups V2 to V4 on one horizon, and V5 off it.
const HZ = 430;
const groups = [
  group({ x: 800, y: 500 + 640000 / 70 }, { vertical: true, n: 40, seed: 9 }),
  ...[{ x: -1400, y: HZ }, { x: 3000, y: HZ }, { x: 1250, y: HZ }, { x: -300, y: -100 }].map((vp, i) => group(vp, { seed: i + 2 })),
].map((g, i) => ({ ...g, name: `V${i + 1}` }));
const horizon = autoHorizon(groups, W, H, { regions: false });

function perspective(ticked) {
  const autoStrict = ticked.length < 2 ? null
    : { ...analyzeHorizon(ticked.map((i) => groups[i].vph), W, H), groups: ticked };
  const env = {
    state: { auto: { groups, horizon, segCount: 160, lens: null }, autoStrict, w: W, h: H },
    joinList: (a) => a.join(', '), groupBox: (g) => g.name, lensItem: () => null,
  };
  const items = lift(slice('function autoItems() {', '\n  return items;\n}\n'), 'autoItems', env).autoItems().filter((x) => x.check === 'perspective');
  const card = { id: 'perspective', ...plainCard('perspective', items), items };
  return { keys: items.map((x) => x.key), items, card, summary: overall(items) };
}

test('the scene has a real lead about V5, whatever is ticked', () => {
  assert.deepEqual(horizon.flagged, [4]);
  assert.deepEqual(perspective([]).keys, ['flag']);
  assert.match(perspective([]).items[0].text, /Tick On ground for the groups on the ground to test this strictly\.$/);
});

test('the lead stays when the groups ticked On ground pass', () => {
  const p = perspective([1, 2, 3]);
  assert.deepEqual(p.keys, ['strict-ok', 'flag']);
  assert.equal(p.items[1].box, 'V5');
  // It no longer asks for ticks that are there.
  assert.match(p.items[1].text, /V5 is not marked On ground, so the strict test leaves it out\.$/);
  assert.doesNotMatch(p.items[1].text, /Tick On ground/);
});

test('card, summary, report and copied text all carry both', () => {
  const { card, summary } = perspective([1, 2, 3]);
  assert.equal(card.status, 'lead');
  assert.equal(card.summary, "One group of lines doesn't point at the scene's horizon.");
  assert.match(card.body.join(' '), /The groups marked On ground do share one horizon\. This group is not among them\./);
  assert.equal(summary.title, 'One thing worth a closer look');
  const [f] = reportFindings([card]);
  assert.match(f.detail[0], /^Lead: lines in detected group V5/);
  assert.match(f.detail[1], /share one horizon/);
  const text = reportText({ name: 'a.jpg', w: W, h: H, summary, cards: [card] });
  assert.match(text, /One thing worth a closer look/);
  assert.match(text, /Lead: lines in detected group V5/);
});

test('nothing is listed twice when both speak about the same group', () => {
  const p = perspective([1, 2, 3, 4]);
  assert.deepEqual(p.keys, ['strict-bad']);
  assert.match(p.items[0].text, /Without V5, the others agree/);
});

test('a ticked group that passes the strict test carries no lead', () => {
  const env = perspective([1, 2, 3]);
  const strict = { status: 'ok', groups: [1, 2, 4], outliers: [] };
  const items = lift(slice('function autoItems() {', '\n  return items;\n}\n'), 'autoItems', {
    state: { auto: { groups, horizon, segCount: 160, lens: null }, autoStrict: strict, w: W, h: H },
    joinList: (a) => a.join(', '), groupBox: () => null, lensItem: () => null,
  }).autoItems();
  assert.deepEqual(items.map((x) => x.key), ['strict-ok']);
  assert.equal(env.card.status, 'lead');
});

test('on the photo the group with the lead stays red beside a strict pass', () => {
  const decl = slice('function drawAuto() {', '\n}\n').match(/const flagged = [^\n]+;/)[0];
  const red = (autoStrict, gi = 4) => new Function('state', 'g', 'gi', `${decl} return !!flagged;`)({ autoStrict }, groups2[gi], gi);
  const groups2 = groups.map((g, i) => ({ ...g, flagged: i === 4 }));
  assert.equal(red(null), true);
  assert.equal(red({ status: 'ok', groups: [1, 2, 3] }), true);
  assert.equal(red({ status: 'bad', groups: [1, 2, 3, 4] }), false);
  assert.equal(red(null, 1), false);
  // Two ticks test nothing yet: the card keeps the lead, and so does the photo.
  for (const ticked of [[1, 2], [1, 4]]) {
    const strict = { ...analyzeHorizon(ticked.map((i) => groups[i].vph), W, H), groups: ticked };
    assert.equal(strict.status, 'need-more');
    assert.deepEqual(perspective(ticked).keys, ['flag']);
    assert.equal(red(strict), true);
  }
});
