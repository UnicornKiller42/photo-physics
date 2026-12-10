// A case opens on the calm photo: its marks draw only after Show on photo.
// The notes that name those marks say so first, and the photo's label only
// claims marks are drawn when they are. The app.js pieces are lifted from its
// source and run against stand-ins.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EXAMPLES } from '../src/examples.js';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');

function slice(from, to) {
  const a = src.indexOf(from);
  assert.ok(a >= 0, `src/app.js contains ${from}`);
  const b = src.indexOf(to, a);
  assert.ok(b > a, `src/app.js contains ${to} after ${from}`);
  return src.slice(a, b + to.length);
}

function el() {
  return {
    hidden: false, disabled: false, textContent: '', parts: [],
    append(...xs) { for (const x of xs) { this.parts.push(x); this.textContent += typeof x === 'string' ? x : x.textContent; } },
    setAttribute() {},
  };
}

function renderNotes(note, applied) {
  const code = slice('function renderTour(', '\n}\n');
  const consts = slice('const MARKED_NOTE', ';\n') + slice('const NOTES_UNSHOWN', ';\n');
  const els = {};
  const $ = (id) => (els[id] ||= el());
  new Function('$', 'steps', 'applied', `
    ${consts}
    let tourStep = 0, tourApplied = applied;
    const stepsMeta = { label: 'Case notes', credit: null };
    const TOUR = [];
    const appendWithIds = (b, t) => b.append(t);
    const renderTourStale = () => {};
    const walkthroughEnd = () => false;
    ${code}
    renderTour();
  `)($, [note], applied);
  return { text: els.tourText.textContent, next: els.tourNext.textContent };
}

const byId = (id) => EXAMPLES.find((c) => c.id === id);

test('the bollards notes say where S1-S4 are before naming them', () => {
  const { text, next } = renderNotes(byId('bollards').note, false);
  assert.equal(next, 'Show on photo');
  const hint = text.indexOf('Show on photo draws the marks');
  assert.ok(hint >= 0, text);
  assert.ok(hint < text.indexOf('S1'), 'the hint comes before the first mark');
});

test('once shown on the photo the notes read as written', () => {
  const note = byId('bollards').note;
  const { text, next } = renderNotes(note, true);
  assert.equal(text, note.text);
  assert.equal(next, 'Show whole photo');
});

test('shadow, line and reflection cases get the hint alike; grain cases name no marks', () => {
  for (const c of EXAMPLES) {
    if (!c.note) continue;
    const { text } = renderNotes(c.note, false);
    const hinted = text.startsWith('Show on photo draws the marks');
    assert.equal(hinted, ['shadow', 'lines', 'reflect'].includes(c.note.mode), c.id);
  }
});

test('the photo label claims drawn marks only while they are drawn', () => {
  const code = slice('function labelCanvas(', '\n}\n');
  const label = (ui) => {
    const attrs = {};
    const canvas = { setAttribute: (k, v) => { attrs[k] = v; }, removeAttribute() {}, getAttribute: (k) => attrs[k] };
    new Function('canvas', 'ui', `
      const state = { img: {}, name: 'Stone bollards, Moscow', constraints: [1, 2, 3, 4], reflections: [], groups: [] };
      ${code}
      labelCanvas();
    `)(canvas, { view: 'home', cards: [], ...ui });
    return attrs['aria-label'];
  };
  assert.match(label({ mark: false, focus: null }), /It has 4 marks, not drawn until shown/);
  assert.doesNotMatch(label({ mark: false, focus: null }), /drawn on it/);
  assert.match(label({ mark: false, focus: { tour: true } }), /with 4 marks drawn on it/);
  assert.match(label({ mark: true, focus: null }), /with 4 marks drawn on it/);
});

test('showing and hiding the notes relabels the photo', () => {
  for (const name of ['function tourGo(', 'function tourHide(', 'function closeTour(']) {
    assert.match(slice(name, '\n}\n'), /labelCanvas\(\)/, name);
  }
});
