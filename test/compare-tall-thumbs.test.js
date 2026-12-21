// A very tall copy, such as a long phone screenshot, drawn side by side with
// a wide one: each picture takes its column's width, so without a cap a
// 1 x 40 picture would stand 40 columns tall and push the comparison and
// the File section's EXIF thumbnail check far down the page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const style = readFileSync(new URL('../style.css', import.meta.url), 'utf8');

test('a tall copy beside a wide one is capped in height and keeps its shape', () => {
  const rule = style.match(/(^|\n)\.fthumbs canvas\s*\{[^}]*\}/)?.[0];
  assert.ok(rule, '.fthumbs canvas');
  assert.match(rule, /width:\s*100%/);
  assert.match(rule, /max-height:\s*\d+vh/);
  // Capped, the picture is fitted inside its box, not squeezed.
  assert.match(rule, /object-fit:\s*contain/);
  assert.match(style, /\.fthumbs \{[^}]*grid-template-columns: 1fr 1fr/);
});
