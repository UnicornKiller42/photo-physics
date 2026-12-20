// Keyboard and screen-reader checks on the static pages and their styles:
// names, landmarks, headings, focus rings, contrast of the colour tokens,
// reduced motion, finger-size targets and the long page's skip link.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');

const index = read('index.html');
const doc = read('how-it-works.html');
const css = read('style.css');
const docCss = read('doc.css');

// The body of the first `@media <query> {` block whose text holds `marker`.
function mediaBlock(src, query, marker = '') {
  let at = src.indexOf(`@media ${query} {`);
  for (;;) {
    assert.ok(at >= 0, `has @media ${query}${marker ? ` with ${marker}` : ''}`);
    let i = src.indexOf('{', at) + 1;
    const start = i;
    for (let depth = 1; depth; i++) {
      if (src[i] === '{') depth++;
      else if (src[i] === '}') depth--;
    }
    const body = src.slice(start, i - 1);
    if (!marker || body.includes(marker)) return body;
    at = src.indexOf(`@media ${query} {`, i);
  }
}
// The declarations of `selector { ... }` (first match).
function rule(src, selector) {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = src.match(new RegExp(`(?:^|[}\\s])${esc}\\s*\\{([^}]*)\\}`));
  assert.ok(m, `found ${selector}`);
  return m[1];
}
const prop = (decls, name) => {
  const m = decls.match(new RegExp(`(?:^|[;\\s])${name}:\\s*([^;]+)`));
  assert.ok(m, `${name} in ${decls.trim()}`);
  return m[1].trim();
};

