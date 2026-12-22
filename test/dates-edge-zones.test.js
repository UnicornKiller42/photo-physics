// Edge cases of the dates note: gaps across a year end or a leap day, the
// two-year step to years, offsets such as +05:45, -00:00 or +0545, and an
// EXIF block as cameras write it, with sub-seconds and the offsets in their
// own tags. Each is what a camera or phone really writes, so the note must
// read as plain arithmetic and never as an edit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileFindings, fileRows, readFileInfo } from '../src/metadata.js';
import { fileKey } from '../src/plain.js';

const fileInfo = (exif) => ({ format: 'jpeg', kind: 'jpeg', bytes: 123456, generators: [], editors: [], text: [], xmp: null, c2pa: null, exif: { make: 'Canon', model: 'Canon EOS R5', ...exif } });
const strip = (s) => s.replace(/[⁦-⁩]/g, '');
const notes = (exif) => fileFindings(fileInfo(exif));
const dateNote = (exif) => notes(exif).find((x) => /it was taken/.test(x.text));
const note = (taken, saved, o = {}) => strip(dateNote({ dateTimeOriginal: taken, modifyDate: saved, ...o })?.text || '');

test('a save just after midnight on 1 January, read in its zones, is 90 minutes after', () => {
  // 00:30 at +01:00 is 23:30 UTC on 31 December; 20:00 at -05:00 is 01:00 UTC.
  const n = dateNote({ dateTimeOriginal: '2024:01:01 00:30:00', offsetTimeOriginal: '+01:00', modifyDate: '2023:12:31 20:00:00', offsetTime: '-05:00' });
  const t = strip(n.text);
  assert.match(t, /^File: saved again 90 minutes after it was taken/);
  assert.match(t, /2024:01:01 00:30:00 \+01:00, ModifyDate 2023:12:31 20:00:00 -05:00; each read in its own time zone\)/);
  assert.equal(n.status, 'info');
  assert.equal(fileKey(n.text), 'resaved');
});

test('the widest offsets, +14:00 and -12:00, put a day-earlier date 2 hours later', () => {
  const t = note('2024:06:06 00:00:00', '2024:06:05 00:00:00', { offsetTimeOriginal: '+14:00', offsetTime: '-12:00' });
  assert.match(t, /saved again 2 hours after it was taken/);
});

test('a year-end gap without offsets counts clock time across the year', () => {
  assert.match(note('2023:12:31 23:00:00', '2024:01:01 01:00:00'), /saved again 2 hours after/);
  assert.match(note('2023:12:30 12:00:00', '2024:01:02 12:00:00'), /saved again 3 days after/);
});

test('29 February counts in a leap year and is no date in another', () => {
  assert.match(note('2024:02:28 12:00:00', '2024:03:01 12:00:00'), /saved again 2 days after/);
  assert.match(note('2000:02:29 12:00:00', '2000:03:02 12:00:00'), /saved again 2 days after/);
  // Not leap years: no note, and the row shows the date as written.
  for (const bad of ['2023:02:29 12:00:00', '1900:02:29 12:00:00']) {
    assert.equal(note(bad, '2024:06:05 12:00:00'), '', bad);
    const rows = fileRows(fileInfo({ dateTimeOriginal: bad }));
    assert.deepEqual(rows.find((r) => r[0] === 'Taken'), ['Taken', bad]);
  }
});

test('two years from a leap day: 729 days stays in days, 730 is 2 years', () => {
  // 29 Feb 2020 to 28 Feb 2022 is 730 days (2020 had the extra day).
  assert.match(note('2020:03:01 10:00:00', '2022:02:28 10:00:00'), /saved again 729 days after/);
  assert.match(note('2020:02:29 10:00:00', '2022:02:28 10:00:00'), /saved again 2 years after/);
  // Years are whole and never "1 years" or "0 years".
  for (const [a, b] of [['2020:02:29 10:00:00', '2022:03:01 10:00:00'], ['2000:01:01 00:00:00', '2002:12:31 00:00:00']]) {
    assert.doesNotMatch(note(a, b), /\b[01] years|\.\d+ years/);
  }
});

