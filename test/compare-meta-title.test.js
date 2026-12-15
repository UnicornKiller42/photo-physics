// Compare: cut metadata values keep their longer text for a tooltip, and the
// home row's control says what it does (a file picker, then a button).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { metaDiff } from '../src/compare.js';
import { TITLE_MAX } from '../src/metadata.js';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const css = readFileSync(new URL('../style.css', import.meta.url), 'utf8');

function slice(from, to) {
  const a = src.indexOf(from);
  assert.ok(a >= 0, `missing ${from}`);
  assert.equal(src.indexOf(from, a + 1), -1, `${from} appears once`);
  const b = src.indexOf(to, a);
  assert.ok(b > a);
  return src.slice(a, b + to.length);
}

// ---------- metaDiff: the longer text ----------

test('a cut metadata value brings its longer cleaned text', () => {
  const long = `Adobe Photoshop Lightroom Classic\u0007 for macOS,\n\nbuild ${'x'.repeat(100)} 13.0`;
  const d = metaDiff({ exif: { software: long } }, { exif: { software: 'GIMP' } });
  const [label, va, vb, full] = d.rows[0];
  assert.equal(label, 'Software');
  assert.equal([...va].length, 60, 'the shown value stays cut');
  assert.ok(va.endsWith('…'));
  assert.equal(vb, 'GIMP');
  assert.ok(full, 'a cut row has the longer text');
  assert.ok(full.a.length > va.length);
  assert.ok(full.a.startsWith(va.slice(0, -1)));
  assert.ok(full.a.endsWith('13.0'), 'the end can be read');
  assert.doesNotMatch(full.a, /[\u0000-\u001f]/, 'cleaned and on one line');
  assert.equal(full.b, 'GIMP');
});

test('the longer text is capped at TITLE_MAX', () => {
  const d = metaDiff({ exif: { lens: 'L'.repeat(50000) } }, { exif: {} });
  const [, va, vb, full] = d.rows[0];
  assert.equal(vb, 'none');
  assert.equal(full.b, 'none');
  assert.equal([...full.a].length, TITLE_MAX);
  assert.ok(full.a.endsWith('…'));
  assert.ok(va.length < full.a.length);
});

test('rows with short values have no fourth item', () => {
  const d = metaDiff({ exif: { software: 'GIMP 2.10' } }, { exif: { software: 'Photoshop' } }, { a: { w: 4, h: 3 }, b: { w: 8, h: 6 } });
  assert.ok(d.rows.length >= 2);
  for (const r of d.rows) assert.equal(r.length, 3, r[0]);
});

test('text that differs only past the cut shows its difference in the longer text', () => {
  const head = 'Adobe Photoshop Lightroom Classic for macOS, build from the long branch ';
  const d = metaDiff({ exif: { software: `${head}13.0` } }, { exif: { software: `${head}14.2` } });
  const [, va, vb, full] = d.rows[0];
  assert.equal(va, vb, 'the cut values look the same');
  assert.notEqual(full.a, full.b);
});

// ---------- the compare page shows it as a title ----------

test('each compare value cell carries its longer text as a title', () => {
  const body = slice("  // What the files say differently.\n  const dl = $('cmpMeta');", "dl.hidden = !r.meta.rows.length;");
  assert.match(body, /for \(const \[k, va, vb, full\] of r\.meta\.rows\)/);
  assert.match(body, /title: `This photo: \$\{full\?\.a \?\? va\}`/);
  assert.match(body, /title: `Other copy: \$\{full\?\.b \?\? vb\}`/);
  // Run it against stand-ins.
  class El {
    constructor(tag) { this.tag = tag; this.children = []; }
    append(...n) { this.children.push(...n); }
    replaceChildren() { this.children = []; }
  }
  const els = { cmpMeta: new El('dl'), cmpMetaMore: new El('p') };
  const env = { $: (id) => els[id], document: { createElement: (t) => new El(t) }, compareMetaMore: () => '' };
  const r = { meta: metaDiff({ exif: { software: 'S'.repeat(300) } }, { exif: { software: 'GIMP' } }) };
  const code = body.replace(/^  \/\/ What the files say differently\.\n/, '');
  new Function('env', 'r', `with (env) { ${code} }`)(env, r);
  const [, dd] = els.cmpMeta.children;
  const [a, b] = dd.children;
  assert.equal(a.textContent.length, 'This photo: '.length + 60);
  assert.equal(a.title, `This photo: ${'S'.repeat(300)}`);
  assert.equal(b.title, 'Other copy: GIMP');
});

