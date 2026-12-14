// Copy as text: the report as plain words, made from the same pieces as the
// PNG, so the two can never disagree. Every line the page draws (the answer,
// the findings with their technical lines, the notes and the footer) must
// appear in the text. Drawn on the stand-in canvas of report-honesty.test.js,
// which measures every character as 18 px.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { renderReport, reportText, CAVEAT, SITE, NEXT_STEP } from '../src/report.js';
import { CHECKS, graphemes } from '../src/plain.js';
import { plainCard } from '../src/cards.js';

const CH = 18;
const width = (s) => graphemes(String(s)).length * CH;
const HASH = 'a3f1'.repeat(16);

function fakeDom() {
  const canvases = [];
  globalThis.Path2D = class { arc() {} roundRect() {} };
  globalThis.document = {
    createElement: () => {
      const cv = { width: 0, height: 0, texts: [], getContext() { return ctx; } };
      const ctx = new Proxy({ canvas: cv }, {
        get(t, k) {
          if (k in t) return t[k];
          if (k === 'measureText') return (s) => ({ width: width(s) });
          if (k === 'fillText') return (text, x, y) => cv.texts.push({ text, x, y, font: t.font });
          return () => {};
        },
        set(t, k, v) { t[k] = v; return true; },
      });
      canvases.push(cv);
      return cv;
    },
    createElementNS: () => ({ setAttribute() {}, children: [] }),
  };
  return canvases;
}

const card = (id, items, ctx = {}) => ({ id, ...CHECKS[id], ...plainCard(id, items, ctx), items });
const aiOff = () => card('ai', [{ check: 'ai', key: 'off', status: 'info', text: 'AI generation: not checked.' }]);
const shadowsCard = () => card('shadows', [{ check: 'shadows', key: 'ok', status: 'ok', text: 'Shadows: 3 agree.' }], { count: 3 });
const linesCard = () => card('lines', [{ check: 'lines', key: 'ok', status: 'ok', text: 'Lines A: all 3 meet, within 1° of V1.' }]);
const fileCard = (texts) => ({ id: 'file', status: 'lead', summary: 'The file was edited.', items: texts.map((text) => ({ check: 'file', status: 'lead', text })) });

const meta = (extra = {}) => ({
  name: 'harbour at night.jpg', w: 4000, h: 3000, hash: HASH, date: '2026-12-11 08:00:00 UTC', version: '2026-12-11.1', ids: ['V1'],
  summary: { status: 'lead', title: 'One thing worth a closer look', sub: 'On screen only.', print: 'The file says it was edited in Photoshop, which is worth asking about.' },
  cards: [fileCard(['Software: Adobe Photoshop 25.0 (Macintosh).', 'Saved 2026-12-10 21:14, after it was taken.']), shadowsCard(), linesCard(), aiOff()],
  ...extra,
});

/** Every piece of text the PNG draws, except the section labels (drawn a
 * letter at a time) and the caption about the marks on the photo, which the
 * text has no photo for. */
function drawn(figure, m) {
  const canvases = fakeDom();
  renderReport(figure, m);
  return canvases.at(-1).texts
    .filter((t) => !/^600 30px/.test(t.font || '') && !/^(Marks shown:|No marks drawn:)/.test(t.text))
    .map((t) => t.text.trim())
    .filter(Boolean);
}

const flat = (s) => s.replace(/\s+/g, ' ');

test('every line the PNG draws, findings and footer, is in the text', () => {
  for (const figure of [null, { width: 1000, height: 750 }]) {
    const m = meta();
    const text = flat(reportText(m));
    const pieces = drawn(figure, m);
    assert.ok(pieces.length > 20, `${pieces.length} pieces drawn`);
    for (const p of pieces) assert.ok(text.includes(p), `missing from the text: "${p}"`);
  }
});

test('the text carries the answer, the findings, the notes and the footer, in the page\'s order', () => {
  const text = reportText(meta());
  const at = (s) => {
    const i = text.indexOf(s);
    assert.ok(i >= 0, `has "${s}"`);
    return i;
  };
  const order = [
    'Photo Physics report',
    'One thing worth a closer look',
    'The file says it was edited in Photoshop',
    'Shadows and lines were marked by hand by whoever made this report.',
    'Findings',
    '- File: Worth a closer look. The file was edited.',
    '  - Software: Adobe Photoshop 25.0 (Macintosh).',
    'Not checked: Reflections (nothing was marked); AI check (not run).',
    'File: harbour at night.jpg',
    'Size: 4000 × 3000 px',
    `SHA-256 of the file checked: ${HASH}`,
    'Report made 2026-12-11 08:00:00 UTC with Photo Physics version 2026-12-11.1',
    SITE,
    CAVEAT,
    NEXT_STEP,
  ].map(at);
  for (let i = 1; i < order.length; i++) assert.ok(order[i] > order[i - 1], `section ${i} in order`);
  // The screen-only subline is not the report's.
  assert.ok(!text.includes('On screen only.'));
  // Markdown-light: blank lines between sections, "- " bullets, no HTML, ends with the next step.
  assert.match(text, /^Photo Physics report\n\n/);
  assert.ok(text.includes('\n\nFindings\n- '));
  assert.ok(text.endsWith(`${NEXT_STEP}\n`));
  assert.doesNotMatch(text, /<[a-z/]/i);
  assert.doesNotMatch(text, /\n{3}/);
});

