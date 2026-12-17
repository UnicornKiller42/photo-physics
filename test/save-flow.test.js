// The save and share flows: opening a saved analysis is one undoable step
// and only claims a match it checked, Save report shows it is busy and makes
// one download per press, messages stay in sight over a raised sheet, the
// report's marks are sized for the figure, the drawn sample keeps its gallery
// name, and the report's leads name the labels on its photo. The app.js
// pieces are lifted from its source and run against stand-ins.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHistory, snapshotMarks, sameMarks } from '../src/history.js';
import { EXAMPLES } from '../src/examples.js';
import { isolate } from '../src/plain.js';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../style.css', import.meta.url), 'utf8');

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

const tick = () => new Promise((r) => setTimeout(r, 0));

// ---------- opening a saved analysis ----------

function analysisKit({ image = {}, hash = null, w = 800, h = 600 } = {}) {
  const env = {
    hints: [],
    loadSeq: 1,
    settledSeq: 1,
    state: {
      img: {}, fileRun: 1, anaRun: 0, hashPromise: Promise.resolve(hash), w, h,
      constraints: [{ s: { x: 1, y: 2 }, o: { x: 3, y: 4 }, deg: 2 }], groups: [], reflections: [], activeGroup: 0,
    },
    reportMod: { parseAnalysis: () => ({ image }) },
    setHint: (t) => env.hints.push(t),
    // The file's marks: one reflection in place of the shadow.
    applyMarks: () => {
      env.state.constraints = [];
      env.state.reflections = [{ a: { x: 5, y: 5 }, b: { x: 6, y: 9 }, deg: 3 }];
    },
    marksKey: () => JSON.stringify([env.state.constraints, env.state.reflections]),
    marksHistory: createHistory(),
    snapshotMarks,
    sameMarks,
    resets: 0,
    resetHistory: () => { env.resets += 1; },
    clipText: (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s),
    cleanText: (s) => String(s),
    isolate,
  };
  const api = lift([
    'const takeMarks = () => snapshotMarks(state);',
    slice('function commit(before, label) {', '\n}\n'),
    slice('async function loadAnalysisFile(file) {', '\n}\n'),
  ].join('\n'), 'loadAnalysisFile', env);
  const file = { text: async () => '{}' };
  return { env, load: () => api.loadAnalysisFile(file) };
}

test('opening an analysis is one step that Undo takes back', async () => {
  const { env, load } = analysisKit();
  await load();
  assert.equal(env.resets, 0, 'the history is kept, not reset');
  assert.equal(env.state.reflections.length, 1);
  assert.equal(env.marksHistory.undoLabel, 'analysis loaded');
  const step = env.marksHistory.undo(snapshotMarks(env.state));
  assert.equal(step.marks.constraints.length, 1, 'the marks from before come back');
  assert.equal(step.marks.reflections.length, 0);
  // The loaded marks are the ones safe to leave.
  assert.equal(env.state.baseMarks, env.marksKey());
  assert.doesNotMatch(slice('async function loadAnalysisFile(file) {', '\n}\n'), /resetHistory\(\)/);
});

test('an analysis that names no image does not claim a match', async () => {
  const { env, load } = analysisKit({ image: { name: '', width: 0, height: 0, sha256: null }, hash: 'abc' });
  await load();
  assert.equal(env.hints.length, 1);
  assert.doesNotMatch(env.hints[0], /match/);
  assert.match(env.hints[0], /^Analysis loaded\. .*Check that the marks line up\.$/);
});

test('a match is claimed only for what was compared', async () => {
  const same = analysisKit({ image: { name: 'a.jpg', width: 800, height: 600, sha256: 'abc' }, hash: 'abc' });
  await same.load();
  assert.deepEqual(same.env.hints, ['Analysis loaded. The file matches.']);
  // No fingerprint on one side: only the size was compared, and the message says so.
  const size = analysisKit({ image: { name: 'a.jpg', width: 800, height: 600, sha256: 'abc' }, hash: null });
  await size.load();
  assert.deepEqual(size.env.hints, ['Analysis loaded. The photo size matches.']);
});

