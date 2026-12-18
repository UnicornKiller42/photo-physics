// A file whose EXIF says it was last saved before the photo was taken has a
// wrong date. That used to pass in silence, and the File card then read
// "Nothing unusual in the file". It is a note, never a lead: a camera clock
// set wrong or a date written in another time zone does it too.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileFindings } from '../src/metadata.js';
import { fileKey } from '../src/plain.js';
import { plainCard } from '../src/cards.js';
import { reportFindings } from '../src/report.js';
import { CHECKS } from '../src/plain.js';

const fileInfo = (exif, extra = {}) => ({ format: 'jpeg', kind: 'jpeg', bytes: 123456, generators: [], editors: [], text: [], xmp: null, c2pa: null, exif, ...extra });
const cam = { make: 'Canon', model: 'Canon EOS R5' };
const findings = (exif, extra) => fileFindings(fileInfo({ ...cam, ...exif }, extra)).map((x) => ({ ...x, check: 'file' }));
const order = (items) => items.find((x) => /before it was taken/.test(x.text));

test('a file last saved days before it was taken gets a note that says so', () => {
  const items = findings({ dateTimeOriginal: '2024:06:09 10:00:00', modifyDate: '2024:06:05 10:00:00' });
  const n = order(items);
  assert.ok(n, 'a note about the dates');
  assert.equal(n.status, 'info', 'a note, not a lead');
  assert.match(n.text, /^File: last saved 4 days before it was taken \(EXIF DateTimeOriginal .*2024:06:09 10:00:00.*, ModifyDate .*2024:06:05 10:00:00.*\)\./);
  assert.match(n.text, /one of the two dates is wrong/);
  assert.match(n.text, /not proof of an edit/);
  // Without both offsets, a time zone difference is named as a cause.
  assert.match(n.text, /another time zone/);
  assert.ok(!items.some((x) => /saved again/.test(x.text)), 'not "saved again"');
  assert.equal(fileKey(n.text), 'dates');
});

test('the File card leads with dates out of order instead of "Nothing unusual"', () => {
  const items = findings({ dateTimeOriginal: '2024:06:09 10:00:00', modifyDate: '2024:06:05 10:00:00' });
  const card = plainCard('file', items, {});
  assert.equal(card.status, 'info');
  assert.equal(card.summary, "The file's dates are out of order.");
  assert.match(card.body.join(' '), /last saved before the photo was taken/);
  // The report row says the same.
  const row = reportFindings([{ id: 'file', ...CHECKS.file, ...card, items }])[0];
  assert.equal(row.summary, card.summary);
});

test('a few hours earlier is counted in hours, and minutes in minutes', () => {
  assert.match(order(findings({ dateTimeOriginal: '2024:06:05 16:00:00', modifyDate: '2024:06:05 10:00:00' })).text, /last saved 6 hours before/);
  assert.match(order(findings({ dateTimeOriginal: '2024:06:05 10:30:00', modifyDate: '2024:06:05 10:00:00' })).text, /last saved 30 minutes before/);
});

test('two minutes or less either way is the same moment', () => {
  for (const modifyDate of ['2024:06:05 09:58:00', '2024:06:05 10:00:00', '2024:06:05 10:02:00']) {
    const items = findings({ dateTimeOriginal: '2024:06:05 10:00:00', modifyDate });
    assert.equal(order(items), undefined, modifyDate);
    assert.ok(!items.some((x) => /saved again/.test(x.text)), modifyDate);
  }
});

test('with both offsets known, each date is read in its own zone', () => {
  // Taken 16:00 in Berlin (+01:00) is 15:00 UTC; saved 10:05 in New York (-05:00) is 15:05 UTC: in order.
  const fine = findings({ dateTimeOriginal: '2024:06:05 16:00:00', offsetTimeOriginal: '+01:00', modifyDate: '2024:06:05 10:05:00', offsetTime: '-05:00' });
  assert.equal(order(fine), undefined);
  // Both zones the same and still a day apart: a time zone can't explain it, so it is not named.
  const n = order(findings({ dateTimeOriginal: '2024:06:06 10:00:00', offsetTimeOriginal: '+02:00', modifyDate: '2024:06:05 10:00:00', offsetTime: '+02:00' }));
  assert.match(n.text, /last saved 24 hours before/);
  assert.doesNotMatch(n.text, /time zone/);
});

test('a lead still heads the card, and the dates are said under it', () => {
  const items = findings({ dateTimeOriginal: '2024:06:09 10:00:00', modifyDate: '2024:06:05 10:00:00' }, { editors: [{ where: 'EXIF Software', text: 'Adobe Photoshop 25.0' }] });
  const card = plainCard('file', items, {});
  assert.equal(card.summary, 'The file names an editing app.');
  assert.ok(card.body.some((b) => /dates are also out of order/.test(b)));
});

test('dates that do not read are left alone', () => {
  for (const [a, b] of [['0000:00:00 00:00:00', '2024:06:05 10:00:00'], ['2024:06:09 10:00:00', 'yesterday'], ['2024:06:09 10:00:00', '']]) {
    assert.equal(order(findings({ dateTimeOriginal: a, modifyDate: b })), undefined, `${a} / ${b}`);
  }
});