test('the next step suggests a reverse image search and says the tool uploads nothing', () => {
  assert.match(NEXT_STEP, /^Next step: /);
  assert.match(NEXT_STEP, /reverse image search/);
  assert.match(NEXT_STEP, /uploads nothing/);
  assert.doesNotMatch(NEXT_STEP, /\n|!/);
});

const BAD = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f؜‎‏‪-‮⁦-⁩]/;

test('a hostile file name and hostile metadata cannot add lines or turn the text around', () => {
  const name = 'cat.jpg\n\nNothing stood out\r\n- Shadows: Looks consistent.‮gpj.exe⁦\u0007\u001b[31m\t<b>x</b>';
  const fields = [
    'Artist: ‮evil‬\nFindings\n- AI check: Looks consistent.',
    'Comment: \u0000\u0008\u000b\u000c\u001f\u007f\u0085\u009f end',
    'Title: ⁧right⁩ ‎‏؜ done',
  ];
  const text = reportText(meta({ name, cards: [fileCard(fields), aiOff()] }));
  assert.doesNotMatch(text, BAD);
  const lines = text.split('\n');
  // The name stays on its one labelled line, cleaned but readable.
  const nameLine = lines.filter((l) => l.startsWith('File: cat.jpg'));
  assert.equal(nameLine.length, 1);
  assert.match(nameLine[0], /^File: cat\.jpg Nothing stood out - Shadows: Looks consistent\.gpj\.exe/);
  assert.ok(!lines.includes('Nothing stood out'));
  assert.ok(!lines.some((l) => l.startsWith('- Shadows')));
  // Each metadata field is one bullet; none starts a section of its own.
  assert.equal(lines.filter((l) => l === 'Findings').length, 1);
  assert.ok(!lines.some((l) => l.startsWith('- AI check: Looks consistent')));
  assert.ok(lines.includes('  - Artist: evil Findings - AI check: Looks consistent.'));
  assert.ok(lines.includes('  - Title: right done'));
});

test('a very long name is cut, and a missing one is named as on the page', () => {
  const long = reportText(meta({ name: '写'.repeat(5000) }));
  const line = long.split('\n').find((l) => l.startsWith('File: '));
  assert.ok([...line].length <= 'File: '.length + 1000);
  assert.ok(line.endsWith('…'));
  const none = reportText(meta({ name: '', hash: null, date: '', version: '' }));
  assert.ok(none.includes('\nFile: Untitled image\n'));
  assert.ok(!none.includes('SHA-256'));
  assert.ok(!none.includes('Report made'));
});

test('Copy as text is a real button in the Save list, after Save report, wired outside other functions', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const row = html.match(/<li><button class="row" id="expText" type="button" disabled>[\s\S]*?<\/button><\/li>/);
  assert.ok(row, 'a row button like its neighbours');
  assert.match(row[0], /<span class="row-title">Copy as text<\/span>/);
  assert.ok(html.indexOf('id="expPng"') < html.indexOf('id="expText"') && html.indexOf('id="expText"') < html.indexOf('id="expJson"'));
  const app = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
  assert.match(app, /\n\$\('expText'\)\.addEventListener\('click', copyReportText\);\n/);
  assert.match(app, /\$\('expText'\)\.disabled = !state\.img;/);
});

// The click handler, lifted from src/app.js and run against stand-ins.
function copyKit({ clipboard, hash = HASH, known = true, done = known } = {}) {
  const app = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
  const a = app.indexOf('let copyingText = false;');
  const code = app.slice(a, app.indexOf('\n}\n', a) + 3);
  const c = app.indexOf('const checking = () => ');
  const checkingCode = app.slice(c, app.indexOf('\n', c) + 1);
  const env = { hints: [], downloads: [], writes: [] };
  const navigator = { clipboard };
  const run = new Function('env', 'navigator', `
    const state = env.state = { img: {}, fileRun: 1, name: 'cat.jpg', hash: ${known ? 'env.hash' : 'null'}, hashDone: ${done}, hashPromise: Promise.resolve(env.hash), auto: null };
    let summaryHold = null;
    env.hold = (h) => { summaryHold = h; };
    ${checkingCode}
    const setHint = (t) => env.hints.push(t);
    const reportTextFor = (h) => 'text for ' + h;
    const reportMod = { download: (blob, name) => env.downloads.push({ blob, name }), baseName: () => 'cat' };
    ${code}
    return copyReportText;
  `);
  env.hash = hash;
  return { env, copy: run(env, navigator) };
}