test('the different-file warning names the image the analysis was made on', async () => {
  const other = analysisKit({ image: { name: 'IMG_4021.jpg', width: 800, height: 600, sha256: 'abc' }, hash: 'def' });
  await other.load();
  assert.deepEqual(other.env.hints, ['Analysis loaded, but it was made on a different file (IMG_4021.jpg). Check that the marks line up.']);
  // Another shape: the marks are not scaled (see report-real-inputs.test.js).
  const resized = analysisKit({ image: { name: '', width: 400, height: 400, sha256: null }, hash: 'def' });
  await resized.load();
  assert.deepEqual(resized.env.hints, ['Analysis loaded, but it was made on a photo of another size. Check that the marks line up.']);
  for (const t of [...other.env.hints, ...resized.env.hints]) assert.doesNotMatch(t, /!/);
});

// ---------- Save report ----------

function exportKit() {
  const title = { textContent: 'Save report' };
  const attrs = {};
  const row = {
    querySelector: (q) => (q === '.row-title' ? title : null),
    setAttribute: (k, v) => { attrs[k] = v; },
    removeAttribute: (k) => { delete attrs[k]; },
  };
  let finish;
  const env = {
    hints: [],
    downloads: [],
    state: { img: {} },
    $: (id) => (id === 'expPng' ? row : null),
    setHint: (t) => env.hints.push(t),
    buildReport: () => new Promise((r) => { finish = () => r({ blob: 'png', filename: 'a-photo-physics-report.png' }); }),
    reportMod: { download: (b, name) => env.downloads.push(name) },
  };
  env.summaryHold = null; // as app.js: set while a just-opened analysis is applied
  const code = slice('const checking = () => ', '\n') + slice('let savingReport = false;', '\n}\n');
  const api = lift(code, 'exportReport', env);
  return { env, api, title, attrs, finish: () => finish() };
}

test('Save report pressed twice while it builds makes one download', async () => {
  const k = exportKit();
  const first = k.api.exportReport();
  const second = k.api.exportReport();
  k.finish();
  await Promise.all([first, second]);
  assert.deepEqual(k.env.downloads, ['a-photo-physics-report.png']);
  assert.deepEqual(k.env.hints, ['Report saved as a picture in your downloads. It lists what was and wasn’t checked.']);
  // Once done, the next press saves again.
  const third = k.api.exportReport();
  k.finish();
  await third;
  assert.equal(k.env.downloads.length, 2);
});

test('Save report says it is busy while the report is built, then goes back', async () => {
  const k = exportKit();
  const p = k.api.exportReport();
  await tick();
  assert.equal(k.attrs['aria-busy'], 'true');
  assert.equal(k.title.textContent, 'Saving report…');
  k.finish();
  await p;
  assert.equal('aria-busy' in k.attrs, false);
  assert.equal(k.title.textContent, 'Save report');
});

test('a report that fails to build restores the row and says so', async () => {
  const k = exportKit();
  k.env.buildReport = async () => { throw new Error('canvas'); };
  await k.api.exportReport();
  assert.equal('aria-busy' in k.attrs, false);
  assert.equal(k.title.textContent, 'Save report');
  assert.deepEqual(k.env.hints, ['The report could not be created.']);
  assert.deepEqual(k.env.downloads, []);
});

