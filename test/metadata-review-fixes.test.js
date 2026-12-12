// Review fixes in src/metadata.js, from the reviewer's byte layouts: EXIF text
// tags stored with a damaged type, a PNG text keyword of megabytes, an XMP
// history of unclosed '<rdf:li ' items, and a File card whose file could not
// be read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readFileInfo, fileRows, fileFindings, parseXmp, dateText } from '../src/metadata.js';
import { metaDiff, earlierCopy } from '../src/compare.js';
import { plainCard } from '../src/cards.js';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
const enc = (s) => [...Buffer.from(s, 'latin1')];
const be32 = (n) => [(n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255];

/** A little-endian TIFF: IFD0 holds `ifd0` and a pointer to the EXIF IFD,
 * which holds `exif`; entries are [tag, type, bytes]. */
function tiff(ifd0, exif) {
  const b = [];
  const w16 = (v) => b.push(v & 255, (v >> 8) & 255);
  const w32 = (v) => { w16(v & 0xffff); w16(v >>> 16); };
  const all0 = [...ifd0, [0x8769, 4, null]];
  const exifAt = 8 + 2 + all0.length * 12 + 4;
  let d = exifAt + 2 + exif.length * 12 + 4;
  const data = [];
  b.push(0x49, 0x49); w16(42); w32(8);
  const put = (tag, type, bytes) => {
    w16(tag); w16(type);
    if (bytes === null) { w32(1); w32(exifAt); return; }
    w32(bytes.length);
    if (bytes.length <= 4) b.push(...[...bytes, 0, 0, 0, 0].slice(0, 4));
    else { w32(d); data.push(...bytes); d += bytes.length; }
  };
  w16(all0.length); for (const e of all0) put(...e); w32(0);
  w16(exif.length); for (const e of exif) put(...e); w32(0);
  b.push(...data);
  return b;
}
function jpeg(ifd0, exif) {
  const app1 = [...enc('Exif\0\0'), ...tiff(ifd0, exif)];
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe1, (app1.length + 2) >> 8, (app1.length + 2) & 255, ...app1, 0xff, 0xd9]);
}

test('OffsetTimeOriginal stored as UNDEFINED (type 7) reads as text and the rows do not throw', async () => {
  const info = await readFileInfo(jpeg([], [[0x9003, 2, enc('2024:06:05 09:39:00\0')], [0x9011, 7, enc('+02:00')]]));
  assert.equal(info.exif.offsetTimeOriginal, '+02:00');
  const rows = Object.fromEntries(fileRows(info));
  assert.equal(rows.Taken, '5 Jun 2024, 09:39 +02:00');
});

test('dateText ignores an offset that is not text', () => {
  assert.equal(dateText('2024:06:05 09:39:00', new Uint8Array([43, 48])), '5 Jun 2024, 09:39');
  assert.equal(dateText('2024:06:05 09:39:00', 7), '5 Jun 2024, 09:39');
});

test('every text tag with every non-text type: no throw and no byte lists in the rows', async () => {
  const base0 = [[0x010f, 2, enc('Canon\0')], [0x0110, 2, enc('Canon EOS R5\0')], [0x0131, 2, enc('Photoshop 25\0')], [0x0132, 2, enc('2024:06:06 10:00:00\0')], [0x010e, 2, enc('A caption\0')], [0x013b, 2, enc('Me\0')]];
  const baseE = [[0x9003, 2, enc('2024:06:05 09:39:00\0')], [0x9004, 2, enc('2024:06:05 09:39:00\0')], [0x9010, 2, enc('+02:00\0')], [0x9011, 2, enc('+02:00\0')], [0xa434, 2, enc('RF 24-70\0')]];
  for (const which of [0, 1]) {
    const list = which ? baseE : base0;
    for (let i = 0; i < list.length; i++) {
      for (const ty of [1, 6, 7, 8, 11, 12, 0, 99]) {
        const i0 = base0.map((e) => [...e]);
        const iE = baseE.map((e) => [...e]);
        (which ? iE : i0)[i][1] = ty;
        const info = await readFileInfo(jpeg(i0, iE));
        const at = `tag ${list[i][0].toString(16)} type ${ty}`;
        for (const v of Object.values(info.exif)) if (v instanceof Uint8Array) assert.fail(`${at}: bytes in exif`);
        let rows;
        assert.doesNotThrow(() => { rows = fileRows(info, { w: 16, h: 16 }); }, at);
        assert.doesNotThrow(() => fileFindings(info, { w: 16, h: 16 }), at);
        assert.doesNotThrow(() => metaDiff(info, info), at);
        assert.doesNotThrow(() => earlierCopy(info, info), at);
        for (const [k, v] of rows) assert.doesNotMatch(v, /\d+,\d+,\d+/, `${at}: ${k}`);
      }
    }
  }
});

