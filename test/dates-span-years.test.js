// A gap of years was given in days: a scan of a 1998 print, dated when it was
// taken and saved again in 2024, read "saved again 9497 days after it was
// taken", which the reader had to work out as about 26 years.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileFindings } from '../src/metadata.js';

const fileInfo = (exif) => ({ format: 'jpeg', kind: 'jpeg', bytes: 123456, generators: [], editors: [], text: [], xmp: null, c2pa: null, exif: { make: 'Canon', model: 'Canon EOS R5', ...exif } });
const said = (taken, saved) => fileFindings(fileInfo({ dateTimeOriginal: taken, modifyDate: saved })).map((x) => x.text).find((t) => /it was taken/.test(t)) || '';

test('a gap of many years is given in years, not thousands of days', () => {
  const t = said('1998:06:05 09:00:00', '2024:06:05 09:00:00');
  assert.match(t, /saved again 26 years after it was taken/);
  assert.doesNotMatch(t, /\d{4,} days/);
});

test('a camera clock years ahead reads in years too', () => {
  assert.match(said('2034:01:01 00:00:00', '2024:01:01 00:00:00'), /^File: last saved 10 years before it was taken/);
});

test('two years is where years start; shorter gaps stay in days', () => {
  assert.match(said('2022:06:05 09:00:00', '2024:06:05 09:00:00'), /saved again 2 years after/);
  assert.match(said('2023:06:05 09:00:00', '2024:06:05 09:00:00'), /saved again 366 days after/);
  assert.match(said('2022:06:07 09:00:00', '2024:06:05 09:00:00'), /saved again 729 days after/);
  assert.match(said('2024:06:05 09:00:00', '2024:06:09 09:00:00'), /saved again 4 days after/);
});

test('a gap that rounds to 730 days reads 2 years, never 730 days', () => {
  // 729 days and 14:24 is 729.6 days, which rounds to 730.
  const t = said('2022:06:07 09:00:00', '2024:06:05 23:24:00');
  assert.match(t, /saved again 2 years after/);
  assert.doesNotMatch(t, /730 days/);
  // 729.4 days still rounds down and stays in days.
  assert.match(said('2022:06:07 09:00:00', '2024:06:05 18:36:00'), /saved again 729 days after/);
});
