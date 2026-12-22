// Dates out of order: when the file does not give both time zone offsets,
// the note under Details names software that wrote one date in another time
// zone as a cause. The File card's own words must name it too, or the card
// reads as if only a wrong clock or a hand edit could explain a phone photo
// "saved" three hours before it was taken.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileFindings } from '../src/metadata.js';
import { plainCard } from '../src/cards.js';

const findings = (exif) => fileFindings({ format: 'jpeg', kind: 'jpeg', bytes: 123456, generators: [], editors: [], text: [], xmp: null, c2pa: null, exif: { make: 'Canon', model: 'Canon EOS R5', ...exif } }).map((x) => ({ ...x, check: 'file' }));

test('without both offsets, the card names a date written in another time zone', () => {
  const card = plainCard('file', findings({ dateTimeOriginal: '2024:06:05 13:00:00', modifyDate: '2024:06:05 10:00:00' }), {});
  assert.equal(card.summary, "The file's dates are out of order.");
  assert.match(card.body.join(' '), /another time zone/);
});

test('with both offsets known, the card does not name a time zone', () => {
  const card = plainCard('file', findings({ dateTimeOriginal: '2024:06:06 10:00:00', offsetTimeOriginal: '+02:00', modifyDate: '2024:06:05 10:00:00', offsetTime: '+02:00' }), {});
  assert.equal(card.summary, "The file's dates are out of order.");
  assert.doesNotMatch(card.body.join(' '), /time zone/);
  assert.match(card.body.join(' '), /camera clock set wrong or a date changed by hand/);
});
