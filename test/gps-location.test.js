// Where a photo was taken, from its GPS data: the File section's GPS row gets
// an "Open in map" link that loads nothing until tapped, and Copy as text
// carries a Location line. The shared or saved report image never does. Also
// the AI check's Details line carries the small-image note.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { reportText, renderReport } from '../src/report.js';
import { gpsText, mapUrl } from '../src/metadata.js';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');

function slice(from, to) {
  const a = src.indexOf(from);
  assert.ok(a >= 0, `src/app.js contains ${from}`);
  const b = src.indexOf(to, a);
  assert.ok(b > a, `src/app.js contains ${to} after ${from}`);
  return src.slice(a, b + to.length);
}

function lift(code, names, env) {
  const scope = new Proxy(env, {
    has: (t, k) => typeof k === 'string' && (k in t || !(k in globalThis)),
    get: (t, k) => (k in t ? t[k] : k === Symbol.unscopables ? undefined : () => {}),
    set: (t, k, v) => { t[k] = v; return true; },
  });
  return new Function('scope', `with (scope) { return (function () { ${code}\n return { ${names} }; })(); }`)(scope);
}

const GPS = { lat: 52.520008, lon: 13.404954, alt: 34, time: null };
const meta = (extra = {}) => ({
  name: 'p.jpg', w: 800, h: 600, hash: 'ab'.repeat(32), date: '2026-12-13 09:00:00 UTC', version: '1',
  summary: { status: 'clear', title: 'Nothing stood out' }, cards: [], ...extra,
});

test('Copy as text has a Location line after the Size line', () => {
  const t = reportText(meta({ location: gpsText(GPS) }));
  const lines = t.split('\n');
  const at = lines.findIndex((l) => l.startsWith('Location: '));
  assert.equal(lines[at], "Location: 52.5200° N, 13.4050° E · 34 m (from the file's GPS data)");
  assert.ok(lines[at - 1].startsWith('Size: '));
  assert.doesNotMatch(reportText(meta()), /Location:/, 'none without GPS');
  assert.doesNotMatch(reportText(meta({ location: null })), /Location:/);
});

test('reportTextFor passes the location only for a GPS position with numbers', () => {
  const code = slice('function reportTextFor(hash) {', '\n}\n');
  const run = (gps) => {
    let got;
    const env = {
      state: { name: 'p.jpg', w: 1, h: 1, file: gps === undefined ? null : { exif: { gps } } },
      cardsModel: () => ({ items: [], cards: [] }),
      summaryOf: () => ({}),
      APP_VERSION: '1',
      metaMod: { gpsText },
      reportMod: { reportText: (m) => { got = m; return ''; } },
    };
    lift(code, 'reportTextFor', env).reportTextFor('h');
    return got.location;
  };
  assert.equal(run(GPS), gpsText(GPS));
  assert.equal(run({ lat: null, lon: null }), null, 'a GPS block without a position');
  assert.equal(run(null), null);
  assert.equal(run(undefined), null);
});

test('the report image never reads the location', () => {
  // buildReport passes renderReport no location, and renderReport reads none.
  const build = slice('async function buildReport() {', '\n}\n');
  assert.doesNotMatch(build, /location|gps/i);
  const reads = [];
  const m = new Proxy(meta({ ids: [] }), { get: (t, k) => { reads.push(k); return t[k]; } });
  globalThis.Path2D = class { arc() {} roundRect() {} };
  const ctx = new Proxy({}, { get: (t, k) => (k in t ? t[k] : k === 'measureText' ? (s) => ({ width: String(s).length * 18 }) : () => {}), set: (t, k, v) => { t[k] = v; return true; } });
  const saved = globalThis.document;
  globalThis.document = { createElement: () => ({ width: 0, height: 0, getContext: () => ctx }), createElementNS: () => ({ setAttribute() {}, children: [] }) };
  try {
    renderReport(null, m);
  } finally {
    globalThis.document = saved;
  }
  assert.ok(reads.length > 0);
  assert.ok(!reads.includes('location'), 'renderReport never asks for it');
  assert.doesNotMatch(readFileSync(new URL('../src/report.js', import.meta.url), 'utf8').split('export function reportText')[0], /\.location\b/);
});

function fileCard(rows, gps) {
  const make = (tag) => {
    const e = { tag, kids: [], hidden: false, textContent: '', classList: { toggle() {} }, append(...k) { e.kids.push(...k); }, querySelector: () => null, get children() { return e.kids; } };
    return e;
  };
  const els = {};
  const env = {
    state: { file: { exif: { gps }, generators: [], text: [], xmp: null, c2pa: null }, w: 1, h: 1, fileThumb: null },
    $: (id) => (els[id] ||= make('div')),
    document: { createElement: make },
    metaMod: { fileRows: () => rows, mapUrl },
    clipText: (s) => s,
    FILE_TEXT_MAX: 24,
  };
  lift(slice('function renderFileCard() {', '\n}\n'), 'renderFileCard', env).renderFileCard();
  return els.fileStats.kids;
}

test('the GPS row links to a map, and only there', () => {
  const kids = fileCard([['Camera', 'Pixel 8'], ['GPS', gpsText(GPS)]], GPS);
  const [, camDd, , gpsDd] = kids;
  assert.equal(camDd.kids.length, 0);
  assert.equal(gpsDd.textContent, gpsText(GPS));
  // On its own line under the position, so it never splits at 375px.
  assert.equal(gpsDd.kids[0].tag, 'br');
  const a = gpsDd.kids[1];
  assert.equal(a.tag, 'a');
  assert.equal(a.href, mapUrl(GPS));
  assert.equal(a.target, '_blank');
  assert.equal(a.rel, 'noopener noreferrer');
  assert.equal(a.textContent, 'Open in map');
  // Said as leaving for a new tab, as the case notes' credit link is.
  assert.equal(a.kids[0].className, 'vh');
  assert.equal(a.kids[0].textContent, ' (opens in a new tab)');
});

test('a GPS block without a position gets no link', () => {
  const kids = fileCard([['GPS', 'present']], { lat: null, lon: null });
  assert.equal(kids[1].kids.length, 0);
});

test('the AI check\'s Details line leaves its notes to the card, out of Copy as text', () => {
  const code = `${slice('const fmtScore = ', ';\n')}\n${slice('function aiItem() {', '\n}\n')}`;
  const run = (ai) => lift(code, 'aiItem', {
    state: { img: 1 }, aiOk: true, ACC: {}, AI_LIMITS: 'Limits.',
    aiTestLine: () => 'Tested.', aiMissLine: () => 'Misses.',
    ai: { img: 1, status: 'done', score: 0.2, threshold: 0.5, ...ai },
  }).aiItem().text;
  // The card shows every note, and the report's summary the small-image one
  // (src/cards.js): here they would repeat it, and the device-only notes
  // (storage, the second model) would reach the report's details.
  const NOTE = "There wasn't room to keep the model on this device.";
  assert.ok(run({ flagged: false, note: NOTE }).endsWith('Limits.'));
  assert.ok(!run({ flagged: true, score: 0.9, note: NOTE }).includes(NOTE));
  assert.ok(run({ flagged: false, note: '' }).endsWith('Limits.'));
});
