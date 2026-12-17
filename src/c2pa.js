// Content credentials (C2PA): checks a file's manifest on this device.
//
// src/metadata.js finds the C2PA box and loads this module only then, so a
// photo without credentials downloads none of it. The check itself is the
// reference validator (c2pa-rs, compiled to WebAssembly, from
// @contentauth/c2pa-web in vendor/c2pa-web/), run in the library's own
// worker, against a dated snapshot of the C2PA trust lists
// (vendor/c2pa-trust/). It answers three questions: is the signature intact,
// does the signer chain to the trust list, and does the file still match the
// fingerprint the manifest recorded.
//
// Like the AI check (src/detector.js), the library's module, its WebAssembly
// file and the trust snapshot (together about 3.4 MB over the wire) come from
// this site only, are checked against the size and SHA-256 pinned below
// before use (scripts/vendor-c2pa.js and scripts/trust-snapshot.js write
// them), and are kept in the Cache API. This module itself is
// precached with the app shell. Fetching remote manifests and OCSP
// are off, and the worker's fetch is blocked, so the check sends nothing
// anywhere.
//
// The result is small: {state, signer, generator, codes, ai, capture}, where
// state is 'trusted', 'valid-untrusted', 'interim', 'changed', 'broken',
// 'cut-off' or 'error'. Only the hash-mismatch codes make 'changed' (or
// 'cut-off', a note, when the file itself is cut short) and only a signature
// or assertion-link mismatch makes 'broken'; any other failure, and any
// failure of the checker itself, is 'error', which the File card words as the
// plain unverified reading. A checker that breaks never reads as tampering.

import { cleanText, clipText, isolate, blankText } from './plain.js';

// Written by scripts/vendor-c2pa.js.
export const LIB = {
  version: '0.17.3',
  module: 'vendor/c2pa-web/c2pa-web.js',
  moduleBytes: 53859,
  moduleSha256: 'ac705d263ec3a6a8a0b1338783af6c4fad4eba9f36fb556a5b54b270e7c5f0f0',
  wasm: 'vendor/c2pa-web/c2pa_bg.wasm',
  wasmBytes: 9277337,
  wasmSha256: 'ca7179809b0f01448df2422d54de3b0dbacdd12178262446c342673a43e3b4fc',
};
// Written by scripts/trust-snapshot.js. `issued` is the official list's date.
export const TRUST = {
  path: 'vendor/c2pa-trust/trust-snapshot.json',
  bytes: 112109,
  sha256: '960aa960bc6b4b5d31b7dd2ca67cde005c54d2159497ab603baf7bf887e3275a',
  fetched: '2026-12-13',
  issued: '2026-11-26',
};
export const CACHE_NAME = 'photo-physics-c2pa-v1';
// A note kept with the files once they passed their checks (as in src/detector.js).
const CHECKED = 'vendor/c2pa-checked';
const stamp = (L, T) => `${L.moduleSha256} ${L.wasmSha256} ${T.sha256}`;
/** Seconds the validator may take on one file once loaded. */
export const CHECK_LIMIT = 30;
/** Seconds its download may go without a byte arriving before it is given up. */
export const STALL_LIMIT = 20;

/** Network and trust settings for the validator: nothing fetched, trust from the snapshot. */
export function settingsFor(manifestPem, tsaPem) {
  return {
    verify: {
      verify_after_reading: true,
      verify_trust: true,
      verify_timestamp_trust: true,
      remote_manifest_fetch: false,
      ocsp_fetch: false,
    },
    trust: {
      anchors: [
        { trust_anchors: manifestPem, trust_uri: 'manifest_system_anchors', trust_kind: 'manifest' },
        { trust_anchors: tsaPem, trust_uri: 'tsa_system_anchors', trust_kind: 'tsa' },
      ],
    },
  };
}

// ---------- from the validator's answer to a result (pure) ----------

