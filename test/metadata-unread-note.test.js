// A HEIC, AVIF or BigTIFF file whose brands or header are not ones read here
// falls back to an unread format. HEIC, AVIF and BigTIFF are read in full
// (README.md), so the File note must say this file's metadata could not be
// read, not that the format's metadata is never read. JPEG XL, which is not
// read at all, keeps its note.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileInfo, fileFindings } from '../src/metadata.js';
import { fileKey } from '../src/plain.js';
import { plainCard } from '../src/cards.js';

const bytes = (...parts) => new Uint8Array(parts.flatMap((p) => (typeof p === 'string' ? [...Buffer.from(p, 'latin1')] : p)));
const ftyp = (major, minor) => bytes([0, 0, 0, 16], 'ftyp', major, minor);

const cases = [
  ['HEIC', ftyp('hevx', '\0\0\0\0')], // a HEVC-looking brand not in HEIF_BRANDS
  ['AVIF', ftyp('xxxx', 'avif')], // 'avif' only in the minor version
  ['BigTIFF', bytes('II+\0', [4, 0, 0, 0], [16, 0, 0, 0, 0, 0, 0, 0])], // offset size 4, not 8
];

for (const [name, u8] of cases) {
  test(`an unread ${name} file is said to be unread, not its format`, async () => {
    const info = await readFileInfo(u8);
    assert.equal(info.format, 'other');
    const note = fileFindings(info).find((x) => fileKey(x.text) === 'unread');
    assert.ok(note, 'a note that the metadata was not read');
    assert.match(note.text, new RegExp(`metadata in this ${name} file could not be read`));
    assert.doesNotMatch(note.text, /files is not read/);
    const card = plainCard('file', [{ check: 'file', ...note }]);
    assert.doesNotMatch(card.summary, /file type/);
  });
}
