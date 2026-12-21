// An EXIF date with a month, hour or minute past the clock (month 00 or 13,
// 24:00, 10:60) is no date: Date.UTC would roll it into the next day or year,
// so the row would show a date the file does not hold and the notes would
// count from it. Shown as written, left out of the notes; the last real
// values still read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileFindings, dateText } from '../src/metadata.js';

const fileInfo = (exif) => ({ format: 'jpeg', kind: 'jpeg', bytes: 123456, generators: [], editors: [], text: [], xmp: null, c2pa: null, exif: { make: 'Canon', model: 'Canon EOS R5', ...exif } });
const dateNotes = (exif) => fileFindings(fileInfo(exif)).filter((x) => /taken/.test(x.text));

test('month 00 or 13, hour 24 and minute 60 show as written and give no note', () => {
  for (const bad of ['2024:00:05 10:00:00', '2024:13:05 10:00:00', '2024:06:05 24:00:00', '2024:06:05 10:60:00']) {
    assert.equal(dateText(bad), bad, bad);
    // Set against a date days away, so a rolled date would give a note.
    assert.deepEqual(dateNotes({ dateTimeOriginal: bad, modifyDate: '2024:07:20 10:00:00' }), [], bad);
    assert.deepEqual(dateNotes({ dateTimeOriginal: '2023:01:01 10:00:00', modifyDate: bad }), [], bad);
  }
});

test('month 01 and 12, hour 00 and 23 and minute 59 still read', () => {
  assert.equal(dateText('2024:01:05 00:00:00'), '5 Jan 2024, 00:00');
  assert.equal(dateText('2024:12:05 23:59:00'), '5 Dec 2024, 23:59');
  const n = dateNotes({ dateTimeOriginal: '2024:01:05 00:00:00', modifyDate: '2024:12:05 23:59:00' });
  assert.equal(n.length, 1);
  assert.match(n[0].text, /saved again 336 days after/);
});
