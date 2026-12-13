// A clean answer is not a pass. "Nothing stood out" and a card's "Looks
// consistent" are drawn in neutral grey and ink with a level dash, never in
// green with a tick, and the clean summary says its limit right under the
// answer. The AI check card ends with two plain links to the watermark
// checkers, which load nothing until followed. Pieces of app.js are lifted
// from its source and run against a small stand-in DOM.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { overall } from '../src/plain.js';

const root = new URL('../', import.meta.url);
const read = (f) => readFileSync(new URL(f, root), 'utf8');
const src = read('src/app.js');
const css = read('style.css');
const html = read('index.html');

function slice(from, to) {
  const a = src.indexOf(from);
  assert.ok(a >= 0, `src/app.js contains ${from}`);
  const b = src.indexOf(to, a + from.length);
  assert.ok(b > a, `src/app.js contains ${to} after ${from}`);
  return src.slice(a, b + to.length);
}
// Names the code uses but the stand-in leaves out become no-op functions.
function lift(code, names, env) {
  const scope = new Proxy(env, {
    has: (t, k) => typeof k === 'string' && (k in t || !(k in globalThis)),
    get: (t, k) => (k in t ? t[k] : k === Symbol.unscopables ? undefined : () => {}),
    set: (t, k, v) => { t[k] = v; return true; },
  });
  return new Function('scope', `with (scope) { return (function () { ${code}\n return { ${names} }; })(); }`)(scope);
}

class El {
  constructor(tag = 'div') {
    this.tag = tag; this.children = []; this.dataset = {}; this.className = ''; this.textContent = '';
    this.attrs = {}; this.hidden = false; this.style = {};
    this.classList = { contains: (c) => String(this.className).split(' ').includes(c), add() {}, remove() {}, toggle() {} };
  }
  setAttribute(k, v) { this.attrs[k] = v; }
  getAttribute(k) { return this.attrs[k] ?? null; }
  removeAttribute(k) { delete this.attrs[k]; }
  addEventListener() {}
  append(...c) { this.children.push(...c.filter((x) => x && typeof x === 'object')); }
  replaceChildren(...c) { this.children = []; this.append(...c); }
  contains() { return false; }
  querySelector(sel) {
    const cls = sel.replace(/^\./, '');
    for (const ch of this.children) {
      if (String(ch.className || '').split(' ').includes(cls)) return ch;
      const d = ch.querySelector?.(sel);
      if (d) return d;
    }
    return null;
  }
  all(cls, out = []) {
    for (const ch of this.children) {
      if (String(ch.className || '').split(' ').includes(cls)) out.push(ch);
      ch.all?.(cls, out);
    }
    return out;
  }
}

function kit() {
  const els = { summary: new El('section'), cards: new El('ul'), 'h-cards': new El('h3') };
  const heard = [];
  const env = {
    $: (id) => els[id] || new El(),
    document: { body: new El('body'), activeElement: null, createElement: (t) => new El(t) },
    reducedMotion: { matches: true },
    state: { img: {}, auto: { running: false }, constraints: [], groups: [], reflections: [] },
    ui: {}, ai: { status: 'idle', running: false, cached: false },
    summaryHold: null,
    STEPS: [],
    STATUS_WORD: { ok: 'Looks consistent', lead: 'Worth a closer look', bad: "Doesn't add up", info: 'Note' },
    // The glyph's name stands in for its drawing.
    glyph: (name, cls = '') => ({ tag: 'svg', name, className: `gl${cls ? ` ${cls}` : ''}` }),
    summaryOf: (items) => overall(items),
    summaryStep: () => null,
    sayResult: (t) => heard.push(t),
  };
  const code = [
    'const checking = () => !!state.auto?.running || !!summaryHold?.analysis;',
    slice('function statusTile(status, name', '\n}\n'),
    slice('function renderSummary(items)', '\n}\n'),
    slice('function renderCards(cards) {', '\n}\n'),
  ].join('\n');
  const api = lift(code, 'renderSummary, renderCards', env);
  return { api, els, heard };
}

