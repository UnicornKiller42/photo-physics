// Opening a saved analysis that is damaged or made to hurt: too many marks,
// points far off, lists that are not lists, unknown shadow kinds, a huge
// file or name. Each gets a readable message or a safe value, and a file at
// the limits is still quick to check.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { serialize, parseAnalysis, matchAutoTicks, FORMAT, LIMITS, MAX_COORD } from '../src/report.js';
import { clipText, cleanText, graphemes, isolate, groupName } from '../src/plain.js';
import { analyzeShadows } from '../src/solver.js';
import { analyzeGroup, analyzeHorizon } from '../src/perspective.js';
import { createHistory, snapshotMarks, sameMarks } from '../src/history.js';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');

/** The message parseAnalysis throws, checked to be a plain Error. */
function refusal(data) {
  let err = null;
  try { parseAnalysis({ format: FORMAT, ...data }); } catch (e) { err = e; }
  assert.ok(err, `refused: ${JSON.stringify(data).slice(0, 80)}`);
  assert.equal(err.constructor, Error);
  return err.message;
}

const cast = (i = 0) => ({ kind: 'cast', shadow: { x: i, y: 900 }, object: { x: i, y: 800 }, tolerance: 3 });
const refl = (i = 0) => ({ object: { x: i, y: 10 }, reflection: { x: i, y: 90 }, tolerance: 2 });
const line = (i = 0) => ({ a: { x: i, y: 0 }, b: { x: i + 5, y: 100 }, tolerance: 1 });
const many = (n, f) => Array.from({ length: n }, (_, i) => f(i));

test('limits are far above what anyone marks by hand', () => {
  assert.deepEqual(LIMITS, { shadows: 500, reflections: 40, lineGroups: 200, linesPerGroup: 30, lines: 300, detectedOnGround: 64 });
});

test('a file at the limits opens; one mark more is refused with a plain message', () => {
  const at = parseAnalysis({
    format: FORMAT,
    shadows: many(LIMITS.shadows, cast),
    reflections: many(LIMITS.reflections, refl),
    lineGroups: many(10, (g) => ({ name: groupName(g), lines: many(LIMITS.linesPerGroup, line) })),
    detectedOnGround: many(LIMITS.detectedOnGround, (i) => ({ name: `V${i + 1}`, direction: [1, i, 1] })),
  });
  assert.equal(at.shadows.length, 500);
  assert.equal(at.groups.reduce((n, g) => n + g.segments.length, 0), 300);
  assert.match(refusal({ shadows: many(501, cast) }), /more than 500 shadows/);
  assert.match(refusal({ reflections: many(41, refl) }), /more than 40 reflections/);
  assert.match(refusal({ lineGroups: many(201, () => ({ lines: [] })) }), /more than 200 line groups/);
  assert.match(refusal({ lineGroups: [{ lines: many(31, line) }] }), /more than 30 lines in one group/);
  assert.match(refusal({ lineGroups: many(11, () => ({ lines: many(30, line) })) }), /more than 300 lines/);
  assert.match(refusal({ detectedOnGround: many(65, () => ({ direction: [1, 0, 1] })) }), /more than 64 On ground ticks/);
  // 200 empty groups are fine.
  assert.equal(parseAnalysis({ format: FORMAT, lineGroups: many(200, () => ({ lines: [] })) }).groups.length, 200);
});

