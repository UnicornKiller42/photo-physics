// A GIF keeps its content credentials in an Application Extension of its
// own, "C2PA_GIF", with the JUMBF store in data sub-blocks (c2pa-rs's GIF
// handler, which the vendored validator includes). The GIF reader skipped
// every extension but XMP's, so a signed GIF read as having no credentials,
// its Credentials row said "none" and its signature was never checked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileInfo, fileRows } from '../src/metadata.js';

const enc = (s) => [...Buffer.from(s, 'latin1')];
const le16 = (n) => [n & 255, (n >> 8) & 255];
const be32 = (n) => [(n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255];

/** A JUMBF superbox labelled c2pa holding a CBOR claim_generator. */
function jumbf(gen) {
  const jumd = [...be32(8 + 16 + 1 + 5), ...enc('jumd'), ...Array(16).fill(0x11), 0x03, ...enc('c2pa'), 0];
  const claim = [...enc('claim_generator'), 0x60 + gen.length, ...enc(gen)];
  return [...be32(8 + jumd.length + claim.length), ...enc('jumb'), ...jumd, ...claim];
}
/** Bytes as GIF data sub-blocks of at most `size` bytes, then the terminator. */
function subBlocks(bytes, size = 255) {
  const out = [];
  for (let i = 0; i < bytes.length; i += size) { const b = bytes.slice(i, i + size); out.push(b.length, ...b); }
  return [...out, 0];
}
const ext = (id, data, size) => [0x21, 0xff, 11, ...enc(id), ...subBlocks(data, size)];
const image = [0x2c, 0, 0, 0, 0, ...le16(8), ...le16(8), 0, 2, 4, 7, 7, 7, 7, 0];
const gif = (blocks) => Uint8Array.from([...enc('GIF89a'), ...le16(8), ...le16(8), 0x80, 0, 0, 0, 0, 0, 255, 255, 255, ...blocks, ...image, 0x3b]);

test('bug: a GIF\'s C2PA extension is read as content credentials', async () => {
  // Sub-blocks of 7 bytes split the box header and the generator's name.
  for (const size of [255, 7]) {
    const info = await readFileInfo(gif(ext('C2PA_GIF\x01\x00\x00', jumbf('c2patool'), size)));
    assert.equal(info.format, 'gif');
    assert.equal(info.truncated, false);
    assert.equal(info.c2pa?.label, 'c2pa', `sub-blocks of ${size}`);
    assert.equal(info.c2pa.generator, 'c2patool');
    // The file's bytes stay for the signature check.
    assert.ok(info.c2pa.source instanceof Uint8Array);
    assert.match(Object.fromEntries(fileRows(info)).Credentials, /^C2PA, /);
  }
});

test('other application extensions are not credentials, and a cut-off one is read as far as it goes', async () => {
  assert.equal((await readFileInfo(gif(ext('NETSCAPE2.0', [1, 0, 0])))).c2pa, null);
  const whole = gif(ext('C2PA_GIF\x01\x00\x00', jumbf('c2patool')));
  const cut = whole.subarray(0, 90); // inside the claim, after the c2pa label
  const info = await readFileInfo(cut);
  assert.equal(info.truncated, true);
  assert.equal(info.c2pa?.label, 'c2pa');
});