// The file no longer matches the fingerprint in the manifest.
const CHANGED = new Set(['assertion.dataHash.mismatch', 'assertion.bmffHash.mismatch', 'assertion.boxesHash.mismatch', 'assertion.collectionHash.mismatch']);
// The manifest no longer matches its own signature.
const BROKEN = new Set(['claimSignature.mismatch', 'assertion.hashedURI.mismatch']);
// Signature and fingerprint intact; only who signed, or when, is in doubt.
const SOFT = new Set(['signingCredential.untrusted', 'signingCredential.expired', 'claimSignature.outsideValidity', 'timeStamp.untrusted', 'timeStamp.outsideValidity', 'timeStamp.mismatch']);
const AI_TYPES = /(?:^|\/)(trainedAlgorithmicMedia|compositeWithTrainedAlgorithmicMedia|algorithmicMedia|compositeSynthetic)$/;
const CAPTURE_TYPES = /(?:^|\/)(digitalCapture|computationalCapture|negativeFilm|positiveFilm|print)$/;

// Codes reach the words, so they are cleaned; one that cleans to nothing still counts.
const codesOf = (list) => (Array.isArray(list) ? list.map((x) => (x && typeof x.code === 'string' ? tidy(x.code) || 'unknown' : null)).filter(Boolean) : []);
const tidy = (s, n = 80) => {
  if (typeof s !== 'string') return null;
  const t = cleanText(s).replace(/\s+/g, ' ').trim();
  return t && !blankText(t) ? clipText(t, n) : null;
};

/** Every digitalSourceType in a manifest's actions assertions. */
function sourceTypes(m) {
  const out = [];
  for (const a of Array.isArray(m?.assertions) ? m.assertions : []) {
    if (typeof a?.label !== 'string' || !/^c2pa\.actions(\.v\d+)?$/.test(a.label)) continue;
    for (const act of Array.isArray(a.data?.actions) ? a.data.actions : []) {
      if (typeof act?.digitalSourceType === 'string') out.push(act.digitalSourceType);
    }
  }
  return out;
}

/** The generator the manifest names: claim_generator_info's first name, else claim_generator. */
function generatorOf(m) {
  const info = Array.isArray(m?.claim_generator_info) ? m.claim_generator_info[0] : m?.claim_generator_info;
  const name = tidy(info?.name, 60);
  if (name) return info.version && typeof info.version === 'string' ? tidy(`${name} ${info.version}`) : name;
  return tidy(m?.claim_generator);
}

/**
 * The validator's manifest store (Reader.manifestStore()) as a result.
 * Failure codes are the active manifest's (validation_results), or the older
 * validation_status list when that is all there is. `truncated` says the
 * file ends early, which alone explains a fingerprint that doesn't match.
 */
export function mapResult(store, { truncated = false } = {}) {
  if (!store || typeof store !== 'object') return { state: 'error', reason: 'none', codes: [] };
  const m = typeof store.active_manifest === 'string' ? store.manifests?.[store.active_manifest] : null;
  const active = store.validation_results?.activeManifest;
  const failures = active ? codesOf(active.failure) : codesOf(store.validation_status);
  const codes = [...new Set(failures)];
  const types = sourceTypes(m);
  const out = {
    state: 'error',
    signer: tidy(m?.signature_info?.issuer) || tidy(m?.signature_info?.common_name),
    generator: generatorOf(m),
    codes,
    ai: types.some((t) => AI_TYPES.test(t)),
    // Only composite types: AI made part of the picture (a generative fill).
    partAi: types.some((t) => AI_TYPES.test(t)) && types.every((t) => !AI_TYPES.test(t) || /composite/i.test(t)),
    capture: types.some((t) => CAPTURE_TYPES.test(t)),
  };
  const vs = store.validation_state;
  if (!m) out.reason = 'none';
  else if (codes.some((c) => CHANGED.has(c))) out.state = truncated ? (codes.some((c) => BROKEN.has(c)) ? 'broken' : 'cut-off') : 'changed';
  else if (codes.some((c) => BROKEN.has(c))) out.state = 'broken';
  else if (codes.some((c) => !SOFT.has(c))) out.reason = 'codes';
  else if (vs === 'Trusted' && !codes.length) out.state = 'trusted';
  // 'Invalid' with no failure listed says nothing about why: not verified.
  else if (vs === 'Trusted' || vs === 'Valid' || (vs === 'Invalid' && codes.length)) out.state = 'valid-untrusted';
  else out.reason = 'codes';
  return out;
}

// ---------- the words (pure) ----------

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "2026-11-26" as "26 Nov 2026". */
export function listDate(iso = TRUST.issued) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
  return m ? `${+m[3]} ${MONTHS[+m[2] - 1]} ${m[1]}` : 'unknown date';
}

const q = (s) => `“${isolate(s)}”`;

