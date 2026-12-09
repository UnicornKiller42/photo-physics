// The app ships its source as-is and promises iOS Safari 16.0 and up.
// One unparsable regex or class body is a SyntaxError that takes the whole
// module, and the app, down; one missing built-in throws at the call site.
// This test scans src/*.js and sw.js for syntax and built-ins that Safari
// 16.0 does not have, and names file:line for each hit.
//
// Syntax is always flagged. Built-ins are flagged only for direct, unguarded
// calls: `x?.toWellFormed()` passes, and so does a call within a few lines of
// a `typeof Promise.withResolvers` or `'withResolvers' in Promise` check.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';

const root = new URL('../', import.meta.url);

// ---------- what Safari 16.0 lacks ----------

// Built-ins: the call pattern, the property name a guard would mention, and
// the first Safari that has it.
const BUILTINS = [
  { re: /\bArray\.fromAsync\s*\(/g, name: 'fromAsync', safari: '16.4', what: 'Array.fromAsync' },
  { re: /(?<!\?)\.isWellFormed\s*\(/g, name: 'isWellFormed', safari: '16.4', what: 'String.prototype.isWellFormed' },
  { re: /(?<!\?)\.toWellFormed\s*\(/g, name: 'toWellFormed', safari: '16.4', what: 'String.prototype.toWellFormed' },
  { re: /\bIntl\.DurationFormat\b/g, name: 'DurationFormat', safari: '16.4', what: 'Intl.DurationFormat' },
  { re: /(?<!\?)\.(?:union|intersection|difference|symmetricDifference|isSubsetOf|isSupersetOf|isDisjointFrom)\s*\(/g, name: null, safari: '17', what: 'Set methods (union, intersection, ...)' },
  { re: /\b(?:Object|Map)\.groupBy\s*\(/g, name: 'groupBy', safari: '17.4', what: 'Object.groupBy / Map.groupBy' },
  { re: /\bPromise\.withResolvers\s*\(/g, name: 'withResolvers', safari: '17.4', what: 'Promise.withResolvers' },
  { re: /(?<!\?)\.transfer(?:ToFixedLength)?\s*\(/g, name: 'transfer', safari: '17.4', what: 'ArrayBuffer.prototype.transfer' },
  { re: /\bPromise\.try\s*\(/g, name: 'try', safari: '18.2', what: 'Promise.try' },
  { re: /\bRegExp\.escape\s*\(/g, name: 'escape', safari: '18.2', what: 'RegExp.escape' },
  { re: /\bFloat16Array\b|\bMath\.f16round\b/g, name: 'Float16Array', safari: '18.2', what: 'Float16Array / Math.f16round' },
  { re: /\bIterator\.from\s*\(/g, name: 'Iterator', safari: '18.4', what: 'Iterator.from (iterator helpers)' },
];

// Syntax outside regexes, matched on code with comments and strings blanked.
const SYNTAX = [
  { re: /\bstatic\s*\{/g, safari: '16.4', what: 'class static initialization block' },
  { re: /\bimport\b[^;()]*?["'`]\s*with\s*\{/g, safari: '17.2', what: 'import attributes (import ... with { type })' },
  { re: /\bimport\s*\([^)]*,\s*\{\s*with\s*:/g, safari: '17.2', what: 'import attributes in dynamic import()' },
];

// ---------- the scanner ----------

const KEYWORDS_BEFORE_REGEX = new Set(['return', 'typeof', 'case', 'do', 'else', 'in', 'of', 'new', 'delete', 'void', 'throw', 'instanceof', 'yield', 'await']);

// Split source into code (comments and string/template text replaced by
// spaces, newlines and offsets kept), regex literals and string literals.
function lex(src) {
  const out = src.split('');
  const regexes = [];
  const strings = [];
  const blank = (a, b) => { for (let k = a; k < b; k++) if (out[k] !== '\n') out[k] = ' '; };
  let i = 0;
  let lastSig = ''; // last significant code character, or a keyword marker
  const stack = []; // brace depth for template ${ } nesting
  const n = src.length;
  while (i < n) {
    const c = src[i];
    const d = src[i + 1];
    if (c === '/' && d === '/') {
      const e = src.indexOf('\n', i); const end = e < 0 ? n : e;
      blank(i, end); i = end; continue;
    }
    if (c === '/' && d === '*') {
      const e = src.indexOf('*/', i + 2); const end = e < 0 ? n : e + 2;
      blank(i, end); i = end; continue;
    }
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < n && src[j] !== c && src[j] !== '\n') j += src[j] === '\\' ? 2 : 1;
      strings.push({ start: i, raw: src.slice(i + 1, j), before: src.slice(0, i) });
      blank(i + 1, j); i = j + 1; lastSig = 'str'; continue;
    }
    if (c === '`' || (c === '}' && stack.length && stack[stack.length - 1] === 0)) {
      if (c === '}') stack.pop();
      let j = i + 1;
      while (j < n && src[j] !== '`' && !(src[j] === '$' && src[j + 1] === '{')) j += src[j] === '\\' ? 2 : 1;
      strings.push({ start: i, raw: src.slice(i + 1, j), before: src.slice(0, i), template: true });
      blank(i + 1, j);
      if (src[j] === '$') { stack.push(0); i = j + 2; lastSig = '{'; } else { i = j + 1; lastSig = 'str'; }
      continue;
    }
    if (c === '{' && stack.length) stack[stack.length - 1]++;
    if (c === '}' && stack.length) stack[stack.length - 1]--;
    if (c === '/') {
      const regexOk = lastSig === '' || '(,=:[!&|?{};+-*%<>~^'.includes(lastSig) || KEYWORDS_BEFORE_REGEX.has(lastSig);
      if (regexOk) {
        let j = i + 1; let inClass = false;
        while (j < n && src[j] !== '\n') {
          const ch = src[j];
          if (ch === '\\') { j += 2; continue; }
          if (inClass) { if (ch === ']') inClass = false; } else if (ch === '[') inClass = true; else if (ch === '/') break;
          j++;
        }
        let k = j + 1;
        while (k < n && /[a-z]/i.test(src[k])) k++;
        regexes.push({ start: i, body: src.slice(i + 1, j), flags: src.slice(j + 1, k) });
        blank(i + 1, j); i = k; lastSig = 'str'; continue;
      }
    }
    if (/[A-Za-z_$]/.test(c)) {
      let j = i; while (j < n && /[\w$]/.test(src[j])) j++;
      const word = src.slice(i, j);
      lastSig = KEYWORDS_BEFORE_REGEX.has(word) ? word : 'id';
      i = j; continue;
    }
    if (/\d/.test(c)) { let j = i; while (j < n && /[\w.]/.test(src[j])) j++; lastSig = 'id'; i = j; continue; }
    if (!/\s/.test(c)) lastSig = c;
    i++;
  }
  return { code: out.join(''), regexes, strings };
}

// Index of a lookbehind `(?<=` / `(?<!` in a regex pattern, outside character
// classes and not escaped; -1 if none. Named groups `(?<name>` do not count.
function findLookbehind(body) {
  let inClass = false;
  for (let j = 0; j < body.length; j++) {
    const ch = body[j];
    if (ch === '\\') { j++; continue; }
    if (inClass) { if (ch === ']') inClass = false; continue; }
    if (ch === '[') { inClass = true; continue; }
    if (ch === '(' && body[j + 1] === '?' && body[j + 2] === '<' && (body[j + 3] === '=' || body[j + 3] === '!')) return j;
  }
  return -1;
}

// Same for a pattern written as a string for new RegExp(): there `\\(` is
// the escaped paren, so count the backslashes in front.
function findLookbehindInString(raw) {
  const re = /\(\?<[=!]/g;
  let m;
  while ((m = re.exec(raw))) {
    let b = 0; for (let k = m.index - 1; k >= 0 && raw[k] === '\\'; k--) b++;
    if (b % 4 === 0) return m.index;
  }
  return -1;
}

function lineAt(src, idx) {
  let line = 1; for (let k = 0; k < idx; k++) if (src[k] === '\n') line++;
  return line;
}

// A built-in use is guarded if the same or one of the previous few lines
// tests for it: `typeof X.name`, `'name' in X`, or `X.name ?` / `X.name &&`.
function guarded(lines, lineNo, name) {
  if (!name) return false;
  const lo = Math.max(0, lineNo - 4);
  const near = lines.slice(lo, lineNo).join('\n');
  return new RegExp(`typeof\\s+[\\w$.]*\\b${name}\\b|["']${name}["']\\s+in\\b|\\.${name}\\s*(?:\\?|&&|\\|\\||[!=]==?)`).test(near);
}

// Every Safari 16.0 problem in one source text: [{ line, what, safari }].
function scan(src) {
  const { code, regexes, strings } = lex(src);
  const problems = [];
  const lines = src.split('\n');
  const add = (idx, what, safari) => problems.push({ line: lineAt(src, idx), what, safari });

  for (const r of regexes) {
    const lb = findLookbehind(r.body);
    if (lb >= 0) add(r.start + 1 + lb, 'regex lookbehind (?<= / (?<!', '16.4');
    if (r.flags.includes('v')) add(r.start, 'regex v flag (unicodeSets)', '17');
  }
  for (const s of strings) {
    if (!/\bRegExp\s*\(\s*$/.test(s.before.slice(-40))) continue;
    const lb = findLookbehindInString(s.raw);
    if (lb >= 0) add(s.start + 1 + lb, 'regex lookbehind (?<= / (?<! in new RegExp()', '16.4');
  }
  // new RegExp(pattern, '...v...'): flags given as a plain string literal.
  for (const m of src.matchAll(/\bRegExp\s*\([^;]*?,\s*(['"])([dgimsuyv]*)\1\s*\)/g)) {
    if (m[2].includes('v') && code[m.index] !== ' ') add(m.index, 'regex v flag (unicodeSets) in new RegExp()', '17');
  }
  for (const s of SYNTAX) {
    for (const m of code.matchAll(s.re)) add(m.index, s.what, s.safari);
  }
  for (const b of BUILTINS) {
    for (const m of code.matchAll(b.re)) {
      const lineNo = lineAt(src, m.index);
      if (guarded(lines, lineNo, b.name)) continue;
      add(m.index, b.what, b.safari);
    }
  }
  return problems.sort((a, b) => a.line - b.line);
}

// ---------- the matcher itself ----------

const hits = (src) => scan(src).map((p) => `${p.line}:${p.what}`);

test('matcher: lookbehind in a regex literal is flagged, named groups are not', () => {
  assert.equal(scan('const r = /(?<=\\$)\\d+/;').length, 1);
  assert.equal(scan('const r = /(?<!x)y/g;').length, 1);
  assert.deepEqual(scan('const r = /(?<year>\\d{4})-(?<m>\\d\\d)/u;'), []);
  assert.deepEqual(scan('const r = /\\(?<=/;'), [], 'escaped paren');
  assert.deepEqual(scan('const r = /[(?<=]/;'), [], 'inside a character class');
});

test('matcher: lookbehind in new RegExp(string) is flagged', () => {
  assert.equal(scan("const r = new RegExp('(?<=a)b');").length, 1);
  assert.equal(scan('const r = new RegExp(`(?<!${x})b`);').length, 1);
  assert.deepEqual(scan("const r = new RegExp('\\\\(?<=a)');"), [], 'escaped paren in a string');
  assert.deepEqual(scan("const r = new RegExp('(?<name>a)');"), []);
});

test('matcher: the v flag is flagged, other flags are not', () => {
  assert.equal(scan('const r = /[\\p{L}--[a-z]]/v;').length, 1);
  assert.equal(scan("const r = new RegExp(p, 'gv');").length, 1);
  assert.deepEqual(scan('const r = /a/dgimsuy;'), []);
  assert.deepEqual(scan('const x = a / v / 2;'), [], 'division is not a regex');
});

test('matcher: comments and strings are ignored', () => {
  assert.deepEqual(scan('// const r = /(?<=a)b/v;\nconst s = "Object.groupBy(x)";'), []);
  assert.deepEqual(scan('/* static { } */ const t = `x.toWellFormed()`;'), []);
  assert.deepEqual(scan("const s = 'a /(?<=b)/ c';"), []);
});

test('matcher: syntax features are flagged with the right line', () => {
  assert.deepEqual(hits('class A {\n  static { init(); }\n}'), ['2:class static initialization block']);
  assert.equal(scan("import data from './a.json' with { type: 'json' };").length, 1);
  assert.equal(scan("const m = await import('./a.json', { with: { type: 'json' } });").length, 1);
  assert.deepEqual(scan('class A { static x = 1; static f() {} }'), []);
  assert.deepEqual(scan("import { a } from './a.js';\nconst o = { with: 1 };"), []);
});

test('matcher: unguarded built-ins are flagged, guarded ones are not', () => {
  assert.equal(scan('const g = Object.groupBy(xs, f);').length, 1);
  assert.equal(scan('const { promise } = Promise.withResolvers();').length, 1);
  assert.equal(scan('const s = t.toWellFormed();').length, 1);
  assert.equal(scan('const u = a.union(b);').length, 1);
  assert.deepEqual(scan('const s = t?.toWellFormed?.() ?? t;'), [], 'optional chaining');
  assert.deepEqual(scan("if (typeof Object.groupBy === 'function') {\n  g = Object.groupBy(xs, f);\n}"), []);
  assert.deepEqual(scan("const p = 'withResolvers' in Promise\n  ? Promise.withResolvers()\n  : shim();"), []);
  // Fine in Safari 16.0: findLast (15.4), at (15.4), toSorted (16.0), d flag (15).
  assert.deepEqual(scan('a.findLast(f); a.at(-1); a.toSorted(); a.with(0, 1); /x/d; Object.hasOwn(o, k); structuredClone(o);'), []);
});

// ---------- the shipped source ----------

function sourceFiles() {
  const files = readdirSync(new URL('src/', root)).filter((f) => f.endsWith('.js')).sort().map((f) => `src/${f}`);
  if (existsSync(new URL('sw.js', root))) files.push('sw.js');
  return files;
}

test('src/*.js and sw.js use nothing iOS Safari 16.0 lacks', () => {
  const files = sourceFiles();
  assert.ok(files.length > 1, 'found the source files');
  const report = [];
  for (const f of files) {
    for (const p of scan(readFileSync(new URL(f, root), 'utf8'))) report.push(`${f}:${p.line}: ${p.what} (needs Safari ${p.safari})`);
  }
  assert.deepEqual(report, [], `not available in iOS Safari 16.0:\n${report.join('\n')}`);
});