test('a file at the limits stays quick to check', () => {
  // The slowest shapes measured: shadows that all agree but two, and
  // groups of random lines, so every leave-one-out search runs.
  const c = { x: 2000, y: 1500 };
  const ks = many(LIMITS.shadows - 2, (i) => ({ s: { x: (i * 7) % 4000, y: 2900 }, o: { x: (i * 7) % 4000, y: 2800 }, deg: 3 }));
  ks.push({ s: { x: 0, y: 100 }, o: { x: 0, y: 200 }, deg: 3 }, { s: { x: 100, y: 900 }, o: { x: 200, y: 900 }, deg: 3 });
  let s = 3;
  const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const seg = () => {
    const x = r() * 4000, y = r() * 3000, a = r() * 6.28;
    return { a: { x, y }, b: { x: x + 80 * Math.cos(a), y: y + 80 * Math.sin(a) }, deg: 5 };
  };
  const groups = many(LIMITS.lines / LIMITS.linesPerGroup, () => many(LIMITS.linesPerGroup, seg));
  const t = performance.now();
  analyzeShadows(ks, c);
  const vphs = groups.map((g) => analyzeGroup(g, 4000, 3000).vph).filter(Boolean);
  analyzeGroup(many(LIMITS.reflections, seg), 4000, 3000, { oriented: true });
  analyzeHorizon(many(LIMITS.lineGroups, (i) => [(i * 397) % 20000 - 10000, (i * 131) % 4000 - 2000, 1000]), 4000, 3000);
  assert.ok(vphs.length > 0);
  // About half a second on a laptop; the bound is loose for slow machines.
  assert.ok(performance.now() - t < 5000, `took ${performance.now() - t} ms`);
});

test('a list that is not a list is refused; a missing or null one is empty', () => {
  for (const bad of [{}, 7, false, 'shadows', true]) {
    assert.match(refusal({ shadows: bad }), /invalid list of shadows/);
    assert.match(refusal({ reflections: bad }), /invalid list of reflections/);
    assert.match(refusal({ lineGroups: bad }), /invalid list of line groups/);
    assert.match(refusal({ lineGroups: [{ lines: bad }] }), /invalid list of lines/);
    assert.match(refusal({ detectedOnGround: bad }), /invalid list of On ground ticks/);
  }
  const p = parseAnalysis({ format: FORMAT, shadows: null, reflections: undefined, lineGroups: [{}] });
  assert.deepEqual([p.shadows, p.reflections, p.groups[0].segments], [[], [], []]);
  // No ticks saved: the ticks are left alone, which is not "none ticked".
  assert.equal(p.autoGround, null);
  assert.equal(parseAnalysis({ format: FORMAT, detectedOnGround: null }).autoGround, null);
  assert.deepEqual(parseAnalysis({ format: FORMAT, detectedOnGround: [] }).autoGround, []);
});

test('points must lie within a million pixels', () => {
  const at = parseAnalysis({ format: FORMAT, shadows: [{ kind: 'cast', shadow: { x: MAX_COORD, y: -MAX_COORD }, object: { x: 0, y: 0 } }] });
  assert.deepEqual(at.shadows[0].s, { x: 1e6, y: -1e6 });
  for (const v of [1e6 + 1, -1e7, 1e308, Infinity, NaN, '5']) {
    assert.match(refusal({ reflections: [{ object: { x: v, y: 0 }, reflection: { x: 1, y: 1 } }] }), /invalid point/);
  }
});

test('saving never writes null for a point', () => {
  const k = (x) => ({ s: { x, y: 1 }, o: { x: 2, y: 3 }, deg: 3 });
  const saved = JSON.parse(JSON.stringify(serialize({ name: 'a', w: 10, h: 10, hash: null, constraints: [k(1e307), k(-Infinity), k(NaN), k(12.345), k(undefined)], groups: [], reflections: [] })));
  assert.deepEqual(saved.shadows.map((s) => s.shadow.x), [1e6, -1e6, 0, 12.35, 0]);
  assert.equal(parseAnalysis(saved).shadows.length, 5);
});

