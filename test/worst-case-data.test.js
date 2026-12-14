// Worst-case data: text a file can carry that shows nothing or draws a smear,
// one-word findings on a phone, a long editing history, and a report full of
// marks and very long findings. The app.js piece is lifted from its source
// and run against stand-ins.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cleanText, blankText, clipText, groupName } from '../src/plain.js';
import { readFileInfo, fileRows, fileFindings, gpsText, dateText, ROW_MAX } from '../src/metadata.js';
import { plainCard } from '../src/cards.js';
import { renderReport, MAX_PAGE_PIXELS } from '../src/report.js';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../style.css', import.meta.url), 'utf8');

const le16 = (n) => [n & 255, (n >> 8) & 255];
const le32 = (n) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
const utf8z = (s) => [...Buffer.from(s, 'utf8'), 0];

/** A JPEG whose EXIF IFD0 holds the given ASCII tags ([tag, bytes]). */
function exifJpeg(tags) {
  const t = [0x49, 0x49, ...le16(42), ...le32(8), ...le16(tags.length)];
  let data = 8 + 2 + 12 * tags.length + 4;
  const extra = [];
  for (const [tag, bytes] of tags) {
    t.push(...le16(tag), ...le16(2), ...le32(bytes.length), ...le32(data));
    extra.push(...bytes);
    data += bytes.length;
  }
  t.push(...le32(0), ...extra);
  const app1 = [...Buffer.from('Exif\0\0'), ...t];
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe1, (app1.length + 2) >> 8, (app1.length + 2) & 255, ...app1, 0xff, 0xd9]);
}
const MAKE = 0x010f, MODEL = 0x0110, SOFTWARE = 0x0131;

test('cleanText drops invisible characters and caps stacked marks, and leaves real text alone', () => {
  assert.equal(cleanText('﻿Canon⁠'), 'Canon');
  assert.equal(cleanText('a' + '́'.repeat(2000)), 'a' + '́'.repeat(4));
  // Scripts and emoji that need joiners, marks or zero-width spaces.
  for (const s of ['Việt Nam ở', 'Ти́хо', 'שָׁלוֹם', 'क्षत्रिय', '👨‍👩‍👧‍👦', 'می‌خواهم', 'ภาษา​ไทย', '写真 📷']) {
    assert.equal(cleanText(s), s, s);
    assert.equal(blankText(s), false, s);
  }
  for (const s of ['', '  ', '​​', '‌‍', '⁠﻿', '​ ‍\n']) assert.equal(blankText(s), true, JSON.stringify(s));
});

test('EXIF text of zero-width characters gives no empty rows', async () => {
  const info = await readFileInfo(exifJpeg([[MAKE, utf8z('​​')], [MODEL, utf8z('​﻿⁠')], [SOFTWARE, utf8z('​‌‍')]]));
  assert.equal(info.exif.make, null);
  assert.equal(info.exif.model, null);
  assert.equal(info.exif.software, null);
  const rows = Object.fromEntries(fileRows(info));
  assert.equal(rows.Camera, undefined);
  assert.equal(rows.Software, undefined);
  for (const [k, v] of fileRows(info)) assert.ok(!blankText(v), `${k} shows nothing`);
});

test('EXIF text of 2,000 characters, control characters or stacked marks gives short, clean rows', async () => {
  const info = await readFileInfo(exifJpeg([
    [MAKE, utf8z('Can\non\u0007\u001b[31m')],
    [MODEL, utf8z('a' + '́'.repeat(2000))],
    [SOFTWARE, utf8z('Adobe Photoshop ' + 'x'.repeat(2000))],
  ]));
  const rows = Object.fromEntries(fileRows(info));
  assert.ok(!/[\u0000-\u001f\u007f]/.test(rows.Camera), JSON.stringify(rows.Camera));
  // Before, the one letter kept all 2,000 marks: a 2,000-character row.
  assert.ok(rows.Camera.length < 40, rows.Camera.length);
  assert.ok([...rows.Software].length <= ROW_MAX);
  assert.ok(rows.Software.endsWith('…'));
});

test('long one-word findings and text keys wrap instead of running off a phone', () => {
  const rule = (sel) => css.match(new RegExp(`(?:^|\\n)${sel.replace(/[.]/g, '\\.')} \\{([^}]*)\\}`))?.[1] || '';
  assert.match(rule('.tech li'), /overflow-wrap: anywhere/);
  assert.match(rule('.ftk'), /overflow-wrap: anywhere/);
  assert.match(rule('.ftv'), /overflow-wrap: anywhere/);
  assert.match(rule('.stats dd'), /overflow-wrap: anywhere/);
});

