// Saved analyses and reports with real inputs: a save and open round trip
// keeps groups as they were, an analysis opened while marking lines leaves a
// group to draw into, a photo re-saved at another size gets its marks scaled,
// and a report with very many findings ends with its footer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { serialize, parseAnalysis, renderReport, FORMAT, MAX_PAGE_PIXELS } from '../src/report.js';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');

// A canvas stand-in that records the text drawn on it.
function fakeDom() {
  const texts = [];
  const ctx = new Proxy({}, {
    get(t, k) {
      if (k in t) return t[k];
      if (k === 'measureText') return (s) => ({ width: String(s).length * 18 });
      if (k === 'fillText') return (s, x, y) => texts.push({ s, x, y, h: ctx.canvas.height });
      return () => {};
    },
    set(t, k, v) { t[k] = v; return true; },
  });
  globalThis.Path2D = class { arc() {} roundRect() {} };
  globalThis.document = {
    createElement: () => ({ width: 0, height: 0, getContext() { ctx.canvas = this; return ctx; } }),
    createElementNS: () => ({ setAttribute() {}, children: [] }),
  };
  return texts;
}

test('a report with very many findings keeps its footer on the page', () => {
  const texts = fakeDom();
  // A file with a hundred line groups, each off: one long row per group.
  const items = Array.from({ length: 100 }, (_, i) => ({
    status: 'bad',
    text: `Lines X${i} do not meet at one point: ${Array.from({ length: 12 }, (_, j) => `X${i}${j} (off by 3.${j}°)`).join(', ')}.`,
  }));
  const cards = [{ id: 'lines', status: 'bad', summary: 'Some lines disagree.', items }];
  const figure = { width: 1000, height: 750 };
  const page = renderReport(figure, { name: 'many.jpg', w: 4000, h: 3000, hash: null, date: '', ids: [], summary: { status: 'bad', title: 'One thing doesn\'t add up', sub: '' }, cards });
  assert.ok(page.width * page.height <= MAX_PAGE_PIXELS);
  const drawn = texts.filter((t) => t.h === page.height);
  const site = drawn.find((t) => /github\.io/.test(t.s));
  assert.ok(site, 'the footer link is drawn');
  assert.ok(site.y < page.height, `footer at ${site.y} on a page ${page.height} tall`);
});

test('one row with thousands of lines is cut short, and says how many were left out', () => {
  const texts = fakeDom();
  const huge = `Lines A do not meet at one point: ${Array.from({ length: 3000 }, (_, j) => `A${j + 1} (off by 3.0°)`).join(', ')}.`;
  const items = [huge, ...Array.from({ length: 40 }, (_, i) => `Row ${i}.`)].map((text) => ({ status: 'bad', text }));
  const cards = [{ id: 'lines', status: 'bad', summary: '', items }];
  const page = renderReport({ width: 1000, height: 750 }, { name: 'a.jpg', w: 4000, h: 3000, ids: [], summary: { status: 'bad', title: 'x' }, cards });
  const drawn = texts.filter((t) => t.h === page.height);
  assert.ok(drawn.some((t) => /github\.io/.test(t.s) && t.y < page.height));
  assert.ok(drawn.some((t) => /more not shown/.test(t.s)) || drawn.some((t) => t.s === 'more'), 'says rows were left out');
});

// ---------- opening a saved analysis in the app ----------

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

const { groupName } = await import('../src/plain.js');
const { createHistory, snapshotMarks, sameMarks } = await import('../src/history.js');

function app({ mode = 'lines', w = 800, h = 600, hash = null } = {}) {
  const env = {
    hints: [],
    loadSeq: 1,
    settledSeq: 1,
    state: { img: {}, fileRun: 1, anaRun: 0, hashPromise: Promise.resolve(hash), w, h, mode, constraints: [], groups: [], reflections: [], activeGroup: 0 },
    reportMod: { parseAnalysis },
    groupName,
    perspMod: { LINE_DEG: 1 },
    REFL_DEG: 2,
    setHint: (t) => env.hints.push(t),
    marksKey: () => JSON.stringify([env.state.constraints, env.state.groups, env.state.reflections]),
    marksHistory: createHistory(),
    snapshotMarks,
    sameMarks,
    clipText: (s) => s,
    cleanText: (s) => String(s),
  };
  const api = lift([
    slice('const GROUP_COLORS = ', ';\n'),
    'const takeMarks = () => snapshotMarks(state);',
    slice('function addGroup() {', '\n}\n'),
    slice('function groupLook(groups) {', '\n}\n'),
    slice('function applyMarks(preset) {', '\n}\n'),
    slice('function commit(before, label) {', '\n}\n'),
    slice('function scalePreset(preset, sx, sy) {', '\n}\n'),
    slice('async function loadAnalysisFile(file) {', '\n}\n'),
  ].join('\n'), 'addGroup, loadAnalysisFile, GROUP_COLORS', env);
  const open = (data) => api.loadAnalysisFile({ text: async () => JSON.stringify(data) });
  return { env, state: env.state, open, ...api };
}

const seg = (x) => ({ a: { x, y: 10 }, b: { x: x + 50, y: 200 }, deg: 1 });

