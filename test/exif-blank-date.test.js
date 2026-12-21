// A camera that does not know the date writes its date fields as blanks
// and colons ("    :  :     :  :  "), as the EXIF standard asks. That is
// no date: no Taken or Modified row of colons, and a file whose EXIF holds
// nothing else still gets the no-camera-data note.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileInfo, fileRows, fileFindings, ijgPhone } from '../src/metadata.js';

const le16 = (n) => [n & 255, (n >> 8) & 255];
const le32 = (n) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
const ascii = (s) => [...Buffer.from(`${s}\0`, 'latin1')];

/** A JPEG whose EXIF has IFD0 ASCII tags and an ExifIFD with ASCII tags ([tag, text]). */
function exifJpeg(ifd0, exif) {
  const tags0 = [...ifd0, [0x8769, null]];
  const t = [0x49, 0x49, ...le16(42), ...le32(8), ...le16(tags0.length)];
  let at = 8 + 2 + 12 * tags0.length + 4;
  const exifAt = at + ifd0.reduce((n, [, s]) => n + ascii(s).length, 0);
  const data = [];
  for (const [tag, s] of tags0) {
    if (s === null) { t.push(...le16(tag), ...le16(4), ...le32(1), ...le32(exifAt)); continue; }
    const b = ascii(s);
    t.push(...le16(tag), ...le16(2), ...le32(b.length), ...le32(at));
    data.push(...b);
    at += b.length;
  }
  t.push(...le32(0), ...data, ...le16(exif.length));
  at = exifAt + 2 + 12 * exif.length + 4;
  const extra = [];
  for (const [tag, s] of exif) {
    const b = ascii(s);
    t.push(...le16(tag), ...le16(2), ...le32(b.length), ...le32(at));
    extra.push(...b);
    at += b.length;
  }
  t.push(...le32(0), ...extra);
  const app1 = [...Buffer.from('Exif\0\0'), ...t];
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe1, (app1.length + 2) >> 8, (app1.length + 2) & 255, ...app1, 0xff, 0xd9]);
}

const BLANK = '    :  :     :  :  ';

test('a date of blanks and colons is no date', async () => {
  const info = await readFileInfo(exifJpeg([[0x0132, BLANK]], [[0x9003, BLANK]]));
  assert.equal(info.exif.dateTimeOriginal, null);
  assert.equal(info.exif.modifyDate, null);
  const keys = fileRows(info).map(([k]) => k);
  assert.ok(!keys.includes('Taken') && !keys.includes('Modified'), keys.join());
  assert.ok(fileFindings(info, {}).some((f) => /no camera metadata/.test(f.text)), 'the no-camera-data note');
});

test('a blank date does not stand in for a model', async () => {
  const info = await readFileInfo(exifJpeg([[0x010f, 'samsung']], [[0x9003, BLANK]]));
  assert.equal(ijgPhone(info.exif), false);
});

test('a real date and a clock never set are still read as written', async () => {
  const info = await readFileInfo(exifJpeg([[0x0132, '0000:00:00 00:00:00']], [[0x9003, '2024:06:05 09:39:00']]));
  assert.equal(info.exif.dateTimeOriginal, '2024:06:05 09:39:00');
  assert.equal(info.exif.modifyDate, '0000:00:00 00:00:00');
});
