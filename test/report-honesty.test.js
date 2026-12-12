// The report says what it did not check and who placed the marks, and its
// footer carries what a reader needs to verify it: the full SHA-256 of the
// file, when and with which version it was made, and that leads are not
// proof. Drawn on a stand-in canvas that measures every character as 18 px.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderReport, reportFindings, MAX_PAGE_PIXELS } from '../src/report.js';
import { CHECKS, graphemes } from '../src/plain.js';
import { plainCard } from '../src/cards.js';

const CH = 18;
const width = (s) => graphemes(String(s)).length * CH;
const X = 84;
const RIGHT = 1080 - 40 - 44;
const HASH = 'a3f1'.repeat(16);
const TEXT2 = '#5f5f66';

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
          if (k === 'fillText') return (text, x, y) => cv.texts.push({ text, x, y, font: t.font, color: t.fillStyle });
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

const meta = (extra = {}) => ({
  name: 'photo.jpg', w: 4000, h: 3000, hash: HASH, date: '2026-12-11 08:00:00 UTC', ids: [],
  summary: { status: 'lead', title: 'Worth a closer look', sub: '' }, cards: [], ...extra,
});

const card = (id, items, ctx = {}) => ({ id, ...CHECKS[id], ...plainCard(id, items, ctx), items });
const aiOff = () => card('ai', [{ check: 'ai', key: 'off', status: 'info', text: 'AI generation: not checked.' }]);
const aiClean = () => card('ai', [{ check: 'ai', key: 'clean', status: 'ok', text: 'AI generation: clean.' }]);
const linesCard = () => card('lines', [{ check: 'lines', key: 'ok', status: 'ok', text: 'Lines A: all 3 meet.' }]);
const shadowsCard = () => card('shadows', [{ check: 'shadows', key: 'ok', status: 'ok', text: 'Shadows: 3 agree.' }], { count: 3 });
const reflCard = () => card('reflections', [{ check: 'reflections', key: 'ok', status: 'ok', text: 'Reflections: 3 agree.' }]);

/** Text drawn on the page, lines of one paragraph joined by a space. */
function page(figure, m) {
  const canvases = fakeDom();
  renderReport(figure, m);
  const p = canvases.at(-1);
  return { p, all: p.texts.map((t) => t.text).join(' ') };
}

test('the report lists manual checks with no marks, and the AI check when it was not run', () => {
  const { all } = page({ width: 1000, height: 750 }, meta({ cards: [linesCard(), aiOff()] }));
  assert.match(all, /Not checked: Shadows, Reflections \(nothing was marked\); AI check \(not run\)\./);
});

test('the not-checked line comes after the findings and reads like the example', () => {
  const canvases = fakeDom();
  renderReport(null, meta({ cards: [linesCard(), aiClean()] }));
  const texts = canvases.at(-1).texts;
  const joined = texts.map((t) => t.text).join(' ');
  assert.match(joined, /Not checked: Shadows, Reflections \(nothing was marked\)\./);
  assert.doesNotMatch(joined, /AI check \(not run\)/);
  const notAt = texts.findIndex((t) => t.text.startsWith('Not checked:'));
  const lastFinding = texts.reduce((a, t, i) => (/^600 46px/.test(t.font || '') ? i : a), -1);
  assert.ok(lastFinding >= 0 && notAt > lastFinding, 'after the findings');
  for (const t of texts) assert.ok(t.x + width(t.text) <= RIGHT, `"${t.text.slice(0, 20)}" overflows`);
});

test('with every manual check marked and the AI check run, there is no not-checked line', () => {
  const { all } = page(null, meta({ cards: [linesCard(), shadowsCard(), reflCard(), aiClean()] }));
  assert.doesNotMatch(all, /Not checked/);
});

test('only the AI check unrun: the line names just it', () => {
  const { all } = page(null, meta({ cards: [linesCard(), shadowsCard(), reflCard(), aiOff()] }));
  assert.match(all, /Not checked: AI check \(not run\)\./);
  assert.doesNotMatch(all, /marked by hand\)/);
});

test('an AI check that failed or was still running is named in the not-checked line', async () => {
  const { notChecked } = await import('../src/report.js');
  const ai = (key) => card('ai', [{ check: 'ai', key, status: 'info', text: 'AI generation.' }]);
  const all = [linesCard(), shadowsCard(), reflCard()];
  assert.equal(notChecked([...all, ai('error')]), 'Not checked: AI check (could not run).');
  assert.equal(notChecked([...all, ai('running')]), 'Not checked: AI check (still running).');
  assert.equal(notChecked([...all, ai('wait')]), 'Not checked: AI check (still running).');
  assert.equal(notChecked([...all, ai('unsupported')]), "Not checked: AI check (the browser used can't run it).");
  // The card's item decides, not its wording: a reworded print line still counts.
  assert.equal(notChecked([...all, { ...ai('off'), print: 'Not checked.' }]), 'Not checked: AI check (not run).');
  assert.equal(notChecked([...all, ai('clean')]), '');
  const { all: text } = page(null, meta({ cards: [...all, ai('error')] }));
  assert.match(text, /Not checked: AI check \(could not run\)\./);
});

