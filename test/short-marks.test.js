// Short marks: a point can only be placed to within a pixel or two on the
// screen, so the shorter a mark, the less its direction is known. The checks
// allow for that by the mark's length and the zoom its points were placed at,
// and when hardly any mark is long enough, agreement is no pass.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { widen } from '../src/snap.js';
import { analyzeShadows, wedgeHalfPlanes } from '../src/solver.js';
import { analyzeGroup } from '../src/perspective.js';
import { serialize, parseAnalysis } from '../src/report.js';
import { plainCard } from '../src/cards.js';
import { overall, shortText } from '../src/plain.js';

const W = 4000, H = 3000, size = W;
const C = { x: W / 2, y: H / 2 };

function rng(seed) {
  let s = seed;
  const u = () => (s = (s * 16807) % 2147483647) / 2147483647;
  return { u, g: () => Math.sqrt(-2 * Math.log(u())) * Math.cos(2 * Math.PI * u()) };
}

/** n marks aimed at one point, each point off by `noise`; the first turned. */
function scene(r, n, lo, hi, noise, turn = 0) {
  const a = r.u() * 2 * Math.PI, d = W * 0.6 * 10 ** (r.u() * 1.3);
  const v = { x: C.x + Math.cos(a) * d, y: C.y + Math.sin(a) * d };
  const out = [];
  while (out.length < n) {
    const m = { x: W * (0.05 + 0.9 * r.u()), y: H * (0.05 + 0.9 * r.u()) };
    const len = lo + r.u() * (hi - lo);
    if (Math.hypot(v.x - m.x, v.y - m.y) < len * 0.7) continue;
    const t = Math.atan2(v.y - m.y, v.x - m.x) + (out.length ? 0 : (turn * Math.PI) / 180);
    const p = (k) => ({ x: m.x + k * Math.cos(t) * len / 2 + r.g() * noise, y: m.y + k * Math.sin(t) * len / 2 + r.g() * noise, px: noise });
    out.push([p(-1), p(1)]);
  }
  return out;
}
const CHECK = {
  shadows: (sc, s) => !analyzeShadows(sc.map(([p, q]) => ({ s: p, o: q, deg: 3 })), C, { quick: true, size: s }).consistent,
  reflections: (sc, s) => analyzeGroup(sc.map(([a, b]) => ({ a, b, deg: 2 })), W, H, { oriented: true, size: s }).status === 'bad',
  lines: (sc, s) => analyzeGroup(sc.map(([a, b]) => ({ a, b, deg: 1 })), W, H, { size: s }).status === 'bad',
};
function rate(kind, s, ...of) {
  const r = rng(11);
  let bad = 0;
  for (let i = 0; i < 40; i++) if (CHECK[kind](scene(r, ...of), s)) bad++;
  return bad / 40;
}

for (const kind of Object.keys(CHECK)) {
  test(`${kind}: short marks on a genuine photo are no longer called inconsistent`, () => {
    assert.ok(rate(kind, undefined, 5, 60, 150, 4) > 0.3, 'the fixed tolerance alone raises false alarms');
    assert.ok(rate(kind, size, 5, 60, 150, 4) <= 0.05);
    assert.ok(rate(kind, size, 5, 150, 400, 10) <= 0.05);
  });

  test(`${kind}: long marks catch a turned mark as often as before`, () => {
    for (const turn of [20, 45, 90]) {
      assert.ok(rate(kind, size, 5, 400, 2000, 4, turn) >= rate(kind, undefined, 5, 400, 2000, 4, turn) - 0.03, `${turn} degrees`);
    }
  });
}

const mark = (len, px) => ({ a: { x: 0, y: 0, ...(px && { px }) }, b: { x: len, y: 0, ...(px && { px }) }, deg: 2 });
const degOf = (k, s = size) => widen([k], s).marks[0].deg;

