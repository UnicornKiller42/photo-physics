// Report text: download names keep letters from any script, the AI row
// speaks to the report's reader, and punctuation hugs the ID chips.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { baseName, reportFindings, renderReport, wrapRich } from '../src/report.js';
import { CHECKS } from '../src/plain.js';
import { plainCard } from '../src/cards.js';

test('file names keep letters and digits from any script', () => {
  assert.equal(baseName('café-menü.png'), 'café-menü');
  assert.equal(baseName('Фото на море.jpg'), 'Фото-на-море');
  assert.equal(baseName('写真.HEIC'), '写真');
  assert.equal(baseName('صورة ٢٠٢٤.jpeg'), 'صورة-٢٠٢٤');
  // A decomposed é (e + combining accent) keeps its accent.
  assert.equal(baseName('café.jpg'), 'café');
});

test('file names lose characters that are unsafe in a file name', () => {
  assert.equal(baseName('a/b\\c:d*e?f"g<h>i|j.png'), 'a-b-c-d-e-f-g-h-i-j');
  assert.equal(baseName('tab\there\u0000nul\u007fdel‮rtl.jpg'), 'tab-here-nul-del-rtl');
  assert.equal(baseName('--  spaced -- out  --.jpg'), 'spaced-out');
  assert.equal(baseName('Holiday photo (1).JPEG'), 'Holiday-photo-1');
  assert.equal(baseName('../../etc/passwd'), 'etc-passwd'); // no leading dot: not a hidden file
});

test('nothing left gives the fallback name', () => {
  assert.equal(baseName(''), 'image');
  assert.equal(baseName(null), 'image');
  assert.equal(baseName('???.png'), 'image');
  assert.equal(baseName('🙂🙂.jpg'), 'image');
});

test('long names are cut at 60 characters, whole letters, no dash at the end', () => {
  const long = baseName(`${'写'.repeat(100)}.jpg`);
  assert.equal([...long].length, 60);
  const astral = baseName(`${'𠀀'.repeat(80)}.jpg`);
  assert.equal([...astral].length, 60);
  assert.doesNotMatch(astral, /[\ud800-\udbff]$/);
  assert.equal(baseName(`${'a'.repeat(59)} b.jpg`), 'a'.repeat(59));
});

const aiCard = (key) => {
  const items = [{ check: 'ai', key, status: 'info', text: 'AI generation: not checked.' }];
  return { id: 'ai', ...CHECKS.ai, ...plainCard('ai', items, {}), items };
};

test('the report says the AI check was not run, without the app\'s download offer', () => {
  for (const key of ['off', 'wait']) {
    const row = reportFindings([aiCard(key)])[0];
    assert.equal(row.summary, key === 'wait' ? 'Still running.' : 'Not run.');
    assert.doesNotMatch(row.summary, /100 MB|download/i);
  }
  // The app keeps its own wording.
  assert.match(plainCard('ai', [{ check: 'ai', key: 'off', status: 'info' }], {}).summary, /100 MB/);
});

test('the report says the AI check could not run, or was still running, without the app\'s buttons', () => {
  assert.equal(reportFindings([aiCard('error')])[0].summary, 'Could not run.');
  assert.doesNotMatch(reportFindings([aiCard('error')])[0].summary, /Try again/);
  assert.equal(reportFindings([aiCard('running')])[0].summary, 'Still running.');
  // The app keeps its own wording.
  assert.equal(plainCard('ai', [{ check: 'ai', key: 'error', status: 'info' }], {}).summary, "Couldn't run. Try again.");
});

test('checks without a print line keep their summary in the report', () => {
  const items = [{ check: 'ai', key: 'clean', status: 'ok', text: 'AI generation: clean.' }];
  const card = { id: 'ai', ...CHECKS.ai, ...plainCard('ai', items, {}), items };
  assert.equal(reportFindings([card])[0].summary, card.summary);
});

// ---------- chips ----------

// A canvas stand-in, 10 px a character, that records pills and text.
function recorder() {
  const calls = [];
  const ctx = new Proxy({}, {
    get(t, k) {
      if (k in t) return t[k];
      if (k === 'measureText') return (s) => ({ width: [...String(s)].length * 10 });
      if (k === 'roundRect') return (x, y, w, h) => calls.push({ kind: 'pill', x, w });
      if (k === 'fillText') return (s, x) => calls.push({ kind: 'text', s: String(s), x });
      return () => {};
    },
    set(t, k, v) { t[k] = v; return true; },
  });
  globalThis.Path2D = class { arc() {} roundRect() {} };
  globalThis.document = {
    createElement: () => ({ width: 0, height: 0, getContext() { ctx.canvas = this; return ctx; } }),
    createElementNS: () => ({ setAttribute() {}, children: [] }),
  };
  return calls;
}

test('commas sit right after an ID chip, and words keep their space', () => {
  const calls = recorder();
  const text = 'Shadows S3, S4 and (S5) disagree.';
  const items = [{ check: 'shadows', key: 'bad', status: 'bad', text }];
  const cards = [{ id: 'shadows', ...CHECKS.shadows, ...plainCard('shadows', items, { count: 3 }), items }];
  renderReport({ width: 1000, height: 750 }, {
    name: 'x.jpg', w: 4000, h: 3000, hash: null, date: '', ids: ['S3', 'S4', 'S5'],
    summary: { status: 'bad', title: 'Problem', sub: '' }, cards,
  });
  const at = (s) => calls.findIndex((c) => c.kind === 'text' && c.s === s);
  const pillBefore = (i) => calls.slice(0, i).reverse().find((c) => c.kind === 'pill');
  const pillAfter = (i) => calls.slice(i + 1).find((c) => c.kind === 'pill');

  const s3 = at('S3');
  const comma = calls.findIndex((c, i) => i > s3 && c.kind === 'text' && c.s.startsWith(','));
  const p3 = pillBefore(s3);
  assert.equal(calls[comma].x, p3.x + p3.w, 'comma starts where the S3 pill ends');

  const open = calls.findIndex((c) => c.kind === 'text' && c.s.endsWith('('));
  const p5 = pillAfter(open);
  assert.equal(p5.x, calls[open].x + 10 * [...calls[open].s].length, 'the S5 pill starts right after "("');
  const s5 = at('S5');
  const close = calls.findIndex((c, i) => i > s5 && c.kind === 'text' && c.s.startsWith(')'));
  assert.equal(calls[close].x, pillBefore(s5).x + pillBefore(s5).w, '")" starts where the S5 pill ends');

  // Before a word, the pill keeps a margin on its right.
  const s4 = at('S4');
  const p4 = pillBefore(s4);
  const space = calls.findIndex((c, i) => i > s4 && c.kind === 'text');
  assert.ok(calls[space].x > p4.x + p4.w);
  // The chip text is centred in its pill.
  assert.equal(calls[s4].x - p4.x, p4.x + p4.w - (calls[s4].x + 20));
});

test('a chip before punctuation takes less room than one before a space', () => {
  const g = { font: '', measureText: (t) => ({ width: [...t].length * 8 }) };
  const f = { size: 34, chip: 30 };
  const [tight] = wrapRich(g, 'S3,', 1000, ['S3'], f);
  const [loose] = wrapRich(g, 'S3 x', 1000, ['S3'], f);
  assert.ok(tight[0].tightR && !loose[0].tightR);
  assert.equal(tight.map((t) => t.text).join(''), 'S3,');
});
