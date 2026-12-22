// Olympus ORF ('IIRO', 'IIRS') and Panasonic RW2 ('IIU\0') sniff as TIFF but
// have no reader here, so they fall back to an unread file of kind 'tiff'. The
// unread note named every such file BigTIFF ("the metadata in this BigTIFF
// file could not be read") while the Format row said TIFF. The note now names
// what the row names: TIFF for these, BigTIFF, in both, for a BigTIFF header
// whose offset size is not 8.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileInfo, fileFindings, fileRows } from '../src/metadata.js';
import { fileKey } from '../src/plain.js';

const bytes = (head, n = 32) => Uint8Array.from({ length: n }, (_, i) => (i < head.length ? head.charCodeAt(i) : 0));

const cases = [
  ['ORF file', 'IIRO\x08\0\0\0', 'TIFF'],
  ['older ORF file', 'IIRS\x08\0\0\0', 'TIFF'],
  ['RW2 file', 'IIU\0\x18\0\0\0', 'TIFF'],
  ['BigTIFF file with offset size 4', 'II+\0\x04\0\0\0\x10\0\0\0\0\0\0\0', 'BigTIFF'],
  ['big-endian BigTIFF file with offset size 4', 'MM\0+\0\x04\0\0\0\0\0\0\0\0\0\x10', 'BigTIFF'],
];

for (const [what, head, name] of cases) {
  test(`an unread ${what} is named ${name} in the Format row and the note alike`, async () => {
    const info = await readFileInfo(bytes(head));
    assert.equal(info.format, 'other');
    assert.match(fileRows(info)[0][1], new RegExp(`^${name} · `));
    const note = fileFindings(info).find((x) => fileKey(x.text) === 'unread');
    assert.ok(note, 'a note that the metadata was not read');
    assert.match(note.text, new RegExp(`metadata in this ${name} file could not be read`));
  });
}
