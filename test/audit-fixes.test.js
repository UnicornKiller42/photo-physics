// Product-audit fixes of 13 Dec 2026: a trusted AI credential heads the
// summary, a single lead names its check, the AI check's weak spots and its
// small-image note, the HEIC message, the hint's timing and the AI card's
// wording.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe } from '../src/c2pa.js';
import { overall, AI_LIMITS, AI_SMALL, OPEN_ERRORS, openError } from '../src/plain.js';
import { plainCard } from '../src/cards.js';
import { sizeNote } from '../src/detector.js';
import { reportFindings } from '../src/report.js';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

function slice(from, to) {
  const a = src.indexOf(from);
  assert.ok(a >= 0, `src/app.js contains ${from}`);
  const b = src.indexOf(to, a);
  assert.ok(b > a, `src/app.js contains ${to} after ${from}`);
  return src.slice(a, b + to.length);
}

// ---------- a trusted AI credential heads the summary ----------

const trustedAi = (extra = {}) => describe({ state: 'trusted', signer: 'OpenAI', ai: true, partAi: false, codes: [], ...extra });
const fileItem = (d) => ({ check: 'file', ...d.finding });

test('a trusted credential that says AI-generated gives the summary its own headline', () => {
  const d = trustedAi();
  assert.equal(d.finding.status, 'lead');
  assert.equal(d.finding.headline.title, 'The file says it was made by AI');
  assert.match(d.finding.headline.sub, /signed by OpenAI, and the signature checked out on this device/);
  const o = overall([fileItem(d)]);
  assert.equal(o.status, 'lead', 'still a lead, not "doesn\'t add up"');
  assert.equal(o.title, 'The file says it was made by AI');
  assert.equal(o.sub, `${d.finding.headline.sub} Open File below to see what it is based on.`);
  assert.equal(o.print, `${d.finding.headline.sub} The File finding below says what it is based on.`);
  assert.equal(trustedAi({ partAi: true }).finding.headline.title, 'The file says AI made part of it');
});

test('other leads are counted after the headline', () => {
  const o = overall([fileItem(trustedAi()), { check: 'grain', status: 'lead' }]);
  assert.equal(o.title, 'The file says it was made by AI');
  assert.match(o.sub, /One more thing is worth a closer look below\.$/);
  const o3 = overall([fileItem(trustedAi()), { check: 'grain', status: 'lead' }, { check: 'ai', key: 'hit', status: 'lead' }]);
  assert.match(o3.sub, /2 more things are worth a closer look below\.$/);
});

test('no headline for other credential results, and a bad finding still comes first', () => {
  const camera = describe({ state: 'trusted', signer: 'Google LLC', ai: false, capture: true, codes: [] });
  assert.equal(camera.finding.headline, undefined);
  const changed = describe({ state: 'changed', signer: 'OpenAI', ai: true, codes: [] });
  assert.equal(changed.finding.headline, undefined);
  const o = overall([fileItem(trustedAi()), { check: 'shadows', status: 'bad' }]);
  assert.equal(o.status, 'bad');
});

// ---------- a single lead names its check ----------

test('a lead from one check says which check raised it', () => {
  const grain = overall([{ check: 'grain', status: 'lead' }, { check: 'grain', status: 'lead' }]);
  assert.equal(grain.title, 'One thing worth a closer look');
  assert.equal(grain.sub, 'This is a lead, not proof. Open Grain below to see where.');
  assert.equal(grain.print, 'This is a lead, not proof. The Grain finding below says where.');
  const ai = overall([{ check: 'ai', key: 'hit', status: 'lead' }]);
  assert.equal(ai.sub, 'This is a lead, not proof. Open AI check below to see what it is based on.');
  // Two checks: no names, as with "don't add up".
  const two = overall([{ check: 'grain', status: 'lead' }, { check: 'file', status: 'lead' }]);
  assert.match(two.sub, /^These are leads, not proof\. Each finding below says /);
});

// ---------- the AI check's wording ----------

test('the AI check names Firefly and Gemini as its weak spots and points to the watermark check', () => {
  assert.doesNotMatch(AI_LIMITS, /Midjourney/);
  assert.match(AI_LIMITS, /Firefly/);
  assert.match(AI_LIMITS, /Gemini/);
  assert.match(AI_LIMITS, /Check the watermark/);
  // The watermark part of the AI card is named as the app names it.
  assert.match(html, /<h3 class="ai-mark-title">Check the watermark<\/h3>/);
});

test('a hit says its most common false alarm, without repeating the test numbers or "not proof"', () => {
  const hit = plainCard('ai', [{ check: 'ai', key: 'hit', status: 'lead' }], {});
  const body = hit.body.join(' ');
  assert.match(body, /studio portraits and headshots are its most common false alarm/);
  assert.doesNotMatch(body, /\d+ of \d+/, 'the numbers are in the result under it');
  assert.doesNotMatch(body, /not proof/);
  const clean = plainCard('ai', [{ check: 'ai', key: 'clean', status: 'info' }], {});
  assert.doesNotMatch(clean.body.join(' '), /\d+ of \d+/);
});

test('the lead caveat says "where to look" only on cards with an area, and none on the AI card', () => {
  const body = slice('function renderDetail() {', '\n}\n');
  assert.match(body, /c\.id === 'perspective' \|\| c\.id === 'grain' \? 'A lead shows where to look\.'/);
  assert.match(body, /'A lead is something to look into\.'/);
  assert.match(body, /c\.status === 'lead' && c\.id !== 'ai'/);
});

// ---------- a small image ----------

