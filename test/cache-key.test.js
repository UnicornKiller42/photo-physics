// The model and runtime files keep their paths from one release to the next,
// so new bytes must come with a new CACHE_NAME: otherwise a phone keeps the
// old copies, the page says nothing more is to be downloaded, and the check
// then fetches everything again without the mobile-data question.
//
// When MODEL, SECOND or RUNTIME bytes change: give CACHE_NAME a new version,
// move the old name to OLD_CACHES, and add one line to KEYS below.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { MODEL, SECOND, RUNTIME, CACHE_NAME, OLD_CACHES } from '../src/detector.js';

// Each cache name, with the hash of the bytes it was made for. Never edit a line; add one.
const KEYS = {
  'photo-physics-ai-v2': '2eb4b4dece979ec75444b9113b230ca8',
};

const pinned = () => createHash('sha256')
  .update([MODEL.sha256, SECOND.sha256, RUNTIME.sha256, RUNTIME.moduleSha256].join(' '))
  .digest('hex').slice(0, 32);

test('new model or runtime bytes come with a new cache name', () => {
  assert.ok(KEYS[CACHE_NAME], `${CACHE_NAME} has a line in KEYS`);
  assert.equal(pinned(), KEYS[CACHE_NAME], `the pinned hashes changed: bump CACHE_NAME (now ${CACHE_NAME}), move it to OLD_CACHES and add a line to KEYS`);
});

test('every earlier cache name is deleted on the next download', () => {
  for (const name of Object.keys(KEYS)) if (name !== CACHE_NAME) assert.ok(OLD_CACHES.includes(name), name);
  assert.ok(!OLD_CACHES.includes(CACHE_NAME));
});
