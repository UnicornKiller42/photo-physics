// Worst-case text from photo files: camera, software and XMP strings are
// written by whoever made the file. Zero-width characters inside a Latin word,
// hidden tag characters and blank fillers must not make a field read as
// something else or look empty, and a cut value keeps its longer text in the
// tooltip. The File section is lifted from src/app.js and run on stand-ins.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cleanText, blankText, clipText } from '../src/plain.js';
import * as metaMod from '../src/metadata.js';

const { readFileInfo, fileRows, ROW_MAX, TITLE_MAX } = metaMod;
const app = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');

const le16 = (n) => [n & 255, (n >> 8) & 255];
const le32 = (n) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
const be16 = (n) => [(n >> 8) & 255, n & 255];
const utf8z = (s) => [...Buffer.from(s, 'utf8'), 0];
const SOFTWARE = 0x0131, MODEL = 0x0110;

/** A JPEG with EXIF IFD0 ASCII tags ([tag, text]), an XMP CreatorTool and a comment. */
function jpeg({ tags = [], tool = null, comment = null } = {}) {
  const segs = [];
  if (tags.length) {
    const t = [0x49, 0x49, ...le16(42), ...le32(8), ...le16(tags.length)];
    let data = 8 + 2 + 12 * tags.length + 4;
    const extra = [];
    for (const [tag, text] of tags) {
      const bytes = utf8z(text);
      t.push(...le16(tag), ...le16(2), ...le32(bytes.length), ...le32(data));
      extra.push(...bytes);
      data += bytes.length;
    }
    t.push(...le32(0), ...extra);
    const app1 = [...Buffer.from('Exif\0\0'), ...t];
    segs.push(0xff, 0xe1, ...be16(app1.length + 2), ...app1);
  }
  if (tool != null) {
    const xml = `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmp:CreatorTool="${tool}"/></rdf:RDF></x:xmpmeta>`;
    const app1 = [...Buffer.from('http://ns.adobe.com/xap/1.0/\0'), ...Buffer.from(xml, 'utf8')];
    segs.push(0xff, 0xe1, ...be16(app1.length + 2), ...app1);
  }
  if (comment != null) {
    const c = [...Buffer.from(comment, 'utf8')];
    segs.push(0xff, 0xfe, ...be16(c.length + 2), ...c);
  }
  return new Uint8Array([0xff, 0xd8, ...segs, 0xff, 0xd9]);
}

const HIDDEN = /[­͏​-‍‪-‮⁦-⁩\u0000]|[\u{e0000}-\u{e007f}]/u;

test('zero-width characters inside a Latin name go, so the editor shown is the editor found', async () => {
  assert.equal(cleanText('Adobe Photo​shop'), 'Adobe Photoshop');
  assert.equal(cleanText('Photo­sh͏op‌‍'), 'Photoshop');
  assert.equal(cleanText('​GIMP​'), 'GIMP');
  // Scripts and emoji that need them keep them.
  for (const s of ['ภาษา​ไทย', 'می‌خواهم', 'क्‍ष', '👨‍👩‍👧', '写真​東京']) assert.equal(cleanText(s), s, s);
  for (const [where, f] of [
    ['EXIF Software', jpeg({ tags: [[SOFTWARE, 'Adobe Photo​shop 25.0']] })],
    ['XMP CreatorTool', jpeg({ tool: 'Adobe‍ Photo­shop' })],
  ]) {
    const info = await readFileInfo(f);
    assert.deepEqual(info.editors.map((e) => e.name), ['Photoshop'], where);
    for (const [k, v] of fileRows(info)) assert.doesNotMatch(v, HIDDEN, `${where}: ${k}`);
  }
});

test('a joiner that ends a word before a space or ASCII punctuation stays', () => {
  for (const [what, s] of [
    ['Malayalam chillu (NA, virama, ZWJ) before a space', 'അവന്\u200d വന്നു'],
    ['Malayalam chillu before a full stop', 'അവന്\u200d.'],
    ['Devanagari half form before a hyphen', 'क्\u200d-'],
    ['Urdu abbreviation before a full stop', 'ھ\u200d.'],
    ['Persian ZWNJ before a digit', 'نسخه\u200c2'],
  ]) assert.equal(cleanText(s), s, what);
  // Right after ASCII they still go, and a soft hyphen or zero-width space before ASCII too.
  assert.equal(cleanText('Photo\u200dshop'), 'Photoshop');
  assert.equal(cleanText('Phot\u00f6\u200bshop \u00e9\u00adx'), 'Phot\u00f6shop \u00e9x');
});

test('tag characters carrying hidden text go, and flag emoji keep theirs', async () => {
  const hidden = [...'ignore this'].map((c) => String.fromCodePoint(0xe0000 + c.codePointAt(0))).join('');
  assert.equal(cleanText(`GIMP${hidden}\u{e0001}`), 'GIMP');
  const scotland = '\u{1f3f4}\u{e0067}\u{e0062}\u{e0073}\u{e0063}\u{e0074}\u{e007f}';
  assert.equal(cleanText(`Edinburgh ${scotland}`), `Edinburgh ${scotland}`);
  const info = await readFileInfo(jpeg({ tags: [[MODEL, `Pixel 8${hidden.repeat(500)}`]] }));
  assert.equal(info.exif.model, 'Pixel 8');
});

