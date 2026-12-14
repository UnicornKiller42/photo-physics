// On a phone the lowest detent (the peek) shows the answer. A next step under
// it ("Next step: …" and its button) is not part of the peek: the peek is
// measured to the text above the step, so it is as tall as the answer alone
// and never hits its cap of 46% of the screen, where the button would be cut
// off (an iPhone SE is 667 px tall). The step shows once the sheet is raised.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
function slice(from, to) {
  const a = src.indexOf(from);
  assert.ok(a >= 0, `src/app.js contains ${from}`);
  const b = src.indexOf(to, a + from.length);
  assert.ok(b > a, `src/app.js contains ${to} after ${from}`);
  return src.slice(a, b + to.length);
}

// A stand-in element: a box from top to bottom, with children.
function node(id, top, bottom, { cls = [], kids = [], pad = 0 } = {}) {
  const n = {
    id, cls, kids, pad, parentElement: null, hidden: false,
    getBoundingClientRect: () => ({ top, bottom }),
    get previousElementSibling() {
      const sibs = n.parentElement?.kids || [];
      return sibs[sibs.indexOf(n) - 1] || null;
    },
    closest(sel) {
      for (let e = n; e; e = e.parentElement) if (e.cls.includes(sel.slice(1))) return e;
      return null;
    },
    querySelector(sel) {
      for (const k of n.kids) {
        if (k.cls.includes(sel.slice(1))) return k;
        const d = k.querySelector(sel);
        if (d) return d;
      }
      return null;
    },
  };
  for (const k of kids) k.parentElement = n;
  return n;
}

// The answer at the top of the home page: tile and title, one subline, then
// (with a step) the step and its button. 12 px of padding below, as on a phone.
function page(withStep) {
  const kids = [node('tile', 100, 140), node('title', 140, 170), node('sub', 170, 230, { cls: ['sum-sub'] })];
  if (withStep) kids.push(node('step', 238, 298, { cls: ['sum-sub', 'sum-step'] }), node('acts', 306, 350, { cls: ['d-actions'] }));
  const last = kids.at(-1).getBoundingClientRect().bottom;
  const summary = node('summary', 100, last + 12, { cls: ['summary'], kids, pad: 12 });
  const home = node('vHome', 0, 2000, { kids: [summary] });
  const panel = node('panel', 0, 667);
  return { summary, home, panel, ids: { summary, vHome: home, panel, dSummary: node('dSummary', 0, 50), tools: node('tools', 0, 50) } };
}

function kit(p, view = 'home', state = { mode: 'lines' }) {
  const code = `${slice('const peekEnd = () => {', '\n};\n')}
const opts = {
${slice('  peek: () => {', '\n  },\n')}};
return { peekEnd, peek: opts.peek };`;
  const env = {
    $: (id) => p.ids[id],
    ui: { view },
    state,
    VIEWS: { home: 'vHome', detail: 'vDetail', mark: 'vMark' },
    window: { innerHeight: 667 },
    safeBottom: () => 0,
    getComputedStyle: (el) => ({ paddingBottom: `${el.pad}px`, borderBottomWidth: '0px' }),
  };
  return new Function(...Object.keys(env), code)(...Object.values(env));
}

test('with a next step, the peek ends at the text above it, as tall as without one', () => {
  const plain = kit(page(false));
  const stepped = page(true);
  const withStep = kit(stepped);
  assert.equal(plain.peekEnd().id, 'summary');
  assert.equal(withStep.peekEnd().id, 'sub', 'the subline above the step');
  // The answer alone: 230 + 12 padding + 14.
  assert.equal(plain.peek(), 256);
  assert.equal(withStep.peek(), plain.peek());
  // Under the 46% cap of an iPhone SE, so nothing of the answer is cut.
  assert.ok(withStep.peek() < 667 * 0.46);
  // Measured to the whole summary, as before, it would hit the cap and cut the button off.
  assert.ok(stepped.summary.getBoundingClientRect().bottom + 14 > 667 * 0.46);
});

test('other pages keep their own peek end', () => {
  const p = page(true);
  p.ids.vDetail = node('vDetail', 0, 1000);
  p.ids.vMark = node('vMark', 0, 1000);
  assert.equal(kit(p, 'detail').peekEnd().id, 'dSummary');
  assert.equal(kit(p, 'mark').peekEnd().id, 'tools');
});

test('on the mark page the peek ends at the empty note until the first mark', () => {
  const p = page(false);
  p.ids.listEmpty = node('listEmpty', 0, 120);
  p.ids.reflEmpty = node('reflEmpty', 0, 120);
  assert.equal(kit(p, 'mark', { mode: 'shadow' }).peekEnd().id, 'listEmpty');
  assert.equal(kit(p, 'mark', { mode: 'reflect' }).peekEnd().id, 'reflEmpty');
  p.ids.listEmpty.hidden = true;
  assert.equal(kit(p, 'mark', { mode: 'shadow' }).peekEnd().id, 'tools');
});

test('the step paragraph carries the class the peek looks for', () => {
  const body = slice('function renderSummary(items) {', '\n}\n');
  assert.match(body, /className: 'sum-sub sum-step', textContent: step\.text/);
});