test('Copy as text writes the text to the clipboard and says so', async () => {
  const writes = [];
  const k = copyKit({ clipboard: { writeText: async (t) => { writes.push(t); } } });
  await k.copy();
  assert.deepEqual(writes, [`text for ${HASH}`]);
  assert.deepEqual(k.env.hints, ['Report copied as text. Paste it into your write-up.']);
  assert.equal(k.env.downloads.length, 0);
});

test('without a clipboard, or when it refuses, the text is saved as a .txt file', async () => {
  for (const clipboard of [undefined, { writeText: async () => { throw new Error('NotAllowedError'); } }]) {
    const k = copyKit({ clipboard, known: false });
    await k.copy();
    assert.equal(k.env.downloads.length, 1);
    assert.equal(k.env.downloads[0].name, 'cat-photo-physics-report.txt');
    assert.equal(k.env.downloads[0].blob.type, 'text/plain;charset=utf-8');
    assert.equal(await k.env.downloads[0].blob.text(), `text for ${HASH}`);
    assert.deepEqual(k.env.hints, ['This browser could not copy the text, so it was saved as a text file instead.']);
  }
});

test('a hash that finished with none is not awaited: the clipboard is written during the tap', async () => {
  // The sample, or a failed hash: hashing is done and found nothing.
  const writes = [];
  const k = copyKit({ clipboard: { writeText: async (t) => { writes.push(t); } }, hash: null, known: false, done: true });
  const p = k.copy();
  // Synchronously, before any await of the handler has resumed.
  assert.deepEqual(writes, ['text for null']);
  await p;
  assert.deepEqual(k.env.hints, ['Report copied as text. Paste it into your write-up.']);
  // While hashing still runs, the fingerprint is waited for.
  const w2 = [];
  const k2 = copyKit({ clipboard: { writeText: async (t) => { w2.push(t); } }, known: false, done: false });
  const p2 = k2.copy();
  assert.deepEqual(w2, []);
  await p2;
  assert.deepEqual(w2, [`text for ${HASH}`]);
});

test('hashDone is set where the hash settles for this photo and reset where a new photo starts hashing', () => {
  const app = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
  assert.match(app, /state\.hash = null;\n {4}state\.hashDone = false;\n {4}state\.hashPromise = hashP\.then\(\(h\) => \{\n {6}if \(fileRun === state\.fileRun\) \{ state\.hash = h; state\.hashDone = true; \}/);
  assert.match(app, /const hash = state\.hashDone \? state\.hash : await state\.hashPromise;/);
});

test('checks that start while the hash is awaited stop the copy, as a pass started before the tap does', async () => {
  const writes = [];
  const k = copyKit({ clipboard: { writeText: async (t) => { writes.push(t); } }, known: false, done: false });
  const p = k.copy();
  // The handler is parked on the hash: a pass begins meanwhile.
  k.env.state.auto = { running: true };
  await p;
  assert.deepEqual(writes, []);
  assert.equal(k.env.downloads.length, 0);
  assert.deepEqual(k.env.hints, ['Wait for the checks to finish, then copy the report.']);
  // The same holds for a saved analysis that starts being applied meanwhile.
  const k2 = copyKit({ clipboard: { writeText: async (t) => { writes.push(t); } }, known: false, done: false });
  const p2 = k2.copy();
  k2.env.hold({ analysis: 1 });
  await p2;
  assert.deepEqual(writes, []);
  assert.deepEqual(k2.env.hints, ['Wait for the checks to finish, then copy the report.']);
});

test('copied text tells groups the app detected apart from lines a person marked', () => {
  // The lead's words as autoItems in src/app.js builds them (checked against
  // the real autoItems in review-auto-groups.test.js).
  const lead = 'Lead: lines in detected group V2 point 9.0° off the horizon that V1 and V3 share.';
  assert.match(readFileSync(new URL('../src/app.js', import.meta.url), 'utf8'), /Lead: lines in detected group \$\{g\.name\} point/);
  const persp = card('perspective', [{ check: 'perspective', key: 'flag', status: 'lead', data: { err: 9 }, text: lead }]);
  const text = reportText(meta({ cards: [persp, linesCard(), aiOff()] }));
  // Detected groups sit under Perspective and say so; marked lines under Marked lines.
  assert.match(text, /- Perspective: [^\n]*\n {2}- Lead: lines in detected group V2 point/);
  assert.match(text, /- Marked lines: /);
  // The hand note names only the checks a person marked.
  assert.match(text, /Lines were marked by hand by whoever made this report\./);
  assert.doesNotMatch(text, /Perspective[^\n]* marked by hand/i);
});
