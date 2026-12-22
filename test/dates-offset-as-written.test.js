// A time zone offset not in the EXIF form ("+5:30" or "+0545" for "+05:30"
// or "+05:45") is not read as a zone, so the dates note compares bare clock
// times, but the Taken and Modified rows still quote it as written and say
// it was not read, rather than leaving it out without a word. Text that is
// no offset at all stays out.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dateText, fileRows } from '../src/metadata.js';

test('an offset in the EXIF form is shown as the zone', () => {
  assert.equal(dateText('2024:06:05 10:00:00', '+05:30'), '5 Jun 2024, 10:00 +05:30');
});

test('an offset not in the EXIF form is quoted as written, marked as not read', () => {
  for (const o of ['+5:30', '+0545', '-8', ' -08 ']) {
    assert.equal(dateText('2024:06:05 10:00:00', o), `5 Jun 2024, 10:00 (offset ${o.trim()} not read)`, o);
  }
});

test('the rows quote both malformed offsets', () => {
  const info = { format: 'jpeg', kind: 'jpeg', bytes: 1000, generators: [], editors: [], text: [], xmp: null, c2pa: null, exif: { make: 'Canon', model: 'Canon EOS R5', dateTimeOriginal: '2024:06:05 10:00:00', offsetTimeOriginal: '+5:30', modifyDate: '2024:06:05 12:00:00', offsetTime: '+0530' } };
  const rows = Object.fromEntries(fileRows(info));
  assert.equal(rows.Taken, '5 Jun 2024, 10:00 (offset +5:30 not read)');
  assert.equal(rows.Modified, '5 Jun 2024, 12:00 (offset +0530 not read)');
});

test('text that is no offset stays out', () => {
  for (const o of ['nonsense', '', '   ', '+', '+05:30:00', 'UTC']) {
    assert.equal(dateText('2024:06:05 10:00:00', o), '5 Jun 2024, 10:00', JSON.stringify(o));
  }
});
