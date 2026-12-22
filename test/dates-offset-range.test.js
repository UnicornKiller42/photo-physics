// An offset in the EXIF form but outside -12:00 to +14:00, or with minutes
// past 59 ("+15:00", "+05:99"), is not read as a zone by the dates note, so
// the Taken and Modified rows must not show it as one: they quote it as not
// read, as they do an offset not in the EXIF form.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dateText, fileFindings, fileRows } from '../src/metadata.js';

test('an offset out of range is quoted as not read', () => {
  for (const o of ['+15:00', '-13:00', '+14:30', '+05:99', '+99:99']) {
    assert.equal(dateText('2024:06:05 10:00:00', o), `5 Jun 2024, 10:00 (offset ${o} not read)`, o);
  }
});

test('the widest offsets and zero still show as zones', () => {
  for (const o of ['+14:00', '-12:00', '+00:00', '-00:00', '+05:45']) {
    assert.equal(dateText('2024:06:05 10:00:00', o), `5 Jun 2024, 10:00 ${o}`, o);
  }
});

test('the rows agree with the dates note when an offset is out of range', () => {
  const exif = { make: 'Canon', model: 'Canon EOS R5', dateTimeOriginal: '2024:06:05 10:00:00', offsetTimeOriginal: '+15:00', modifyDate: '2024:06:05 08:00:00', offsetTime: '+00:00' };
  const info = { format: 'jpeg', kind: 'jpeg', bytes: 1000, generators: [], editors: [], text: [], xmp: null, c2pa: null, exif };
  // The note compares bare clock times and names a time zone as a cause.
  assert.ok(fileFindings(info).some((x) => /before it was taken .*another time zone/.test(x.text)));
  const rows = Object.fromEntries(fileRows(info));
  assert.equal(rows.Taken, '5 Jun 2024, 10:00 (offset +15:00 not read)');
  assert.equal(rows.Modified, '5 Jun 2024, 08:00 +00:00');
});
