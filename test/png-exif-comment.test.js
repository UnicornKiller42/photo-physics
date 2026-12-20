// A PNG whose EXIF holds a UserComment or ImageDescription (Apple's ImageIO
// writes "Screenshot" this way): those are EXIF fields, not PNG text chunks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileInfo, fileFindings, fileRows } from '../src/metadata.js';

const enc = (s) => [...Buffer.from(s, 'latin1')];
const be16 = (n) => [(n >> 8) & 255, n & 255];
const be32 = (n) => [(n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255];

/** Big-endian TIFF: IFD0 with ImageDescription and an EXIF IFD with UserComment. */
function tiff(description, comment) {
  const desc = enc(`${description}\0`);
  const uc = [...enc('ASCII\0\0\0'), ...enc(comment)];
  const ifd0 = 8;
  const exif = ifd0 + 2 + 2 * 12 + 4;
  const heap = exif + 2 + 12 + 4;
  const ent = (tag, type, count, v) => [...be16(tag), ...be16(type), ...be32(count), ...be32(v)];
  return [
    ...enc('MM'), ...be16(42), ...be32(ifd0),
    ...be16(2), ...ent(0x010e, 2, desc.length, heap), ...ent(0x8769, 4, 1, exif), ...be32(0),
    ...be16(1), ...ent(0x9286, 7, uc.length, heap + desc.length), ...be32(0),
    ...desc, ...uc,
  ];
}

function png(chunks) {
  const out = [Buffer.from([0x89, ...enc('PNG\r\n\x1a\n')])];
  const chunk = (type, data) => out.push(Buffer.from([...be32(data.length), ...enc(type)]), Buffer.from(data), Buffer.alloc(4));
  chunk('IHDR', [...be32(64), ...be32(48), 8, 2, 0, 0, 0]);
  for (const [t, d] of chunks) chunk(t, d);
  chunk('IEND', []);
  return new Uint8Array(Buffer.concat(out));
}

test('EXIF text in a PNG is not listed or named as a PNG text chunk', async () => {
  const info = await readFileInfo(png([['eXIf', tiff('A made-up caption', 'Screenshot')]]));
  const rows = Object.fromEntries(fileRows(info, { w: 64, h: 48 }));
  assert.equal(rows['Text chunks'], undefined, 'no text chunks in the file');
  assert.deepEqual(info.text.map((t) => t.key), ['EXIF UserComment', 'EXIF ImageDescription'], 'still kept for Copy as text');
});

test('a generator named in a PNG EXIF UserComment says EXIF, not PNG text', async () => {
  const info = await readFileInfo(png([['eXIf', tiff('A made-up caption', 'Made with Midjourney v6')], ['tEXt', [...enc('Software\0'), ...enc('PngSoft')]]]));
  assert.equal(info.generators[0].where, '“EXIF UserComment”');
  const lead = fileFindings(info, { w: 64, h: 48 }).find((x) => /generator/.test(x.text));
  assert.ok(lead && !/PNG text “EXIF/.test(lead.text), lead?.text);
  const rows = Object.fromEntries(fileRows(info, { w: 64, h: 48 }));
  assert.equal(rows.Software, 'PngSoft', 'the real chunk still shows');
  assert.equal(rows['Text chunks'], undefined, 'as a row of its own');
});