/**
 * Plain words for a result: the File finding (with the card's own summary
 * and body, and a short line for when another lead heads the card), the
 * Credentials row, and a short tag for the file's text list. `covers` says
 * the result replaces the unverified generator hint read from the same box.
 * `hint` is the generator src/metadata.js read from the box, used when the
 * validator found none.
 */
export function describe(r, hint = null) {
  const date = listDate();
  // The hint is the store's first claim generator from the raw box (in an
  // edited file an earlier manifest's), so the words for a checked manifest
  // use only the name the validator read from it; unverified ones may say the hint.
  const gen = r.generator || tidy(hint);
  const signed = r.generator;
  const by = r.signer ? q(r.signer) : 'an unnamed signer';
  const S = r.signer ? isolate(r.signer) : 'an unnamed signer';
  const names = signed ? ` They name ${q(signed)}.` : '';
  const madeBy = r.partAi ? 'AI made part of it' : 'it was made by AI';
  if (r.state === 'trusted') {
    const where = `a signer on the C2PA trust list (snapshot of ${date})`;
    if (r.ai) {
      return {
        covers: true,
        row: `C2PA, signed by ${r.signer || 'a trusted signer'}, says AI-generated, signature checks out`,
        short: 'signature checks out',
        finding: {
          status: 'lead',
          // The summary's answer (overall in src/plain.js), still a lead.
          headline: {
            title: `The file says ${madeBy}`,
            sub: `Its content credentials are signed by ${S}, and the signature checked out on this device. That is a strong lead, not proof.`,
          },
          text: `Lead: the file's content credentials say ${madeBy} and are signed by ${by}, ${where}. The signature checks out and the file has not changed since it was signed.${names} Credentials are easy to strip but not practical to forge with a trusted signature, so this is the strongest sign of AI the file itself can give.`,
          card: {
            summary: `Signed by ${S} as ${r.partAi ? 'partly ' : ''}AI-generated; the signature checks out.`,
            body: [
              `The file carries content credentials (C2PA) that say ${madeBy}${signed ? ` (${q(signed)})` : ''}. They are signed by ${by}, ${where}, and the file has not changed since.`,
              'Credentials are easy to remove but not practical to forge with a trusted signature, so this is a strong lead. Their absence would prove nothing.',
            ],
            also: `Its content credentials, signed by ${by}, say ${madeBy}.`,
          },
        },
      };
    }
    const what = r.capture
      ? `They say it was taken with a camera${signed ? ` (${q(signed)})` : ''}.`
      : `They don't declare it AI-generated, but makers can leave that out.${names}`;
    return {
      covers: true,
      row: `C2PA, signed by ${r.signer || 'a trusted signer'}, signature checks out`,
      short: 'signature checks out',
      finding: {
        status: 'info',
        text: `File: content credentials signed by ${by}, ${where}. The signature checks out and the file has not changed since it was signed. ${what} That tells where the file came from; it doesn't prove the scene was real.`,
        card: {
          summary: r.capture ? `Signed by ${S} as a camera photo; the signature checks out.` : `Signed by ${S}; the signature checks out.`,
          body: [
            `The file's content credentials (C2PA) are signed by ${by}, ${where}, and the file has not changed since. ${what}`,
            r.capture
              ? "That shows where the file came from. It doesn't prove the scene was real: a staged scene, or a photo of a screen, is signed just the same."
              : "That shows where the file came from, not whether the scene is real.",
          ],
          also: `Its content credentials are signed by ${by} and check out.`,
        },
      },
    };
  }
  if (r.state === 'changed') {
    const ai = r.ai ? ` The credentials say ${madeBy}, but as they no longer match the file, that is only a hint.` : '';
    return {
      covers: true,
      row: 'C2PA, file changed after signing',
      short: 'file changed after signing',
      finding: {
        status: 'lead',
        text: `Lead: the file has content credentials, signed by ${by}, but the file no longer matches the fingerprint they recorded: it was changed after signing.${names}${ai} An app that edits or converts a file without updating its credentials does this, even when it only rewrites the metadata, and so do credentials copied from another file. It doesn't say what changed, or that the picture did.`,
        card: {
          summary: 'The file was changed after its credentials were signed.',
          body: [
            `The file's content credentials (C2PA), signed by ${by}, record a fingerprint of the file, and the file no longer matches it.${ai}`,
            "Editing or converting the file with an app that doesn't update the credentials does this, even one that only rewrites the metadata, and so do credentials copied from another file. It is a lead, not proof of a fake, and it doesn't say what changed.",
          ],
          also: 'Its content credentials no longer match the file: it was changed after signing.',
        },
      },
    };
  }
  if (r.state === 'broken') {
    return {
      covers: true,
      row: 'C2PA, signature broken',
      short: 'signature broken',
      finding: {
        status: 'lead',
        text: "Lead: the file's content credentials fail their own signature check: they were altered after signing, or are damaged. Whatever they say about the file can't be relied on, and a broken signature alone doesn't say the picture was edited.",
        card: {
          summary: "The file's credentials don't match their own signature.",
          body: [
            'The content credentials (C2PA) in this file were changed after they were signed, or are damaged, so the signature no longer fits them.',
            "Whatever they say about where the file came from can't be relied on. A broken signature alone doesn't say the picture was edited.",
          ],
          also: "Its content credentials don't match their own signature.",
        },
      },
    };
  }
  if (r.state === 'valid-untrusted' || r.state === 'interim') {
    const untrusted = r.codes.includes('signingCredential.untrusted') || !r.codes.length;
    const dated = r.codes.some((c) => c !== 'signingCredential.untrusted');
    const when = dated ? " The signing certificate's dates can't be confirmed either (it had expired, or there is no trusted time stamp), which is common with short-lived certificates." : '';
    const ai = r.ai ? ` They say ${madeBy}.` : '';
    // The validator checks the chain at today's date unless a trusted time
    // stamp gives the signing time, so a certificate that has since expired
    // also reads as untrusted even when its signer is on the list (an OpenAI
    // file after March 2027 does this). "Not on the list" would be wrong then.
    if (r.state === 'valid-untrusted' && untrusted && r.codes.includes('signingCredential.expired')) {
      return {
        covers: false,
        row: `C2PA, signed by ${r.signer || 'unnamed'} (certificate expired, signer not confirmed)`,
        short: 'certificate expired, signer not confirmed',
        finding: {
          status: 'info',
          text: `File: content credentials signed by ${by}; the signature is intact and the file has not changed since signing, but the signing certificate has expired and no trusted time stamp shows it was valid when it signed, so whether the signer is on the C2PA trust list (snapshot of ${date}) can't be confirmed. Until it can, what the credentials say is a claim, not a fact.${names}${ai}`,
          card: {
            summary: "Signed and intact, but the certificate has expired, so the signer can't be confirmed.",
            body: [
              `The content credentials (C2PA) are intact and match the file. Their signer's certificate (${by}) has expired, and no trusted time stamp shows it was valid when it signed, so this app can't check it against the C2PA trust list (snapshot of ${date}).${ai}`,
              'That is common with short-lived certificates. Until the signer can be confirmed, what the credentials say is a claim, not a fact.',
            ],
            also: "Its content credentials are signed and intact, but the certificate has expired, so the signer can't be confirmed.",
          },
        },
      };
    }
    if (r.state === 'interim') {
      return {
        covers: false,
        row: `C2PA, signed by ${r.signer || 'unnamed'} (interim trust list only)`,
        short: 'signer on the interim trust list',
        finding: {
          status: 'info',
          text: `File: content credentials signed by ${by}; the signature is intact and the file has not changed since signing.${names}${ai} The signer is trusted only through the older interim trust list, frozen at the start of 2026, not the current C2PA trust list (snapshot of ${date}). That is usual for files and apps from before 2026, and a weaker confirmation of who signed.`,
          card: {
            summary: `Signed by ${S}; trusted only through the older interim list.`,
            body: [
              `The content credentials (C2PA) are intact and match the file. Their signer, ${by}, is on the interim trust list C2PA used until the start of 2026, but not on the current list (snapshot of ${date}).${ai}`,
              'That is usual for files and apps from before 2026. It is a weaker confirmation of who signed than the current list, and what the credentials say is still their claim.',
            ],
            also: 'Its content credentials are signed by a signer on the older interim trust list only.',
          },
        },
      };
    }
    const who = untrusted
      ? `but the signer isn't on the C2PA trust list this app carries (snapshot of ${date}), so who signed can't be confirmed. Anyone can make a certificate in any name, so what the credentials say is a claim, not a fact.`
      : `and the signer is on the C2PA trust list (snapshot of ${date}).`;
    return {
      covers: false,
      row: untrusted ? `C2PA, signed by ${r.signer || 'unnamed'} (not on the trust list)` : `C2PA, signed by ${r.signer || 'unnamed'}, dates not confirmed`,
      short: untrusted ? 'signer not on the trust list' : 'certificate dates not confirmed',
      finding: {
        status: 'info',
        text: `File: content credentials signed by ${by}; the signature is intact and the file has not changed since signing, ${who}${names}${ai}${when}`,
        card: {
          summary: untrusted ? "Signed, but the signer can't be confirmed." : "Signed and intact; the certificate's dates can't be confirmed.",
          body: untrusted
            ? [
              `The content credentials (C2PA) are intact and match the file, but their signer, ${by}, isn't on the C2PA trust list this app carries (snapshot of ${date}).${ai}`,
              'Anyone can sign credentials with a certificate of their own, so what they say is a claim, not a fact. A signer added to the list after that date also shows up like this.',
            ]
            : [`The content credentials (C2PA) are intact, match the file and are signed by ${by}, a signer on the C2PA trust list (snapshot of ${date}).${when}`],
          also: untrusted ? "Its content credentials are signed, but by a signer this app can't confirm." : "Its content credentials are signed and intact, but the certificate's dates can't be confirmed.",
        },
      },
    };
  }
  if (r.state === 'cut-off') {
    return {
      covers: false,
      row: 'C2PA, not verified (file cut off)',
      short: 'file cut off',
      finding: {
        status: 'info',
        text: `File: content credentials (C2PA) present, not verified. The file is cut off, so its credentials can't match it: the fingerprint they recorded covers the whole file.${gen ? ` The claim names ${q(gen)}.` : ''}`,
      },
    };
  }
  // The checker could not give an answer: the plain unverified reading.
  const why = {
    offline: 'The signature check needs a one-time download of about 3.4 MB from this site, which did not arrive.',
    unsupported: "This browser can't run the signature check.",
    none: 'The checker found no complete credentials in the file.',
    codes: `The signature check couldn't confirm them (${r.codes.slice(0, 4).join(', ') || 'no reason given'}); that can be a limit of the checker, so it isn't counted against the file.`,
  }[r.reason] || "The signature check couldn't finish.";
  return {
    covers: false,
    row: 'C2PA, not verified',
    short: 'not verified',
    finding: {
      status: 'info',
      text: `File: content credentials (C2PA) present, not verified. ${why} They can record who made or edited the image, but only a signature check shows they are intact.${gen ? ` The claim names ${q(gen)}.` : ''}`,
    },
  };
}

