// Errors while a photo is handed over: a share-target entry whose body cannot
// be read is still deleted (and the page says the photo could not be opened),
// and a desktop Open with whose getFile() fails says so instead of leaving an
// unhandled rejection.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { takeShared, incoming } from '../src/keep.js';

const SCOPE = 'https://example.github.io/photo-physics/';

function brokenCache() {
  const state = { deleted: 0 };
  const res = { headers: new Headers({ 'x-name': 'a.jpg' }), blob: async () => { throw new Error('body gone'); } };
  state.cs = { open: async () => ({ match: async () => res }), delete: async () => { state.deleted++; return true; } };
  return state;
}

function page(search, caches) {
  const opened = [];
  const said = [];
  const w = {
    location: { search, pathname: '/photo-physics/', hash: '' },
    history: { state: null, replaceState: () => {} },
    caches,
  };
  return { w, opened, said, open: (f) => opened.push(f), say: (t) => said.push(t) };
}

test('takeShared deletes the entry even when the photo cannot be read', async () => {
  const c = brokenCache();
  await assert.rejects(takeShared(c.cs, SCOPE), /body gone/);
  assert.equal(c.deleted, 1);
});

test('a ?shared photo that cannot be read is deleted and the page says so', async () => {
  const c = brokenCache();
  const p = page('?shared', c.cs);
  await incoming(p.open, p.say, p.w);
  assert.equal(c.deleted, 1);
  assert.deepEqual(p.opened, []);
  assert.match(p.said[0], /^The shared photo could not be opened\./);
});

test('a desktop Open with whose getFile() fails says so, without a rejection', async () => {
  let consumer = null;
  const p = page('', {});
  p.w.launchQueue = { setConsumer: (f) => { consumer = f; } };
  await incoming(p.open, p.say, p.w);
  await consumer({ files: [{ getFile: async () => { throw new DOMException('gone', 'NotFoundError'); } }] });
  assert.deepEqual(p.opened, []);
  assert.equal(p.said.length, 1);
  assert.match(p.said[0], /^The photo could not be opened\. Open it from Photo Physics instead\.$/);
});
