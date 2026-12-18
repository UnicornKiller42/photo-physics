import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileInfo, fileFindings, fileRows, sniffFormat } from '../src/metadata.js';
import { openError, OPEN_ERRORS, fileKey } from '../src/plain.js';

// A JPEG XL file in its ISO BMFF-style container: signature box, ftyp, an Exif
// box (4-byte offset, then a TIFF header) and the codestream.
const box = (type, body) => {
  const b = Buffer.alloc(8 + body.length);
  b.writeUInt32BE(8 + body.length, 0);
  b.write(type, 4, 'latin1');
  body.copy(b, 8);
  return b;
};
const SIGNATURE = Buffer.from([0, 0, 0, 0x0c, 0x4a, 0x58, 0x4c, 0x20, 0x0d, 0x0a, 0x87, 0x0a]);
const container = () => new Uint8Array(Buffer.concat([
  SIGNATURE,
  box('ftyp', Buffer.from('jxl \0\0\0\0jxl ', 'latin1')),
  box('Exif', Buffer.concat([Buffer.alloc(4), Buffer.from('MM\0*\0\0\0\x08\0\0', 'latin1')])),
  box('jxlc', Buffer.from([0xff, 0x0a, 1, 2, 3])),
]));
const bare = () => new Uint8Array([0xff, 0x0a, 0xfa, 0x00, 0x10, 0x20]);

test('JPEG XL is recognised from its bytes, in a container or bare', () => {
  assert.equal(sniffFormat(container()), 'jxl');
  assert.equal(sniffFormat(bare()), 'jxl');
  // A JPEG still starts FF D8 FF, not FF 0A.
  assert.equal(sniffFormat(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), 'jpeg');
});

test('a browser that cannot open JPEG XL says so, not that the file is no picture', () => {
  assert.equal(openError('jxl', 'photo.jxl'), OPEN_ERRORS.jxl);
  assert.equal(openError(null, 'photo.JXL'), OPEN_ERRORS.jxl, 'by name when the bytes are unknown');
  assert.match(OPEN_ERRORS.jxl, /JPEG XL/);
  assert.ok(OPEN_ERRORS.jxl.length < 100 && /[.]$/.test(OPEN_ERRORS.jxl));
});

test('metadata in a JPEG XL container is said to be unread, not missing', async () => {
  const info = await readFileInfo(container());
  assert.match(fileRows(info)[0][1], /^JPEG XL · /);
  const items = fileFindings(info);
  assert.ok(!items.some((x) => /no camera metadata/.test(x.text)), 'it must not claim the file has no EXIF');
  const unread = items.find((x) => fileKey(x.text) === 'unread');
  assert.ok(unread, 'a note that the metadata was not read');
  assert.match(unread.text, /JPEG XL files is not read/);
  assert.equal(unread.status, 'info');
});

test('a bare JPEG XL codestream is named, and has no place for metadata', async () => {
  const info = await readFileInfo(bare());
  assert.match(fileRows(info)[0][1], /^JPEG XL · /);
  const items = fileFindings(info);
  assert.equal(items.length, 1);
  assert.equal(items[0].status, 'info');
  assert.match(items[0].text, /bare JPEG XL codestream/);
  assert.equal(fileKey(items[0].text), 'nometa');
});
