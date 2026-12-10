// A HEIF primary item without an iloc entry is only a sign of a cut-off file
// when it should have one, and when the iloc box could be read at all. An
// 'iden' item (a derived image: its source turned or cropped by properties)
// has no data, so no location; an iloc this reader cannot follow (a newer
// version, odd field sizes, or more entries than it reads) says nothing
// about where the file ends.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileInfo, fileFindings } from '../src/metadata.js';

const enc = (s) => [...Buffer.from(s, 'latin1')];
const be16 = (n) => [(n >> 8) & 255, n & 255];
const be32 = (n) => [(n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255];
const box = (type, ...payload) => { const p = payload.flat(); return [...be32(8 + p.length), ...enc(type), ...p]; };
const full = (type, v, flags, ...payload) => box(type, [v, (flags >> 16) & 255, (flags >> 8) & 255, flags & 255], ...payload);

/**
 * A HEIC file: items [{ id, type, data, noLoc? }] with data in mdat; iloc
 * version 0 with 4-byte offsets and lengths unless ilocHeader replaces its
 * version and size bytes ([version, sizes, sizes2]).
 */
function heif({ items, primary = 1, ilocHeader = null }) {
  const ftyp = box('ftyp', enc('heic'), be32(0), enc('mif1'), enc('heic'));
  const located = items.filter((x) => !x.noLoc);
  const build = (mdatAt) => {
    let off = mdatAt + 8;
    const entries = located.map((x) => {
      const at = off;
      off += x.data.length;
      return [...be16(x.id), ...be16(0), ...be16(1), ...be32(at), ...be32(x.data.length)];
    });
    const [v, a, b] = ilocHeader || [0, 0x44, 0x00];
    const iloc = full('iloc', v, 0, [a, b], v < 2 ? be16(located.length) : be32(located.length), ...entries);
    const infes = items.map((x) => full('infe', 2, 0, be16(x.id), be16(0), enc(x.type), [0]));
    const ipco = box('ipco', full('ispe', 0, 0, be32(4032), be32(3024)), box('irot', [1]));
    const ipma = full('ipma', 0, 0, be32(1), be16(primary), [2], [0x81, 0x82]);
    return full('meta', 0, 0,
      full('hdlr', 0, 0, be32(0), enc('pict'), be32(0), be32(0), be32(0), [0]),
      full('pitm', 0, 0, be16(primary)),
      full('iinf', 0, 0, be16(items.length), ...infes),
      iloc,
      box('iprp', ipco, ipma));
  };
  const meta = build(ftyp.length + build(0).length);
  return Uint8Array.from([...ftyp, ...meta, ...box('mdat', located.flatMap((x) => x.data))]);
}

const IMAGE = new Array(200).fill(0x5a);
const early = (info) => fileFindings(info).some((x) => /file ends early/.test(x.text));

test("an 'iden' primary item has no location and the file is not cut off", async () => {
  const info = await readFileInfo(heif({
    primary: 2,
    items: [{ id: 1, type: 'hvc1', data: IMAGE }, { id: 2, type: 'iden', data: [], noLoc: true }],
  }));
  assert.equal(info.format, 'heic');
  assert.equal(info.width, 4032);
  assert.equal(info.rotation, 90);
  assert.equal(info.truncated, false);
  assert.ok(!early(info));
  // A coded image as the primary item without a location: still cut off.
  const coded = await readFileInfo(heif({
    primary: 2,
    items: [{ id: 1, type: 'hvc1', data: IMAGE }, { id: 2, type: 'hvc1', data: [], noLoc: true }],
  }));
  assert.equal(coded.truncated, true);
  // A grid's descriptor is item data, in iloc like any other: without it, cut off.
  const grid = await readFileInfo(heif({
    primary: 2,
    items: [{ id: 1, type: 'hvc1', data: IMAGE }, { id: 2, type: 'grid', data: [], noLoc: true }],
  }));
  assert.equal(grid.truncated, true);
});

test('an iloc box this reader cannot follow does not make the file cut off', async () => {
  const items = [{ id: 1, type: 'hvc1', data: IMAGE }];
  // Sanity: the same file with a readable iloc is whole.
  assert.equal((await readFileInfo(heif({ items }))).truncated, false);
  // A version this reader does not know.
  const v3 = await readFileInfo(heif({ items, ilocHeader: [3, 0x44, 0x00] }));
  assert.equal(v3.format, 'heic');
  assert.equal(v3.truncated, false);
  assert.ok(!early(v3));
  // Offset size 2, which the spec does not allow.
  const odd = await readFileInfo(heif({ items, ilocHeader: [0, 0x24, 0x00] }));
  assert.equal(odd.truncated, false);
  // More items than are read: the primary item lies past the cap.
  const many = [];
  for (let i = 2; i <= 10_002; i++) many.push({ id: i, type: 'hvc1', data: [1] });
  const capped = await readFileInfo(heif({ primary: 10_002, items: [...many, { id: 1, type: 'Exif', data: [0, 0, 0, 0] }] }));
  assert.equal(capped.truncated, false);
});
