// Edge cases around the JPEG form (lossless, over 8-bit) and the header walk
// it rides on: restart markers in the scan, a progressive file with several
// scans and odd sampling, arithmetic coding, 16-bit tables and a file cut
// off right after its scan header. An ordinary camera file must come out as
// ordinary: not cut off, not lossless or deep, no lead.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileInfo, fileFindings, fileRows, jpegForm } from '../src/metadata.js';
import { openError, OPEN_ERRORS } from '../src/plain.js';

const enc = (s) => [...Buffer.from(s, 'latin1')];
const be16 = (n) => [(n >> 8) & 255, n & 255];
const le16 = (n) => [n & 255, (n >> 8) & 255];
const le32 = (n) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
const seg = (marker, payload) => [0xff, marker, ...be16(payload.length + 2), ...payload];

/** APP1 EXIF with Make and Model only. */
function app1(make = 'Canon', model = 'Canon EOS R5') {
  const m = enc(`${make}\0`);
  const n = enc(`${model}\0`);
  const at = 8 + 2 + 2 * 12 + 4;
  const tiff = [...enc('II'), ...le16(42), ...le32(8), ...le16(2),
    ...le16(0x010f), ...le16(2), ...le32(m.length), ...le32(at),
    ...le16(0x0110), ...le16(2), ...le32(n.length), ...le32(at + m.length),
    ...le32(0), ...m, ...n];
  return seg(0xe1, [...enc('Exif\0\0'), ...tiff]);
}

// Custom (camera-like) tables: not the IJG ones, so no "standard tables" note.
const dqt8 = () => seg(0xdb, [0x00, ...Array.from({ length: 64 }, (_, i) => 2 + (i % 5)), 0x01, ...Array.from({ length: 64 }, (_, i) => 3 + (i % 7))]);
const dqt16 = () => seg(0xdb, [0x10, ...Array.from({ length: 64 }, (_, i) => be16(16 + i * 3)).flat(), 0x11, ...Array.from({ length: 64 }, (_, i) => be16(24 + i * 5)).flat()]);
const frame = (marker, precision, sampling = [0x22, 0x11, 0x11]) => seg(marker, [precision, ...be16(48), ...be16(64), 3, 1, sampling[0], 0, 2, sampling[1], 1, 3, sampling[2], 1]);
const dht = () => seg(0xc4, [0x00, 1, ...new Array(15).fill(0), 0]);
const sos = (ss = 0, se = 63, comps = [1, 2, 3]) => seg(0xda, [comps.length, ...comps.flatMap((c) => [c, 0x00]), ss, se, 0]);
// Entropy-coded bytes with stuffed FF 00 and, every 40 bytes, a restart marker.
const scan = (n, rst = true) => Array.from({ length: n }, (_, i) => (i % 31 === 5 ? [0xff, 0x00] : rst && i % 40 === 39 ? [0xff, 0xd0 + ((i / 40) & 7)] : [(i * 53) & 0x7f])).flat();

const info = (bytes) => readFileInfo(Uint8Array.from(bytes));
const leads = (i) => fileFindings(i).filter((x) => x.status !== 'info' && x.status !== 'none');
const format = (i) => fileRows(i).find((r) => r[0] === 'Format')[1];

test('a camera JPEG with a restart interval and markers in its scan is whole and ordinary', async () => {
  const dri = seg(0xdd, be16(4));
  const i = await info([0xff, 0xd8, ...app1(), ...dqt8(), ...frame(0xc0, 8), ...dht(), ...dri, ...sos(), ...scan(2000), 0xff, 0xd9]);
  assert.equal(i.truncated, false);
  assert.equal(i.form, null);
  assert.equal(i.subsampling, '4:2:0');
  assert.deepEqual(leads(i), []);
  assert.doesNotMatch(format(i), /cut off/);
  assert.ok(!fileFindings(i).some((x) => /ends early/.test(x.text)));
});

test('a progressive JPEG with many scans and odd sampling is whole and ordinary', async () => {
  // 3x1 luma over 1x1 chroma: unusual, legal, and not a sign of anything.
  const scans = [sos(0, 0), ...scan(300, false), ...dht(), ...sos(1, 5, [1]), ...scan(300, false), ...dht(), ...sos(6, 63, [1]), ...scan(300, false), ...sos(1, 63, [2]), ...scan(100, false)];
  const i = await info([0xff, 0xd8, ...app1(), ...dqt8(), ...frame(0xc2, 8, [0x31, 0x11, 0x11]), ...dht(), ...scans, 0xff, 0xd9]);
  assert.equal(i.progressive, true);
  assert.equal(i.truncated, false);
  assert.equal(i.form, null);
  assert.equal(i.subsampling, '3x1,1x1');
  assert.match(format(i), /^JPEG prog\. · 3x1,1x1 · /);
  assert.deepEqual(leads(i), []);
  // Chroma sampled finer than luma, and a zero factor from a damaged byte: named, never NaN.
  for (const s of [[0x11, 0x22, 0x22], [0x22, 0x01, 0x11]]) {
    const j = await info([0xff, 0xd8, ...dqt8(), ...frame(0xc2, 8, s), ...sos(), ...scan(50, false), 0xff, 0xd9]);
    assert.doesNotMatch(format(j), /NaN|Infinity|undefined/, String(s));
  }
});

