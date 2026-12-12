// A single-frame GIF whose blocks are all complete but which lacks the
// closing trailer byte (0x3B) is not cut off: many encoders and upload
// pipelines drop it. A block or image data running past the end of the file
// is, and so is an animation without its trailer: a GIF holds no frame
// count, so one cut right after a whole frame looks just the same.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileInfo, fileFindings, fileRows } from '../src/metadata.js';
import { fileKey } from '../src/plain.js';
import { plainCard } from '../src/cards.js';

const enc = (s) => [...Buffer.from(s, 'latin1')];
const le16 = (n) => [n & 255, (n >> 8) & 255];
const keyed = (items) => items.map((x) => ({ ...x, key: fileKey(x.text) }));

const image = (data = new Array(40).fill(7)) => [0x2c, 0, 0, 0, 0, ...le16(8), ...le16(8), 0, 2, data.length, ...data, 0];
const control = () => [0x21, 0xf9, 4, 0, 10, 0, 0, 0];
const comment = (s) => [0x21, 0xfe, s.length, ...enc(s), 0];
const gif = (blocks, end = true) =>
  Uint8Array.from([...enc('GIF89a'), ...le16(8), ...le16(8), 0x80, 0, 0, 0, 0, 0, 255, 255, 255, ...blocks, ...(end ? [0x3b] : [])]);

const twoFrames = [...comment('made here'), ...control(), ...image(), ...control(), ...image()];
const oneFrame = [...comment('made here'), ...control(), ...image()];

test('a complete single-frame GIF missing only its trailer is not cut off, and says so plainly in a row', async () => {
  const info = await readFileInfo(gif(oneFrame, false));
  assert.equal(info.format, 'gif');
  assert.equal(info.truncated, false);
  assert.equal(info.noTrailer, true);
  const items = fileFindings(info);
  assert.ok(!items.some((x) => /ends early|missing/.test(x.text)), items.map((x) => x.text).join('\n'));
  assert.ok(!keyed(items).some((x) => x.key === 'truncated'));
  assert.doesNotMatch(plainCard('file', keyed(items)).summary, /cut off|missing/i);
  const rows = fileRows(info);
  assert.doesNotMatch(rows[0][1], /cut off/);
  assert.deepEqual(rows.find(([k]) => k === 'File end'), ['File end', 'no GIF trailer byte; every frame that arrived is complete']);
  // An extension after the frame, still no trailer: same.
  const after = await readFileInfo(gif([...oneFrame, ...comment('late')], false));
  assert.equal(after.truncated, false);
  assert.equal(after.noTrailer, true);
  // With the trailer: no note at all.
  const whole = await readFileInfo(gif(twoFrames));
  assert.equal(whole.truncated, false);
  assert.ok(!whole.noTrailer);
  assert.ok(!fileRows(whole).some(([k]) => k === 'File end'));
});

test('a GIF cut inside image data is cut off', async () => {
  const file = gif(twoFrames, false);
  const lastImageStart = file.length - image().length;
  for (const n of [lastImageStart + 3, lastImageStart + 10, lastImageStart + 12, lastImageStart + 30, file.length - 1]) {
    const info = await readFileInfo(file.slice(0, n));
    assert.equal(info.truncated, true, `cut at ${n}`);
    assert.ok(!info.noTrailer, `cut at ${n}`);
    assert.ok(fileFindings(info).some((x) => /GIF file ends early/.test(x.text)), `cut at ${n}`);
    assert.match(fileRows(info)[0][1], /cut off/);
  }
});

test('a GIF cut inside an extension is cut off', async () => {
  const file = gif([...control(), ...image(), ...comment('a longer comment here'), ...image()], false);
  const at = 13 + 6 + control().length + image().length;
  for (const n of [at + 1, at + 2, at + 3, at + 10, at + 2 + 1 + 21]) {
    const info = await readFileInfo(file.slice(0, n));
    assert.equal(info.truncated, true, `cut at ${n}`);
    assert.ok(!info.noTrailer, `cut at ${n}`);
  }
});

test('a GIF with no complete frame is still cut off, even at a block boundary', async () => {
  // Header, colour table and a whole comment, then nothing: no picture at all.
  const info = await readFileInfo(gif([...comment('hi'), ...control()], false));
  assert.equal(info.truncated, true);
  assert.ok(!info.noTrailer);
});

test('an animation without its trailer is cut off: it may have been cut right after a whole frame', async () => {
  const info = await readFileInfo(gif(twoFrames, false));
  assert.equal(info.truncated, true);
  assert.ok(!info.noTrailer);
  assert.ok(fileFindings(info).some((x) => /GIF file ends early/.test(x.text)));
  assert.match(fileRows(info)[0][1], /cut off/);
  assert.ok(!fileRows(info).some(([k]) => k === 'File end'));
  // Cut right after the first of two frames: one whole frame, but the
  // file still ends on a block boundary. Indistinguishable from a
  // single-frame GIF missing its trailer, so it is read as one.
  const firstOnly = await readFileInfo(gif([...comment('made here'), ...control(), ...image()], false));
  assert.equal(firstOnly.truncated, false);
  // Whole with the trailer: fine.
  assert.equal((await readFileInfo(gif(twoFrames))).truncated, false);
});
