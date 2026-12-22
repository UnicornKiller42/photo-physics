// An EXIF date that is not on the calendar (31 February) used to roll into
// the next month, so 2024:02:31 and 2024:03:02 read as the same moment and
// the File row said "31 Feb 2024". A time zone offset no zone has (+99:00,
// +05:75) used to be read as one, so two identical times read as "saved
// again 4 days after it was taken". Both are now left unread: the row shows
// the file's own text (an impossible offset may itself be a sign of
// tampering), and no note is built on them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileFindings, fileRows, dateText } from '../src/metadata.js';

const fileInfo = (exif) => ({ format: 'jpeg', kind: 'jpeg', bytes: 123456, generators: [], editors: [], text: [], xmp: null, c2pa: null, exif: { make: 'Canon', model: 'Canon EOS R5', ...exif } });
const dateNotes = (exif) => fileFindings(fileInfo(exif)).filter((x) => /taken/.test(x.text));
const row = (exif, label) => fileRows(fileInfo(exif)).find((r) => r[0] === label)?.[1];

test('a day the month does not have is not a date', () => {
  // 31 February would roll to 2 March, the same moment as the other date.
  assert.deepEqual(dateNotes({ dateTimeOriginal: '2024:02:31 10:00:00', modifyDate: '2024:03:02 10:00:00' }), []);
  assert.deepEqual(dateNotes({ dateTimeOriginal: '2024:04:31 10:00:00', modifyDate: '2024:04:20 10:00:00' }), []);
  assert.equal(dateText('2024:02:31 10:00:00'), '2024:02:31 10:00:00');
  assert.equal(dateText('2023:02:29 10:00:00'), '2023:02:29 10:00:00');
  assert.equal(dateText('2024:06:31 10:00:00'), '2024:06:31 10:00:00');
  assert.equal(row({ dateTimeOriginal: '2024:02:30 10:00:00' }, 'Taken'), '2024:02:30 10:00:00');
});

test('leap days and month ends that exist still read', () => {
  assert.equal(dateText('2024:02:29 10:00:00'), '29 Feb 2024, 10:00');
  assert.equal(dateText('2000:02:29 10:00:00'), '29 Feb 2000, 10:00');
  assert.equal(dateText('1900:02:29 10:00:00'), '1900:02:29 10:00:00');
  assert.equal(dateText('2024:04:30 10:00:00'), '30 Apr 2024, 10:00');
  assert.equal(dateText('2024:12:31 23:59:00'), '31 Dec 2024, 23:59');
  const n = dateNotes({ dateTimeOriginal: '2024:02:29 10:00:00', modifyDate: '2024:03:02 10:00:00' });
  assert.equal(n.length, 1);
  assert.match(n[0].text, /saved again 2 days after/);
});

test('an offset no time zone has is shown as written, not read as hours', () => {
  for (const bad of ['+99:00', '+05:75', '-13:00', '+14:30', '+24:00']) {
    const exif = { dateTimeOriginal: '2024:06:05 10:00:00', offsetTimeOriginal: bad, modifyDate: '2024:06:05 10:00:00', offsetTime: '+00:00' };
    assert.deepEqual(dateNotes(exif), [], bad);
    // Quoted as not read, so the row does not show a zone the notes skip.
    assert.equal(row(exif, 'Taken'), `5 Jun 2024, 10:00 (offset ${bad} not read)`, bad);
  }
});

test('real offsets at the ends of the range still count', () => {
  // 10:00 in Kiribati (+14:00) and 08:00 the day before at -12:00 are both 20:00 UTC.
  const exif = { dateTimeOriginal: '2024:06:06 10:00:00', offsetTimeOriginal: '+14:00', modifyDate: '2024:06:05 08:00:00', offsetTime: '-12:00' };
  assert.deepEqual(dateNotes(exif), []);
  assert.equal(row(exif, 'Taken'), '6 Jun 2024, 10:00 +14:00');
  assert.equal(row(exif, 'Modified'), '5 Jun 2024, 08:00 -12:00');
  assert.equal(dateText('2024:06:05 10:00:00', '+05:45'), '5 Jun 2024, 10:00 +05:45');
});

test('year 0 and a second past 60 show as written, as the notes leave them out', () => {
  for (const bad of ['0000:06:05 10:00:00', '0000:02:29 10:00:00', '2024:06:05 10:00:61', '2024:06:05 10:00:99']) {
    assert.equal(dateText(bad, '+02:00'), bad, bad);
    assert.equal(row({ dateTimeOriginal: bad }, 'Taken'), bad, bad);
  }
  assert.equal(dateText('2016:12:31 23:59:60'), '31 Dec 2016, 23:59');
  assert.equal(dateText('2024:06:05 10:00'), '5 Jun 2024, 10:00');
});

test('a date shown without seconds is also checked', () => {
  // The row read "5 Jun 2024, 10:00", but the notes skipped the date, so a
  // file saved 4 days before it was taken got no note.
  const exif = { dateTimeOriginal: '2024:06:05 10:00', modifyDate: '2024:06:01 10:00:00' };
  assert.equal(row(exif, 'Taken'), '5 Jun 2024, 10:00');
  const n = dateNotes(exif);
  assert.equal(n.length, 1);
  assert.match(n[0].text, /last saved 4 days before/);
});

test('Compare tells copies apart whose dates differ only in seconds', async () => {
  const { metaDiff } = await import('../src/compare.js');
  const i = (d) => ({ format: 'jpeg', exif: { dateTimeOriginal: d } });
  assert.deepEqual(metaDiff(i('2024:06:05 10:00:00'), i('2024:06:05 10:00:45')).rows, [['Taken', '5 Jun 2024, 10:00', '5 Jun 2024, 10:00:45']]);
  assert.deepEqual(metaDiff(i('2024:06:05 10:00:00'), i('2024:06:05 10:00')).rows, []);
});