// ---------- loading the validator ----------

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
async function sha256Hex(bytes) {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return null; // plain http: the sizes are still checked
  return hex(await subtle.digest('SHA-256', bytes));
}

class CheckError extends Error {
  constructor(reason) {
    super(reason);
    this.reason = reason;
  }
}

async function openStore(env) {
  try {
    if (!env.caches) return null;
    return await env.caches.open(CACHE_NAME);
  } catch {
    return null;
  }
}

/**
 * The bytes of a response, or null when it is not exactly `size` long.
 * Read piece by piece where the browser can, calling `kick` as bytes arrive.
 */
async function exactly(res, size, kick = () => {}) {
  const r = res.body?.getReader?.();
  if (!r) {
    const b = new Uint8Array(await res.arrayBuffer());
    return b.length === size ? b : null;
  }
  const out = new Uint8Array(size);
  let n = 0;
  for (;;) {
    const { done, value } = await r.read();
    if (done) break;
    kick();
    if (n + value.length > size) {
      r.cancel().catch(() => {});
      return null;
    }
    out.set(value, n);
    n += value.length;
  }
  return n === size ? out : null;
}

/**
 * One pinned file: from the cache when it holds a copy of the right size and
 * hash, else from this site. A cached copy that fails is dropped and fetched
 * again; a download that fails is refused and not kept.
 */