test('shadows of an unknown kind are refused; cast, attached and no kind load', () => {
  assert.match(refusal({ shadows: [{ ...cast(), kind: 'ambient' }] }), /unknown kind/);
  assert.match(refusal({ shadows: [{ ...cast(), kind: null }] }), /unknown kind/);
  const { kind, ...old } = cast();
  const p = parseAnalysis({ format: FORMAT, shadows: [cast(), old, { kind: 'attached', point: { x: 1, y: 1 }, litSide: { x: 2, y: 2 }, tolerance: 5 }] });
  assert.deepEqual(p.shadows.map((k) => k.type || 'cast'), ['cast', 'cast', 'attached']);
});

test('On ground is ticked only by true', () => {
  const p = parseAnalysis({ format: FORMAT, lineGroups: ['yes', 1, 'false', {}, true].map((flat) => ({ flat, lines: [] })) });
  assert.deepEqual(p.groups.map((g) => g.flat), [false, false, false, false, true]);
});

test('a long photo name is cut on opening, and a strange format is cleaned before it is cut', () => {
  const p = parseAnalysis({ format: FORMAT, image: { name: 'x'.repeat(100000) } });
  assert.equal(p.image.name.length, 1000);
  // Forty invisible characters first: the visible text still shows.
  const msg = refusal({ format: `${'⁠'.repeat(40)}real/2` });
  assert.equal(msg, 'Unsupported analysis format: real/2');
  assert.equal(refusal({ format: 'y'.repeat(5e6) }).length, 'Unsupported analysis format: '.length + 40);
});

test('clipText cuts a huge text quickly and the same as before for short ones', () => {
  const old = (s, n) => {
    const t = String(s);
    if (t.length <= n) return t;
    const seg = graphemes(t);
    return seg.length > n ? `${seg.slice(0, n - 1).join('')}…` : t;
  };
  const family = '\u{1F468}‍\u{1F469}‍\u{1F467}';
  for (const s of ['short', 'x'.repeat(320), `ab${family.repeat(30)}cd`, `${'é'.repeat(100)}`, '\u{1F600}'.repeat(160)]) {
    assert.equal(clipText(s, 40), old(s, 40), s.slice(0, 20));
  }
  const t = performance.now();
  const big = clipText('x'.repeat(2e7), 48);
  assert.ok(performance.now() - t < 500);
  assert.equal(big, `${'x'.repeat(47)}…`);
  // One giant character (a letter with thousands of marks) is not split: it goes.
  assert.equal(clipText(`ab${'́'.repeat(5000)}`, 10), 'a…');
  // A cut inside an emoji drops its half.
  const emo = clipText(`${'x'.repeat(79)}${'\u{1F600}'.repeat(10)}`, 10);
  assert.equal(emo, `${'x'.repeat(9)}…`);
  assert.doesNotMatch(clipText(`${'\u{1F600}'.repeat(500)}`, 7), /[\ud800-\udbff](?![\udc00-\udfff])/);
});

// ---------- in the app ----------