const PERSP_OK = { check: 'perspective', key: 'ok', status: 'ok', text: 'x' };
const AI_OFF = { check: 'ai', key: 'off', status: 'info', text: 'x' };
const AI_CLEAN = { check: 'ai', key: 'clean', status: 'info', text: 'x' };
const PERSP_LEAD = { check: 'perspective', key: 'odd', status: 'lead', text: 'x' };
const SHADOWS_BAD = { check: 'shadows', key: 'bad', status: 'bad', text: 'x' };
const LIMIT = "That doesn't make it real: careful edits and many AI images pass these checks.";
const LIMIT_AI = "That doesn't make it real: careful edits and many AI images pass these checks, the AI check included.";

// ---------- the summary ----------

test('a clean summary is neutral: a dash, not a tick, and no green class', () => {
  const k = kit();
  k.api.renderSummary([PERSP_OK, AI_OFF]);
  const sum = k.els.summary;
  assert.equal(sum.querySelector('.sum-title').textContent, 'Nothing stood out');
  const tile = sum.querySelector('.sum-glyph');
  assert.equal(tile.children[0].name, 'minus', 'a level dash');
  assert.doesNotMatch(String(sum.className), /green|pass|verified/);
  assert.doesNotMatch(String(tile.className), /green|pass|verified/);
});

