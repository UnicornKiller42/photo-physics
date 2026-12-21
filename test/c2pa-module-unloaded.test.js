// When src/c2pa.js itself could not be imported, the File finding said the
// checker's 3.4 MB download did not arrive, as if the next photo might bring
// it. A failed module import is remembered until the page is reloaded, so
// every later file failed the same way: the finding says to reload instead.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileFindings } from '../src/metadata.js';
import { MODULE_ERROR } from '../src/plain.js';

const info = (c2pa) => ({ format: 'jpeg', exif: { make: 'X' }, xmp: null, text: [], editors: [], generators: [], c2pa });

test('credentials whose checker module did not load say to reload, not that a download did not arrive', () => {
  const text = fileFindings(info({ label: 'c2pa', unloaded: true })).find((x) => /content credentials/.test(x.text)).text;
  assert.ok(text.includes(MODULE_ERROR), text);
  assert.doesNotMatch(text, /3\.4 MB|did not arrive/);
  assert.match(text, /^File: content credentials \(C2PA\) present, not verified\./);
});

test('credentials not yet checked keep their plain wording', () => {
  const text = fileFindings(info({ label: 'c2pa' })).find((x) => /content credentials/.test(x.text)).text;
  assert.doesNotMatch(text, /reload/);
});