test('Save report and Share wait for the automatic checks instead of saving a half-made verdict', async () => {
  const k = exportKit();
  k.env.state.auto = { running: true };
  let built = 0;
  k.env.buildReport = async () => { built++; return { blob: 'png', filename: 'a.png' }; };
  await k.api.exportReport();
  assert.deepEqual(k.env.hints, ['Wait for the checks to finish, then save the report.']);
  assert.equal(built, 0);
  assert.deepEqual(k.env.downloads, []);
  assert.equal(k.title.textContent, 'Save report');
  // Share builds the same report, so it waits too.
  const share = slice('async function shareReport() {', '\n}\n');
  assert.match(share, /if \(checking\(\)\) \{ setHint\('Wait for the checks to finish, then share the report\.'\); return; \}/);
  // Once the pass is done, saving works again.
  k.env.state.auto = { running: false };
  await k.api.exportReport();
  assert.equal(built, 1);
});

test('while a just-opened analysis is applied, Save, Share, Copy as text and buildReport all refuse, though no pass runs', async () => {
  const env = {
    state: { img: {}, fileRun: 1, hashDone: true, hash: null, hashPromise: Promise.resolve(null), auto: { running: false } },
    summaryHold: { analysis: 1 },
    hints: [],
    made: [],
    setHint: (t) => env.hints.push(t),
    cardsModel: () => { env.made.push('cards'); return { items: [], cards: [] }; },
    reportTextFor: () => { env.made.push('text'); return 'text'; },
    navigator: { clipboard: { writeText: async () => { env.made.push('clip'); } }, canShare: () => true, share: async () => { env.made.push('share'); } },
  };
  const code = [
    slice('const checking = () => ', '\n'),
    slice('async function buildReport() {', '\n}\n'),
    slice('let savingReport = false;', '\n}\n'),
    slice('let readyShare = null;', '\n}\n'),
    slice('let copyingText = false;', '\n}\n'),
  ].join('\n');
  const api = lift(code, 'buildReport, exportReport, shareReport, copyReportText', env);
  assert.equal(await api.buildReport(), null);
  await api.exportReport();
  await api.shareReport();
  await api.copyReportText();
  assert.deepEqual(env.hints, ['save', 'share', 'copy'].map((v) => `Wait for the checks to finish, then ${v} the report.`));
  assert.deepEqual(env.made, []);
  // Once the analysis is applied, the report is built from its findings.
  env.summaryHold = null;
  env.reportMod = { renderReport: () => ({ toBlob: (cb) => cb(null) }), figureChecks: () => [], baseName: () => 'a' };
  assert.equal(await api.buildReport(), null); // no blob from the stand-in canvas, but it got that far
  assert.deepEqual(env.made, ['cards']);
});

// ---------- messages over a raised sheet ----------

