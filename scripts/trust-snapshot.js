// Builds the trust-list snapshot the C2PA check uses (vendor/c2pa-trust/) and
// pins it in TRUST in src/c2pa.js (size, SHA-256, dates).
//
// Download the lists once into an empty scratch folder, then run this on it:
//
//   cd /some/empty/scratch
//   B=https://raw.githubusercontent.com/c2pa-org/conformance-public/main/trust-list
//   for f in C2PA-TRUST-LIST.pem C2PA-TRUST-LIST.json C2PA-TSA-TRUST-LIST.pem C2PA-TSA-TRUST-LIST.json; do curl -fsSLO "$B/$f"; done
//   curl -fsSLo ITL-anchors.pem https://raw.githubusercontent.com/contentauth/verify-site/main/static/trust/anchors.pem
//   curl -fsSLo verify-site-LICENSE https://raw.githubusercontent.com/contentauth/verify-site/main/LICENSE-APACHE
//   node <repo>/scripts/trust-snapshot.js .
//
// The snapshot holds three lists of certificates, as PEM text:
//  - official: the C2PA Trust List, the anchors for claim signers of products
//    that passed C2PA conformance (CC-BY-4.0);
//  - tsa: the C2PA TSA Trust List, for time stamps (CC-BY-4.0);
//  - interim: the anchors of the Interim Trust List (ITL), frozen on
//    1 Jan 2026 and kept for older files (Apache-2.0). C2PA asks validators to
//    report trust through it apart from the official list, and the app does.
// Comment lines are dropped; every certificate must parse. The official lists
// are refreshed about monthly: test/c2pa-trust.test.js shows a "todo" once the
// snapshot is more than 120 days old, as a reminder to run this again.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { createHash, X509Certificate } from 'node:crypto';
import { join } from 'node:path';

const root = new URL('../', import.meta.url);
const dir = process.argv[2];
if (!dir) {
  console.error('usage: node scripts/trust-snapshot.js <folder with the downloaded lists>');
  process.exit(1);
}
const OFFICIAL = 'https://raw.githubusercontent.com/c2pa-org/conformance-public/main/trust-list/';
const ITL = 'https://raw.githubusercontent.com/contentauth/verify-site/main/static/trust/anchors.pem';

/** The certificates of a PEM file, normalised: one block each, 64-column base64. */
function certs(file) {
  const text = readFileSync(join(dir, file), 'utf8');
  const blocks = [...text.matchAll(/-----BEGIN CERTIFICATE-----([\s\S]*?)-----END CERTIFICATE-----/g)];
  if (!blocks.length) throw new Error(`${file}: no certificates`);
  const seen = new Set();
  const out = [];
  for (const [, body] of blocks) {
    const b64 = body.replace(/\s+/g, '');
    const der = Buffer.from(b64, 'base64');
    new X509Certificate(der); // throws on a damaged certificate
    const key = createHash('sha256').update(der).digest('hex');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(`-----BEGIN CERTIFICATE-----\n${b64.match(/.{1,64}/g).join('\n')}\n-----END CERTIFICATE-----\n`);
  }
  return out;
}

function lote(file) {
  const info = JSON.parse(readFileSync(join(dir, file), 'utf8')).LoTE.ListAndSchemeInformation;
  return { issued: info.ListIssueDateTime, nextUpdate: info.NextUpdate, sequence: info.LoTESequenceNumber };
}

const official = certs('C2PA-TRUST-LIST.pem');
const tsa = certs('C2PA-TSA-TRUST-LIST.pem');
const interim = certs('ITL-anchors.pem');
const fetched = new Date().toISOString().slice(0, 10);
const snapshot = {
  format: 'photo-physics-trust/1',
  fetched,
  lists: {
    official: {
      name: 'C2PA Trust List', url: `${OFFICIAL}C2PA-TRUST-LIST.pem`, licence: 'CC-BY-4.0 (C2PA, github.com/c2pa-org/conformance-public)',
      ...lote('C2PA-TRUST-LIST.json'), certs: official.length, pem: official.join(''),
    },
    tsa: {
      name: 'C2PA TSA Trust List', url: `${OFFICIAL}C2PA-TSA-TRUST-LIST.pem`, licence: 'CC-BY-4.0 (C2PA, github.com/c2pa-org/conformance-public)',
      ...lote('C2PA-TSA-TRUST-LIST.json'), certs: tsa.length, pem: tsa.join(''),
    },
    interim: {
      name: 'C2PA Interim Trust List anchors (frozen 2026-01-01)', url: ITL, licence: 'Apache-2.0 (Adobe, github.com/contentauth/verify-site)',
      certs: interim.length, pem: interim.join(''),
    },
  },
};
const body = Buffer.from(`${JSON.stringify(snapshot, null, 1)}\n`, 'utf8');
const out = new URL('vendor/c2pa-trust/', root);
mkdirSync(out, { recursive: true });
writeFileSync(new URL('trust-snapshot.json', out), body);

const apache = existsSync(join(dir, 'verify-site-LICENSE')) ? readFileSync(join(dir, 'verify-site-LICENSE'), 'utf8').trim() : null;
if (!apache && !existsSync(new URL('LICENSE', out))) throw new Error('verify-site-LICENSE (Apache-2.0) is missing');
if (apache) {
  writeFileSync(new URL('LICENSE', out), `vendor/c2pa-trust/trust-snapshot.json holds certificates from three public lists.

The C2PA Trust List and the C2PA TSA Trust List are published by the
Coalition for Content Provenance and Authenticity (C2PA) in
https://github.com/c2pa-org/conformance-public under the Creative Commons
Attribution 4.0 International licence (CC BY 4.0,
https://creativecommons.org/licenses/by/4.0/). They are copied here
unchanged except that comment lines are left out and duplicates removed.

The Interim Trust List anchors come from https://github.com/contentauth/verify-site
(static/trust/anchors.pem, Adobe and the Content Authenticity Initiative),
under the Apache License 2.0, whose text follows. Comment lines are left out.

${apache}
`);
}

const sha256 = createHash('sha256').update(body).digest('hex');
const path = new URL('src/c2pa.js', root);
const code = readFileSync(path, 'utf8');
const block = code.match(/export const TRUST = \{[\s\S]*?\n\};/);
if (!block) throw new Error('src/c2pa.js has no TRUST block');
let t = block[0];
const fields = { bytes: String(body.length), sha256: `'${sha256}'`, fetched: `'${fetched}'`, issued: `'${snapshot.lists.official.issued.slice(0, 10)}'` };
for (const [k, v] of Object.entries(fields)) {
  const re = new RegExp(`\\n  ${k}: [^\\n]*,\\n`);
  if (!re.test(t)) throw new Error(`TRUST has no ${k} line`);
  t = t.replace(re, `\n  ${k}: ${v},\n`);
}
writeFileSync(path, code.replace(block[0], t));
console.log(`vendor/c2pa-trust/trust-snapshot.json: ${body.length} bytes (${official.length} + ${tsa.length} + ${interim.length} certificates), fetched ${fetched}; TRUST in src/c2pa.js updated.`);