test('an image under 512 pixels on its short side gets a note', () => {
  assert.equal(sizeNote(511, 4000), AI_SMALL);
  assert.equal(sizeNote(4000, 300), AI_SMALL);
  assert.equal(sizeNote(512, 512), '');
  assert.match(AI_SMALL, /smaller than any the model was tested on/);
  const det = readFileSync(new URL('../src/detector.js', import.meta.url), 'utf8');
  assert.match(det, /const small = sizeNote\(px\.ow, px\.oh\);/, 'the photo as it is, not after the 16 MP cap');
  assert.match(det, /const note = \[s\.note, r\.note, small\]/);
  assert.match(det, /note: \[s\.note, small\]\.filter\(Boolean\)/, 'the first model\'s result alone carries it too');
});

test('the small-image note reaches the card and the report, other notes only the card', () => {
  const quota = 'There wasn\'t room to keep the model on this device.';
  for (const key of ['hit', 'clean']) {
    const c = plainCard('ai', [{ check: 'ai', key, status: key === 'hit' ? 'lead' : 'info' }], { aiNote: `${quota} ${AI_SMALL}` });
    assert.ok(c.body.includes(`${quota} ${AI_SMALL}`));
    const [row] = reportFindings([{ id: 'ai', ...c, items: [] }]);
    assert.ok(row.summary.endsWith(AI_SMALL), row.summary);
    assert.ok(!row.summary.includes(quota));
  }
  const plain = plainCard('ai', [{ check: 'ai', key: 'hit', status: 'lead' }], { aiNote: quota });
  assert.equal(plain.print, undefined);
});

// ---------- HEIC ----------

test('the HEIC message does not send Android users to Safari', () => {
  assert.equal(openError('heic'), OPEN_ERRORS.heic);
  assert.equal(OPEN_ERRORS.heic, "This browser can't open HEIC photos. Save it as JPEG first; Safari on iPhone and Mac opens it.");
});

test('the file pickers ask for HEIC and HEIF by name', () => {
  const accept = 'accept="image/*,image/heic,image/heif,.heic,.heif"';
  assert.ok(html.includes(`<input id="file" class="vh" type="file" ${accept}`));
  assert.ok(html.includes(`<input id="cmpFile" class="vh" type="file" ${accept}`));
});

// ---------- the hint's timing ----------

function hintKit({ img, mark = false }) {
  const c = { now: 0, timers: [] };
  const env = {
    $: () => hint,
    ui: { mark },
    state: { img },
    hintQuiet: true,
    coarse: { matches: false },
    hintTimer: 0,
    hintWaits: false,
    setTimeout: (f, ms) => { const t = { at: c.now + ms, f }; c.timers.push(t); return t; },
    clearTimeout: (t) => { c.timers = c.timers.filter((x) => x !== t); },
    refitForHint() {},
    announce() {},
    defaultHint: () => 'Open a photo to begin.',
  };
  const hint = { hidden: true, textContent: '' };
  const advance = (ms) => {
    c.now += ms;
    for (const t of c.timers.filter((x) => x.at <= c.now)) { c.timers = c.timers.filter((x) => x !== t); t.f(); }
  };
  const code = [slice('const touchWords = ', ';\n'), slice("function setHint(text, said = '') {", '\n}\n')].join('\n');
  const scope = new Proxy(env, { has: (t, k) => typeof k === 'string' && k in t, get: (t, k) => t[k], set: (t, k, v) => { t[k] = v; return true; } });
  const api = new Function('scope', `with (scope) { ${code}\n return { setHint }; }`)(scope);
  return { hint, env, advance, setHint: api.setHint };
}

test('on the empty screen a message stays until the next action', () => {
  const k = hintKit({ img: null });
  k.setHint("This browser can't open HEIC photos.");
  k.advance(60_000);
  assert.equal(k.hint.hidden, false, 'still there a minute later');
  assert.equal(k.env.hintWaits, true);
  // The next tap, click or key (see the listener over setHint) hides it.
  assert.match(src, /document\.addEventListener\(type, \(\) => \{ if \(hintWaits\) setHint\(null\); \}, true\)/);
  k.setHint(null);
  assert.equal(k.hint.hidden, true);
  assert.equal(k.env.hintWaits, false);
});

test('with a photo open, a message stays at least 3.6 s, longer for longer text', () => {
  const k = hintKit({ img: {} });
  k.setHint('Report saved.');
  k.advance(3599);
  assert.equal(k.hint.hidden, false);
  k.advance(1);
  assert.equal(k.hint.hidden, true);
  const long = 'x'.repeat(100);
  k.setHint(long);
  k.advance(6499);
  assert.equal(k.hint.hidden, false, '100 characters stay about 6.5 s');
  k.advance(1);
  assert.equal(k.hint.hidden, true);
  assert.equal(k.env.hintWaits, false);
});

test('the small-image note judges the photo as it is, not as drawn under the 16 MP cap', async () => {
  const { pixels } = await import('../src/detector.js');
  class OffscreenCanvas {
    constructor(w, h) { this.width = w; this.height = h; }
    getContext() { return { fillRect() {}, drawImage() {}, getImageData: () => ({ data: new Uint8ClampedArray(4) }) }; }
  }
  // A long strip: drawn at most 16 MP, its short side falls under 512 pixels,
  // but the photo itself is 1000 pixels high.
  const strip = { width: 100000, height: 1000, close() {} };
  const px = await pixels(new Blob([]), { createImageBitmap: async () => strip, OffscreenCanvas });
  assert.ok(Math.min(px.w, px.h) < 512, `drawn at ${px.w}×${px.h}`);
  assert.deepEqual([px.ow, px.oh], [100000, 1000]);
  assert.equal(sizeNote(px.ow, px.oh), '');
  const tiny = { width: 400, height: 300, close() {} };
  const t = await pixels(new Blob([]), { createImageBitmap: async () => tiny, OffscreenCanvas });
  assert.equal(sizeNote(t.ow, t.oh), AI_SMALL);
});
