// A bare JPEG XL codestream has no place for camera data, as a GIF has none,
// but its File card said "Most platforms and messaging apps strip camera data
// on upload", as if some had been taken out. It now says none is expected.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileInfo, fileFindings } from '../src/metadata.js';
import { plainCard } from '../src/cards.js';

const card = async (bytes) => {
  const info = await readFileInfo(bytes);
  return plainCard('file', fileFindings(info, { w: 1, h: 1 }).map((x) => ({ ...x, check: 'file' })), {});
};

test('a bare JPEG XL codestream: no camera data is expected, none was stripped', async () => {
  const c = await card(new Uint8Array([0xff, 0x0a, ...Array(14).fill(0)]));
  assert.equal(c.summary, 'No camera data. Common, and harmless on its own.');
  assert.deepEqual(c.body, ['A bare JPEG XL codestream has no place for camera data, so none is expected.']);
});

test('a GIF keeps its own words', async () => {
  const gif = new Uint8Array([...Buffer.from('GIF89a'), 1, 0, 1, 0, 0, 0, 0, 0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x44, 1, 0, 0x3b]);
  assert.deepEqual((await card(gif)).body, ['GIF files have no place for camera data, so none is expected.']);
});