// ---------- the home row's control ----------

/** renderCompareRow against stand-ins for the row, its picker and its button. */
function rowKit() {
  class El {
    constructor(id) { this.id = id; this.hidden = false; this.attrs = {}; this.textContent = ''; }
    set tabIndex(v) { this.attrs.tabindex = String(v); }
    get tabIndex() { return Number(this.attrs.tabindex ?? 0); }
    removeAttribute(k) { delete this.attrs[k]; }
    toggleAttribute(k, on) { if (on) this.attrs[k] = ''; else delete this.attrs[k]; }
    focus() { doc.activeElement = this; }
  }
  const els = Object.fromEntries(['cmpRowTitle', 'cmpRowSub', 'cmpFile', 'cmpOpen'].map((id) => [id, new El(id)]));
  els.cmpOpen.hidden = true;
  const doc = { activeElement: null };
  const env = {
    $: (id) => els[id], document: doc, state: { cmp: null },
    isolate: (s) => s, clipText: (s) => s, COMPARE_ROW: 'An earlier copy.',
    compareCard: () => ({ title: 'No edits found between the copies.' }),
  };
  const code = slice('function renderCompareRow() {', '\n}\n') + slice('const cmpRowControl = ', ';\n');
  const api = new Function('env', `with (env) { ${code} return { renderCompareRow, cmpRowControl }; }`)(env);
  return { els, env, doc, ...api };
}

test('the home row is a file picker until a comparison exists, then a button that opens it', () => {
  const k = rowKit();
  k.renderCompareRow();
  assert.equal(k.els.cmpOpen.hidden, true);
  assert.equal(k.els.cmpFile.attrs['aria-hidden'], undefined);
  assert.equal(k.cmpRowControl(), k.els.cmpFile);

  k.env.state.cmp = { name: 'earlier.jpg', busy: false, result: { kind: 'same' } };
  k.els.cmpFile.focus();
  k.renderCompareRow();
  assert.equal(k.els.cmpOpen.hidden, false, 'the button shows');
  assert.equal(k.els.cmpFile.attrs.tabindex, '-1', 'the picker leaves the tab order');
  assert.equal(k.els.cmpFile.attrs['aria-hidden'], '', 'and is not announced');
  assert.equal(k.doc.activeElement, k.els.cmpOpen, 'focus moves to the button');
  assert.equal(k.cmpRowControl(), k.els.cmpOpen);

  // A new run with no result yet: the picker is back.
  k.env.state.cmp = { name: 'other.jpg', busy: true, result: null, prev: k.env.state.cmp };
  k.renderCompareRow();
  assert.equal(k.els.cmpOpen.hidden, true);
  assert.equal(k.els.cmpFile.attrs.tabindex, undefined);
  assert.equal(k.els.cmpFile.attrs['aria-hidden'], undefined);
  assert.equal(k.doc.activeElement, k.els.cmpFile);
});

test('the row\'s button is named for what it does and described by the row', () => {
  assert.ok(html.includes('<input id="cmpFile" class="vh" type="file" accept="image/*,image/heic,image/heif,.heic,.heif"><button id="cmpOpen" class="vh" type="button" aria-describedby="cmpRowTitle cmpRowSub" hidden>Open the comparison</button></li>'));
  assert.match(slice("$('cmpOpen').addEventListener('click', (e) => {", '\n});\n'), /openCompare\(/);
  // Choose another copy on the comparison page still opens the picker.
  assert.ok(src.includes("$('cmpAgain').addEventListener('click', pickCompare);"));
  assert.match(slice('function pickCompare() {', '\n}\n'), /\$\('cmpFile'\)\.click\(\)/);
  // The row shows the focus ring for the button too, in both themes.
  assert.equal(css.split('#cmpRow:has(~ #cmpOpen:focus-visible)').length - 1, 2);
  // Focus comes back to whichever control the row has.
  assert.match(src, /fromCompare \? cmpRowControl\(\) : null/);
});

test('the File page button says Open the comparison once there is one', () => {
  const body = slice('function compareButton() {', '\n}\n');
  assert.match(body, /has \? 'Open the comparison' : 'Compare with another copy'/);
  assert.doesNotMatch(body, /Show the comparison/);
});

test('the data-booted line stays near the end of app.js', () => {
  const tail = src.trimEnd().split('\n').slice(-15).join('\n');
  assert.ok(tail.includes("setAttribute('data-booted', '')"));
});
