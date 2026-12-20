// When both EXIF dates have a time zone offset, the dates note reads each in
// its own zone, but it used to quote the bare clock times. "Saved again 3
// hours after it was taken" then stood next to a modify time three hours
// earlier than the taken time, which reads as a mistake. The quoted dates now
// carry their offsets, and the note says each was read in its own zone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileFindings } from '../src/metadata.js';
import { fileKey } from '../src/plain.js';

const fileInfo = (exif) => ({ format: 'jpeg', kind: 'jpeg', bytes: 123456, generators: [], editors: [], text: [], xmp: null, c2pa: null, exif: { make: 'Canon', model: 'Canon EOS R5', ...exif } });
const dateNote = (exif) => fileFindings(fileInfo(exif)).find((x) => /after it was taken|before it was taken/.test(x.text));
const strip = (s) => s.replace(/[⁦-⁩]/g, '');

test('saved later across time zones quotes both offsets', () => {
  // 10:00 at +01:00 is 09:00 UTC; 07:00 at -05:00 is 12:00 UTC.
  const n = dateNote({ dateTimeOriginal: '2024:06:05 10:00:00', offsetTimeOriginal: '+01:00', modifyDate: '2024:06:05 07:00:00', offsetTime: '-05:00' });
  assert.ok(n);
  const t = strip(n.text);
  assert.match(t, /saved again 3 hours after it was taken/);
  assert.match(t, /DateTimeOriginal 2024:06:05 10:00:00 \+01:00, ModifyDate 2024:06:05 07:00:00 -05:00; each read in its own time zone\)/);
  assert.equal(fileKey(n.text), 'resaved');
});

test('saved before it was taken across time zones quotes both offsets', () => {
  const n = dateNote({ dateTimeOriginal: '2024:06:05 07:00:00', offsetTimeOriginal: '-05:00', modifyDate: '2024:06:05 10:00:00', offsetTime: '+09:00' });
  const t = strip(n.text);
  assert.match(t, /last saved 11 hours before it was taken/);
  assert.match(t, /07:00:00 -05:00, ModifyDate 2024:06:05 10:00:00 \+09:00; each read in its own time zone\)/);
  assert.equal(fileKey(n.text), 'dates');
});

test('the same offset on both is quoted, without the time zone remark', () => {
  const t = strip(dateNote({ dateTimeOriginal: '2024:06:05 10:00:00', offsetTimeOriginal: ' +02:00 ', modifyDate: '2024:06:09 10:00:00', offsetTime: '+02:00' }).text);
  assert.match(t, /10:00:00 \+02:00, ModifyDate 2024:06:09 10:00:00 \+02:00\)/);
  assert.doesNotMatch(t, /own time zone/);
});

test('without both offsets the dates are quoted as before', () => {
  for (const extra of [{}, { offsetTimeOriginal: '+01:00' }, { offsetTime: '-05:00' }, { offsetTimeOriginal: '+01:00', offsetTime: 'nonsense' }]) {
    const t = strip(dateNote({ dateTimeOriginal: '2024:06:05 10:00:00', modifyDate: '2024:06:09 10:00:00', ...extra }).text);
    assert.match(t, /\(EXIF DateTimeOriginal 2024:06:05 10:00:00, ModifyDate 2024:06:09 10:00:00\)\./, JSON.stringify(extra));
  }
});
