// GPS references and limits not pinned elsewhere: references written as a
// BYTE (some writers do, instead of ASCII) with real letters, and the exact
// ends of the ranges, the pole and the antimeridian, which are real places,
// against 60 minutes, which is no minute. Files built here from bytes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileInfo, fileRows, ijgTable, IJG_LUMA, IJG_CHROMA, ZIGZAG } from '../src/metadata.js';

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

const read = (opts) => readFileInfo(jpeg(tiff(opts)));
const row = (info, k) => fileRows(info).find(([key]) => key === k)?.[1];

test('references written as a BYTE with real letters read like ASCII ones', async () => {
  for (const le of [false, true]) {
    const sw = await read({ le, gps: [byte(0x0001, 0x53), rat(0x0002, dms(33, 52, 4)), byte(0x0003, 0x57), rat(0x0004, dms(151, 12, 36))] });
    assert.ok(sw.exif.gps.lat < 0 && sw.exif.gps.lon < 0);
    assert.equal(row(sw, 'GPS'), '33.8678° S, 151.2100° W');
    const ne = await read({ le, gps: [byte(0x0001, 0x6e), rat(0x0002, dms(52, 30, 58.68)), byte(0x0003, 0x65), rat(0x0004, dms(13, 22, 39.72))] });
    assert.equal(row(ne, 'GPS'), '52.5163° N, 13.3777° E');
  }
  // A byte that is no reference letter is still damage.
  const odd = await read({ gps: [byte(0x0001, 0x58), rat(0x0002, dms(52, 0, 0)), byte(0x0003, 0x45), rat(0x0004, dms(13, 0, 0))] });
  assert.equal(row(odd, 'GPS'), 'present');
});

test('exactly 90° and exactly 180° are places, 60 minutes is not a minute', async () => {
  const pole = await read({ gps: position({ latRef: 'S', lat: dms(90, 0, 0), lonRef: 'W', lon: dms(180, 0, 0) }) });
  assert.equal(pole.exif.gps.lat, -90);
  assert.equal(pole.exif.gps.lon, -180);
  assert.equal(row(pole, 'GPS'), '90.0000° S, 180.0000° W');
  const north = await read({ gps: position({ lat: dms(90, 0, 0), lon: dms(180, 0, 0) }) });
  assert.equal(row(north, 'GPS'), '90.0000° N, 180.0000° E');
  const sixty = await read({ gps: position({ lat: dms(52, 60, 0) }) });
  assert.equal(sixty.exif.gps.lat, null);
  assert.equal(row(sixty, 'GPS'), 'present');
  const last = await read({ gps: position({ lat: [[52, 1], [5999, 100], [0, 1]] }) });
  assert.equal(row(last, 'GPS'), '52.9998° N, 13.3777° E');
});
