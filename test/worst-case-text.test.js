// Worst-case text: the summary, cards and report fed extreme input (300
// character and emoji or right-to-left file names, 1 x 1 and 20000 x 20000
// photos, counts of 0, 1 and the mark limits, missing data). No sentence may
// leak undefined, NaN or null, plurals must agree, and long lists of names
// are cut ("… and N more").
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  plainCard, overall, shortText, uncheckedText, clearedText, splitName, clipText,
  openError, groupName, graphemes, ORDER,
} from '../src/plain.js';
import { baseName, notChecked, handNote, reportFindings, renderReport, LIMITS } from '../src/report.js';

const LEAK = /undefined|NaN|null|\[object|\s{2}|\s[.,]/;
const clean = (s, what) => assert.ok(!LEAK.test(s), `${what}: ${JSON.stringify(s)}`);
const cardText = (c) => [c.summary, c.print, ...c.body].filter((s) => s !== undefined && s !== '').join(' ');

const LONG = `${'a'.repeat(300)}.jpg`;
const EMOJI = `${'👨‍👩‍👧‍👦📷'.repeat(40)}.jpg`;
const RTL = `${'صورة_العائلة_في_الحديقة_'.repeat(10)}2024.jpg`;

const lineNeed = (k, extra = {}) => Array.from({ length: k }, (_, i) => ({
  check: 'lines', key: 'need', status: 'info', data: { group: groupName(i), more: 1, ...extra },
}));

test('every card reads cleanly with missing, zero, one and maximum inputs', () => {
  const ctxs = [{}, { count: 0 }, { count: 1 }, { count: 2 }, { count: LIMITS.shadows }, { count: undefined }, { count: NaN }];
  const data = [undefined, null, {}, { err: NaN }, { err: null }, { shrunk: undefined }, { shrunk: 0 }, { reversed: 1 }, { outliers: 1 }];
  const keys = ['ok', 'bad', 'need', 'flag', 'region', 'nohz', 'patch', 'level-clean', 'level-fairly', 'level-grainy',
    'hit', 'clean', 'error', 'wait', 'running', 'unsupported', 'hz-bad', 'strict-close', 'lens', ''];
  for (const check of ORDER) {
    for (const ctx of ctxs) {
      clean(cardText(plainCard(check, [], ctx)), `${check} empty`);
      for (const key of keys) {
        for (const d of data) clean(cardText(plainCard(check, [{ key, status: 'info', data: d }], ctx)), `${check} ${key} ${JSON.stringify(d)}`);
      }
    }
  }
  // The file card with items that carry no text at all.
  clean(cardText(plainCard('file', [{}, { text: null }])), 'file without text');
});

test('shadow counts: the right number and plural from 0 to the limit', () => {
  assert.equal(plainCard('shadows', [], { count: 0 }).summary, 'Mark 3 more to test.');
  assert.equal(plainCard('shadows', [], { count: 2 }).summary, 'Mark 1 more to test.');
  const ok = (n) => plainCard('shadows', [{ key: 'ok', status: 'ok' }], { count: n }).body[0];
  assert.match(ok(LIMITS.shadows), /^All 500 marked shadows can come/);
  assert.match(ok(undefined), /^All the marked shadows can come/);
});

test('grain: one area is singular, many are counted', () => {
  const patches = (k) => plainCard('grain', Array.from({ length: k }, () => ({ key: 'patch', status: 'lead' }))).summary;
  assert.equal(patches(1), 'One smooth area has much less grain than similar areas.');
  assert.equal(patches(2), '2 smooth areas have much less grain than similar areas.');
  assert.equal(patches(500), '500 smooth areas have much less grain than similar areas.');
});

test('short-of-marks sentences agree in number', () => {
  assert.equal(shortText([{ check: 'shadows', key: 'one', data: { more: 1 } }]), 'Shadows still need 1 more mark before they can be tested.');
  assert.equal(shortText([{ check: 'shadows', key: 'one', data: { more: 2 } }]), 'Shadows still need 2 more marks before they can be tested.');
  assert.equal(shortText(lineNeed(1)), 'Group A still needs 1 more line before it can be tested.');
  assert.equal(shortText(lineNeed(1, { more: 2 })), 'Group A still needs 2 more lines before it can be tested.');
  for (const more of [undefined, null, 0, NaN]) clean(shortText([{ check: 'reflections', key: 'need', data: { more } }]), `more ${more}`);
});

test('the summary names at most eight groups and counts the rest', () => {
  assert.equal(shortText(lineNeed(8)), 'Groups A, B, C, D, E, F, H and I still need more marks before they can be tested.');
  assert.equal(shortText(lineNeed(9)), 'Groups A, B, C, D, E, F, H, I and 1 more still need more marks before they can be tested.');
  const max = shortText(lineNeed(LIMITS.lineGroups));
  assert.equal(max, 'Groups A, B, C, D, E, F, H, I and 192 more still need more marks before they can be tested.');
  const o = overall([{ check: 'perspective', status: 'ok' }, ...lineNeed(LIMITS.lineGroups)]);
  assert.ok(o.sub.length < 300, o.sub);
  assert.ok(o.print.length < 300, o.print);
});

test('a list of groups and one other check does not read "A and B and the reflections"', () => {
  const refl = { check: 'reflections', key: 'need', data: { more: 2 } };
  assert.equal(shortText([...lineNeed(2), refl]), 'Groups A and B, and the reflections still need more marks before they can be tested.');
  assert.equal(shortText([...lineNeed(1), refl]), 'Group A and the reflections still need more marks before they can be tested.');
  assert.equal(shortText([...lineNeed(LIMITS.lineGroups), refl]),
    'Groups A, B, C, D, E, F, H, I and 192 more, and the reflections still need more marks before they can be tested.');
  for (const s of [shortText([...lineNeed(2), refl]), shortText([...lineNeed(30), refl, { check: 'shadows', key: 'one', data: { more: 1 } }])]) {
    assert.ok(!/ and [^,]+ and /.test(s), s);
  }
});

test('summaries stay whole with empty or extreme item lists', () => {
  const lists = [
    [],
    [{}],
    [{ status: 'bad' }],
    ORDER.map((check) => ({ check, status: 'bad' })),
    ORDER.map((check) => ({ check, status: 'lead' })),
    [{ check: 'ai', key: 'zzz' }],
    [{ check: 'lines', key: 'hz-need', status: 'info', data: {} }],
    Array.from({ length: LIMITS.shadows }, () => ({ check: 'shadows', status: 'bad' })),
  ];
  for (const items of lists) {
    for (const manual of [false, true]) {
      for (const failed of [false, true]) {
        const o = overall(items, { manual, failed });
        for (const s of [o.title, o.sub, o.print || '']) clean(s, JSON.stringify(items).slice(0, 80));
      }
    }
  }
  // One check failing hundreds of times is still one thing.
  assert.equal(overall(Array.from({ length: LIMITS.shadows }, () => ({ check: 'shadows', status: 'bad' }))).title, "One thing doesn't add up");
  assert.equal(overall(ORDER.map((check) => ({ check, status: 'bad' }))).title, "7 things don't add up");
  clean(uncheckedText(null), 'unchecked null');
});

test('Clear all marks counts singular and plural, up to the limits', () => {
  const m = (s, l, r) => ({ constraints: Array(s), groups: l ? [{ segments: Array(l) }] : [], reflections: Array(r) });
  assert.equal(clearedText(m(0, 0, 0)), 'Marks cleared');
  assert.equal(clearedText(m(1, 1, 1)), '1 shadow, 1 line, 1 reflection cleared');
  assert.equal(clearedText(m(LIMITS.shadows, LIMITS.lines, LIMITS.reflections)), '500 shadows, 300 lines, 40 reflections cleared');
});

test('file names: 300 characters, emoji and right-to-left text', () => {
  for (const name of [LONG, EMOJI, RTL]) {
    const [head, tail] = splitName(name);
    assert.equal(head + tail, name);
    assert.ok(tail.endsWith('.jpg') && graphemes(tail).length <= 14, tail);
    const short = clipText(name, 48);
    assert.ok(graphemes(short).length <= 48 && short.endsWith('…'), short);
    // No half emoji: every piece is whole graphemes of the name.
    assert.ok(name.startsWith(short.slice(0, -1)), short);
    const base = baseName(name);
    assert.ok(base && Array.from(base).length <= 60 && !/[/\\:*?"<>|]/.test(base), base);
  }
  assert.equal(baseName(`${'📷'.repeat(300)}.jpg`), 'image');
  assert.deepEqual(splitName(''), ['', '']);
});

test('opening 1 x 1 and 20000 x 20000 pictures, or no size at all', () => {
  assert.equal(openError('jpeg', 'a.jpg', { w: 20000, h: 20000 }), "This picture is too large for this browser to open. Try a smaller copy.");
  assert.equal(openError('jpeg', 'a.jpg', { w: 1, h: 1 }), "This picture is damaged, so the browser can't open it. Try the original file.");
  clean(openError(null), 'no sniff');
  clean(openError('jpeg', LONG, {}), 'no size');
});

test('report lines read cleanly with nothing marked or everything marked', () => {
  clean(notChecked([]), 'notChecked');
  clean(handNote([]), 'handNote');
  assert.equal(handNote([{ id: 'shadows', items: [1] }]),
    'Shadows were marked by hand by whoever made this report. A misplaced mark can make a genuine photo fail.');
  const f = reportFindings([{ id: 'zzz', status: 'weird', items: [{}, { text: null }, { print: 'x', progress: undefined }] }]);
  assert.deepEqual(f[0].detail, ['x']);
  clean(f[0].summary, 'summary');
});

// A canvas that measures each grapheme as 18 px, as in report-render-edges.
function fakeDom() {
  const canvases = [];
  globalThis.Path2D = class { arc() {} roundRect() {} };
  globalThis.document = {
    createElement: () => {
      const cv = { width: 0, height: 0, texts: [], getContext() { return ctx; } };
      const ctx = new Proxy({ canvas: cv }, {
        get(t, k) {
          if (k in t) return t[k];
          if (k === 'measureText') return (s) => ({ width: graphemes(String(s)).length * 18 });
          if (k === 'fillText') return (text, x) => cv.texts.push({ text: typeof text === 'string' ? text : String(text), x });
          return () => {};
        },
        set(t, k, v) { t[k] = v; return true; },
      });
      canvases.push(cv);
      return cv;
    },
    createElementNS: () => ({ setAttribute() {}, children: [] }),
  };
  return canvases;
}

test('the report footer keeps worst-case names to two lines inside the page, for 1 x 1 and 20000 x 20000', () => {
  for (const [name, w, h] of [[LONG, 1, 1], [EMOJI, 20000, 20000], [RTL, 20000, 1]]) {
    const canvases = fakeDom();
    renderReport({ width: Math.min(w, 2000), height: Math.min(h, 2000) }, {
      name, w, h, hash: 'f'.repeat(64), ids: [], date: '2026-12-11 12:00:00 UTC',
      summary: { status: 'info', title: 'Too little to check', print: 'x' }, cards: [],
    });
    const texts = canvases.at(-1).texts.map((t) => t.text);
    for (const t of texts) {
      clean(t, 'report text');
      assert.ok(graphemes(t).length * 18 <= 1080 - 84 - 84, `too wide: ${t}`);
    }
    assert.ok(texts.includes(`${w} × ${h} px`), `${w} × ${h}`);
    const nameLines = texts.filter((t) => t.includes('…') || name.includes(t.replace('…', '')));
    assert.ok(nameLines.length >= 1 && nameLines.length <= 2, nameLines.join(' | '));
    assert.ok(texts.some((t) => t.endsWith('.jpg')), 'the end of the name shows');
  }
});

test('style.css lets long unbroken text wrap in the summary, cards and file info', () => {
  const css = readFileSync(new URL('../style.css', import.meta.url), 'utf8');
  for (const sel of ['.sum-title', '.card-text', '.tech li', '.ftk', '.ftv']) {
    const rule = css.match(new RegExp(`${sel.replace('.', '\\.')}\\s*\\{[^}]*\\}`));
    assert.ok(rule && /overflow-wrap:\s*anywhere/.test(rule[0]), sel);
  }
  // The file name in the bar is cut in the middle instead of wrapping.
  assert.match(css, /\.fname\s*\{[^}]*white-space:\s*nowrap[^}]*overflow:\s*hidden/);
  assert.match(css, /\.fn-head\s*\{[^}]*text-overflow:\s*ellipsis/);
});
