// The trust-list snapshot the C2PA check carries (vendor/c2pa-trust/,
// written by scripts/trust-snapshot.js). C2PA updates its official list about
// monthly, so an old snapshot calls new signers unknown. Once it is more than
// 120 days old, the age test is marked "todo" with the steps to refresh it. It
// does not fail: nothing in the code is broken, and the app names the date.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, X509Certificate } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { TRUST } from '../src/c2pa.js';

const root = new URL('../', import.meta.url);
const body = readFileSync(new URL(TRUST.path, root));
const snap = JSON.parse(body.toString('utf8'));
const MAX_AGE_DAYS = 120;

test('the trust snapshot has a valid date, with a reminder once it is old', (t) => {
  const age = (Date.now() - Date.parse(`${snap.fetched}T00:00:00Z`)) / 86_400_000;
  assert.ok(Number.isFinite(age) && age >= -1, `fetched ${snap.fetched}`);
  if (age > MAX_AGE_DAYS) t.todo(`The C2PA trust snapshot was fetched on ${snap.fetched}, ${Math.floor(age)} days ago. Download the lists again and run: node scripts/trust-snapshot.js <folder> (the steps are at the top of that script), then node scripts/shell-version.js --write if it asks.`);
  assert.equal(TRUST.fetched, snap.fetched);
  assert.equal(TRUST.issued, snap.lists.official.issued.slice(0, 10));
});

test('the snapshot is pinned and holds three lists of certificates that parse', () => {
  assert.equal(body.length, TRUST.bytes);
  assert.equal(createHash('sha256').update(body).digest('hex'), TRUST.sha256);
  assert.equal(snap.format, 'photo-physics-trust/1');
  for (const [key, licence] of [['official', /CC-BY-4\.0/], ['tsa', /CC-BY-4\.0/], ['interim', /Apache-2\.0/]]) {
    const list = snap.lists[key];
    assert.match(list.licence, licence, key);
    assert.match(list.url, /^https:\/\/raw\.githubusercontent\.com\//, key);
    const pems = list.pem.match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g);
    assert.equal(pems.length, list.certs, key);
    for (const p of pems) new X509Certificate(p);
  }
  assert.match(snap.lists.interim.name, /Interim/);
  assert.match(readFileSync(new URL('vendor/c2pa-trust/LICENSE', root), 'utf8'), /Creative Commons\s+Attribution 4\.0[\s\S]*Apache License/);
});