test('the allowance is three pixels over the length, combined with the tolerance', () => {
  assert.ok(Math.abs(degOf(mark(120, 4)) - Math.hypot(2, Math.atan(0.1) * 180 / Math.PI)) < 1e-9);
  // A long mark keeps its tolerance, to a twentieth of a degree.
  assert.ok(degOf(mark(1000, 4)) - 2 < 0.2 && degOf(mark(2000, 4)) - 2 < 0.05);
  // Zooming in before placing the points makes the check stricter.
  assert.ok(degOf(mark(120, 1)) < degOf(mark(120, 4)));
});

test('without a stored zoom the picture size stands in, never the screen', () => {
  assert.equal(degOf(mark(120)), degOf(mark(120, 4)));
  assert.equal(degOf(mark(120), 500), degOf(mark(120, 1), 500));
});

test('a zoom from a file is kept to what a screen can show', () => {
  assert.equal(degOf(mark(120, 1e300)), degOf(mark(120, 20)));
  assert.equal(degOf(mark(120, 1e-9)), degOf(mark(120, 1)));
  for (const px of [NaN, -3, 'x']) assert.equal(degOf(mark(120, px)), degOf(mark(120)));
  assert.equal(parseAnalysis({ format: 'photo-physics/1', reflections: [{ object: { x: 0, y: 0, px: 'x' }, reflection: { x: 9, y: 0, px: -1 } }] }).reflections[0].a.px, undefined);
});

test('a saved analysis opened elsewhere keeps the zoom, so the answer is the same', () => {
  const k = { a: { x: 1, y: 2, px: 10 / 3 }, b: { x: 90, y: 2, px: 0.2 }, deg: 2 };
  const s = { s: k.a, o: k.b, deg: 3 };
  const file = serialize({ name: 'a.jpg', w: W, h: H, constraints: [s, { type: 'attached', p: k.a, n: k.b, deg: 5 }], groups: [{ name: 'A', color: '#ffffff', segments: [k] }], reflections: [k] });
  const back = parseAnalysis(JSON.parse(JSON.stringify(file)));
  const px = (m) => [m.a || m.s || m.p, m.b || m.o || m.n].map((p) => p.px);
  for (const m of [...back.shadows, ...back.reflections, ...back.groups[0].segments]) assert.deepEqual(px(m), [3.33, 1]);
  assert.ok(Math.abs(degOf(back.reflections[0]) - degOf(k)) < 0.01);
  // A file saved before keeps no zoom, and opens as it did.
  assert.deepEqual(parseAnalysis({ format: 'photo-physics/1', reflections: [{ object: { x: 1, y: 2 }, reflection: { x: 3, y: 4 } }] }).reflections[0].a, { x: 1, y: 2 });
});

const fan = (len, n = 4) => Array.from({ length: n }, (_, i) => {
  const m = { x: 600 + i * 800, y: 2400 - (i % 2) * 900 }, t = Math.atan2(-900 - m.y, 2100 - m.x);
  return [m, { x: m.x + Math.cos(t) * len, y: m.y + Math.sin(t) * len }];
});

test('too few long marks: agreement is no pass, and fixes no vanishing point', () => {
  const sh = (len) => analyzeShadows(fan(len).map(([s, o]) => ({ s, o, deg: 3 })), C, { size });
  assert.equal(sh(60).why, 'weak');
  assert.equal(sh(60).consistent, true);
  assert.equal(sh(400).why, undefined);
  for (const oriented of [false, true]) {
    const g = (len) => analyzeGroup(fan(len).map(([a, b]) => ({ a, b, deg: 1 })), W, H, { oriented, size });
    assert.deepEqual([g(60).status, g(60).why, g(60).vph], ['need-more', 'weak', null]);
    assert.equal(g(400).status, 'ok');
  }
  // Three long marks are a test, whatever short ones stand beside them.
  const mixed = [...fan(400, 3), fan(60)[3]].map(([s, o]) => ({ s, o, deg: 3 }));
  assert.equal(analyzeShadows(mixed, C, { size }).why, undefined);
});

