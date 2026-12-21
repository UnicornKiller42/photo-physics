// GPS in EXIF: the GPS IFD's position, altitude and fix time, read from
// small JPEGs built here. Damaged GPS data (no reference, a zero
// denominator, values out of range) falls back to "present"; a position of
// zeros only is blank (see gps-blank.test.js). A phone photo
// without GPS gets a note, as browsers often take the location out.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileInfo, fileFindings, fileRows, gpsText, mapUrl, phonePhoto, ijgTable, IJG_LUMA, IJG_CHROMA, ZIGZAG } from '../src/metadata.js';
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

test('a GPS position in the north and east reads as signed degrees and shows with 4 decimals', async () => {
  const info = await read({ ifd0: camera(), gps: position({ alt: [345, 10], altRef: 0 }) });
  const g = info.exif.gps;
  assert.ok(Math.abs(g.lat - 52.5163) < 1e-4);
  assert.ok(Math.abs(g.lon - 13.3777) < 1e-4);
  assert.equal(g.alt, 34.5);
  assert.equal(row(info, 'GPS'), '52.5163° N, 13.3777° E · 35 m');
  assert.equal(mapUrl(g), `https://www.openstreetmap.org/?mlat=${g.lat.toFixed(5)}&mlon=${g.lon.toFixed(5)}#map=16/${g.lat.toFixed(5)}/${g.lon.toFixed(5)}`);
});

