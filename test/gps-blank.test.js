// GPS fields that hold only zeros (0/1, as phones write without a fix): that
// is no position, so the File row says so instead of "present", a phone photo
// gets the no-location note, and Compare tells such a copy from one with a
// position. 0/0 is damage and stays "present", except where the references
// are zero bytes too: Android wipes a picked photo's GPS that way. Files built
// here from bytes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileInfo, fileFindings, fileRows, gpsText, mapUrl, ijgTable, IJG_LUMA, IJG_CHROMA, ZIGZAG } from '../src/metadata.js';
import { metaDiff } from '../src/compare.js';
import { fileKey } from '../src/plain.js';

const enc = (s) => [...Buffer.from(s, 'latin1')];
const be16 = (n) => [(n >> 8) & 255, n & 255];
const seg = (marker, payload) => [0xff, marker, ...be16(payload.length + 2), ...payload];

function jpeg(exif) {
  const zz = (t) => ZIGZAG.map((n) => t[n]);
  const dqt = seg(0xdb, [0x00, ...zz(ijgTable(IJG_LUMA, 85)), 0x01, ...zz(ijgTable(IJG_CHROMA, 85))]);
  const sof = seg(0xc0, [8, ...be16(48), ...be16(64), 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
  const sos = seg(0xda, [3, 1, 0, 2, 0x11, 3, 0x11, 0, 63, 0]);
  const app1 = exif ? seg(0xe1, [...enc('Exif\0\0'), ...exif]) : [];
  return Uint8Array.from([0xff, 0xd8, ...app1, ...dqt, ...sof, ...sos, 0, 0, 0xff, 0xd9]);
}

/**
 * A TIFF block with IFD0 and, when gps is given, a GPS IFD. Entries are
 * [tag, type, count, bytes]: bytes of up to 4 sit in the entry, longer ones
 * in a heap after the IFDs. Little or big endian.
 */
function tiff({ le = false, ifd0 = [], gps = null }) {
  const w16 = (n) => (le ? [n & 255, (n >> 8) & 255] : [(n >> 8) & 255, n & 255]);
  const w32 = (n) => (le ? [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255] : [(n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255]);
  const size = (list) => 2 + list.length * 12 + 4;
  const zero = [0x8825, 4, 1, null];
  const list0 = [...ifd0, ...(gps ? [zero] : [])].sort((a, b) => a[0] - b[0]);
  const gpsAt = 8 + size(list0);
  let heap = gpsAt + (gps ? size(gps) : 0);
  const tail = [];
  const write = (list) => {
    const b = [...w16(list.length)];
    for (const [tag, type, count, raw] of list) {
      const bytes = raw === null ? w32(gpsAt) : raw(w16, w32);
      b.push(...w16(tag), ...w16(type), ...w32(count));
      if (bytes.length <= 4) b.push(...bytes, ...new Array(4 - bytes.length).fill(0));
      else { b.push(...w32(heap)); tail.push(...bytes); heap += bytes.length; }
    }
    b.push(...w32(0));
    return b;
  };
  const out = [...(le ? enc('II') : enc('MM')), ...w16(42), ...w32(8), ...write(list0)];
  if (gps) out.push(...write(gps));
  out.push(...tail);
  return out;
}

const ascii = (tag, s) => [tag, 2, s.length + 1, () => enc(`${s}\0`)];
const rat = (tag, pairs, type = 5) => [tag, type, pairs.length, (w16, w32) => pairs.flatMap(([a, b]) => [...w32(a), ...w32(b)])];
const byte = (tag, v) => [tag, 1, 1, () => [v]];
const dms = (d, m, s) => [[d, 1], [m, 1], [Math.round(s * 100), 100]];

/** GPS entries for a position given in degrees, minutes and seconds. */
function position({ latRef = 'N', lat = dms(52, 30, 58.68), lonRef = 'E', lon = dms(13, 22, 39.72), alt = null, altRef = null, date = null, time = null } = {}) {
  const e = [];
  if (latRef != null) e.push(ascii(0x0001, latRef));
  if (lat) e.push(rat(0x0002, lat));
  if (lonRef != null) e.push(ascii(0x0003, lonRef));
  if (lon) e.push(rat(0x0004, lon));
  if (altRef != null) e.push(byte(0x0005, altRef));
  if (alt) e.push(rat(0x0006, [alt]));
  if (time) e.push(rat(0x0007, time));
  if (date) e.push(ascii(0x001d, date));
  return e;
}

const camera = (make = 'Apple', model = 'iPhone 15') => [ascii(0x010f, make), ascii(0x0110, model)];
const read = (opts) => readFileInfo(jpeg(tiff(opts)));
const row = (info, k) => fileRows(info).find(([key]) => key === k)?.[1];

const zeros = [[0, 1], [0, 1], [0, 100]];
const blankRef = (tag) => [tag, 2, 2, () => [0, 0]];
/** Zeros with the references blank too. */
const blankRefs = () => [blankRef(0x0001), rat(0x0002, zeros), blankRef(0x0003), rat(0x0004, zeros)];
/** As a phone without a fix writes it: N and E, 0/1 everywhere. */
const noFix = () => position({ lat: dms(0, 0, 0), lon: dms(0, 0, 0) });
const note = (info) => fileFindings(info).find((x) => /no location \(GPS\)/.test(x.text));

test('a position of zeros only reads as blank, not as "present"', async () => {
  for (const [what, gps] of [['blank references', blankRefs()], ['no fix', noFix()], ['no references', [rat(0x0002, zeros), rat(0x0004, zeros)]]]) {
    for (const le of [false, true]) {
      const info = await read({ le, ifd0: camera('Google', 'Pixel 8'), gps });
      assert.equal(info.exif.gps.blank, true, what);
      assert.equal(info.exif.gps.lat, null, what);
      assert.equal(row(info, 'GPS'), 'zeros only, no position', what);
      assert.equal(mapUrl(info.exif.gps), null, what);
    }
  }
});

test('a phone photo with a blank position gets the no-location note', async () => {
  for (const gps of [blankRefs(), noFix()]) {
    const n = note(await read({ ifd0: camera('Google', 'Pixel 8'), gps }));
    assert.ok(n);
    assert.equal(n.status, 'info');
    assert.match(n.text, /^File: /);
    assert.match(n.text, /GPS fields hold only zeros/);
    assert.match(n.text, /no fix/);
    assert.match(n.text, /says nothing on its own/);
    assert.equal(fileKey(n.text), 'other');
  }
  // A camera, not a phone: the row says it, no note.
  assert.ok(!note(await read({ ifd0: camera('Canon', 'Canon EOS R5'), gps: blankRefs() })));
});

test('only both coordinates at zero count: one real coordinate, 0/0 or other damage stays as it was', async () => {
  const half = await read({ ifd0: camera(), gps: position({ lat: dms(0, 0, 0) }) });
  assert.ok(!half.exif.gps.blank);
  assert.equal(row(half, 'GPS'), '0.0000° N, 13.3777° E');
  const damaged = await read({ ifd0: camera(), gps: position({ latRef: null }) });
  assert.ok(!damaged.exif.gps.blank);
  assert.equal(row(damaged, 'GPS'), 'present');
  assert.ok(!note(damaged));
  // 0/0 is damage, not a zero: "present", no note, with N and E, with no
  // references, or with one reference that is not zero bytes.
  const dd = [[0, 0], [0, 0], [0, 0]];
  for (const gps of [position({ lat: dd, lon: dd }), [rat(0x0002, dd), rat(0x0004, dd)], [blankRef(0x0001), rat(0x0002, dd), ascii(0x0003, 'E'), rat(0x0004, dd)], [blankRef(0x0001), rat(0x0002, dd), [0x0003, 2, 2, () => [0, 0x45]], rat(0x0004, dd)], position({ lat: [[0, 1], [0, 0], [0, 1]], lon: dms(0, 0, 0) })]) {
    const info = await read({ ifd0: camera('Google', 'Pixel 8'), gps });
    assert.ok(!info.exif.gps.blank);
    assert.equal(row(info, 'GPS'), 'present');
    assert.ok(!note(info));
  }
  const empty = await read({ ifd0: camera(), gps: [] });
  assert.ok(!empty.exif.gps.blank);
  assert.equal(row(empty, 'GPS'), 'present');
  assert.equal(gpsText({ blank: true }), 'zeros only, no position');
});

test('GPS that Android wiped to zero bytes, references too, reads as blank', async () => {
  const dd = [[0, 0], [0, 0], [0, 0]];
  const wiped = (ref) => [ref(0x0001), rat(0x0002, dd), ref(0x0003), rat(0x0004, dd)];
  for (const ref of [blankRef, (tag) => byte(tag, 0)]) {
    for (const le of [false, true]) {
      const info = await read({ le, ifd0: camera('Google', 'Pixel 8'), gps: wiped(ref) });
      assert.equal(info.exif.gps.blank, true);
      assert.equal(info.exif.gps.lat, null);
      assert.equal(row(info, 'GPS'), 'zeros only, no position');
      assert.equal(mapUrl(info.exif.gps), null);
      assert.ok(note(info));
    }
  }
  // A real 0° N, 0° E with its references stays as it was.
  const real = await read({ ifd0: camera('Google', 'Pixel 8'), gps: noFix() });
  assert.equal(row(real, 'GPS'), 'zeros only, no position');
  const realDd = await read({ ifd0: camera('Google', 'Pixel 8'), gps: position({ lat: dd, lon: dd }) });
  assert.equal(row(realDd, 'GPS'), 'present');
});

test('Compare shows a blanked copy apart from one with a position', async () => {
  const a = await read({ ifd0: camera(), gps: position() });
  const b = await read({ ifd0: camera(), gps: noFix() });
  const m = metaDiff(a, b, { a: { w: 64, h: 48 }, b: { w: 64, h: 48 } });
  const r = m.rows.find((x) => x[0] === 'GPS');
  assert.ok(r, 'GPS differs');
  assert.equal(r[1], '52.5163° N, 13.3777° E');
  assert.equal(r[2], 'zeros only, no position');
});