function slice(from, to) {
  const a = src.indexOf(from);
  assert.ok(a >= 0, `src/app.js contains ${from}`);
  const b = src.indexOf(to, a);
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

function app({ w = 800, h = 600, hash = null } = {}) {
  const env = {
    hints: [],
    loadSeq: 1,
    settledSeq: 1,
    state: { img: {}, fileRun: 1, anaRun: 0, hashPromise: Promise.resolve(hash), w, h, mode: 'view', constraints: [], groups: [], reflections: [], activeGroup: 0 },
    reportMod: { parseAnalysis, matchAutoTicks },
    groupName,
    perspMod: { LINE_DEG: 1 },
    REFL_DEG: 2,
    setHint: (t) => env.hints.push(t),
    marksKey: () => '',
    marksHistory: createHistory(),
    snapshotMarks,
    sameMarks,
    clipText,
    cleanText,
    isolate,
  };
  const api = lift([
    slice('const GROUP_COLORS = ', ';\n'),
    'const takeMarks = () => snapshotMarks(state);',
    slice('function joinList(', '\n}\n'),
    slice('function addGroup() {', '\n}\n'),
    slice('function groupLook(groups) {', '\n}\n'),
    slice('function applyMarks(preset) {', '\n}\n'),
    slice('function commit(before, label) {', '\n}\n'),
    slice('function scalePreset(preset, sx, sy) {', '\n}\n'),
    slice('async function loadAnalysisFile(file) {', '\n}\n'),
    slice('function applyAutoTicks() {', '\n}\n'),
  ].join('\n'), 'loadAnalysisFile, applyAutoTicks', env);
  const open = (data, size) => api.loadAnalysisFile({ size, text: async () => JSON.stringify(data) });
  return { env, state: env.state, open, ...api };
}

const HASH = 'a'.repeat(64);

test('a file over 5 MB is not read', async () => {
  const a = app();
  let read = false;
  await a.loadAnalysisFile({ size: 5 * 1024 * 1024 + 1, text: async () => { read = true; return '{}'; } });
  assert.equal(read, false);
  assert.match(a.env.hints[0], /too large .*over 5 MB/);
});

test('the photo the fingerprint names is never rescaled', async () => {
  const a = app({ w: 800, h: 600, hash: HASH });
  await a.open({ format: FORMAT, image: { name: 'x.jpg', width: 400, height: 300, sha256: HASH }, shadows: [cast(100)] });
  assert.deepEqual(a.state.constraints[0].s, { x: 100, y: 900 });
  // Kept as saved, but the size it gives differs, so the marks are to be checked.
  assert.deepEqual(a.env.hints, ['Analysis loaded. The file matches, but the analysis was saved with the photo at another size (it may be turned). Check that the marks line up.']);
  // Another file of the same shape is still scaled.
  const b = app({ w: 800, h: 600, hash: 'b'.repeat(64) });
  await b.open({ format: FORMAT, image: { name: 'x.jpg', width: 400, height: 300, sha256: HASH }, shadows: [cast(100)] });
  assert.deepEqual(b.state.constraints[0].s, { x: 200, y: 1800 });
  assert.match(b.env.hints[0], /copy of another size/);
});

test('marks that scaling would push past a million pixels stay as saved', async () => {
  const a = app({ w: 8000, h: 6000 });
  const far = { kind: 'cast', shadow: { x: 5e5, y: 0 }, object: { x: 0, y: 0 } };
  await a.open({ format: FORMAT, image: { width: 400, height: 300 }, shadows: [far] });
  assert.deepEqual(a.state.constraints[0].s, { x: 5e5, y: 0 });
  assert.match(a.env.hints[0], /made on a photo of another size/);
  assert.ok(a.state.constraints.every((k) => Math.abs(k.s.x) <= MAX_COORD));
});

test('a name in right-to-left script is isolated in the message', async () => {
  const a = app({ hash: 'b'.repeat(64) });
  await a.open({ format: FORMAT, image: { name: 'صورة.jpg', sha256: HASH } });
  assert.ok(a.env.hints[0].includes('(⁨صورة.jpg⁩)'), a.env.hints[0]);
});

test('missed ticks: each name once, and only up to five names', () => {
  const groups = [{ name: 'V1', vph: new Float64Array([1, 0, 0]) }];
  const run = (names) => {
    const a = app();
    a.state.auto = { groups: groups.map((g) => ({ ...g })) };
    a.state.autoPending = names.map((name) => ({ name, vph: [0, 1, 0] }));
    return a.applyAutoTicks();
  };
  assert.match(run(['V2', 'V2', 'V3']), /^3 saved On ground ticks on V2 and V3 match none/);
  const six = run(['V2', 'V3', 'V4', 'V5', 'V6', 'V7']);
  assert.match(six, /^6 saved On ground ticks match none/);
  assert.match(run(['V2', 'V3', 'V4', 'V5', 'V6']), / on V2, V3, V4, V5 and V6 match/);
  assert.ok(run(many(64, (i) => `V${i + 2}`)).length < 200);
});

test('a format of hidden characters only says the format is missing or unreadable', () => {
  for (const format of ['‮⁦\u0007', '‏‎', '', '   ']) {
    assert.equal(refusal({ format }), 'The analysis format is missing or unreadable.', JSON.stringify(format));
  }
});

/** How deep [ and { nest in a JSON text, outside strings. */
function depth(text) {
  let d = 0, max = 0;
  for (const m of text.matchAll(/"(?:[^"\\]|\\.)*"|[[{\]}]/g)) {
    if (m[0] === '[' || m[0] === '{') max = Math.max(max, ++d);
    else if (m[0] === ']' || m[0] === '}') d--;
  }
  return max;
}

