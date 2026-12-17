// The File section's text list names the content credentials' claim
// generator. The hint src/metadata.js reads from the raw box is the first
// claim generator in the store, which in an edited file is an ingredient's
// (the active manifest comes last). Only the name the validator read from the
// active manifest may carry the signature check's word.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mapResult, describe } from '../src/c2pa.js';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
const FROM = 'for (const g of info.generators)';
const TO = 'const seen = new Set();';

/** The lines renderFileCard (src/app.js) lists for a file's own text, lifted. */
function listed(info) {
  const a = src.indexOf(FROM);
  const b = src.indexOf(TO, a);
  assert.ok(a > 0 && b > a, 'the text list code is where the test expects');
  return new Function('info', 'lines', `${src.slice(a, b)} return lines;`)({ generators: [], text: [], ...info }, []);
}

/** A store whose active manifest (named by Photoshop) is signed and trusted. */
function store(gen = 'Adobe Photoshop') {
  return {
    active_manifest: 'urn:active',
    manifests: {
      'urn:ingredient': { claim_generator: 'Leica M11', signature_info: { issuer: 'Leica' }, assertions: [] },
      'urn:active': { claim_generator_info: gen ? [{ name: gen }] : [], signature_info: { issuer: 'Adobe Inc.' }, assertions: [] },
    },
    validation_state: 'Trusted',
    validation_results: { activeManifest: { success: [], informational: [], failure: [] } },
  };
}

function checked(r, hint) {
  return { xmp: null, c2pa: { label: 'c2pa', generator: hint, result: r, check: describe(r, hint) } };
}

test('bug: an ingredient\'s generator read from the raw box is never shown as checked', () => {
  const r = mapResult(store());
  assert.equal(r.state, 'trusted');
  const rows = listed(checked(r, 'Leica M11'));
  const c2pa = rows.filter(([k]) => k === 'C2PA claim generator');
  assert.ok(c2pa.length, 'a claim generator is listed');
  for (const [, v] of c2pa) assert.doesNotMatch(v, /Leica M11 \(signature checks out\)/);
  assert.ok(c2pa.some(([, v]) => v === 'Adobe Photoshop (signature checks out)'), JSON.stringify(c2pa));
});

test('a checked manifest that names no generator leaves the hint unverified', () => {
  const r = mapResult(store(null));
  const rows = listed(checked(r, 'Leica M11'));
  assert.deepEqual(rows.filter(([k]) => k === 'C2PA claim generator'), [['C2PA claim generator', 'Leica M11 (not verified)']]);
});

test('before the check, or when it could not run, the hint is listed as not verified', () => {
  assert.deepEqual(listed({ xmp: null, c2pa: { label: 'c2pa', generator: 'ChatGPT' } }), [['C2PA claim generator', 'ChatGPT (not verified)']]);
  const r = { state: 'error', reason: 'offline', codes: [] };
  assert.deepEqual(listed(checked(r, 'ChatGPT')), [['C2PA claim generator', 'ChatGPT (not verified)']]);
});

test('the claim generator is listed once, as the known generator and its check together', () => {
  // src/metadata.js also lists the raw-box hint among the known generators.
  const gen = (name) => [{ where: 'C2PA claim generator', name, text: name }];
  const r = mapResult(store());
  const cases = [
    [{ ...checked(r, 'Adobe Photoshop'), generators: gen('Adobe Photoshop') }, 'Adobe Photoshop (signature checks out)'],
    [{ ...checked(r, 'Leica M11'), generators: gen('Leica M11') }, 'Adobe Photoshop (signature checks out)'],
    [{ xmp: null, c2pa: { label: 'c2pa', generator: 'ChatGPT' }, generators: gen('ChatGPT') }, 'ChatGPT (not verified)'],
  ];
  for (const [info, want] of cases) {
    const rows = listed(info).filter(([k]) => k === 'C2PA claim generator');
    assert.deepEqual(rows, [['C2PA claim generator', want]]);
  }
  // Other known generators stay.
  const other = { xmp: null, c2pa: null, generators: [{ where: 'EXIF Software', name: 'Midjourney', text: 'Midjourney v6' }] };
  assert.deepEqual(listed(other), [['EXIF Software', 'Midjourney v6']]);
});
