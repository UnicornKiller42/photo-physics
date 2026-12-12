// Words a phone review at 375 px found wrong: a hyphen that broke a line,
// a cryptic row label, a pointer at cards that may not be in view, and a
// gallery word that disagreed with the summary it opens to.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { overall } from '../src/plain.js';
import { plainCard } from '../src/cards.js';
import { EXAMPLES } from '../src/examples.js';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
function slice(from, to) {
  const a = src.indexOf(from);
  assert.ok(a >= 0, `missing ${from}`);
  const b = src.indexOf(to, a + from.length);
  assert.ok(b >= 0, `missing end of ${from}`);
  return src.slice(a, b + to.length);
}

test('the AI card keeps "one-time" on one line', () => {
  const s = plainCard('ai', [{ check: 'ai', key: 'off', status: 'info' }], {}).summary;
  assert.match(s, /one‑time/);
  assert.doesNotMatch(s, /one-time/);
});

test('the lead summary says where the findings are, at any sheet height', () => {
  for (const n of [1, 2]) {
    const items = ['perspective', 'grain'].slice(0, n).map((check) => ({ check, key: 'lead', status: 'lead', text: 'x' }));
    const o = overall(items);
    assert.doesNotMatch(o.sub, /Open one/);
    assert.match(o.sub, /below/);
  }
});

test('an attached shadow row reads "Attached", as the kind switch does, not "att"', () => {
  const body = slice('function renderShadowList() {', '\n}\n');
  assert.doesNotMatch(body, /att`/);
  assert.match(body, /id\.textContent = `S\$\{i \+ 1\}`;/);
  assert.match(body, /'Attached'/);
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, />Attached</);
});

test('a marked example and its opened summary give the same answer', () => {
  const code = slice('const AUTO_VERDICT = ', '\n') + slice('const VERDICT_WORD = ', '\n') + slice('const caseVerdict = ', '\n');
  const word = new Function(`${code} return (c) => VERDICT_WORD[caseVerdict(c)];`)();
  const summary = { ok: overall([{ check: 'shadows', key: 'ok', status: 'ok', text: 'x' }]).title };
  for (const c of EXAMPLES.filter((x) => x.verdict === 'ok')) assert.equal(word(c), summary.ok, c.id);
  assert.equal(summary.ok, 'Nothing stood out');
  assert.doesNotMatch(src, /'Consistent'/);
});