test('a value of blank fillers is treated as empty, not shown as an empty row', async () => {
  for (const s of ['ㅤ', 'ᅟᅠ', 'ﾠ ', '⠀⠀']) assert.equal(blankText(s), true, JSON.stringify(s));
  assert.equal(blankText('⠀a'), false);
  assert.equal(blankText('한국어'), false);
  const info = await readFileInfo(jpeg({ tags: [[SOFTWARE, 'ㅤㅤ'], [MODEL, '⠀']], tool: 'ﾠ' }));
  const rows = Object.fromEntries(fileRows(info));
  assert.equal(rows.Software, undefined);
  assert.equal(rows['Creator tool'], undefined);
  for (const [k, v] of fileRows(info)) assert.ok(!blankText(v), `${k} shows nothing`);
});

test('markup, overrides, NUL bytes and stacked marks reach the rows as plain, short text', async () => {
  const tool = '&lt;img src=x onerror=alert(1)&gt;\u202Egpj.exe' + 'é'.repeat(3) + '́'.repeat(500);
  const info = await readFileInfo(jpeg({ tags: [[SOFTWARE, `Snap‮seed\u0007`]], tool, comment: `a\u0000b‮${'Z̶'.repeat(10)}` }));
  for (const [k, v] of fileRows(info)) {
    assert.doesNotMatch(v, HIDDEN, k);
    assert.doesNotMatch(v, /\p{M}{5}/u, `${k}: stacked marks`);
  }
  const rows = Object.fromEntries(fileRows(info));
  assert.equal(rows.Software, 'Snapseed');
  assert.match(rows['Creator tool'], /^<img src=x onerror=alert\(1\)>gpj\.exe/);
});

test('a cut row keeps a longer text for its tooltip; a short row has none', async () => {
  const long = `Adobe ${'x'.repeat(5000)}`;
  const info = await readFileInfo(jpeg({ tags: [[SOFTWARE, long], [MODEL, 'Pixel 8']] }));
  const rows = fileRows(info);
  const sw = rows.find(([k]) => k === 'Software');
  assert.equal(sw.length, 3);
  assert.ok(sw[1].endsWith('…') && Array.from(sw[1]).length <= ROW_MAX, 'row cut with an ellipsis');
  assert.ok(sw[2].endsWith('…') && Array.from(sw[2]).length === TITLE_MAX, 'tooltip text capped');
  assert.ok(sw[2].startsWith(sw[1].slice(0, -1)));
  const mid = fileRows(await readFileInfo(jpeg({ tags: [[SOFTWARE, 'y'.repeat(500)]] }))).find(([k]) => k === 'Software');
  assert.equal(mid[2], 'y'.repeat(500), 'a medium value is kept whole for the tooltip');
  for (const r of rows.filter(([k]) => k !== 'Software')) assert.equal(r.length, 2, r[0]);
});

// ---------- the File section, run from app.js on stand-ins ----------
function renderFile(info) {
  const a = app.indexOf('function renderFileCard() {');
  const b = app.indexOf('\n}\n', a) + 2;
  assert.ok(a > 0 && b > a, 'renderFileCard found');
  const el = (tag) => {
    const kids = [];
    const node = {
      tag, kids, hidden: false, title: '', className: '', textContent: '',
      append: (...xs) => kids.push(...xs), prepend: () => {}, querySelector: () => null,
      classList: { toggle: () => {} }, setAttribute: () => {}, focus: () => {},
      get children() { return kids; },
    };
    let text = '';
    Object.defineProperty(node, 'textContent', { get: () => text, set: (v) => { text = String(v); kids.length = 0; } });
    return node;
  };
  const ids = { fileStats: el('dl'), fileThumbs: el('div'), fileText: el('div'), fileTextList: el('ul') };
  const document = { createElement: el, activeElement: null };
  const state = { file: info, img: {}, w: 10, h: 10, fileThumb: null };
  const run = new Function('state', '$', 'document', 'metaMod', 'clipText', 'FILE_TEXT_MAX', `${app.slice(a, b)}\nrenderFileCard();`);
  run(state, (id) => ids[id], document, metaMod, clipText, 24);
  return ids;
}

test('the File section shows cut text with an ellipsis and keeps the longer text in the tooltip', async () => {
  const info = await readFileInfo(jpeg({ tags: [[SOFTWARE, 's'.repeat(3000)], [MODEL, 'Pixel 8']], comment: `c${'w'.repeat(900)}` }));
  const { fileStats, fileTextList } = renderFile(info);
  const dds = fileStats.kids.filter((n) => n.tag === 'dd');
  const sw = dds.find((d) => d.textContent.startsWith('sss'));
  assert.ok(sw.textContent.endsWith('…') && sw.title.length > sw.textContent.length && sw.title.length <= TITLE_MAX, 'Software row');
  const model = dds.find((d) => d.textContent === 'Pixel 8');
  assert.equal(model.title, 'Pixel 8');
  const line = fileTextList.kids.map((li) => li.kids[1]).find((p) => p.textContent.startsWith('cw'));
  assert.ok(line.textContent.endsWith('…') && Array.from(line.textContent).length <= 400);
  assert.equal(line.title, `c${'w'.repeat(900)}`);
  // A short line has no tooltip of its own.
  const info2 = await readFileInfo(jpeg({ comment: 'short note' }));
  const p2 = renderFile(info2).fileTextList.kids[0].kids[1];
  assert.equal(p2.textContent, 'short note');
  assert.equal(p2.title, '');
});

test('the File section writes file text only through textContent and title', () => {
  const a = app.indexOf('function renderFileCard() {');
  const body = app.slice(a, app.indexOf('\n}\n', a));
  assert.doesNotMatch(body, /innerHTML|insertAdjacentHTML|outerHTML/);
});