// A DOM stand-in good enough for renderFileCard.
function el(tag) {
  return {
    tag, children: [], hidden: false, className: '', textContent: '', title: '',
    append(...c) { this.children.push(...c); },
    prepend(...c) { this.children.unshift(...c); },
    querySelector: () => null,
    classList: { toggle() {} },
    setAttribute() {},
    set textContent(v) { this._t = v; if (v === '') this.children = []; },
    get textContent() { return this._t ?? ''; },
  };
}

function fileCard(info) {
  const a = src.indexOf('const FILE_TEXT_MAX');
  const b = src.indexOf('\n}\n', src.indexOf('function renderFileCard() {'));
  assert.ok(a >= 0 && b > a, 'src/app.js has renderFileCard and FILE_TEXT_MAX');
  const nodes = { fileStats: el('dl'), fileThumbs: el('div'), fileText: el('div'), fileTextList: el('ul') };
  new Function('nodes', 'info', 'clipText', `
    const $ = (id) => nodes[id];
    const document = { createElement: (t) => (${el.toString()})(t) };
    const state = { file: info, img: {}, w: 10, h: 10, fileThumb: null };
    const metaMod = { fileRows: () => [] };
    ${src.slice(a, b + 3)}
    renderFileCard();
  `)(nodes, info, clipText);
  return nodes;
}

test('a 50-step editing history lists 24 lines and says how many more there are', () => {
  const history = Array.from({ length: 50 }, (_, i) => ({ action: 'saved', agent: `Adobe Photoshop ${i}`, when: `2024-01-${i}` }));
  const n = fileCard({ generators: [], text: [], xmp: { history }, c2pa: null });
  const items = n.fileTextList.children;
  assert.equal(items.length, 25);
  assert.equal(items[24].textContent, '…and 26 more not shown.');
  assert.equal(n.fileText.hidden, false);
  // Past the parser's 50 steps the count is only a floor.
  const cut = fileCard({ generators: [], text: [], xmp: { history, historyMore: true }, c2pa: null });
  assert.equal(cut.fileTextList.children[24].textContent, '…and over 26 more not shown.');
  // Steps that collapse into one row still say more were left out, never "over 0".
  const same = Array.from({ length: 50 }, () => ({ action: 'saved', agent: 'Adobe Photoshop' }));
  const one = fileCard({ generators: [], text: [], xmp: { history: same, historyMore: true }, c2pa: null });
  assert.equal(one.fileTextList.children.at(-1).textContent, '…and more history steps not shown.');
  // Short lists end with their last line.
  const few = fileCard({ generators: [], text: [], xmp: { history: history.slice(0, 3) }, c2pa: null });
  assert.equal(few.fileTextList.children.length, 3);
  assert.ok(few.fileTextList.children.every((li) => li.children.length === 2));
});

test('group names go on past Z as AA, AB, and line IDs stay chip-shaped', () => {
  const names = Array.from({ length: 30 }, (_, i) => groupName(i));
  assert.equal(names[20], 'Z');
  assert.deepEqual(names.slice(21, 24), ['AA', 'AB', 'AC']);
  for (const n of names) assert.match(`${n}12`, /^[A-Z]{1,2}\d+$/);
});

// A measuring canvas: about half an em per character, a full em for CJK and emoji.
function fakeCanvas() {
  const texts = [];
  const size = (f) => Number(/(\d+)px/.exec(f)?.[1] || 10);
  const width = (s, f) => [...String(s)].reduce((w, ch) => w + (ch.codePointAt(0) > 0x2e80 ? 1 : 0.56) * size(f), 0);
  let n = 0;
  globalThis.Path2D = class { arc() {} roundRect() {} };
  globalThis.document = {
    createElement() {
      const cv = { width: 0, height: 0, real: n++ > 0 };
      cv.getContext = () => new Proxy({ canvas: cv, font: '10px x' }, {
        get(t, k) {
          if (k in t) return t[k];
          if (k === 'measureText') return (s) => ({ width: width(s, t.font) });
          if (k === 'fillText') return (s, x, y) => { if (cv.real) texts.push({ s, x, y, w: width(s, t.font) }); };
          return () => {};
        },
        set(t, k, v) { t[k] = v; return true; },
      });
      return cv;
    },
    createElementNS: () => ({ setAttribute() {}, children: [] }),
  };
  return texts;
}

