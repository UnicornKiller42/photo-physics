// A file whose metadata is damaged (a length or position in it is wrong) got
// the File card "Nothing unusual in the file", with "Nothing in the metadata
// stands out" under it, while its own note said part of the metadata could
// not be read. The card now says so, as the note and the report do.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileInfo, fileFindings } from '../src/metadata.js';
import { fileKey } from '../src/plain.js';
import { plainCard } from '../src/cards.js';
import { reportFindings } from '../src/report.js';
import { CHECKS } from '../src/plain.js';

const enc = (s) => [...Buffer.from(s, 'latin1')];
const be16 = (n) => [(n >> 8) & 255, n & 255];
const be32 = (n) => [(n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255];
const ent = (tag, type, count, v) => [...be16(tag), ...be16(type), ...be32(count), ...be32(v)];
const seg = (m, p) => [0xff, m, ...be16(p.length + 2), ...p];

/** A JPEG whose EXIF IFD0 offset points past the end. */
function damagedJpeg() {
  const t = [...enc('MM'), ...be16(42), ...be32(0x7ffffff0), ...be16(1), ...ent(0x010f, 2, 4, 0), ...be32(0)];
  return Uint8Array.from([0xff, 0xd8, ...seg(0xe1, [...enc('Exif\0\0'), ...t]), ...seg(0xdb, [0, ...Array(64).fill(1)]),
    ...seg(0xc0, [8, ...be16(16), ...be16(16), 1, 1, 0x11, 0]), ...seg(0xda, [1, 1, 0, 0, 63, 0]), 0x12, 0x34, 0xff, 0xd9]);
}

const card = (items) => {
  const c = { id: 'file', ...CHECKS.file, ...plainCard('file', items, {}), items };
  return { c, row: reportFindings([c])[0] };
};

test('damaged metadata is not called nothing unusual', async () => {
  const info = await readFileInfo(damagedJpeg());
  const items = fileFindings(info, { w: 16, h: 16 }).map((x) => ({ ...x, check: 'file' }));
  const note = items.find((x) => /metadata is damaged/.test(x.text));
  assert.ok(note, items.map((x) => x.text).join('\n'));
  assert.equal(fileKey(note.text), 'damaged');
  const { c, row } = card(items);
  assert.equal(c.summary, "Part of the file's metadata couldn't be read.");
  assert.doesNotMatch(c.body.join(' '), /Nothing in the metadata stands out/);
  assert.equal(row.summary, c.summary);
});

test('a lead still heads the card; the damage is said after it', () => {
  const items = [
    { check: 'file', status: 'lead', text: 'Lead: EXIF Software names an editor, “GIMP 2.10”.' },
    { check: 'file', status: 'info', text: "File: the JPEG file's metadata is damaged (a length or position in it is wrong), so part of it could not be read." },
  ];
  const { c } = card(items);
  assert.equal(c.summary, 'The file names an editing app.');
  assert.match(c.body.join(' '), /part of its metadata could not be read/);
});