test('the limit line sits right under a clean answer, in place of the old sentence', () => {
  const k = kit();
  k.api.renderSummary([PERSP_OK, AI_OFF]);
  const kids = k.els.summary.children;
  const at = kids.findIndex((x) => x.className === 'sum-title');
  assert.equal(kids[at + 1].className, 'sum-limit', 'directly under the title');
  assert.equal(kids[at + 1].textContent, LIMIT);
  const sub = k.els.summary.querySelector('.sum-sub');
  assert.equal(sub.textContent, 'Shadows and reflections were not checked, and the AI check has not run.');
  // Said once, not twice: the summary's own "doesn't prove" sentence is merged away.
  assert.equal(k.heard.at(-1), `Nothing stood out. ${LIMIT} Shadows and reflections were not checked, and the AI check has not run.`);
  assert.doesNotMatch(k.heard.at(-1), /doesn't prove/);
});

test('the sentence the limit line replaces is the one plain.js writes', () => {
  // If plain.js rewords it, the merge in renderSummary must follow.
  assert.match(overall([PERSP_OK, AI_OFF]).sub, /^That doesn't prove the photo is genuine\. /);
  assert.ok(src.includes(`.replace("That doesn't prove the photo is genuine.", '')`));
});

test('after a clean AI check the limit line counts it in', () => {
  const k = kit();
  k.api.renderSummary([PERSP_OK, AI_CLEAN]);
  assert.equal(k.els.summary.querySelector('.sum-limit').textContent, LIMIT_AI);
});

test('a clean answer with nothing else to say drops the empty line', () => {
  const k = kit();
  const all = ['shadows', 'reflections'].map((check) => ({ check, key: 'ok', status: 'ok', text: 'x' }));
  k.api.renderSummary([PERSP_OK, ...all, AI_CLEAN]);
  assert.equal(k.els.summary.querySelector('.sum-limit').textContent, LIMIT_AI);
  assert.equal(k.els.summary.querySelector('.sum-sub'), null);
  assert.equal(k.heard.at(-1), `Nothing stood out. ${LIMIT_AI}`);
});

test('no limit line when the answer is not clean', () => {
  for (const items of [[PERSP_LEAD, AI_OFF], [SHADOWS_BAD, AI_OFF], [{ check: 'perspective', key: 'none', status: 'info' }, AI_OFF]]) {
    const k = kit();
    k.api.renderSummary(items);
    assert.equal(k.els.summary.querySelector('.sum-limit'), null, JSON.stringify(items));
    assert.ok(!k.heard.at(-1).includes("doesn't make it real"));
  }
  // Leads and failures keep their own glyphs.
  const k = kit();
  k.api.renderSummary([SHADOWS_BAD]);
  assert.equal(k.els.summary.querySelector('.sum-glyph').children[0].name, 'bad');
});

// ---------- the cards ----------

test('a "Looks consistent" badge is a dash; leads and failures keep theirs', () => {
  const k = kit();
  const card = (id, status) => ({ id, title: id, summary: 'x', status, glyph: id, items: [] });
  k.api.renderCards([card('perspective', 'ok'), card('grain', 'lead'), card('shadows', 'bad')]);
  const badges = k.els.cards.all('badge');
  assert.deepEqual(badges.map((b) => [b.className, b.children[0].name]), [['badge ok', 'minus'], ['badge lead', 'lead'], ['badge bad', 'bad']]);
  assert.equal(badges[0].attrs['aria-label'], 'Looks consistent');
});

// ---------- the colours ----------

const rule = (sel) => {
  const esc = sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = css.match(new RegExp(`(?:^|\\n)${esc} \\{([^}]*)\\}`));
  assert.ok(m, `style.css has ${sel}`);
  return m[1];
};

test('clean results use the neutral tokens, never green', () => {
  for (const sel of ['.sum-glyph.ok', '.badge.ok', '.tile.ok', '.d-status.ok', '.tech li.ok::before', '.case-verdict.ok::before', '.checklist li.done .step-mark']) {
    assert.doesNotMatch(rule(sel), /green/, sel);
  }
  assert.match(rule('.sum-glyph.ok'), /color: var\(--text-2\); background: var\(--gray-fill\)/);
  assert.match(rule('.badge.ok'), /color: var\(--text-2\)/);
  assert.match(rule('.sum-limit'), /color: var\(--text\)/);
  // Red and amber stay as they were.
  assert.match(rule('.sum-glyph.bad'), /var\(--red\)/);
  assert.match(rule('.sum-glyph.lead'), /var\(--orange\)/);
  assert.match(rule('.badge.bad'), /var\(--red\)/);
  assert.match(rule('.badge.lead'), /var\(--orange\)/);
  // The dark-mode black glyph is for the filled red and amber marks only.
  for (const m of css.matchAll(/\{ ([^{}]*) \{ color: #000; \}/g)) assert.doesNotMatch(m[1], /\.(sum-glyph|badge)\.ok/);
});

// ---------- the watermark links ----------

test('the AI card links to both watermark checkers, in a new tab, without an opener', () => {
  const card = html.slice(html.indexOf('id="aiCard"'), html.indexOf('</section>', html.indexOf('id="aiCard"')));
  assert.match(card, /<h3 class="ai-mark-title">Check the watermark<\/h3>/);
  const links = [...card.matchAll(/<a\b[^>]*>/g)].map((m) => m[0]);
  assert.equal(links.length, 2);
  const hrefs = links.map((a) => a.match(/href="([^"]+)"/)[1]);
  assert.deepEqual(hrefs, ['https://synthid.com/', 'https://openai.com/verify']);
  for (const a of links) {
    assert.match(a, /target="_blank"/);
    assert.match(a, /rel="noopener noreferrer"/);
  }
  assert.match(card, /SynthID watermark/);
  assert.match(card, /upload the file to them, unlike this app/);
  assert.match(card, /finding no watermark proves nothing/);
});

test('nothing is fetched from the watermark sites: they are plain links only', () => {
  const files = ['sw.js', ...readdirSync(new URL('src/', root)).filter((f) => f.endsWith('.js')).map((f) => `src/${f}`)];
  for (const f of files) {
    const code = read(f);
    assert.doesNotMatch(code, /synthid\.com|openai\.com/i, f);
  }
  // In the pages they only appear in an <a href>, never as something loaded.
  for (const page of ['index.html', 'how-it-works.html']) {
    for (const m of read(page).matchAll(/<[a-z]+\b[^>]*(synthid\.com|openai\.com)[^>]*>/gi)) {
      assert.match(m[0], /^<a\b/, `${page}: ${m[0]}`);
    }
  }
  assert.match(read('README.md'), /Nothing loads from other sites unless you follow a link/);
});
