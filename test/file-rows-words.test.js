// File card rows read as words: Orientation, dates and Camera, and EXIF text
// written in Latin-1 instead of UTF-8.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileInfo, fileRows, fileFindings, dateText, orientationText, cameraName } from '../src/metadata.js';

const le16 = (n) => [n & 255, (n >> 8) & 255];
const le32 = (n) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];

/** A JPEG whose EXIF has IFD0 ASCII tags given as raw bytes ([tag, bytes]),
 * plus an optional ExifIFD with ASCII tags. Little-endian. */
function exifJpeg(ifd0Tags, exifTags = []) {
  const t = [0x49, 0x49, ...le16(42), ...le32(8)];
  const tags0 = exifTags.length ? [...ifd0Tags, [0x8769, null]] : ifd0Tags;
  const ifd0Size = 2 + 12 * tags0.length + 4;
  let data = 8 + ifd0Size;
  const ifd0Data = [];
  const exifAt = data + ifd0Tags.reduce((n, [, b]) => n + (b.length > 4 ? b.length : 0), 0);
  t.push(...le16(tags0.length));
  for (const [tag, bytes] of tags0) {
    if (bytes === null) { t.push(...le16(tag), ...le16(4), ...le32(1), ...le32(exifAt)); continue; }
    if (bytes.length <= 4) {
      t.push(...le16(tag), ...le16(2), ...le32(bytes.length), ...bytes, ...new Array(4 - bytes.length).fill(0));
    } else {
      t.push(...le16(tag), ...le16(2), ...le32(bytes.length), ...le32(data));
      ifd0Data.push(...bytes);
      data += bytes.length;
    }
  }
  t.push(...le32(0), ...ifd0Data);
  if (exifTags.length) {
    let d = exifAt + 2 + 12 * exifTags.length + 4;
    const extra = [];
    t.push(...le16(exifTags.length));
    for (const [tag, bytes] of exifTags) {
      t.push(...le16(tag), ...le16(2), ...le32(bytes.length), ...le32(d));
      extra.push(...bytes);
      d += bytes.length;
    }
    t.push(...le32(0), ...extra);
  }
  const app1 = [...Buffer.from('Exif\0\0'), ...t];
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe1, (app1.length + 2) >> 8, (app1.length + 2) & 255, ...app1, 0xff, 0xd9]);
}
const ascii = (s) => [...Buffer.from(s + '\0', 'latin1')];
const utf8z = (s) => [...Buffer.from(s, 'utf8'), 0];

test('every Orientation value reads as words with the number', () => {
  assert.equal(orientationText(1), 'Upright (1)');
  assert.equal(orientationText(2), 'Mirrored (2)');
  assert.equal(orientationText(3), 'Upside down (3)');
  assert.equal(orientationText(4), 'Upside down, mirrored (4)');
  assert.equal(orientationText(5), 'Mirrored, turned a quarter left (5)');
  // 6: the viewer turns the stored pixels 90° clockwise to show them upright.
  assert.equal(orientationText(6), 'Turned a quarter right (6)');
  assert.equal(orientationText(7), 'Mirrored, turned a quarter right (7)');
  assert.equal(orientationText(8), 'Turned a quarter left (8)');
  assert.equal(orientationText(9), 'Unknown (9)');
});

test('EXIF dates read as day, month name, year and time, offset kept', () => {
  assert.equal(dateText('2024:06:05 09:39:00'), '5 Jun 2024, 09:39');
  assert.equal(dateText('2024:12:31 23:59:59', '+02:00'), '31 Dec 2024, 23:59 +02:00');
  assert.equal(dateText('2023:01:09 00:05:00', ' -05:30 '), '9 Jan 2023, 00:05 -05:30');
  assert.equal(dateText('2024:06:05 09:39:00', 'nonsense'), '5 Jun 2024, 09:39', 'a bad offset is left out');
  // What does not parse is shown as it is.
  assert.equal(dateText('0000:00:00 00:00:00'), '0000:00:00 00:00:00');
  assert.equal(dateText('    :  :     :  :  '), '    :  :     :  :  ');
  assert.equal(dateText('yesterday'), 'yesterday');
});

test('Camera names the maker once', () => {
  assert.equal(cameraName('NIKON CORPORATION', 'NIKON D750'), 'NIKON D750');
  assert.equal(cameraName('Canon', 'Canon EOS R5'), 'Canon EOS R5');
  assert.equal(cameraName('OLYMPUS IMAGING CORP.', 'E-M5'), 'OLYMPUS IMAGING CORP. E-M5');
  assert.equal(cameraName('Apple', 'iPhone 15 Pro'), 'Apple iPhone 15 Pro');
  assert.equal(cameraName('samsung', 'SAMSUNG SM-G991B'), 'SAMSUNG SM-G991B', 'case-insensitive');
  assert.equal(cameraName('Canon', null), 'Canon');
  assert.equal(cameraName(null, 'EOS R5'), 'EOS R5');
});

test('File rows from a real EXIF block use the words; ex keeps the raw strings', async () => {
  const file = exifJpeg(
    [[0x010f, ascii('NIKON CORPORATION')], [0x0110, ascii('NIKON D750')], [0x0132, ascii('2024:06:09 10:00:00')]],
    [[0x9003, ascii('2024:06:05 09:39:00')], [0x9010, ascii('+01:00')], [0x9011, ascii('+02:00')]],
  );
  const info = await readFileInfo(file);
  assert.equal(info.exif.dateTimeOriginal, '2024:06:05 09:39:00', 'raw kept');
  assert.equal(info.exif.modifyDate, '2024:06:09 10:00:00', 'raw kept');
  const rows = Object.fromEntries(fileRows(info));
  assert.equal(rows.Camera, 'NIKON D750');
  assert.equal(rows.Taken, '5 Jun 2024, 09:39 +02:00');
  assert.equal(rows.Modified, '9 Jun 2024, 10:00 +01:00');
  // The date comparison still works on the raw strings.
  assert.ok(fileFindings(info).some((x) => /saved again 4 days after it was taken/.test(x.text)));
});

test('EXIF text that is not UTF-8 is read as Latin-1, UTF-8 stays UTF-8', async () => {
  const latin = await readFileInfo(exifJpeg([[0x010f, ascii('Caf\xe9 Cam')], [0x0131, ascii('Gr\xfcn\x07 2.0')]]));
  assert.equal(latin.exif.make, 'Café Cam');
  assert.doesNotMatch(latin.exif.software, /[�\x07]/, 'no replacement character, control still removed');
  assert.match(latin.exif.software, /^Grün/);
  const utf = await readFileInfo(exifJpeg([[0x010f, utf8z('Café Cam')]]));
  assert.equal(utf.exif.make, 'Café Cam');
  // Padding after the NUL does not decide the encoding.
  const padded = await readFileInfo(exifJpeg([[0x010f, [...utf8z('Café'), 0xff, 0xfe]]]));
  assert.equal(padded.exif.make, 'Café');
});
