// What a card or the summary says must match what the check decided: the
// right count, nothing measured that wasn't, and no "where" for a finding
// that has no place on the photo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { overall } from '../src/plain.js';
import { plainCard } from '../src/cards.js';
import { fileFindings } from '../src/metadata.js';

const it = (check, key, status = 'info', data = undefined) => ({ check, key, status, data, text: `${check} ${key}` });

// ---------- the File card ----------

test('a file with no camera data never reads "the camera data fits"', () => {
  // A PNG with only a text chunk: no EXIF, no XMP, so no "no camera data"
  // note either (PNGs seldom carry EXIF). The File card lands on its last case.
  const info = { format: 'png', kind: 'png', exif: null, xmp: null, c2pa: null, text: [{ key: 'Comment', value: 'hi' }], generators: [], editors: [], quality: null, truncated: false };
  const items = fileFindings(info, { w: 1, h: 1 }).map((x) => ({ check: 'file', ...x }));
  assert.equal(items.length, 0);
  const c = plainCard('file', items);
  assert.equal(c.summary, 'Nothing unusual in the file. Metadata is easy to fake.');
  assert.doesNotMatch(c.body.join(' '), /camera data fits/);
  // Content credentials alone are no camera data either.
  const c2 = plainCard('file', [{ check: 'file', status: 'info', text: 'File: content credentials (C2PA) present, not verified.' }]);
  assert.doesNotMatch(c2.body.join(' '), /camera data fits/);
  assert.match(c2.body.join(' '), /easy to fake or copy, so this proves nothing/);
});

// ---------- the Perspective card ----------

test('two outlined areas are not called one object', () => {
  const one = plainCard('perspective', [it('perspective', 'region', 'lead', { i: 0 })]);
  assert.equal(one.summary, "One object's edges don't line up with the rest of the scene.");
  assert.match(one.body.join(' '), /The area is outlined on the photo\./);
  const two = plainCard('perspective', [it('perspective', 'region', 'lead', { i: 0 }), it('perspective', 'region', 'lead', { i: 1 })]);
  assert.equal(two.summary, "2 objects' edges don't line up with the rest of the scene.");
  assert.doesNotMatch(two.body.join(' '), /\bone object\b|The area is/i);
  assert.match(two.body.join(' '), /The areas are outlined on the photo\./);
});

test('a group off the horizon is still said when an area leads the card', () => {
  const c = plainCard('perspective', [it('perspective', 'region', 'lead', { i: 0 }), it('perspective', 'flag', 'lead', { err: 9 })]);
  assert.equal(c.status, 'lead');
  assert.match(c.body.join(' '), /Separately, one group of lines points about 9° away from the horizon/);
  // Alone, the area keeps its words.
  const alone = plainCard('perspective', [it('perspective', 'region', 'lead', { i: 0 })]);
  assert.doesNotMatch(alone.body.join(' '), /Separately/);
});

// ---------- the summary ----------

test('leads with no place on the photo are not said to say where', () => {
  const ai = overall([it('ai', 'hit', 'lead')]);
  const file = overall([{ check: 'file', status: 'lead', text: 'Lead: XMP names an editor' }]);
  for (const o of [ai, file]) {
    assert.equal(o.status, 'lead');
    assert.doesNotMatch(o.sub, /says where/);
    assert.doesNotMatch(o.print, /says where/);
    // One lead names its check, as "doesn't add up" does.
    assert.match(o.sub, /^This is a lead, not proof\. Open (AI check|File) below to see what it is based on\.$/);
  }
  // A lead on the photo still says where; so does a mix, for the one that has a place.
  assert.match(overall([it('grain', 'patch', 'lead')]).sub, /Open Grain below to see where\./);
  assert.match(overall([it('perspective', 'flag', 'lead')]).print, /The Perspective finding below says where\./);
  assert.match(overall([it('perspective', 'flag', 'lead'), it('grain', 'patch', 'lead')]).sub, /Each finding below says where\./);
  assert.doesNotMatch(overall([it('perspective', 'flag', 'lead'), it('ai', 'hit', 'lead')]).sub, /Each finding below says where\./);
});