test('groups come back with their names, colours, dots and On ground ticks', async () => {
  const a = app();
  for (let i = 0; i < 8; i++) a.addGroup();
  a.state.groups.forEach((g, i) => { g.segments = [seg(i * 10)]; });
  a.state.groups[3].flat = true;
  // B and E removed: the others keep their names and looks.
  a.state.groups.splice(4, 1);
  a.state.groups.splice(1, 1);
  const saved = a.state.groups.map(({ name, color, dots, flat }) => ({ name, color, dots, flat }));
  const file = JSON.parse(JSON.stringify(serialize({ name: 'x.jpg', w: 800, h: 600, constraints: [], groups: a.state.groups, reflections: [] })));
  const b = app();
  await b.open(file);
  assert.deepEqual(b.state.groups.map(({ name, color, dots, flat }) => ({ name, color, dots, flat })), saved);
});

test('an old file, or one with names the app cannot use, gets names from the app', async () => {
  const b = app();
  await b.open({ format: FORMAT, lineGroups: ['A', 'S', 'A', 7].map((name) => ({ name, color: 'red', lines: [seg(0)] })) });
  assert.deepEqual(b.state.groups.map((g) => g.name), ['A', 'B', 'C', 'D']);
  assert.equal(new Set(b.state.groups.map((g) => `${g.color}${g.dots}`)).size, 4);
  assert.ok(b.state.groups.every((g) => b.GROUP_COLORS.includes(g.color)));
});

test('an analysis without line groups opened while marking lines leaves a group to draw into', async () => {
  const b = app({ mode: 'lines' });
  b.addGroup();
  await b.open({ format: FORMAT, shadows: [{ kind: 'cast', shadow: { x: 1, y: 2 }, object: { x: 3, y: 4 } }], lineGroups: [] });
  assert.equal(b.state.constraints.length, 1);
  assert.ok(b.state.groups[b.state.activeGroup], 'a group to add the next line to');
});

test('marks from the same photo at another size are scaled to this one', async () => {
  const b = app({ w: 1000, h: 750 });
  await b.open({
    format: FORMAT,
    image: { name: 'big.jpg', width: 4000, height: 3000, sha256: 'aa' },
    shadows: [{ kind: 'cast', shadow: { x: 400, y: 300 }, object: { x: 800, y: 3000 } }],
    lineGroups: [{ name: 'A', lines: [{ a: { x: 4000, y: 0 }, b: { x: 0, y: 3000 } }] }],
    reflections: [{ object: { x: 40, y: 80 }, reflection: { x: 40, y: 120 } }],
  });
  assert.deepEqual(b.state.constraints[0], { s: { x: 100, y: 75 }, o: { x: 200, y: 750 }, deg: 3 });
  assert.deepEqual([b.state.groups[0].segments[0].a, b.state.groups[0].segments[0].b], [{ x: 1000, y: 0 }, { x: 0, y: 750 }]);
  assert.deepEqual([b.state.reflections[0].a, b.state.reflections[0].b], [{ x: 10, y: 20 }, { x: 10, y: 30 }]);
  assert.match(b.env.hints.at(-1), /scaled/);
});

test('marks from a photo of another shape are left where they were, with a warning', async () => {
  const b = app({ w: 1000, h: 1000 });
  await b.open({ format: FORMAT, image: { name: 'big.jpg', width: 4000, height: 3000 }, shadows: [{ kind: 'cast', shadow: { x: 400, y: 300 }, object: { x: 800, y: 900 } }] });
  assert.deepEqual(b.state.constraints[0].s, { x: 400, y: 300 });
  assert.match(b.env.hints.at(-1), /another size/);
});

test('Undo after opening an analysis brings back the groups as they were', async () => {
  const b = app();
  b.addGroup();
  b.state.groups[0].segments = [seg(5)];
  const before = snapshotMarks(b.state);
  await b.open({ format: FORMAT, lineGroups: [{ name: 'C', lines: [seg(1)] }] });
  const step = b.env.marksHistory.undo(snapshotMarks(b.state));
  assert.deepEqual(step.marks.groups, before.groups);
});

test('a group added after opening an analysis, or after removing one, never takes a name in use', async () => {
  const b = app();
  await b.open({ format: FORMAT, lineGroups: ['A', 'C', 'D'].map((name) => ({ name, lines: [seg(0)] })) });
  b.addGroup();
  assert.deepEqual(b.state.groups.map((g) => g.name), ['A', 'C', 'D', 'B']);
  b.addGroup();
  assert.equal(new Set(b.state.groups.map((g) => g.name)).size, 5);
});

test('a photo name starting with a dot does not save as a hidden file', async () => {
  const { baseName } = await import('../src/report.js');
  assert.equal(baseName('._IMG_1234.jpg'), '_IMG_1234');
  assert.equal(baseName('.hidden.png'), 'hidden');
  assert.equal(baseName('..'), 'image');
  assert.equal(baseName('IMG_1.2.jpg'), 'IMG_1.2');
});

test('a file claiming an absurd image size does not shrink the marks to nothing', async () => {
  const b = app({ w: 1000, h: 750 });
  await b.open({ format: FORMAT, image: { width: 4e300, height: 3e300 }, shadows: [{ kind: 'cast', shadow: { x: 400, y: 300 }, object: { x: 800, y: 600 } }] });
  assert.deepEqual(b.state.constraints[0].s, { x: 400, y: 300 });
});