test('south and west are negative, in either byte order', async () => {
  for (const le of [false, true]) {
    const info = await read({ le, gps: position({ latRef: 'S', lat: dms(33, 51, 25.2), lonRef: 'W', lon: dms(70, 40, 0) }) });
    const g = info.exif.gps;
    assert.ok(Math.abs(g.lat + 33.857) < 1e-4, `lat ${g.lat}`);
    assert.ok(Math.abs(g.lon + 70.6667) < 1e-4, `lon ${g.lon}`);
    assert.equal(row(info, 'GPS'), '33.8570° S, 70.6667° W');
    assert.match(mapUrl(g), /mlat=-33\.85700&mlon=-70\.66667#map=16\/-33\.85700\/-70\.66667$/);
  }
});

test('north-west and south-east, lower-case references and decimal degrees in the first rational', async () => {
  const nw = await read({ gps: position({ latRef: 'n', lat: [[40712800, 1000000], [0, 1], [0, 1]], lonRef: 'w', lon: [[74006000, 1000000], [0, 1], [0, 1]] }) });
  assert.equal(row(nw, 'GPS'), '40.7128° N, 74.0060° W');
  const se = await read({ gps: position({ latRef: 'S', lat: dms(33, 52, 4), lonRef: 'E', lon: dms(151, 12, 36) }) });
  assert.equal(row(se, 'GPS'), '33.8678° S, 151.2100° E');
});

test('altitude below sea level, and the fix time in UTC as its own row', async () => {
  const info = await read({ gps: position({ alt: [12, 1], altRef: 1, date: '2024:06:05', time: [[9, 1], [39, 1], [1250, 100]] }) });
  assert.equal(info.exif.gps.alt, -12);
  assert.equal(info.exif.gps.time, '2024:06:05 09:39:12');
  assert.match(row(info, 'GPS'), /· 12 m below sea level$/);
  assert.equal(row(info, 'GPS time'), '5 Jun 2024, 09:39 UTC');
});

test('seconds of exactly 60.00, as Apple ImageIO writes on saving, still give the position', async () => {
  // sips, Preview and Photos write 18° 8' 0" S as 18° 7' 60.00".
  const info = await read({ gps: position({ latRef: 'S', lat: [[18, 1], [7, 1], [6000, 100]], lonRef: 'W', lon: [[175, 1], [11, 1], [6000, 100]], date: '2026:12:31', time: [[9, 1], [50, 1], [0, 1]] }) });
  assert.equal(row(info, 'GPS'), '18.1333° S, 175.2000° W');
  assert.equal(row(info, 'GPS time'), '31 Dec 2026, 09:50 UTC');
});

test('damaged GPS data falls back to "present", without a map link or a time row', async () => {
  const cases = {
    'no latitude reference': position({ latRef: null }),
    'no longitude reference': position({ lonRef: null }),
    'a reference that is not N or S': position({ latRef: 'X' }),
    'east as the latitude reference': position({ latRef: 'E' }),
    'a zero denominator': position({ lat: [[52, 1], [30, 0], [0, 1]] }),
    'a zero denominator in the seconds': position({ lon: [[13, 1], [22, 1], [5, 0]] }),
    'latitude over 90°': position({ lat: dms(91, 0, 0) }),
    'longitude over 180°': position({ lon: dms(180, 0, 1) }),
    'minutes of 60 or more': position({ lat: dms(52, 75, 0) }),
    'seconds over 60': position({ lon: dms(13, 22, 61) }),
    'no latitude value': position({ lat: null }),
    'only two rationals': position({ lat: [[52, 1], [30, 1]] }),
    'an empty GPS IFD': [],
  };
  for (const [what, gps] of Object.entries(cases)) {
    const info = await read({ gps: [...gps, ...(what === 'an empty GPS IFD' ? [] : [ascii(0x001d, '2024:06:05'), rat(0x0007, [[9, 1], [0, 1], [0, 1]])])] });
    assert.ok(info.exif.gps, what);
    assert.equal(info.exif.gps.lat, null, what);
    assert.equal(info.exif.gps.lon, null, what);
    assert.equal(row(info, 'GPS'), 'present', what);
    assert.equal(row(info, 'GPS time'), undefined, what);
    assert.equal(mapUrl(info.exif.gps), null, what);
  }
});

test('a signed (SRATIONAL) negative value, a wrong type and a GPS pointer past the end are damage too', async () => {
  const neg = await read({ gps: [ascii(0x0001, 'N'), rat(0x0002, [[-52 >>> 0, 1], [0, 1], [0, 1]], 10), ascii(0x0003, 'E'), rat(0x0004, dms(13, 0, 0))] });
  assert.equal(row(neg, 'GPS'), 'present');
  const longs = await read({ gps: [ascii(0x0001, 'N'), [0x0002, 4, 3, (w16, w32) => [...w32(52), ...w32(30), ...w32(0)]], ascii(0x0003, 'E'), rat(0x0004, dms(13, 0, 0))] });
  assert.equal(row(longs, 'GPS'), 'present');
  // A GPS pointer into nowhere.
  const block = tiff({ ifd0: [[0x8825, 4, 1, (w16, w32) => w32(0x7fffff00)]] });
  const far = await readFileInfo(jpeg(block));
  assert.equal(row(far, 'GPS'), 'present');
});

test('damaged altitude and time are left out, the position stays', async () => {
  const info = await read({ gps: position({ alt: [5, 0], altRef: 0, date: '2024:13:05', time: [[9, 1], [0, 1], [0, 1]] }) });
  assert.equal(info.exif.gps.alt, null);
  assert.equal(info.exif.gps.time, null);
  assert.equal(row(info, 'GPS'), '52.5163° N, 13.3777° E');
  const odd = await read({ gps: position({ alt: [5, 1], altRef: 7, date: '2024:06:05', time: [[25, 1], [0, 1], [0, 1]] }) });
  assert.equal(odd.exif.gps.alt, null);
  assert.equal(odd.exif.gps.time, null);
});

test('no GPS IFD: no GPS row, and gps is null', async () => {
  const info = await read({ ifd0: camera('Canon', 'Canon EOS R5') });
  assert.equal(info.exif.gps, null);
  assert.equal(row(info, 'GPS'), undefined);
});

test('gpsText takes the older shapes: true or an empty object read as present', () => {
  assert.equal(gpsText(true), 'present');
  assert.equal(gpsText({}), 'present');
  assert.equal(gpsText(null), null);
  assert.equal(mapUrl(true), null);
});

test('the location stays out of the findings, which go into the shared report', async () => {
  const info = await read({ ifd0: camera(), gps: position({ alt: [345, 10], altRef: 0, date: '2024:06:05', time: [[9, 1], [39, 1], [12, 1]] }) });
  const all = fileFindings(info).map((x) => x.text).join('\n');
  assert.doesNotMatch(all, /52\.51|13\.37|GPS|location/i);
});

test('a phone photo without GPS gets a note that browsers often remove the location', async () => {
  const note = (info) => fileFindings(info).find((x) => /no location \(GPS\)/.test(x.text));
  for (const [make, model] of [['Apple', 'iPhone 15 Pro'], ['Google', 'Pixel 8'], ['samsung', 'SM-S918B'], ['Xiaomi', '23049PCD8G'], ['OnePlus', 'CPH2449']]) {
    const info = await read({ ifd0: camera(make, model) });
    const n = note(info);
    assert.ok(n, `${make} ${model}`);
    assert.equal(n.status, 'info');
    assert.match(n.text, /^File: /);
    assert.match(n.text, /Browsers on Android, and sometimes on iOS, remove the location when a photo is picked/);
    assert.equal(fileKey(n.text), 'other');
  }
  // With GPS, even damaged, or from a camera: no note.
  assert.ok(!note(await read({ ifd0: camera(), gps: position() })));
  assert.ok(!note(await read({ ifd0: camera(), gps: position({ latRef: null }) })));
  for (const [make, model] of [['Canon', 'Canon EOS R5'], ['SAMSUNG', 'NX300'], ['Apple', 'iPad Pro'], ['Google', ''], ['NIKON CORPORATION', 'NIKON D750']]) {
    assert.ok(!note(await read({ ifd0: camera(make, model) })), `${make} ${model}`);
  }
  // No EXIF at all: no note either.
  assert.ok(!note(await readFileInfo(jpeg(null))));
});

test('phonePhoto reads Make and Model only as text', () => {
  assert.equal(phonePhoto(null), false);
  assert.equal(phonePhoto({ make: 'Apple', model: new Uint8Array([1]) }), false);
  assert.equal(phonePhoto({ make: 'Apple', model: 'iPhone' }), true);
  assert.equal(phonePhoto({ make: 'motorola', model: 'moto g54 5G' }), true);
});

test('a GPS date the month does not have, such as 29 February 2023, gives no time row', async () => {
  // As the Taken row and the PNG time: 31 April or a leap day out of a leap
  // year is damage, not a time to quote in UTC.
  for (const date of ['2023:02:29', '1900:02:29', '2024:04:31', '2024:02:30', '0000:06:05']) {
    const info = await read({ gps: position({ date, time: [[9, 1], [0, 1], [0, 1]] }) });
    assert.equal(info.exif.gps.time, null, date);
    assert.equal(row(info, 'GPS time'), undefined, date);
    assert.equal(row(info, 'GPS'), '52.5163° N, 13.3777° E', date);
  }
  // Days that exist still read.
  for (const [date, shown] of [['2024:02:29', '29 Feb 2024'], ['2000:02:29', '29 Feb 2000'], ['2023:12:31', '31 Dec 2023']]) {
    const info = await read({ gps: position({ date, time: [[9, 1], [0, 1], [0, 1]] }) });
    assert.equal(row(info, 'GPS time'), `${shown}, 09:00 UTC`, date);
  }
});
