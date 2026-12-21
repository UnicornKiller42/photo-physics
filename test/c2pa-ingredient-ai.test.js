// An AI picture edited in an app that signs its own manifest (Photoshop, say)
// keeps the AI maker's manifest as an ingredient: the active manifest says
// only "opened" and "edited", and the digital source type is in the
// ingredient's manifest. The check reads the whole store, so the AI the
// ingredient declares is not lost; an AI picture pasted in as a component is
// part of the picture, and a picture that was only an input (a reference
// for a generator) is no part of it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mapResult, describe } from '../src/c2pa.js';

const IPTC = 'http://cv.iptc.org/newscodes/digitalsourcetype/';
const actions = (...list) => [{ label: 'c2pa.actions.v2', data: { actions: list } }];

function store(relationship, source = 'trainedAlgorithmicMedia', own = [{ action: 'c2pa.opened' }, { action: 'c2pa.edited' }]) {
  return {
    active_manifest: 'urn:edit',
    manifests: {
      'urn:ai': {
        claim_generator_info: [{ name: 'ChatGPT' }],
        signature_info: { issuer: 'OpenAI OpCo, LLC' },
        assertions: actions({ action: 'c2pa.created', digitalSourceType: IPTC + source }),
      },
      'urn:edit': {
        claim_generator_info: [{ name: 'Adobe Photoshop', version: '26.1' }],
        signature_info: { issuer: 'Adobe Inc.' },
        ingredients: [{ title: 'image.png', relationship, active_manifest: 'urn:ai' }],
        assertions: actions(...own),
      },
    },
    validation_state: 'Trusted',
    validation_results: { activeManifest: { success: [], informational: [], failure: [] } },
  };
}

test('bug: an AI picture edited in Photoshop still reads as made by AI', () => {
  const r = mapResult(store('parentOf'));
  assert.equal(r.state, 'trusted');
  assert.equal(r.ai, true);
  assert.equal(r.partAi, false);
  const d = describe(r);
  assert.equal(d.finding.status, 'lead');
  assert.equal(d.finding.headline.title, 'The file says it was made by AI');
  assert.doesNotMatch(d.finding.text, /don't declare it AI-generated/);
});

test('an AI picture pasted in as a component is part of the picture', () => {
  const r = mapResult(store('componentOf'));
  assert.equal(r.ai, true);
  assert.equal(r.partAi, true);
  assert.equal(describe(r).finding.headline.title, 'The file says AI made part of it');
  // A fully AI parent wins over a composite step of the edit itself.
  const both = mapResult(store('parentOf', 'trainedAlgorithmicMedia', [{ action: 'c2pa.edited', digitalSourceType: `${IPTC}compositeWithTrainedAlgorithmicMedia` }]));
  assert.equal(both.partAi, false);
});

test('an input to the edit, or a camera ingredient, says nothing about AI', () => {
  assert.equal(mapResult(store('inputTo')).ai, false);
  const cam = mapResult(store('parentOf', 'digitalCapture'));
  assert.equal(cam.ai, false);
  // Only the active manifest says how the file itself was captured.
  assert.equal(cam.capture, false);
});

test('ingredients that loop or point nowhere are read once and end', () => {
  const s = store('parentOf');
  s.manifests['urn:ai'].ingredients = [{ relationship: 'parentOf', active_manifest: 'urn:edit' }, { relationship: 'parentOf', active_manifest: 'urn:none' }, null, { relationship: 'parentOf', active_manifest: 7 }];
  assert.equal(mapResult(s).ai, true);
  s.manifests['urn:edit'].ingredients = 'not a list';
  assert.equal(mapResult(s).ai, false);
});