test('years before it was taken read in years too, and blame no time zone with both offsets', () => {
  const t = note('2034:01:01 00:00:00', '2024:01:01 00:00:00', { offsetTimeOriginal: '+05:45', offsetTime: '+05:45' });
  assert.match(t, /^File: last saved 10 years before it was taken/);
  assert.match(t, /00:00:00 \+05:45, ModifyDate 2024:01:01 00:00:00 \+05:45\)/);
  assert.match(t, /camera clock set wrong or a date changed by hand/);
  assert.doesNotMatch(t, /time zone/);
});

test('+05:45 and +05:30 are different zones, a quarter of an hour apart', () => {
  // Nepal and India: the same clock time is 15 minutes apart. Under two
  // minutes no note is given, so this is a note of 15 minutes.
  const n = dateNote({ dateTimeOriginal: '2024:06:05 12:00:00', offsetTimeOriginal: '+05:45', modifyDate: '2024:06:05 12:00:00', offsetTime: '+05:30' });
  const t = strip(n.text);
  assert.match(t, /saved again 15 minutes after/);
  assert.match(t, /\+05:45, ModifyDate 2024:06:05 12:00:00 \+05:30; each read in its own time zone/);
});

test('-00:00 and +00:00 are one zone: quoted as written, no time zone remark', () => {
  const t = note('2024:06:05 10:00:00', '2024:06:05 13:00:00', { offsetTimeOriginal: '-00:00', offsetTime: '+00:00' });
  assert.match(t, /saved again 3 hours after/);
  assert.match(t, /10:00:00 -00:00, ModifyDate 2024:06:05 13:00:00 \+00:00\)/);
  assert.doesNotMatch(t, /own time zone/);
});

test('an offset without its colon is not read: bare dates, and the zone named as a cause', () => {
  // +0545 is no EXIF offset, so the two clock times are compared as they are.
  const after = note('2024:06:05 10:00:00', '2024:06:05 13:00:00', { offsetTimeOriginal: '+0545', offsetTime: '+05:45' });
  assert.match(after, /\(EXIF DateTimeOriginal 2024:06:05 10:00:00, ModifyDate 2024:06:05 13:00:00\)\.$/);
  const before = note('2024:06:05 13:00:00', '2024:06:05 10:00:00', { offsetTimeOriginal: '+0545', offsetTime: '+05:45' });
  assert.match(before, /last saved 3 hours before/);
  assert.match(before, /software that wrote one date in another time zone/);
  assert.doesNotMatch(before, /0545/);
  // The row quotes an unread offset as not read rather than showing it as a zone.
  const rows = fileRows(fileInfo({ dateTimeOriginal: '2024:06:05 10:00:00', offsetTimeOriginal: '+0545' }));
  assert.deepEqual(rows.find((r) => r[0] === 'Taken'), ['Taken', '5 Jun 2024, 10:00 (offset +0545 not read)']);
});

test('sub-seconds in the date string do not change the count', () => {
  assert.match(note('2024:06:05 10:00:00.250', '2024:06:05 10:05:00'), /saved again 5 minutes after/);
  // Within two minutes: no note at all.
  assert.equal(note('2024:06:05 10:00:00.999', '2024:06:05 10:01:59'), '');
});

// ---- A camera's EXIF block, read from the bytes ----

const enc = (s) => [...Buffer.from(s, 'latin1')];
const le16 = (n) => [n & 255, (n >> 8) & 255];
const le32 = (n) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
const be16 = (n) => [(n >> 8) & 255, n & 255];

/** Little-endian TIFF: IFD0 (Make, Model, DateTime, ExifIFD pointer) and an
 * Exif IFD with DateTimeOriginal, OffsetTime, OffsetTimeOriginal and the
 * sub-second tags, the way cameras split them. ASCII values sit after the
 * IFDs; each ends in NUL. */