async function pinned(env, cache, url, size, sha, note, net = {}) {
  if (cache) {
    let res = null;
    try { res = await cache.match(url); } catch { res = null; }
    if (res) {
      const b = await exactly(res, size).catch(() => null);
      if (b) {
        const sum = await env.digest(b);
        if (sum === null || sum === sha) return { bytes: b, cached: true };
      }
      try { await cache.delete(url); } catch { /* nothing to free */ }
    }
    try { await cache.delete(note); } catch { /* nothing to free */ }
  }
  let res;
  try {
    res = await env.fetch(url, net.signal);
  } catch {
    throw new CheckError('offline');
  }
  if (!res.ok) throw new CheckError('offline');
  const b = await exactly(res, size, net.kick).catch(() => null);
  if (!b) throw new CheckError('offline');
  const sum = await env.digest(b);
  if (sum !== null && sum !== sha) throw new CheckError('failed');
  if (cache) {
    try { await cache.put(url, new Response(b, { headers: { 'content-type': 'application/octet-stream' } })); } catch { /* storage full: downloads again next time */ }
  }
  return { bytes: b, cached: false };
}

/**
 * Loads the library, compiles its WebAssembly and reads the trust snapshot,
 * each checked against its pinned size and SHA-256. `deps` swaps the browser
 * pieces (fetch, caches, digest, importModule, compile, URL, lib, trust) for
 * stubs in tests. Resolves to {lib, module, trust, cached}; rejects with an
 * error whose `reason` is 'offline', 'unsupported' or 'failed'.
 */