test('a clash between short marks is still a clash', () => {
  const ks = fan(60).map(([s, o]) => ({ s, o, deg: 3 }));
  ks[0] = { s: ks[0].o, o: { x: ks[0].o.x + 60, y: ks[0].o.y + 40 }, deg: 3 };
  assert.equal(analyzeShadows(ks, C, { size }).consistent, false);
});

const ITEMS = {
  shadows: { check: 'shadows', key: 'two', status: 'info', data: { weak: true } },
  lines: { check: 'lines', key: 'need', status: 'info', data: { weak: true, group: 'A' } },
  reflections: { check: 'reflections', key: 'need', status: 'info', data: { weak: true } },
};

test('the card and the summary say the marks are too short, and what helps', () => {
  for (const [id, it] of Object.entries(ITEMS)) {
    const c = plainCard(id, [it], { count: 4 });
    assert.equal(c.status, 'info', id);
    assert.match(c.summary, /too short/, id);
    assert.match(c.body.join(' '), /a mismatch could pass too.*zoom in/, id);
    const s = overall([it], { manual: true });
    assert.equal(s.title, 'Marks too short to test');
    assert.match(s.sub, /longer .*zoom in/, id);
  }
  assert.equal(shortText([ITEMS.shadows]), 'Shadows need longer marks before they can be tested.');
  assert.equal(shortText([ITEMS.lines]), 'Group A needs longer lines before it can be tested.');
  assert.equal(shortText(Object.values(ITEMS)), 'Group A, the reflections and the shadows need more or longer marks before they can be tested.');
});

test('one group that passes does not hide that another is too short', () => {
  const c = plainCard('lines', [{ check: 'lines', key: 'ok', status: 'ok' }, ITEMS.lines]);
  assert.match(c.body.join(' '), /too short/);
});

