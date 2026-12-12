// The File card's wording leads with its most serious finding, as its status
// does: a lead (generator, preview, editor) comes before a cut-off file or a
// drawing, which are still said as a further line.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plainCard } from '../src/cards.js';

const f = (status, text) => ({ check: 'file', status, text });
const thumb = f('lead', 'Lead: the embedded EXIF thumbnail shows a different picture from the image (difference 0.40; a matching thumbnail scores under 0.2).');
const editor = f('lead', 'Lead: XMP names an editor, "Adobe Photoshop 25.0". The image was saved by it after capture.');
const cut = f('info', 'File: the JPEG file ends early, so part of the picture is missing; browsers fill it with grey or leave it blank.');
const svg = f('info', 'File: an SVG drawing (vector graphics), not a photo.');
const CUT_LINE = 'The file is also cut off, so part of the picture is missing and the checks only see what is there.';
const SVG_LINE = 'It is also an SVG drawing, not a photo, so grain and camera data say nothing here.';

test('a preview lead with a cut-off file leads with the preview and still says it is cut off', () => {
  const c = plainCard('file', [thumb, cut]);
  assert.equal(c.status, 'lead');
  assert.equal(c.summary, "The built-in preview doesn't match the photo.");
  assert.equal(c.body.at(-1), CUT_LINE);
});

test('an editor lead comes before a cut-off file or a drawing', () => {
  const a = plainCard('file', [cut, editor]);
  assert.equal(a.summary, 'The file names an editing app.');
  assert.equal(a.body.at(-1), CUT_LINE);
  const b = plainCard('file', [editor, svg]);
  assert.equal(b.status, 'lead');
  assert.equal(b.summary, 'The file names an editing app.');
  assert.equal(b.body.at(-1), SVG_LINE);
});

test('alone, the cut-off file and the drawing keep their old wording', () => {
  const a = plainCard('file', [cut]);
  assert.equal(a.summary, 'The file is cut off. Part of the picture is missing.');
  assert.deepEqual(a.body, ['The file ends early, as when a download or copy stops halfway. The browser fills the missing part with grey or leaves it blank. The checks only see what is there; the original file may be complete.']);
  const b = plainCard('file', [svg]);
  assert.equal(b.summary, 'A drawing, not a photo.');
  assert.equal(b.body.length, 1);
  const t = plainCard('file', [thumb]);
  assert.equal(t.summary, "The built-in preview doesn't match the photo.");
  assert.equal(t.body.length, 1);
  assert.equal(plainCard('file', [editor]).body.length, 1);
});

test('every lead key is worded before every note key', () => {
  const gen = f('lead', "Lead: the file's metadata points to an image generator (X), in XMP.");
  const notes = [cut, svg, f('info', 'File: no camera metadata.')];
  for (const lead of [gen, thumb, editor]) {
    for (const n of notes) {
      const c = plainCard('file', [n, lead]);
      assert.equal(c.status, 'lead');
      assert.equal(c.summary, plainCard('file', [lead]).summary, `${lead.text} before ${n.text}`);
    }
  }
});