export async function loadValidator(base = new URL('../', import.meta.url).href, deps = {}) {
  const env = {
    // no-cache: ask the server (a cheap 304) rather than reuse the browser's copy.
    fetch: (u, signal) => fetch(u, { cache: 'no-cache', signal }),
    caches: globalThis.caches,
    digest: sha256Hex,
    importModule: (u) => import(u),
    compile: (b) => WebAssembly.compile(b),
    URL: globalThis.URL,
    lib: LIB,
    trust: TRUST,
    stall: STALL_LIMIT,
    ...deps,
  };
  if (typeof WebAssembly !== 'object' || (typeof Worker !== 'function' && !deps.importModule)) throw new CheckError('unsupported');
  const L = env.lib;
  const T = env.trust;
  const url = (p) => new URL(p, base).href;
  const cache = await openStore(env);
  const note = url(CHECKED);
  // A download that stalls (no byte for env.stall seconds) is given up, so
  // the next file can try again instead of waiting on it for ever.
  const ac = typeof AbortController === 'function' ? new AbortController() : null;
  let timer;
  let kick;
  const stalled = new Promise((_, reject) => {
    kick = () => {
      clearTimeout(timer);
      timer = setTimeout(() => { ac?.abort(); reject(new CheckError('offline')); }, env.stall * 1000);
    };
  });
  const net = { signal: ac?.signal, kick };
  let mod, wasm, tr;
  try {
    kick();
    [mod, wasm, tr] = await Promise.race([(async () => [
      await pinned(env, cache, url(L.module), L.moduleBytes, L.moduleSha256, note, net),
      await pinned(env, cache, url(L.wasm), L.wasmBytes, L.wasmSha256, note, net),
      await pinned(env, cache, url(T.path), T.bytes, T.sha256, note, net),
    ])(), stalled]);
  } finally {
    clearTimeout(timer);
  }
  if (cache) {
    try { await cache.put(note, new Response(stamp(L, T))); } catch { /* not kept */ }
  }
  let trust;
  try {
    trust = JSON.parse(new TextDecoder().decode(tr.bytes)).lists;
    if (typeof trust?.official?.pem !== 'string' || typeof trust?.tsa?.pem !== 'string') throw new Error('trust snapshot without lists');
  } catch {
    throw new CheckError('failed');
  }
  // The module runs from exactly the bytes that passed the check.
  const src = env.URL.createObjectURL(new Blob([mod.bytes], { type: 'text/javascript' }));
  let lib;
  try {
    lib = await env.importModule(src);
  } catch {
    throw new CheckError('unsupported');
  } finally {
    env.URL.revokeObjectURL(src);
  }
  let module;
  try {
    module = await env.compile(wasm.bytes);
  } catch {
    throw new CheckError('unsupported');
  }
  return { lib, module, trust, cached: mod.cached && wasm.cached && tr.cached };
}

/** True when the validator costs no download: everything is in the cache. Never throws. */
export async function validatorCached(base = new URL('../', import.meta.url).href, env = globalThis) {
  try {
    if (!env.caches || !(await env.caches.has(CACHE_NAME))) return false;
    const cache = await env.caches.open(CACHE_NAME);
    const n = await cache.match(new URL(CHECKED, base).href);
    return !!n && (await n.text()) === stamp(LIB, TRUST);
  } catch {
    return false;
  }
}