test('arithmetic-coded frames: 8-bit stays ordinary, 12-bit is deep, SOF11 is lossless', async () => {
  const dac = seg(0xcc, [0x00, 0x10, 0x11, 0x05]);
  const make = (m, p) => [0xff, 0xd8, ...app1(), ...dqt8(), ...frame(m, p), ...dac, ...sos(), ...scan(400), 0xff, 0xd9];
  for (const [m, p, form, prog] of [[0xc9, 8, null, false], [0xca, 8, null, true], [0xc9, 12, 'deep', false], [0xca, 12, 'deep', true], [0xcb, 8, 'lossless', false]]) {
    const i = await info(make(m, p));
    const tag = `${m.toString(16)}/${p}`;
    assert.equal(i.form, form, tag);
    assert.equal(i.progressive, prog, tag);
    assert.equal(i.truncated, false, tag);
    assert.equal(jpegForm(Uint8Array.from(make(m, p))), form, tag);
    assert.deepEqual(leads(i), [], tag);
  }
});

test('a 12-bit JPEG with 16-bit tables reads, with no lead and no NaN quality', async () => {
  const i = await info([0xff, 0xd8, ...app1(), ...dqt16(), ...frame(0xc1, 12), ...dht(), ...sos(), ...scan(500), 0xff, 0xd9]);
  assert.equal(i.form, 'deep');
  assert.equal(i.truncated, false);
  assert.equal(i.tables.length, 2);
  assert.ok(i.tables.every((t) => t.precision === 16));
  assert.deepEqual(leads(i), []);
  for (const [, v] of fileRows(i)) assert.doesNotMatch(String(v), /NaN|Infinity|undefined/);
  assert.equal(openError('jpeg', 'scan.jpg', { w: i.width, h: i.height, form: i.form }), OPEN_ERRORS.deep);
});

test('a lossless JPEG with no quantization tables gets no quality and no lead', async () => {
  const i = await info([0xff, 0xd8, ...app1('Hasselblad', 'H6D-100c'), ...frame(0xc3, 16, [0x11, 0x11, 0x11]), ...dht(), ...seg(0xda, [3, 1, 0, 2, 0, 3, 0, 1, 0, 0]), ...scan(400, false), 0xff, 0xd9]);
  assert.equal(i.form, 'lossless');
  assert.equal(i.quality, null);
  assert.equal(i.truncated, false);
  assert.deepEqual(leads(i), []);
  assert.ok(!fileRows(i).some((r) => r[0] === 'Quality'));
});

test('cut off right after the scan header: a plain note, and the form still read', async () => {
  for (const [m, p, form] of [[0xc0, 8, null], [0xc2, 12, 'deep'], [0xc3, 16, 'lossless']]) {
    const bytes = Uint8Array.from([0xff, 0xd8, ...app1(), ...dqt8(), ...frame(m, p), ...dht(), ...sos()]);
    const i = await readFileInfo(bytes);
    const tag = `${m.toString(16)}/${p}`;
    assert.equal(i.truncated, true, tag);
    assert.equal(i.form, form, tag);
    assert.equal(jpegForm(bytes), form, tag);
    const cut = fileFindings(i).filter((x) => /ends early/.test(x.text));
    assert.equal(cut.length, 1, tag);
    assert.equal(cut[0].status, 'info');
    assert.deepEqual(leads(i), [], tag);
    assert.match(format(i), /cut off/);
    // A lossless or deep file that fails to open is named by its form, which
    // is the reason a browser refuses it even when whole.
    assert.equal(openError('jpeg', 'a.jpg', { w: i.width, h: i.height, form: i.form }), form ? OPEN_ERRORS[form] : OPEN_ERRORS.damaged, tag);
  }
});

test('cut off inside the frame header: no form, no crash', async () => {
  const whole = [0xff, 0xd8, ...dqt8(), ...frame(0xc3, 16)];
  for (let cut = whole.length - 12; cut < whole.length; cut++) {
    const bytes = Uint8Array.from(whole.slice(0, cut));
    const i = await readFileInfo(bytes);
    assert.equal(i.truncated, true, String(cut));
    assert.equal(i.form, null, String(cut));
    assert.equal(jpegForm(bytes), null);
  }
});

test('a thumbnail in a different form does not set the photo\'s form', async () => {
  // A 12-bit EXIF thumbnail would be odd, but it must not make an ordinary
  // 8-bit photo read as deep; the photo's own frame decides.
  const t = [0xff, 0xd8, ...dqt8(), ...frame(0xc1, 12), ...sos(), ...scan(60), 0xff, 0xd9];
  const ifd1At = 8 + 2 + 12 + 4;
  const thumbAt = ifd1At + 2 + 2 * 12 + 4;
  const exif = [...enc('Exif\0\0'), ...enc('II'), ...le16(42), ...le32(8),
    ...le16(1), ...le16(0x010f), ...le16(2), ...le32(4), ...enc('Cam\0'), ...le32(ifd1At),
    ...le16(2), ...le16(0x0201), ...le16(4), ...le32(1), ...le32(thumbAt), ...le16(0x0202), ...le16(4), ...le32(1), ...le32(t.length), ...le32(0), ...t];
  const bytes = Uint8Array.from([0xff, 0xd8, ...seg(0xe1, exif), ...dqt8(), ...frame(0xc0, 8), ...sos(), ...scan(500), 0xff, 0xd9]);
  const i = await readFileInfo(bytes);
  assert.equal(i.form, null);
  assert.equal(jpegForm(bytes), null);
  assert.equal(i.truncated, false);
});