test('the app stores the zoom with every placed point and passes the picture size', () => {
  const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
  assert.match(src, /function refine\(p\) \{\n  p = \{ \.\.\.p, px: 1 \/ state\.view\.scale \};/);
  assert.equal(src.match(/analyzeShadows\(/g).length, src.match(/analyzeShadows\([^\n]*size/g).length);
  assert.match(src, /analyzeGroup\([^\n]*size/);
  assert.match(src, /const copy = \(p\) => \(\{ \.\.\.p \}\);/);
});

// ---------- found in review: what counts as long, and very short marks ----------

const APP = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
/** A mark `len` long from (x, y) towards one point, turned by `turn` degrees. */
const aimed = (x, y, len, turn = 0) => {
  const t = Math.atan2(-900 - y, 2100 - x) + (turn * Math.PI) / 180;
  return [{ x, y }, { x: x + Math.cos(t) * len, y: y + Math.sin(t) * len }];
};
const shadowsOf = (ms) => analyzeShadows(ms.map(([s, o]) => ({ s, o, deg: 3 })), C, { size });
const groupOf = (ms, oriented = false) => analyzeGroup(ms.map(([a, b]) => ({ a, b, deg: 1 })), W, H, { oriented, size });
const LONG = [aimed(600, 2400, 800), aimed(2000, 2500, 800), aimed(3400, 2300, 800)];

test('long marks along one line count once, as everywhere else', () => {
  // Three pieces of one edge.
  const [p, q] = LONG[0], at = (k) => ({ x: p.x + (q.x - p.x) * k, y: p.y + (q.y - p.y) * k });
  const ms = [[at(0), at(1)], [at(0.1), at(1.1)], [at(0.2), at(1.2)], aimed(2000, 2500, 40), aimed(3400, 2300, 40)];
  assert.equal(shadowsOf(ms).why, 'weak');
  for (const oriented of [false, true]) assert.deepEqual([groupOf(ms, oriented).status, groupOf(ms, oriented).why], ['need-more', 'weak']);
  // With two other long marks beside them it is a test.
  assert.equal(shadowsOf([...ms, LONG[1], LONG[2]]).why, undefined);
  assert.equal(groupOf([...ms, LONG[1], LONG[2]]).status, 'ok');
});

test('a group whose agreeing lines are too short gives the horizon no point, also beside an odd line', () => {
  const short = [aimed(600, 2400, 60), aimed(1500, 2500, 60), aimed(2600, 2300, 60), aimed(3400, 2100, 60)];
  const r = groupOf([...short, aimed(1000, 1500, 900, 40)]);
  // The mismatch is still reported, and the odd line named.
  assert.deepEqual([r.status, r.outliers, r.vph], ['bad', [4], null]);
  assert.ok(groupOf([...LONG, aimed(1300, 2100, 800), aimed(1000, 1500, 900, 40)]).vph);
});

test('a mark shorter than its allowance is judged and drawn at the same width', () => {
  // 4 photo pixels long, each end up to 6 off: ±71.6°, or ±71.7° with the tolerance.
  for (const turn of [0, 50, 70]) assert.equal(shadowsOf([...LONG, aimed(1200, 2000, 4, turn)]).consistent, true, `${turn} degrees`);
  assert.equal(shadowsOf([...LONG, aimed(1200, 2000, 4, 95)]).consistent, false);
  // The widest wedge the solver uses is the widest one drawn.
  const from = APP.indexOf('function wedgePolygon('), code = APP.slice(from, APP.indexOf('\n}\n', from) + 3);
  const draw = new Function(`${code} return wedgePolygon;`)();
  const s = { x: 0, y: 0 }, o = { x: 1, y: 0 };
  for (const deg of [3, 30, 72, 90, 95]) {
    const [, p] = draw({ s, o, deg }, false, 1);
    const h = wedgeHalfPlanes(s, o, deg)[0];
    assert.ok(Math.abs(h.nx * p.x + h.ny * p.y - h.c) < 1e-9, `${deg} degrees`);
  }
});

test('the hint for an attached shadow does not ask for a mark too short to test', () => {
  const near = [[600, 2400], [2000, 2500], [3400, 2300]].map(([x, y]) => aimed(x, y, 80)); // 20 screen pixels
  assert.equal(analyzeShadows(near.map(([p, n]) => ({ type: 'attached', p, n, deg: 5 })), C, { size }).why, 'weak');
  for (const f of ['src/app.js', 'src/plain.js', 'index.html', 'README.md']) {
    assert.doesNotMatch(readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'), /a short way (from it|into the lit)/, f);
  }
});

// ---------- a pass names the marks it did not test ----------

const cut = (from, to) => { const i = APP.indexOf(from), j = APP.indexOf(to, i); assert.ok(i >= 0 && j > i, from); return APP.slice(i, j + to.length); };
/** The app's own item, hint and card for these marks of one check. */
function said(kind, ms) {
  const env = { state: { constraints: [], groups: [], reflections: [], mode: kind === 'reflections' ? 'reflect' : kind === 'shadows' ? 'shadow' : 'lines', activeGroup: 0 }, hzNews: '' };
  const segs = (deg) => ms.map(([a, b]) => ({ a, b, deg }));
  const fit = (deg, oriented) => ({ ...analyzeGroup(segs(deg), W, H, { oriented, size }), dead: ms.flatMap(([a, b], i) => (a.x === b.x && a.y === b.y ? [i] : [])) });
  if (kind === 'shadows') Object.assign(env.state, { constraints: ms.map(([s, o]) => ({ s, o, deg: 3 })), shadowResult: shadowsOf(ms) });
  if (kind === 'lines') Object.assign(env.state, { groups: [{ name: 'A', segments: segs(1) }], groupResults: [fit(1, false)] });
  if (kind === 'reflections') Object.assign(env.state, { reflections: segs(2), reflResult: fit(2, true) });
  const code = `const shadowBox = () => null, shadowLightBox = shadowBox, groupBox = shadowBox, segBox = shadowBox, coarse = {};
    ${cut('const label = (n) =>', ';\n')}${cut('function joinList(', '\n}\n')}${cut('const tooShort = ', '`;\n')}${cut('const shortNote = ', '`;\n')}
    const items = [];
    ${cut('  const sr = state.shadowResult;\n  // Pairs with both points on one spot', 'box: shadowBox(sr.conflict) });\n  }\n')}
    ${cut('  state.groups.forEach((g, gi) => {', '\n  });\n')}
    ${cut('  const rr = state.reflResult;\n  if (rr) {', '\n  }\n')}
    ${cut('function markResultText(status) {', '\n}\n')}
    return { items, hint: items[0].status === 'ok' ? markResultText('ok') : '' };`;
  const { items, hint } = new Function('state', 'hzNews', code)(env.state, env.hzNews);
  assert.equal(items.length, 1);
  const card = plainCard(kind, items, { count: ms.length });
  return { item: items[0], hint, card, all: [items[0].text, hint, card.summary, card.print || '', ...card.body].join(' ') };
}
const NAME = { shadows: 'S', lines: 'A', reflections: 'R' };

for (const kind of Object.keys(NAME)) {
  const id = NAME[kind];
  test(`${kind}: a pass names a short mark beside three long ones, and does not count it`, () => {
    // 10 screen pixels long and turned: far too short to show the mismatch.
    const { item, hint, card, all } = said(kind, [...LONG, aimed(1300, 2100, 40, 15)]);
    assert.equal(item.status, 'ok', 'the three long marks do agree');
    const note = `${id}4 is too short to test, so this says nothing about it. Mark it again zoomed in.`;
    for (const t of [item.text, hint, card.body.join(' ')]) assert.ok(t.includes(note), t);
    assert.match(item.text, /the 3 (lines from objects to their reflections )?long enough to test/);
    assert.match(hint, /the 3 (shadows |reflections )?long enough to test/i);
    assert.match(card.summary, /long enough to test/);
    assert.doesNotMatch(all, /\ball 4|All the marked|Each group meets|inconsistent|do(es)? not meet|don.t meet|cannot/i);
  });

  test(`${kind}: several short marks are all named; one with both points on one spot is not`, () => {
    const p = { x: 2500, y: 2000 };
    const { item } = said(kind, [aimed(1300, 2100, 40), ...LONG, aimed(2700, 2100, 40), [p, p]]);
    assert.equal(item.status, 'ok');
    assert.match(item.text, /the 3 /);
    assert.ok(item.text.endsWith(` ${id}1 and ${id}5 are too short to test, so this says nothing about them. Mark them again zoomed in.`), item.text);
  });

  test(`${kind}: with every mark long the words are as before`, () => {
    const { item, hint, card, all } = said(kind, [...LONG, aimed(1300, 2100, 800)]);
    assert.equal(item.status, 'ok');
    assert.doesNotMatch(all, /long enough|too short|zoomed/);
    assert.deepEqual([item.text.replace(/ in front of .*/, ''), hint, card.summary, card.body[0].replace(/ The green .*| It can .*/, '')], {
      shadows: ['Shadows: all 4 can come from one light source', 'All 4 shadows fit one light. Add more, or click Done.', 'The marked shadows fit one light.', 'All 4 marked shadows can come from one light.'],
      lines: ['Lines A: all 4 meet at one vanishing point.', 'Lines A: all 4 meet at one point. Add more, or click Done.', 'Your lines agree.', 'Each group meets at one point, and the groups marked On ground share one horizon where enough of them are marked.'],
      reflections: ['Reflections: all 4 lines from objects to their reflections meet at one point, as one flat surface requires.', 'All 4 reflections fit one flat surface. Add more, or click Done.', 'The marked reflections fit one flat surface.', 'Every marked object-to-reflection line meets at one point, as one flat surface requires.'],
    }[kind]);
    assert.equal(card.body.length, 1);
  });
}

test('when only the horizon passed, the card asks for lines that are long enough', () => {
  const c = plainCard('lines', [{ check: 'lines', key: 'hz-ok', status: 'ok' }, ITEMS.lines]);
  assert.match(c.body.join(' '), /each group still needs at least three lines that are long enough\.$/);
});