test('a PNG text keyword of 4 MB reads fast, capped', async () => {
  const parts = [Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])];
  const chunk = (type, data) => parts.push(Buffer.from(be32(data.length)), Buffer.from(type, 'latin1'), Buffer.from(data), Buffer.alloc(4));
  chunk('IHDR', [...be32(1), ...be32(1), 8, 0, 0, 0, 0]);
  chunk('tEXt', Buffer.concat([Buffer.alloc(4_000_000, 0x41), Buffer.from('\0v')]));
  chunk('IEND', []);
  const t = performance.now();
  const info = await readFileInfo(new Uint8Array(Buffer.concat(parts)));
  const d = performance.now() - t;
  assert.ok(d < 500, `took ${d} ms`);
  assert.ok(info.text[0].key.length <= 80);
});

test('an XMP history of 64,000 unclosed "<rdf:li " items is fast', () => {
  const xml = `<x:xmpmeta><xmpMM:History>${'<rdf:li '.repeat(64_000)}></xmpMM:History>`;
  const t = performance.now();
  parseXmp(xml);
  const d = performance.now() - t;
  assert.ok(d < 200, `${d} ms`);
});

test('a file whose details could not be read ends the reading state with an honest note', () => {
  // The File step is done, not active forever.
  const a = src.indexOf('function stepState(id) {');
  const b = src.indexOf('\n}\n', a);
  const step = (st) => new Function('state', 'ui', 'aiOk', 'ai', `${src.slice(a, b + 3)} return stepState('file');`)(st, { progress: 0 }, false, {});
  assert.equal(step({ file: null, fileRun: 3, fileFailed: 0 }), 'active');
  assert.equal(step({ file: null, fileRun: 3, fileFailed: 3 }), 'done');
  // A newer photo reads again.
  assert.equal(step({ file: null, fileRun: 4, fileFailed: 3 }), 'active');

  // The File card's details say so.
  const c = src.indexOf('function renderFileCard() {');
  const e = src.indexOf('\n}\n', c);
  const card = (st) => {
    const nodes = { fileStats: { textContent: '' }, fileThumbs: {}, fileText: {} };
    new Function('nodes', 'state', `const $ = (id) => nodes[id]; ${src.slice(c, e + 3)} renderFileCard();`)(nodes, st);
    return nodes.fileStats.textContent;
  };
  assert.equal(card({ file: null, img: {}, fileRun: 3, fileFailed: 0 }), 'Reading the file…');
  assert.equal(card({ file: null, img: {}, fileRun: 3, fileFailed: 3 }), 'Couldn’t read this file’s details.');

  // The summary card: info, never a lead.
  const pc = plainCard('file', [], { unreadable: true });
  assert.equal(pc.status, 'info');
  assert.equal(pc.summary, 'Couldn’t read this file’s details.');
  assert.match(src, /unreadable: id === 'file' && !state\.file && state\.fileFailed === state\.fileRun/);
  // A failed read marks only its own photo and rebuilds the lists in place.
  assert.match(src, /infoP\?\.then\(\(info\) => \{\s*if \(!info \|\| fileRun !== state\.fileRun\) return fileFail\(fileRun, info\);/);
  const f = src.indexOf('function fileFail(run, info) {');
  const g = src.indexOf('\n}\n', f);
  const calls = [];
  const unread = (st, run) => new Function('state', 'listFocus', 'analyze', `${src.slice(f, g + 3)} fileFail(${run}, null);`)(
    st, () => { calls.push('focus'); return () => calls.push('back'); }, () => calls.push('analyze'));
  const st = { fileRun: 5, fileFailed: 0, img: {} };
  unread(st, 4);
  assert.equal(st.fileFailed, 0, 'an older photo\u2019s failure is ignored');
  unread(st, 5);
  assert.equal(st.fileFailed, 5);
  assert.deepEqual(calls, ['focus', 'analyze', 'back']);
});