test('a saved analysis nests 6 deep, far below the 64 a file may use', () => {
  const k = { s: { x: 1, y: 2 }, o: { x: 3, y: 4 }, deg: 3 };
  const g = { name: 'A', color: '#123456', dots: false, flat: true, segments: [{ a: { x: 0, y: 0 }, b: { x: 1, y: 1 }, deg: 1 }] };
  const data = serialize({ name: 'x', w: 10, h: 10, hash: HASH, constraints: [k, { type: 'attached', p: k.s, n: k.o, deg: 5 }], groups: [g], reflections: [{ a: k.s, b: k.o, deg: 2 }], autoGround: [{ name: 'V1', vph: [1, 0, 0] }] });
  assert.equal(depth(JSON.stringify(data)), 6);
  assert.match(src, /if \(\+\+d > 64\) throw new Error\('That file is not a Photo Physics analysis\.'\)/);
});

test('a file nested too deep is refused before JSON.parse, quickly', async () => {
  const parse = JSON.parse;
  let parsed = 0;
  JSON.parse = (...args) => { parsed++; return parse(...args); };
  try {
    for (const text of ['['.repeat(5e6 - 1), `{"a":${'['.repeat(65)}${']'.repeat(65)}}`, `${'[{"x":'.repeat(40)}1${'}]'.repeat(40)}`]) {
      const a = app();
      const t0 = performance.now();
      await a.loadAnalysisFile({ size: text.length, text: async () => text });
      assert.ok(performance.now() - t0 < 500, 'scan is quick');
      assert.deepEqual(a.env.hints, ['That file is not a Photo Physics analysis.']);
    }
    assert.equal(parsed, 0);
  } finally {
    JSON.parse = parse;
  }
});

test('brackets inside strings and 64 levels do not count against a file', async () => {
  const a = app({ hash: 'b'.repeat(64) });
  await a.open({ format: FORMAT, image: { name: `${'[{'.repeat(200)}\\"[.jpg` }, shadows: [cast(1)], extra: JSON.parse(`${'['.repeat(63)}${']'.repeat(63)}`) });
  assert.equal(a.state.constraints.length, 1);
  // Unclosed or stray closing brackets are left to JSON.parse.
  for (const text of ['{"format": "x"]]]]', '[[[', `"${'['.repeat(100)}`]) {
    const b = app();
    await b.loadAnalysisFile({ size: text.length, text: async () => text });
    assert.deepEqual(b.env.hints, ['That file is not valid JSON.'], text);
  }
});

test('a file that names its photo but gives no size or fingerprint does not say it names none', async () => {
  for (const image of [{ name: 'IMG_1.jpg' }, { name: 'IMG_1.jpg', width: 400 }, { name: 'IMG_1.jpg', width: '800', height: '600' }]) {
    const a = app();
    await a.open({ format: FORMAT, image });
    assert.deepEqual(a.env.hints, ['Analysis loaded. It was made on IMG_1.jpg, but gives no size or fingerprint to compare. Check that the marks line up.']);
  }
  const b = app();
  await b.open({ format: FORMAT, image: { width: 400 } });
  assert.deepEqual(b.env.hints, ['Analysis loaded. It does not say which photo it was made on. Check that the marks line up.']);
});