test('a report with 60 reflections, 40 shadows, 30 groups and huge findings stays a bounded page', () => {
  const texts = fakeCanvas();
  const join = (a) => `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`;
  const R = Array.from({ length: 60 }, (_, i) => `R${i + 1}`);
  const S = Array.from({ length: 40 }, (_, i) => `S${i + 1}`);
  const huge = 'Lorem ipsum dolor sit amet '.repeat(400);
  const cards = [
    { id: 'reflections', status: 'bad', summary: 'x', items: [{ status: 'bad', text: `Reflections do not meet at one point: ${join(R.map((r) => `${r} (off by 2.0°)`))}.` }] },
    { id: 'shadows', status: 'bad', summary: 'x', items: [{ status: 'bad', text: `Shadows ${join(S)} cannot all come from one light source.` }] },
    { id: 'lines', status: 'bad', summary: 'x', items: Array.from({ length: 30 }, (_, i) => ({ status: 'bad', text: `Lines ${groupName(i)} do not meet. ${huge}` })) },
    { id: 'file', status: 'lead', summary: 'x', items: [{ status: 'lead', text: 'W'.repeat(20000) }] },
  ];
  const name = `${'x'.repeat(200)}👨‍👩‍👧‍👦写真مرحبا.jpg`;
  for (const figure of [null, { width: 1000, height: 1000 }, { width: 3, height: 16384 }]) {
    texts.length = 0;
    const page = renderReport(figure, { name, w: 1, h: 5000, ids: [...R, ...S], cards, date: '', summary: { status: 'bad', title: '3 things don’t add up', print: 'p' } });
    assert.ok(page.width * page.height <= MAX_PAGE_PIXELS, `${page.height}`);
    // Every line stays inside the page's margin, and the page ends with its footer.
    for (const t of texts) assert.ok(t.x >= 0 && t.x + t.w <= page.width - 40 + 0.5, `${t.s.slice(0, 40)} ends at ${t.x + t.w}`);
    assert.ok(texts.at(-1).y <= page.height, 'footer drawn on the page');
    assert.ok(texts.some((t) => /photo-physics/.test(t.s)), 'the link is drawn');
    assert.match(texts.at(-1).s, /genuine\.$/);
    assert.ok(texts.some((t) => /more not shown|…$/.test(t.s)), 'cut rows say so');
  }
});

// ---------- result rows and cards with worst-case values ----------