// The sheet marks its detent on the panel (data-detent, src/sheet.js), so
// the stylesheet alone moves the pill: no state to fall out of step.
test('a message shown over a sheet at full height sits above the sheet', () => {
  const phone = css.slice(css.indexOf('@media (max-width: 759px) {'));
  const sel = 'body.sheet-on:not(.marking) .workspace:has(> .panel[data-detent="full"]) .hint-pill {';
  const at = phone.indexOf(sel);
  assert.ok(at >= 0, 'style.css raises the pill in the phone layout while the sheet is at full height');
  const rule = phone.slice(at + sel.length, phone.indexOf('}', at));
  assert.match(rule, /position: fixed;/);
  assert.match(rule, /top: auto;/);
  assert.match(rule, /bottom: calc\(env\(safe-area-inset-bottom, 0px\) \+ \d+px\);/);
  const z = Number(rule.match(/z-index: (\d+);/)[1]);
  const panelZ = Number(css.match(/\.panel \{\s*position: relative;\s*z-index: (\d+);/)[1]);
  assert.ok(z > panelZ, 'above the sheet');
  const galleryZ = Number(css.match(/\.gallery \{[^}]*z-index: (\d+);/)[1]);
  assert.ok(z < galleryZ, 'below the full-screen gallery');
});

test('the selector matches the page: hint in the stage, sheet beside it, detent on the panel', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const main = html.slice(html.indexOf('<main class="workspace">'), html.indexOf('</main>'));
  assert.ok(main.includes('id="hint"'), 'the pill is inside the workspace');
  assert.match(main, /\n    <aside class="panel" id="panel"/, 'the panel is a direct child of the workspace');
  const sheet = readFileSync(new URL('../src/sheet.js', import.meta.url), 'utf8');
  assert.match(sheet, /el\.dataset\.detent = d;/);
  assert.match(src, /document\.body\.classList\.toggle\('sheet-on', on\);/);
  assert.match(src, /document\.body\.classList\.toggle\('marking'/);
});

// ---------- the report's figure, name and wording ----------

test('the report draws its marks for a photo about 520 px wide', () => {
  const fig = slice('function renderFigure(show) {', '\n}\n');
  assert.match(fig, /const z = Math\.max\(1, fw \/ 520\);/);
});

test('the drawn sample opens under its gallery name', async () => {
  const env = {
    loadSeq: 0,
    settledSeq: 0,
    EXAMPLES,
    loadDemo: async () => ({ renderDemo: () => ({ url: 'data:', name: 'Demo scene' }) }),
    fetch: () => Promise.resolve({ arrayBuffer: () => new ArrayBuffer(0) }),
    loaded: [],
    loadImage: (url, name) => env.loaded.push(name),
  };
  const api = lift([
    slice('const sampleName = ', ';\n'),
    slice('async function demo() {', '\n}\n'),
  ].join('\n'), 'demo', env);
  await api.demo();
  assert.deepEqual(env.loaded, ['Drawn sample scene']);
  assert.equal(EXAMPLES.find((c) => c.id === 'sample').title, 'Drawn sample scene');
});

test('a face lead says how close the object\'s other edges come to the horizon, not that they meet on it', () => {
  const code = slice('// The automatic leads name the view', '\n  return items;\n}\n');
  const run = (r) => {
    const env = { state: { auto: { groups: [], linesFailed: true, horizon: { regions: [{ kind: 'face', errors: [14], x0: 1, y0: 1, x1: 9, y1: 9, ...r }] } } }, joinList: (x) => x.join(', ') };
    return lift(code, 'autoItems', env).autoItems().find((x) => x.key === 'region');
  };
  const near = run({ otherMiss: 2.3 });
  for (const t of [near.text, near.print]) {
    assert.doesNotMatch(t, /meet on it/);
    assert.match(t, /while the object's other edges meet within 3° of it\./);
  }
  // A saved analysis from before the measurement was kept still reads true.
  assert.match(run({}).text, /while the object's other edges meet near it\./);
});

test('the report wording of the automatic leads names the labels on its photo', () => {
  const code = slice('// The automatic leads name the view', '\n  return items;\n}\n');
  const env = {
    state: {
      auto: {
        groups: [],
        linesFailed: true,
        horizon: { regions: [{ kind: 'face', errors: [14, 20], x0: 1, y0: 1, x1: 9, y1: 9 }] },
        grain: { level: 'clean', median: 0.4, patches: [{ blocks: 6 }] },
      },
    },
    joinList: (x) => x.join(', '),
  };
  const items = lift(code, 'autoItems', env).autoItems();
  const region = items.find((x) => x.key === 'region');
  const patch = items.find((x) => x.key === 'patch');
  // On screen the views are named; in the report the labels drawn on its photo.
  assert.match(region.text, /outlined in the Perspective view/);
  assert.match(region.print, /^Lead: in area P1 \(outlined on the photo\), /);
  assert.match(patch.text, /outlined in the Grain view/);
  assert.match(patch.print, /^Lead: one smooth area \(6 blocks, outlined as G1 on the photo\) has far less fine variation \(grain\) than other smooth areas of the same brightness\. JPEG compression can do that/);
  for (const it of [region, patch]) {
    assert.doesNotMatch(it.print, /view/);
    // Apart from where it is outlined, the two say the same.
    assert.equal(it.print.replace(/outlined[^)]*\)/, ''), it.text.replace(/outlined[^)]*\)/, ''));
  }
});
