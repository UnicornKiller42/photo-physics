// Light review of src/metadata.js, src/c2pa.js and src/compare.js: a UNICODE
// UserComment in CJK from a big-endian file, a date span across time zones,
// a damaged EXIF thumbnail's size, a compare row that hid a checked
// signature, C2PA words that blamed the picture for any changed byte, a
// second EXIF block that overrode the first, and "earlier" words that took
// custom tables for a camera's own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileInfo, fileRows, fileFindings } from '../src/metadata.js';
import { metaDiff, earlierText } from '../src/compare.js';
import { mapResult, describe } from '../src/c2pa.js';

const enc = (s) => [...Buffer.from(s, 'latin1')];

/** A TIFF in either byte order: IFD0 (with a pointer to the EXIF IFD), the
 * EXIF IFD and an optional IFD1; entries are [tag, type, bytes]. Bytes are
 * stored as given, so multi-byte values must already be in that order. */
function tiff({ le = true, ifd0 = [], exif = [], ifd1 = null }) {
  const b = [];
  const w16 = (v) => (le ? b.push(v & 255, (v >> 8) & 255) : b.push((v >> 8) & 255, v & 255));
  const w32 = (v) => (le ? (w16(v & 0xffff), w16(v >>> 16)) : (w16(v >>> 16), w16(v & 0xffff)));
  const all0 = [...ifd0, [0x8769, 4, 'exif']];
  const at0 = 8;
  const atE = at0 + 2 + all0.length * 12 + 4;
  const at1 = atE + 2 + exif.length * 12 + 4;
  let d = at1 + (ifd1 ? 2 + ifd1.length * 12 + 4 : 0);
  const data = [];
  b.push(...(le ? [0x49, 0x49] : [0x4d, 0x4d]));
  w16(42); w32(at0);
  const put = (tag, type, bytes) => {
    w16(tag); w16(type);
    if (bytes === 'exif') { w32(1); w32(atE); return; }
    if (typeof bytes === 'number') { w32(1); w32(bytes); return; } // a LONG
    w32(bytes.length);
    if (bytes.length <= 4) b.push(...[...bytes, 0, 0, 0, 0].slice(0, 4));
    else { w32(d); data.push(...bytes); d += bytes.length; }
  };
  w16(all0.length); for (const e of all0) put(...e); w32(ifd1 ? at1 : 0);
  w16(exif.length); for (const e of exif) put(...e); w32(0);
  if (ifd1) { w16(ifd1.length); for (const e of ifd1) put(...e); w32(0); }
  b.push(...data);
  return { bytes: b, dataAt: d - data.length };
}

function jpeg(t) {
  const app1 = [...enc('Exif\0\0'), ...t];
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe1, (app1.length + 2) >> 8, (app1.length + 2) & 255, ...app1, 0xff, 0xd9]);
}

/** UCS-2 bytes of s, big- or little-endian. */
const ucs2 = (s, le) => [...s].flatMap((c) => { const n = c.charCodeAt(0); return le ? [n & 255, n >> 8] : [n >> 8, n & 255]; });

test('a UNICODE UserComment in CJK follows the TIFF byte order when the zeros cannot tell', async () => {
  const words = '東京タワー夜景';
  for (const le of [false, true]) {
    const t = tiff({ le, exif: [[0x9286, 7, [...enc('UNICODE\0'), ...ucs2(words, le)]]] });
    const info = await readFileInfo(jpeg(t.bytes));
    assert.equal(info.exif.userComment, words, le ? 'little-endian' : 'big-endian');
  }
  // Latin text still goes by its zeros, whatever the header says.
  const t = tiff({ le: true, exif: [[0x9286, 7, [...enc('UNICODE\0'), ...ucs2('Hello there', false)]]] });
  assert.equal((await readFileInfo(jpeg(t.bytes))).exif.userComment, 'Hello there');
});

test('a phone that crossed time zones is not "saved again hours later"', async () => {
  const s = (x) => enc(`${x}\0`);
  // Taken 10:00 in New York (-05:00), edited 16:05 in Berlin (+01:00): five minutes later.
  const t = tiff({
    ifd0: [[0x0132, 2, s('2024:06:05 16:05:00')]],
    exif: [[0x9003, 2, s('2024:06:05 10:00:00')], [0x9010, 2, s('+01:00')], [0x9011, 2, s('-05:00')]],
  });
  const info = await readFileInfo(jpeg(t.bytes));
  const said = fileFindings(info).find((x) => /saved again/.test(x.text));
  assert.match(said.text, /saved again 5 minutes after/);
  // Without both offsets the local times are all there is.
  const bare = tiff({ ifd0: [[0x0132, 2, s('2024:06:05 16:05:00')]], exif: [[0x9003, 2, s('2024:06:05 10:00:00')]] });
  assert.ok(fileFindings(await readFileInfo(jpeg(bare.bytes))).some((x) => /saved again 6 hours after/.test(x.text)));
});