function exifBlock({ make, model, modify, taken, offset, offsetOriginal, subSec, subSecOriginal }) {
  const ifd0 = [[0x010f, make], [0x0110, model], [0x0132, modify]];
  const exif = [[0x9003, taken], [0x9010, offset], [0x9011, offsetOriginal], [0x9290, subSec], [0x9291, subSecOriginal]];
  const ifd0At = 8;
  const exifAt = ifd0At + 2 + (ifd0.length + 1) * 12 + 4;
  let dataAt = exifAt + 2 + exif.length * 12 + 4;
  const data = [];
  const entry = ([tag, s]) => {
    const v = enc(`${s}\0`);
    const e = [...le16(tag), ...le16(2), ...le32(v.length)];
    if (v.length <= 4) return [...e, ...v, ...new Array(4 - v.length).fill(0)];
    const at = dataAt;
    dataAt += v.length;
    data.push(...v);
    return [...e, ...le32(at)];
  };
  const ifd0Bytes = [...le16(ifd0.length + 1), ...ifd0.flatMap(entry), ...le16(0x8769), ...le16(4), ...le32(1), ...le32(exifAt), ...le32(0)];
  const exifBytes = [...le16(exif.length), ...exif.flatMap(entry), ...le32(0)];
  return [...enc('II'), ...le16(42), ...le32(ifd0At), ...ifd0Bytes, ...exifBytes, ...data];
}

const seg = (marker, payload) => [0xff, marker, ...be16(payload.length + 2), ...payload];
function jpegWith(exif) {
  const sof = seg(0xc0, [8, ...be16(48), ...be16(64), 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
  const sos = seg(0xda, [3, 1, 0, 2, 0x11, 3, 0x11, 0, 63, 0]);
  return Uint8Array.from([0xff, 0xd8, ...seg(0xe1, [...enc('Exif\0\0'), ...exifBlock(exif)]), ...sof, ...sos, 0x12, 0x34, 0xff, 0xd9]);
}

test('a camera file with sub-seconds and offsets in their own tags reads as an ordinary re-save', async () => {
  const info = await readFileInfo(jpegWith({
    make: 'NIKON CORPORATION', model: 'NIKON Z 6', modify: '2024:12:31 23:59:58', taken: '2024:12:31 18:10:07',
    offset: '+05:45', offsetOriginal: '+05:45', subSec: '42', subSecOriginal: '07',
  }));
  assert.equal(info.truncated, false);
  assert.equal(info.exif.offsetTimeOriginal, '+05:45');
  assert.equal(info.exif.dateTimeOriginal, '2024:12:31 18:10:07');
  const items = fileFindings(info);
  // Only notes: a date gap is not a lead and not a sign of an edit.
  assert.ok(items.every((x) => x.status === 'info' || x.status === 'none'), JSON.stringify(items.map((x) => [x.status, x.text.slice(0, 60)])));
  const t = strip(items.find((x) => /it was taken/.test(x.text)).text);
  assert.match(t, /saved again 6 hours after it was taken \(EXIF DateTimeOriginal 2024:12:31 18:10:07 \+05:45, ModifyDate 2024:12:31 23:59:58 \+05:45\)\./);
  const rows = fileRows(info);
  assert.deepEqual(rows.find((r) => r[0] === 'Taken'), ['Taken', '31 Dec 2024, 18:10 +05:45']);
});

test('a phone that flew east over New Year: the dates read in their zones, not a day apart', async () => {
  // Taken 31 Dec 22:00 in Berlin (21:00 UTC), saved 1 Jan 06:30 in Tokyo
  // (21:30 UTC on 31 Dec): half an hour, not a day.
  const info = await readFileInfo(jpegWith({
    make: 'Apple', model: 'iPhone 15', modify: '2025:01:01 06:30:00', taken: '2024:12:31 22:00:00',
    offset: '+09:00', offsetOriginal: '+01:00', subSec: '512', subSecOriginal: '128',
  }));
  const t = strip(fileFindings(info).find((x) => /it was taken/.test(x.text)).text);
  assert.match(t, /saved again 30 minutes after/);
  assert.match(t, /each read in its own time zone/);
  assert.doesNotMatch(t, /days|hours/);
});