// Custom properties of the first `:root { ... }` in some CSS.
function tokens(src) {
  const body = rule(src, ':root');
  const out = {};
  for (const m of body.matchAll(/(--[\w-]+):\s*([^;]+);/g)) out[m[1]] = m[2].trim();
  return out;
}
const light = tokens(css);
const dark = { ...light, ...tokens(mediaBlock(css, '(prefers-color-scheme: dark)', '--bg')) };
const resolve = (t, v) => {
  for (let i = 0; i < 5 && /^var\(/.test(v); i++) v = t[v.slice(4, -1).trim()];
  return v;
};

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const lum = (c) => {
  const [r, g, b] = c.map((v) => {
    v /= 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a, b) => {
  const x = lum(a), y = lum(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};
const color = (t, name) => {
  const v = resolve(t, t[name]);
  assert.match(v, /^#[0-9a-f]{6}$/i, `${name} is a hex colour`);
  return rgb(v);
};
// The sheet's translucent background over the darkest (light mode) or
// brightest (dark mode) photo behind it: the worst case for its text.
const sheetLight = [218, 218, 222];

test('both pages declare a language and a viewport that allows zoom', () => {
  for (const html of [index, doc]) {
    assert.match(html, /<html lang="en">/);
    const vp = html.match(/<meta name="viewport" content="([^"]+)"/)[1];
    assert.doesNotMatch(vp, /user-scalable\s*=\s*no|maximum-scale\s*=\s*1(?![\d.])/);
  }
});

test('landmarks: one banner, one main; the long page has a contents nav', () => {
  for (const html of [index, doc]) {
    assert.equal((html.match(/<main[\s>]/g) || []).length, 1);
    assert.match(html, /<header class="topbar"/);
  }
  assert.match(doc, /<nav class="toc" aria-label="On this page">/);
  assert.match(index, /<aside class="panel" id="panel" aria-label="Findings">/);
});

test('one h1 per page and no heading skips a level on the long page', () => {
  for (const html of [index, doc]) assert.equal((html.match(/<h1[\s>]/g) || []).length, 1);
  const levels = [...doc.matchAll(/<h([1-6])[\s>]/g)].map((m) => Number(m[1]));
  for (let i = 1; i < levels.length; i++) assert.ok(levels[i] <= levels[i - 1] + 1, `h${levels[i - 1]} then h${levels[i]}`);
});

test('every button has a name: text inside, or aria-label when it holds only a glyph', () => {
  for (const html of [index, doc]) {
    for (const m of html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)) {
      const text = m[2].replace(/<i [^>]*><\/i>/g, '').replace(/<[^>]+>/g, '').trim();
      assert.ok(text || /aria-label="[^"]+"/.test(m[1]), `button without a name: ${m[0].slice(0, 80)}`);
    }
  }
});

test('every input has a label or an aria-label', () => {
  for (const m of index.matchAll(/<input\b([^>]*)>/g)) {
    const id = m[1].match(/id="([^"]+)"/)?.[1];
    const labelled = /aria-label="[^"]+"/.test(m[1]) || (id && index.includes(`for="${id}"`));
    const wrapped = new RegExp(`<label[^>]*>(?:(?!</label>)[\\s\\S])*${m[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).test(index);
    assert.ok(labelled || wrapped, `unlabelled input ${m[0]}`);
  }
});

test('the photo picker has one clear name, not both of its labels run together', () => {
  assert.match(index, /<input id="file"[^>]*aria-label="Open a photo"/);
});

test('decorative graphics are hidden; the diagram has a text alternative', () => {
  assert.match(index, /<span class="hero-mark" aria-hidden="true">/);
  for (const m of doc.matchAll(/<svg\b([^>]*)>/g)) {
    assert.ok(/aria-hidden="true"/.test(m[1]) || (/role="img"/.test(m[1]) && /aria-label="[^"]+"/.test(m[1])), m[0]);
  }
  for (const m of [index, doc].join('').matchAll(/<img\b[^>]*>/g)) assert.match(m[0], /\balt="/);
});

test('the examples gallery is announced as a modal dialog with a name', () => {
  assert.match(index, /id="gallery" role="dialog" aria-modal="true" aria-labelledby="h-gal"/);
  assert.match(index, /id="h-gal"/);
});

test('the long page has a skip link to its main content, shown on focus', () => {
  const body = doc.slice(doc.indexOf('<body'));
  assert.match(body, /^<body[^>]*>\s*<a class="skip" href="#content">Skip to content<\/a>/);
  assert.match(doc, /<main id="content" tabindex="-1">/);
  assert.match(rule(docCss, '.skip:not(:focus)'), /clip-path:\s*inset\(50%\)/);
  const shown = rule(docCss, '.skip:focus');
  assert.match(shown, /position:\s*fixed/);
  assert.ok(parseInt(prop(shown, 'min-height'), 10) >= 44);
});

test('focus scrolled into view on the long page stops below the sticky bar', () => {
  assert.match(docCss, /html:has\(body\.doc-page\) \{ scroll-padding-top: calc\(var\(--bar-h\) \+ \d+px\); \}/);
});

test('the focus ring is solid tint, at least 3:1 against the page and the cards', () => {
  const ring = rule(css, ':focus-visible');
  assert.match(ring, /outline:\s*3px solid var\(--tint\)/);
  assert.doesNotMatch(ring, /transparent/);
  // The labels that stand in for the hidden file inputs draw the same ring.
  for (const sel of ['label.bar-btn:has(+ .vh:focus-visible)', 'label.btn:has(+ .vh:focus-visible)', 'label.row:has(+ .vh:focus-visible)']) {
    assert.doesNotMatch(rule(css, sel), /color-mix|transparent/, sel);
  }
  for (const t of [light, dark]) {
    for (const bg of ['--bg', '--card', '--stage']) assert.ok(ratio(color(t, '--tint'), color(t, bg)) >= 3, `ring on ${bg}`);
  }
  // Nothing interactive switches its ring off; only the photo (which draws
  // its own crosshair) and headings focused by script.
  for (const m of css.matchAll(/([^{}]+)\{[^}]*outline:\s*(?:none|0)\b/g)) {
    const sel = m[1].trim();
    assert.ok(/#canvas:focus-visible|\.nav-title|\.d-title/.test(sel), `outline removed on ${sel}`);
  }
});

test('the ring is not clipped: controls inside clipped lists draw it inset', () => {
  for (const sel of ['.zbtn:focus-visible', '.card:focus-visible', '.row:focus-visible', '.rows :focus-visible']) {
    assert.match(rule(css, sel), /outline-offset:\s*-\d+px/, sel);
  }
  const phone = mediaBlock(css, '(max-width: 759px)', '.grip-wrap');
  assert.match(rule(phone, '.grip:focus-visible'), /outline-offset:\s*-\d+px/);
});

test('body text colours meet 4.5:1 in light and dark', () => {
  for (const [name, t] of [['light', light], ['dark', dark]]) {
    for (const fg of ['--text', '--text-2', '--tint', '--red-text', '--orange-text', '--green-text']) {
      for (const bg of ['--bg', '--card']) {
        const r = ratio(color(t, fg), color(t, bg));
        assert.ok(r >= 4.5, `${name} ${fg} on ${bg}: ${r.toFixed(2)}`);
      }
    }
  }
  // The phone sheet over a black photo.
  for (const fg of ['--text-2', '--red-text', '--orange-text', '--green-text']) {
    assert.ok(ratio(color(light, fg), sheetLight) >= 4.5, `${fg} on the sheet`);
  }
});

test('white button labels sit on a fill with 4.5:1 in both schemes', () => {
  for (const t of [light, dark]) assert.ok(ratio([255, 255, 255], color(t, '--tint-solid')) >= 4.5);
  assert.match(rule(css, '.btn.fill'), /background:\s*var\(--tint-solid\)/);
  assert.match(css, /\.bar-btn\.primary \{ background: var\(--tint-solid\)/);
});

test('status words use the text shades, not the dot colours', () => {
  assert.match(rule(css, '.d-status'), /color:\s*var\(--text-2\)/);
  // Looks consistent is ink, not green: a pass is not a verdict.
  assert.match(rule(css, '.d-status.ok'), /var\(--text\)/);
  assert.match(rule(css, '.d-status.lead'), /var\(--orange-text\)/);
  assert.match(rule(css, '.d-status.bad'), /var\(--red-text\)/);
  assert.match(rule(css, '.ai-res.hit strong'), /var\(--orange-text\)/);
});

test('--text-3 is kept for glyphs: no text is set in it', () => {
  for (const sel of ['.label-hint', '.step-note', '.notes-count', '.case-credit', '.colophon .meta']) {
    assert.doesNotMatch(rule(css, sel), /var\(--text-3\)/, sel);
  }
  // As a glyph colour it still makes 3:1 on the cards (also the sheet's raised ones).
  for (const t of [light, dark]) assert.ok(ratio(color(t, '--text-3'), color(t, '--card')) >= 3);
  assert.ok(ratio(color(dark, '--text-3'), rgb('#2c2c2e')) >= 3);
});

test('links in running text are underlined where colour alone is under 3:1', () => {
  const linkVsText = ratio(color(dark, '--tint'), color(dark, '--text'));
  assert.ok(linkVsText < 3, 'the dark link blue needs a second cue');
  const darkDoc = mediaBlock(docCss, '(prefers-color-scheme: dark)', 'text-decoration');
  assert.match(darkDoc, /\.doc main :is\(p, li, dd\) a \{[^}]*text-decoration:\s*underline/);
  // The app's links are underlined in both themes (one rule, no dark override needed).
  assert.match(css, /^\.colophon a, \.hero-foot a[^{]*\{[^}]*text-decoration:\s*underline/m);
});

test('reduced motion stops the spinners and press movement', () => {
  const rm = mediaBlock(css, '(prefers-reduced-motion: reduce)', '.step-mark');
  assert.match(rm, /\.checklist li\.active \.step-mark::after \{[^}]*animation:\s*none/);
  assert.match(rm, /\.ai-bar\.indet span \{[^}]*animation:\s*none/);
  assert.match(rm, /\.btn:active[^{]*\{\s*transform:\s*none/);
  // Every keyframe animation in the file is one of those two.
  const used = [...css.matchAll(/animation:\s*([\w-]+)/g)].map((m) => m[1]).filter((n) => n !== 'none');
  assert.deepEqual([...new Set(used)].sort(), ['spin', 'sweep']);
  assert.doesNotMatch(docCss, /animation|transition/);
});

test('finger-size targets: 44px for the undo pill button and the colophon links', () => {
  const pill = mediaBlock(css, '(pointer: coarse)', '.undo-btn');
  assert.match(rule(pill, '.undo-btn'), /min-height:\s*44px/);
  // The pill keeps its visible height: the button eats its 4px padding.
  assert.match(rule(pill, '.undo-btn'), /margin:\s*-4px 0/);
  const coarse = mediaBlock(css, '(pointer: coarse)', '44 px targets');
  assert.match(rule(css, '.undo-pill'), /padding:\s*4px 4px 4px 16px/);
  const links = rule(coarse, '.colophon a');
  assert.match(links, /min-height:\s*44px/);
  assert.match(links, /margin:\s*-13px -6px/);
  for (const sel of ['.zbtn', '.del', '.icon-btn', '.bar-btn', '.btn.small', '.text-btn', '.ftext summary']) {
    assert.match(rule(coarse, sel), /(?:min-)?(?:height|width):\s*44px/, sel);
  }
});

test('the long page reflows to 320px: one column, wrapping text, scaled figures', () => {
  const narrow = mediaBlock(docCss, '(max-width: 760px), (max-height: 500px)');
  assert.match(rule(narrow, '.doc'), /grid-template-columns:\s*1fr/);
  assert.match(rule(narrow, '.toc'), /flex-wrap:\s*wrap/);
  assert.match(rule(narrow, '.doc dl'), /grid-template-columns:\s*1fr/);
  assert.match(rule(docCss, '.doc main'), /min-width:\s*0;\s*overflow-wrap:\s*break-word/);
  assert.match(rule(docCss, '.doc figure svg'), /width:\s*100%/);
  assert.doesNotMatch(doc, /<pre[\s>]|<table[\s>]|style="[^"]*width:\s*\d{3,}px/);
});