test('an EXIF thumbnail with no frame header is "present", not 0 × 0', async () => {
  const thumb = [0xff, 0xd8, 0xff, 0xd9];
  // Two passes: the first finds where the data lands.
  const probe = tiff({ ifd1: [[0x0201, 4, 0], [0x0202, 4, thumb.length]] });
  const t = tiff({ ifd1: [[0x0201, 4, probe.bytes.length], [0x0202, 4, thumb.length]] });
  const info = await readFileInfo(jpeg([...t.bytes, ...thumb]));
  assert.ok(info.exif.thumb, 'thumbnail kept');
  const rows = Object.fromEntries(fileRows(info));
  assert.equal(rows.Thumbnail, 'present, size unread');
});

test('the compare row says how a checked signature went, when both were checked', () => {
  const checked = { format: 'jpeg', c2pa: { label: 'c2pa', check: describe(mapResult({ active_manifest: 'm', manifests: { m: { signature_info: { issuer: 'Camera Co' } } }, validation_state: 'Trusted' })) } };
  const unchecked = { format: 'jpeg', c2pa: { label: 'c2pa' } };
  // Only this photo is checked, so a checked copy and an unchecked one match.
  assert.ok(!metaDiff(checked, unchecked).rows.some((r) => r[0] === 'Credentials'));
  const changed = { format: 'jpeg', c2pa: { label: 'c2pa', check: { short: 'file changed after signing' } } };
  const row = metaDiff(checked, changed).rows.find((r) => r[0] === 'Credentials');
  assert.ok(row, 'two checked results that differ show a row');
  assert.equal(row[1], 'C2PA, signature checks out');
  assert.equal(row[2], 'C2PA, file changed after signing');
  // Neither checked: still the same, and still "not verified".
  const d = metaDiff(unchecked, { format: 'jpeg', c2pa: { label: 'c2pa' } });
  assert.ok(!d.rows.some((r) => r[0] === 'Credentials'));
});

test('a changed-after-signing result blames the file, not the picture', () => {
  const r = mapResult({ active_manifest: 'm', manifests: { m: {} }, validation_results: { activeManifest: { failure: [{ code: 'assertion.dataHash.mismatch' }] } } });
  assert.equal(r.state, 'changed');
  const f = describe(r).finding;
  const all = [f.text, ...f.card.body, f.card.also, f.card.summary].join(' ');
  assert.doesNotMatch(all, /picture no longer matches|match the picture|fingerprint of the picture/);
  assert.match(f.text, /only rewrites the metadata/);
});

test('of two EXIF blocks the first wins, as browsers read orientation from it', async () => {
  const first = tiff({ ifd0: [[0x0112, 3, 6], [0x010f, 2, enc('FirstCam\0')]] });
  const second = tiff({ ifd0: [[0x0112, 3, 1], [0x010f, 2, enc('SecondCam\0')]] });
  const app1 = (t) => { const p = [...enc('Exif\0\0'), ...t.bytes]; return [0xff, 0xe1, (p.length + 2) >> 8, (p.length + 2) & 255, ...p]; };
  const info = await readFileInfo(new Uint8Array([0xff, 0xd8, ...app1(first), ...app1(second), 0xff, 0xd9]));
  assert.equal(info.exif.orientation, 6);
  assert.equal(info.exif.make, 'FirstCam');
  assert.equal(info.exifBlocks, 2);
  const note = fileFindings(info).find((x) => /EXIF blocks/.test(x.text));
  assert.equal(note.status, 'info');
  assert.match(note.text, /^File: the JPEG holds 2 EXIF blocks\. Browsers and this check read the first, including its orientation/);
  // One block: no note.
  const one = await readFileInfo(jpeg(first.bytes));
  assert.equal(one.exifBlocks, 1);
  assert.ok(!fileFindings(one).some((x) => /EXIF blocks/.test(x.text)));
});

test('custom tables are "not the standard ones", not a camera\'s own', () => {
  const t = earlierText({ which: 'other', reasons: ['tables'] });
  assert.match(t, /it uses non-standard compression tables \(which cameras, and some editors and platforms, write\)\./);
  assert.doesNotMatch(t, /camera’s own/);
});