// ---------- running it ----------

const MIME = { jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', heic: 'image/heic', heif: 'image/heif', avif: 'image/avif', tiff: 'image/tiff', gif: 'image/gif' };

/** One pass of the validator over the file with the given anchors. */
async function readStore(lib, c2pa, blob, mime, settings) {
  const reader = await lib.Reader.fromBlob(c2pa, mime, blob, new lib.Context(settings));
  if (!reader) return null;
  try {
    return await reader.manifestStore();
  } finally {
    reader.free().catch(() => {});
  }
}

let loading = null;
// The check under way. One runs at a time: a new one, or a new photo
// (cancelChecks), stops the last and frees its worker.
let current = null;

/** Stops the check under way, if any; it resolves as state 'error', reason 'cancelled'. */
export function cancelChecks() {
  current?.stop('cancelled');
}

/**
 * Validates a file's credentials. `bytes` is the whole file, `format` the
 * name src/metadata.js gave it, `deps.truncated` whether the file ends
 * early. Resolves to a result (see mapResult), never rejects: anything that
 * goes wrong is state 'error' with a `reason`.
 */
export async function validate(bytes, format, deps = {}) {
  cancelChecks();
  let timer;
  let stop;
  const stopped = new Promise((_, reject) => { stop = reject; });
  const job = {
    c2pa: null,
    done: null,
    stop(reason) {
      if (job.done) return;
      job.done = reason;
      // The worker and its memory go with each file (iPhones close heavy tabs).
      try { job.c2pa?.dispose(); } catch { /* already gone */ }
      job.c2pa = null;
      stop(new CheckError(reason));
    },
  };
  current = job;
  const work = async () => {
    if (!loading || deps.fresh) {
      const l = loadValidator(deps.base, deps);
      loading = l;
      l.catch(() => { if (loading === l) loading = null; });
    }
    const v = await loading;
    if (job.done) return null;
    timer = setTimeout(() => job.stop('failed'), (deps.limit ?? CHECK_LIMIT) * 1000);
    const mime = MIME[format] || '';
    const blob = new Blob([bytes], { type: mime });
    const c2pa = await v.lib.createC2pa({ wasmSrc: v.module });
    // Stopped while the worker started: it is let go as soon as it exists.
    if (job.done) {
      try { c2pa.dispose(); } catch { /* already gone */ }
      return null;
    }
    job.c2pa = c2pa;
    const opts = { truncated: !!deps.truncated };
    const r = mapResult(await readStore(v.lib, c2pa, blob, mime, settingsFor(v.trust.official.pem, v.trust.tsa.pem)), opts);
    // Not on the official list: the frozen interim list may still know
    // the signer. It is reported apart, as C2PA asks. If that second pass
    // fails, the first one's answer stands.
    if (r.state === 'valid-untrusted' && r.codes.includes('signingCredential.untrusted') && v.trust.interim?.pem && !job.done) {
      try {
        const again = mapResult(await readStore(v.lib, c2pa, blob, mime, settingsFor(v.trust.interim.pem, v.trust.tsa.pem + v.trust.interim.pem)), opts);
        if (again.state === 'trusted') return { ...again, state: 'interim' };
      } catch { /* keep the first pass */ }
    }
    return r;
  };
  try {
    return await Promise.race([work(), stopped]);
  } catch (err) {
    return { state: 'error', reason: err instanceof CheckError ? err.reason : 'failed', codes: [] };
  } finally {
    clearTimeout(timer);
    job.stop('done');
    if (current === job) current = null;
  }
}

/**
 * Checks the credentials src/metadata.js found (`c2pa`, with its file bytes
 * in c2pa.source) and stores the words in c2pa.check. The bytes are let go.
 */
export async function checkCredentials(c2pa, format, deps = {}) {
  const bytes = c2pa.source;
  c2pa.source = null;
  const r = bytes ? await validate(bytes, format, deps) : { state: 'error', reason: 'failed', codes: [] };
  // Stopped for a newer photo: no answer, and the bytes stay for a later try.
  if (r.reason === 'cancelled') {
    c2pa.source = bytes;
    return null;
  }
  c2pa.result = r;
  c2pa.check = describe(r, c2pa.generator);
  return c2pa.check;
}
