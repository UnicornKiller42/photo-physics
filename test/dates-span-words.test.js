// The dates note counts the gap in days, hours or minutes. From one hour to
// an hour and a half it used to say "saved again 1 hours after it was taken".
// Under two hours it now counts minutes, so no count is ever 1.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileFindings } from '../src/metadata.js';

const fileInfo = (exif) => ({ format: 'jpeg', kind: 'jpeg', bytes: 123456, generators: [], editors: [], text: [], xmp: null, c2pa: null, exif: { make: 'Canon', model: 'Canon EOS R5', ...exif } });
const note = (taken, saved) => fileFindings(fileInfo({ dateTimeOriginal: taken, modifyDate: saved })).find((x) => /taken \(/.test(x.text))?.text;

test('a gap of an hour or so is counted in minutes, never "1 hours"', () => {
  assert.match(note('2024:06:05 10:00:00', '2024:06:05 11:10:00'), /saved again 70 minutes after/);
  assert.match(note('2024:06:05 10:00:00', '2024:06:05 11:00:00'), /saved again 60 minutes after/);
  assert.match(note('2024:06:05 11:15:00', '2024:06:05 10:00:00'), /last saved 75 minutes before/);
  assert.match(note('2024:06:05 10:00:00', '2024:06:05 11:59:00'), /saved again 119 minutes after/);
});

test('hours start at two hours and days at two days, as before', () => {
  assert.match(note('2024:06:05 10:00:00', '2024:06:05 12:00:00'), /saved again 2 hours after/);
  assert.match(note('2024:06:05 10:00:00', '2024:06:06 10:00:00'), /saved again 24 hours after/);
  assert.match(note('2024:06:05 10:00:00', '2024:06:07 10:00:00'), /saved again 2 days after/);
  assert.match(note('2024:06:05 10:00:00', '2024:06:05 10:05:00'), /saved again 5 minutes after/);
});

test('no gap the note can give reads as a count of one', () => {
  for (let min = 3; min < 4 * 1440; min += 7) {
    const t = new Date(Date.UTC(2024, 5, 5, 10, 0) + min * 60_000).toISOString();
    const saved = `${t.slice(0, 10).replace(/-/g, ':')} ${t.slice(11, 19)}`;
    const text = note('2024:06:05 10:00:00', saved);
    assert.ok(text, saved);
    assert.doesNotMatch(text, /\b1 (minutes|hours|days)\b/, saved);
  }
});
