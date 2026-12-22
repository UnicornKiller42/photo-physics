// The File card names a time zone cause only when the dates note does. A
// date field may carry text after the date, which the note quotes; text
// such as "local zone, CET" there must not read as the note naming a time zone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileFindings } from '../src/metadata.js';
import { plainCard } from '../src/cards.js';

const card = (exif) => plainCard('file', fileFindings({ format: 'jpeg', kind: 'jpeg', bytes: 123456, generators: [], editors: [], text: [], xmp: null, c2pa: null, exif: { make: 'Canon', model: 'Canon EOS R5', ...exif } }).map((x) => ({ ...x, check: 'file' })), {});

test('a quoted date with "zone," in it does not add the time zone cause', () => {
  const c = card({ dateTimeOriginal: '2024:06:06 10:00:00 local zone, CET', offsetTimeOriginal: '+01:00', modifyDate: '2024:06:05 10:00:00', offsetTime: '+01:00' });
  assert.equal(c.summary, "The file's dates are out of order.");
  assert.doesNotMatch(c.body.join(' '), /time zone/);
});

test('without both offsets the cause is still named, whatever the dates say', () => {
  const c = card({ dateTimeOriginal: '2024:06:06 10:00:00 local zone, CET', modifyDate: '2024:06:05 10:00:00' });
  assert.match(c.body.join(' '), /one date written in another time zone/);
});
