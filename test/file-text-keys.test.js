// The File section's readable text leaves out a text field only when a
// generator line already shows it, matched by the whole field name: a JPEG
// comment must stay when the EXIF UserComment is what names a generator,
// though "Comment" is part of "UserComment". The section is lifted from
// src/app.js and run on stand-ins.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { clipText } from '../src/plain.js';
import * as metaMod from '../src/metadata.js';

const app = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
const le16 = (n) => [n & 255, (n >> 8) & 255];
const le32 = (n) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
const be16 = (n) => [(n >> 8) & 255, n & 255];

/** A JPEG with an EXIF UserComment (ASCII) and a JPEG comment. */
function jpeg(userComment, comment) {
  const uc = [...Buffer.from('ASCII\0\0\0'), ...Buffer.from(userComment, 'latin1')];
  // IFD0: one entry (the ExifIFD pointer) at 8; ExifIFD at 26; its data at 44.
  const t = [0x49, 0x49, ...le16(42), ...le32(8), ...le16(1), ...le16(0x8769), ...le16(4), ...le32(1), ...le32(26), ...le32(0)];
  t.push(...le16(1), ...le16(0x9286), ...le16(7), ...le32(uc.length), ...le32(44), ...le32(0), ...uc);
  const app1 = [...Buffer.from('Exif\0\0'), ...t];
  const c = [...Buffer.from(comment, 'utf8')];
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe1, ...be16(app1.length + 2), ...app1, 0xff, 0xfe, ...be16(c.length + 2), ...c, 0xff, 0xd9]);
}

function renderFile(info) {
  const a = app.indexOf('function renderFileCard() {');
  const b = app.indexOf('\n}\n', a) + 2;
  assert.ok(a > 0 && b > a, 'renderFileCard found');
  const el = (tag) => {
    const kids = [];
    const node = {
      tag, kids, hidden: false, title: '', className: '',
      append: (...xs) => kids.push(...xs), querySelector: () => null,
      classList: { toggle: () => {} }, focus: () => {},
      get children() { return kids; },
    };
    let text = '';
    Object.defineProperty(node, 'textContent', { get: () => text, set: (v) => { text = String(v); kids.length = 0; } });
    return node;
  };
  const ids = { fileStats: el('dl'), fileThumbs: el('div'), fileText: el('div'), fileTextList: el('ul') };
  const state = { file: info, img: {}, w: 10, h: 10, fileThumb: null };
  new Function('state', '$', 'document', 'metaMod', 'clipText', 'FILE_TEXT_MAX', `${app.slice(a, b)}\nrenderFileCard();`)(
    state, (id) => ids[id], { createElement: el, activeElement: null }, metaMod, clipText, 24);
  return ids.fileTextList.kids.map((li) => [li.kids[0]?.textContent, li.kids[1]?.textContent]);
}

test('a JPEG comment stays when the EXIF UserComment names a generator', async () => {
  const info = await metaMod.readFileInfo(jpeg('Steps: 20, Sampler: Euler a, CFG scale: 7', 'Shot for the spring issue'));
  assert.ok(info.generators.some((g) => g.where === '“EXIF UserComment”'), JSON.stringify(info.generators));
  const lines = renderFile(info);
  assert.ok(lines.some(([k, v]) => k === 'Comment' && v === 'Shot for the spring issue'), JSON.stringify(lines));
  // The UserComment itself is shown once, as the generator line.
  assert.equal(lines.filter(([, v]) => /Steps: 20/.test(v)).length, 1, JSON.stringify(lines));
});