test('hand marks in the report are attributed under the photo caption', () => {
  const NOTE = 'Shadows were marked by hand by whoever made this report. A misplaced mark can make a genuine photo fail.';
  const canvases = fakeDom();
  renderReport({ width: 1000, height: 750 }, meta({ cards: [shadowsCard(), aiOff()] }));
  const texts = canvases.at(-1).texts;
  const joined = texts.map((t) => t.text).join(' ');
  assert.ok(joined.includes(NOTE));
  const cap = texts.findIndex((t) => t.text.startsWith('Marks shown:'));
  const note = texts.findIndex((t) => t.text.startsWith('Shadows were marked'));
  assert.ok(cap >= 0 && note > cap, 'under the caption');
  // No hand marks in the report: no note.
  const other = page({ width: 1000, height: 750 }, meta({ cards: [aiOff()] }));
  assert.ok(!other.all.includes('marked by hand by whoever'));
});

test('the report titles the lines card Marked lines; the app keeps Your lines', () => {
  assert.equal(CHECKS.lines.title, 'Your lines');
  assert.equal(reportFindings([linesCard()])[0].title, 'Marked lines');
  const { all } = page({ width: 1000, height: 750 }, meta({ cards: [linesCard()] }));
  assert.match(all, /Marks shown: Marked lines\./);
  // The title is the only place the report says Your lines no more.
  assert.ok(!canvasTitles(linesCard()).includes('Your lines'));
});

function canvasTitles(c) {
  const canvases = fakeDom();
  renderReport(null, meta({ cards: [c] }));
  return canvases.at(-1).texts.filter((t) => /^600 46px/.test(t.font || '')).map((t) => t.text).join(' ');
}

test('the footer prints the full SHA-256 in mono, inside the text width', () => {
  const { p } = page(null, meta({ version: '2026-12-11.1' }));
  const texts = p.texts;
  const label = texts.findIndex((t) => t.text === 'SHA-256 of the file checked:');
  assert.ok(label >= 0);
  const hashLines = texts.filter((t) => /monospace/.test(t.font || '') && /^[0-9a-f]+$/.test(t.text));
  assert.ok(hashLines.length >= 1 && hashLines.length <= 2, `${hashLines.length} hash lines`);
  assert.equal(hashLines.map((t) => t.text).join(''), HASH);
  for (const t of hashLines) {
    assert.equal(t.x, X);
    assert.ok(t.x + width(t.text) <= RIGHT);
  }
  assert.ok(!texts.some((t) => t.text.includes('…') && /SHA/.test(t.text)));
});

test('the footer says when and with which version the report was made, and ends with the caveat', () => {
  let { p } = page(null, meta({ version: '2026-12-11.1' }));
  let texts = p.texts.map((t) => t.text);
  assert.ok(texts.join(' ').includes('Report made 2026-12-11 08:00:00 UTC with Photo Physics version 2026-12-11.1'));
  assert.ok(!texts.some((t) => /^Saved /.test(t)));
  const last = p.texts.at(-1);
  assert.equal(last.text.trim().length > 0, true);
  const tail = p.texts.slice(-3).map((t) => t.text).join(' ');
  assert.match(tail, /Leads are not proof\. A clean result does not prove a photo is genuine\.$/);
  assert.equal(last.color, TEXT2);
  // Without a version, the line names no version.
  ({ p } = page(null, meta()));
  texts = p.texts.map((t) => t.text);
  assert.ok(texts.includes('Report made 2026-12-11 08:00:00 UTC'));
  assert.ok(!texts.join(' ').includes('Report made 2026-12-11 08:00:00 UTC with'));
  assert.ok(!texts.some((t) => /version|Photo Physics \d/i.test(t)));
});

test('a worst-case page with all the new lines stays bounded and ends with its footer', () => {
  const items = Array.from({ length: 300 }, (_, i) => ({ check: 'file', status: 'info', text: `${'x'.repeat(400)} ${i}` }));
  const name = `${'東京駅の夜景写真'.repeat(30)}.png`;
  const canvases = fakeDom();
  renderReport({ width: 1000, height: 40000 }, meta({ name, version: '2026-12-11.1', cards: [{ id: 'file', status: 'info', summary: 'Metadata', items }, aiOff()] }));
  const pg = canvases.at(-1);
  assert.ok(pg.width * pg.height <= MAX_PAGE_PIXELS);
  for (const t of pg.texts) {
    assert.ok(t.x >= 0 && t.x + width(t.text) <= RIGHT, `"${t.text.slice(0, 20)}" overflows`);
    assert.ok(t.y <= pg.height, `"${t.text.slice(0, 20)}" below the page`);
  }
  assert.match(pg.texts.at(-1).text, /genuine\.$/);
});

test('unmarked lines are not called unchecked (the perspective check covers lines), and an empty hand card is not called marked', async () => {
  const { notChecked, handNote } = await import('../src/report.js');
  const card = (id, n) => ({ id, items: Array.from({ length: n }, () => ({})) });
  assert.equal(notChecked([card('shadows', 1), card('reflections', 1)]), '');
  assert.match(handNote([card('shadows', 1), card('lines', 0)]), /^Shadows were marked by hand/);
});