const ODD = /NaN|undefined|Infinity|\bnull\b|\[object/;
const ARTIST = 0x013b;
const fileInfo = (exif, extra = {}) => ({ format: 'jpeg', kind: 'jpeg', bytes: 123456, generators: [], editors: [], text: [], xmp: null, c2pa: null, exif, ...extra });
function assertClean(rows, what) {
  for (const [k, v] of rows) {
    assert.equal(typeof v, 'string', `${what}: ${k}`);
    assert.ok(!ODD.test(v), `${what}: ${k} reads ${JSON.stringify(v)}`);
    assert.ok(!/[\u0000-\u001f\u007f‪-‮]/.test(v), `${what}: ${k} keeps a control character`);
    assert.ok([...v].length <= ROW_MAX, `${what}: ${k} is ${v.length} long`);
  }
}

test('EXIF text that is very long, right-to-left, emoji or control characters gives clean, capped rows', async () => {
  const long = 'Q'.repeat(250);
  for (const [make, model, soft] of [
    [long, long, long],
    ['كانون', 'שָׁלוֹם 📷 👨‍👩‍👧‍👦', '‮erahsotohP'],
    ['Ca\u0000non\r\n', 'EOS\u0008\u001b[2J R5', 'Lightroom\u0007\u0085'],
  ]) {
    const info = await readFileInfo(exifJpeg([[MAKE, utf8z(make)], [MODEL, utf8z(model)], [SOFTWARE, utf8z(soft)], [ARTIST, utf8z(long)]]));
    const rows = fileRows(info);
    assertClean(rows, make.slice(0, 10));
    for (const f of fileFindings(info, { w: 10, h: 10 })) assert.ok(!ODD.test(f.text), f.text);
  }
  // Real RTL script and emoji survive the cleaning.
  const info = await readFileInfo(exifJpeg([[MAKE, utf8z('كانون')], [MODEL, utf8z('📷 👨‍👩‍👧‍👦')]]));
  assert.match(Object.fromEntries(fileRows(info)).Camera, /كانون 📷 👨‍👩‍👧‍👦/);
});

test('extreme or broken numbers never show as NaN, undefined or Infinity in the File rows', () => {
  const exifs = [
    { gps: { lat: 90, lon: 180, alt: 99999, time: '9999:12:31 23:59:59' } },
    { gps: { lat: -90, lon: -180, alt: -0, time: null } },
    { gps: { lat: NaN, lon: NaN, alt: NaN, time: 'x' } },
    { gps: { lat: 1, lon: 1, alt: Infinity, time: null } },
    { dateTimeOriginal: '0001:01:01 00:00:00', modifyDate: '9999:12:31 23:59:59', offsetTime: '+99:99' },
    { orientation: 9999, pixelX: 2 ** 53 - 1, pixelY: 1 },
    { thumb: { width: 0, height: 0, quality: { quality: NaN } } },
  ];
  for (const ex of exifs) assertClean(fileRows(fileInfo(ex)), JSON.stringify(ex));
  for (const bytes of [NaN, undefined, Infinity, -1, 0, 1e15]) assertClean(fileRows(fileInfo(null, { bytes })), `bytes ${bytes}`);
  const t = { width: 10, height: 10 };
  for (const thumb of [{ score: NaN }, { score: Infinity }, { differs: 'aspect', aspectThumb: Infinity, aspectMain: NaN }, { differs: 'aspect', aspectThumb: 0, aspectMain: 1.5 }]) {
    assertClean(fileRows(fileInfo({ thumb: t }), { thumb }), JSON.stringify(thumb));
  }
  assert.equal(gpsText({ lat: 90, lon: -180, alt: null }), '90.0000° N, 180.0000° W');
  assert.equal(gpsText({ lat: NaN, lon: 0 }), 'present');
  assert.equal(dateText('0001:01:01 00:00:00'), '1 Jan 0001, 00:00');
  assert.equal(dateText('9999:12:31 23:59:59'), '31 Dec 9999, 23:59');
});

test('a photo taken in year 1 is measured from year 1, not 1901', () => {
  const info = fileInfo({ dateTimeOriginal: '0001:01:01 00:00:00', modifyDate: '2001:01:01 00:00:00' });
  const saved = fileFindings(info).find((f) => /saved again/.test(f.text));
  // 2,000 years is about 730,485 days; from 1901 it would be 36,525.
  assert.match(saved.text, /saved again 730485 days/);
});

test('cards never say NaN, undefined or Infinity for broken counts, angles or sizes', () => {
  const ctxs = [{}, { count: NaN }, { count: Infinity }, { count: -1 }, { aiMore: NaN }, { aiMore: Infinity }, { stage: undefined }];
  const itemSets = [
    [],
    [{ key: 'flag', data: { err: NaN } }],
    [{ key: 'flag', data: { err: Infinity } }],
    [{ key: 'level-clean', data: { shrunk: NaN } }],
    [{ key: 'level-fairly', data: { shrunk: Infinity } }],
    [{ key: 'ok', data: { excused: 1, why: 'nope' } }],
    [{ key: 'ok', data: {} }],
    [{ key: 'bad', data: { reversed: 1, misses: NaN, between: NaN } }],
    [{ key: 'two', data: { same: true, more: NaN } }],
  ];
  for (const check of ['perspective', 'grain', 'shadows', 'lines', 'reflections', 'file', 'ai']) {
    for (const ctx of ctxs) {
      for (const items of itemSets) {
        const p = plainCard(check, items, ctx);
        const text = [p.summary, p.print ?? '', ...p.body].join(' | ');
        assert.ok(!ODD.test(text), `${check} ${JSON.stringify(ctx)} ${JSON.stringify(items)}: ${text.match(/.{0,30}(NaN|undefined|Infinity|null).{0,10}/)?.[0]}`);
      }
    }
  }
});

test('500 text chunks and 500 history steps keep the File section short', () => {
  const text = Array.from({ length: 500 }, (_, i) => ({ key: `k${i}`, value: `v${i} ${'x'.repeat(300)}` }));
  const history = Array.from({ length: 500 }, (_, i) => ({ action: 'saved', agent: `App ${i}` }));
  const info = fileInfo(null, { format: 'png', text, xmp: { history, historyMore: true } });
  const rows = fileRows(info);
  assertClean(rows, '500 rows');
  assert.ok(rows.length < 20, `${rows.length} rows`);
  assert.equal(Object.fromEntries(rows)['Text chunks'], 'k0, k1, k2, k3 …');
  const n = fileCard(info);
  assert.equal(n.fileTextList.children.length, 25);
  assert.match(n.fileTextList.children[24].textContent, /^…and over \d+ more not shown\.$/);
  for (const li of n.fileTextList.children.slice(0, 24)) assert.ok(li.children[1].textContent.length <= 400);
});

test('the result text can wrap: long values break and grid or flex children may shrink', () => {
  const rule = (sel) => css.match(new RegExp(`(?:^|\\n)${sel.replace(/[.]/g, '\\.')} \\{([^}]*)\\}`))?.[1] || '';
  // The File rows: a two-column grid whose value column may shrink below its longest word.
  assert.match(rule('.stats'), /grid-template-columns: auto minmax\(0, 1fr\)/);
  assert.match(rule('.stats dd'), /overflow-wrap: anywhere/);
  assert.match(rule('.stats dd'), /min-width: 0/);
  for (const sel of ['.card-text', '.sum-title', '.ftk', '.ftv', '.tech li', '.fthumbs figcaption']) assert.match(rule(sel), /overflow-wrap: anywhere/, sel);
  assert.match(rule('.card-text'), /min-width: 0/);
});
