// A static accessibility audit of index.html, how-it-works.html and
// style.css, without a browser: WCAG contrast for the colour pairs the pages
// really draw (light and dark), visible focus, accessible names and heading
// order, and reduced motion. style.css is read with a small parser that
// keeps track of the @media blocks each rule sits in, so the checks follow
// the tokens instead of fixed line positions.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');
const index = read('index.html');
const doc = read('how-it-works.html');
const cssText = read('style.css');

// ---------- a small CSS parser ----------

// Every rule as { sel, body, ctx }, where ctx lists the at-rule preludes it
// is nested in (outermost first). Keyframes are kept as at-rules only.
function parseCss(src) {
  src = src.replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = [];
  const walk = (s, ctx) => {
    let i = 0;
    while (i < s.length) {
      const open = s.indexOf('{', i);
      if (open < 0) break;
      const prelude = s.slice(i, open).trim();
      let depth = 1;
      let j = open + 1;
      for (; j < s.length && depth; j++) {
        if (s[j] === '{') depth++;
        else if (s[j] === '}') depth--;
      }
      const body = s.slice(open + 1, j - 1);
      if (prelude.startsWith('@')) {
        if (!/^@(-webkit-)?keyframes/.test(prelude)) walk(body, [...ctx, prelude]);
      } else {
        rules.push({ sel: prelude, body, ctx });
      }
      i = j;
    }
  };
  walk(src, []);
  return rules;
}
const rules = parseCss(cssText);
const selectorsOf = (r) => r.sel.split(',').map((x) => x.trim());
const decl = (body, name) => {
  const m = body.match(new RegExp(`(?:^|[;\\s])${name}\\s*:\\s*([^;]+)`));
  return m ? m[1].trim() : null;
};
// The rule for a selector with no @media around it (last one wins).
function topRule(sel) {
  const found = rules.filter((r) => r.ctx.length === 0 && selectorsOf(r).includes(sel));
  assert.ok(found.length, `style.css has a rule for ${sel}`);
  return found.map((r) => r.body).join(';');
}
const isDark = (ctx) => ctx.some((c) => /prefers-color-scheme:\s*dark/.test(c));
const isPlain = (ctx) => ctx.every((c) => /prefers-color-scheme:\s*dark/.test(c));

// ---------- colour tokens ----------

function tokensWhere(pred) {
  const out = {};
  for (const r of rules) {
    if (!pred(r)) continue;
    for (const m of r.body.matchAll(/(--[\w-]+)\s*:\s*([^;]+)/g)) out[m[1]] = m[2].trim();
  }
  return out;
}
const lightTokens = tokensWhere((r) => r.sel === ':root' && r.ctx.length === 0);
const darkTokens = { ...lightTokens, ...tokensWhere((r) => r.sel === ':root' && r.ctx.length > 0 && isDark(r.ctx) && isPlain(r.ctx)) };
// In dark mode the phone sheet's cards step up once more (.panel { --card }).
const raisedTokens = tokensWhere((r) => r.sel === '.panel' && isDark(r.ctx) && /--card:/.test(r.body));

function parseColour(v) {
  v = v.trim();
  let m = v.match(/^#([0-9a-f]{6})$/i);
  if (m) return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16)).concat(1);
  m = v.match(/^#([0-9a-f]{3})$/i);
  if (m) return [...m[1]].map((h) => parseInt(h + h, 16)).concat(1);
  m = v.match(/^rgba?\(([^)]+)\)$/);
  if (m) {
    const n = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
    return [n[0], n[1], n[2], n.length > 3 ? n[3] : 1];
  }
  if (v === 'white' || v === '#fff') return [255, 255, 255, 1];
  if (v === 'black' || v === '#000') return [0, 0, 0, 1];
  throw new Error(`cannot read colour ${v}`);
}
function colour(t, v) {
  for (let i = 0; i < 8; i++) {
    const m = v.match(/^var\((--[\w-]+)\)$/);
    if (!m) break;
    assert.ok(m[1] in t, `token ${m[1]} is defined`);
    v = t[m[1]];
  }
  return parseColour(v);
}
const over = (fg, bg) => [0, 1, 2].map((i) => fg[i] * fg[3] + bg[i] * (1 - fg[3])).concat(1);
const mix = (a, b, p) => [0, 1, 2].map((i) => a[i] * p + b[i] * (1 - p)).concat(1);
const lin = (v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const lum = (c) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
const ratio = (a, b) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};
const BLACK = [0, 0, 0, 1];
const WHITE = [255, 255, 255, 1];

// A card's hover mixes --card-press into --card; read the share from the CSS.
const hoverShare = (() => {
  const m = cssText.match(/\.card:hover\s*\{\s*background:\s*color-mix\(in srgb,\s*var\(--card-press\)\s*(\d+)%/);
  return m ? Number(m[1]) / 100 : 0.55;
})();

// The surfaces text sits on, per scheme. Anything translucent over the photo
// is taken over a black and a white photo (blur only averages, so these are
// the worst cases).
function surfaces(t, raised) {
  const c = (v) => colour(t, v);
  const s = {
    page: c('var(--bg)'),
    stage: c('var(--stage)'),
    card: c('var(--card)'),
    'card hover': mix(c('var(--card-press)'), c('var(--card)'), hoverShare),
    'sheet over black': over(c('var(--sheet)'), BLACK),
    'sheet over white': over(c('var(--sheet)'), WHITE),
    'bar over black': over(c('var(--bar-material)'), BLACK),
    'bar over white': over(c('var(--bar-material)'), WHITE),
    'selected row': over(c('var(--tint-fill)'), c('var(--card)')),
  };
  if (raised) {
    const card = parseColour(raised['--card']);
    s['raised card'] = card;
    s['raised hover'] = mix(parseColour(raised['--card-press']), card, hoverShare);
    s['raised selected row'] = over(c('var(--tint-fill)'), card);
  }
  return s;
}
const schemes = [
  ['light', lightTokens, surfaces(lightTokens, null)],
  ['dark', darkTokens, surfaces(darkTokens, raisedTokens['--card'] ? raisedTokens : null)],
];
test('the parser finds both themes and the sheet’s raised cards', () => {
  assert.ok(Object.keys(lightTokens).length > 20);
  assert.notEqual(darkTokens['--bg'], lightTokens['--bg']);
  assert.match(raisedTokens['--card'] || '', /^#/);
});

// [what, foreground, which surfaces, minimum]. Normal text 4.5:1, large text
// 3:1, non-text parts (rings, glyphs, edges of controls) 3:1.
const NORMAL = 4.5;
const LARGE = 3;
const UI = 3;
const textSurfaces = ['page', 'card', 'card hover', 'sheet over black', 'sheet over white', 'raised card', 'raised hover'];
const pairs = [
  ['body text', 'var(--text)', [...textSurfaces, 'stage', 'bar over black', 'bar over white', 'selected row'], NORMAL],
  ['secondary text', 'var(--text-2)', [...textSurfaces, 'selected row', 'raised selected row'], NORMAL],
  ['file name in the top bar', 'var(--text-2)', ['bar over black', 'bar over white'], NORMAL],
  ['links and text buttons', 'var(--tint-text)', [...textSurfaces, 'bar over black', 'bar over white', 'selected row'], NORMAL],
  ['"doesn’t add up"', 'var(--red-text)', textSurfaces, NORMAL],
  ['"worth a look"', 'var(--orange-text)', textSurfaces, NORMAL],
  ['"looks consistent" and the clean answer\'s limit line', 'var(--text)', textSurfaces, NORMAL],
  ['large titles', 'var(--text)', ['page', 'card', 'raised card'], LARGE],
  ['focus ring', 'var(--tint)', ['page', 'stage', 'card', 'sheet over black', 'sheet over white', 'bar over black', 'bar over white', 'raised card'], UI],
  ['glyphs (chevrons, ×, info badge)', 'var(--text-3)', ['card', 'card hover', 'selected row', 'raised card', 'raised hover', 'raised selected row'], UI],
];

for (const [name, t, s] of schemes) {
  test(`${name}: text, status words, links and rings meet their contrast`, () => {
    const fails = [];
    for (const [what, fg, on, min] of pairs) {
      for (const where of on) {
        if (!s[where]) continue; // raised cards exist in dark mode only
        const r = ratio(colour(t, fg), s[where]);
        if (r < min) fails.push(`${what} on ${where}: ${r.toFixed(2)} < ${min}`);
      }
    }
    assert.deepEqual(fails, []);
  });

  test(`${name}: buttons, pills and the drop label`, () => {
    const c = (v) => colour(t, v);
    const solid = c('var(--material-solid)');
    const checks = [
      ['white on a filled button', ratio(WHITE, c('var(--tint-solid)')), NORMAL],
      ['tint button label on its fill (page)', ratio(c('var(--tint-text)'), over(c('var(--tint-fill)'), s.page)), NORMAL],
      ['tint button label on its fill (card)', ratio(c('var(--tint-text)'), over(c('var(--tint-fill)'), s.card)), NORMAL],
      ['update pill label', ratio(c('var(--tint-text)'), over(c('var(--tint-fill)'), solid)), NORMAL],
      ['drop label on solid material', ratio(c('var(--tint)'), solid), NORMAL],
      ['"Remove line" on its red hover', ratio(c('var(--red-text)'), over(c('var(--red-fill)'), s.card)), NORMAL],
      ['zoom button ring over a black photo', ratio(c('var(--tint-text)'), over(c('var(--material)'), BLACK)), UI],
      ['zoom button ring over a white photo', ratio(c('var(--tint-text)'), over(c('var(--material)'), WHITE)), UI],
    ];
    const fails = checks.filter(([, r, min]) => r < min).map(([what, r, min]) => `${what}: ${r.toFixed(2)} < ${min}`);
    assert.deepEqual(fails, []);
  });

  test(`${name}: status glyphs, tiles, the switch and the grabber reach 3:1`, () => {
    const c = (v) => colour(t, v);
    const cards = ['card', 'card hover', 'raised card', 'raised hover'].filter((k) => s[k]);
    const glyphOnBadge = name === 'dark' ? BLACK : WHITE;
    const fails = [];
    const need = (what, r) => { if (r < UI) fails.push(`${what}: ${r.toFixed(2)}`); };
    for (const k of ['green', 'orange', 'red', 'gray']) {
      for (const where of cards) need(`${k} tile glyph on its fill, ${where}`, ratio(c(`var(--${k})`), over(c(`var(--${k}-fill)`), s[where])));
    }
    for (const k of ['green', 'orange', 'red']) {
      need(`${k} badge against the card`, ratio(c(`var(--${k})`), s.card));
      need(`glyph on the ${k} badge`, ratio(glyphOnBadge, c(`var(--${k})`)));
    }
    // A clean result is neutral: an ink dash on the grey fill (summary and
    // card tile), on the card (badge), and the done tick while checking.
    for (const where of cards) {
      need(`clean dash on the grey fill, ${where}`, ratio(c('var(--text-2)'), over(c('var(--gray-fill)'), s[where])));
      need(`clean badge dash, ${where}`, ratio(c('var(--text-2)'), s[where]));
    }
    need('tick on a done step', ratio(glyphOnBadge, c('var(--text-2)')));
    for (const where of ['card', 'raised card'].filter((k) => s[k])) {
      need(`switch off against ${where}`, ratio(c('var(--switch-off)'), s[where]));
      need(`switch on against ${where}`, ratio(c('var(--switch-on)'), s[where]));
    }
    need('switch knob on the off track', ratio(WHITE, c('var(--switch-off)')));
    need('switch knob on the on track', ratio(WHITE, c('var(--switch-on)')));
    need('grabber on the sheet over black', ratio(c('var(--grip)'), s['sheet over black']));
    need('grabber on the sheet over white', ratio(c('var(--grip)'), s['sheet over white']));
    assert.deepEqual(fails, []);
  });
}

test('the colours tested above are the ones the rules use', () => {
  const uses = [
    ['a', 'color', 'var(--tint-text)'],
    ['.fname', 'color', 'var(--text-2)'],
    ['.topbar', 'background', 'var(--bar-material)'],
    ['.row.primary .row-title', 'color', 'var(--tint-text)'],
    ['.row.destructive', 'color', 'var(--red-text)'],
    ['.d-status.bad', 'color', 'var(--red-text)'],
    ['.d-status.lead', 'color', 'var(--orange-text)'],
    ['.d-status.ok', 'color', 'var(--text)'],
    ['.switch', 'background', 'var(--switch-off)'],
    ['.switch:checked', 'background', 'var(--switch-on)'],
    ['.pwa-pill span', 'color', 'var(--tint-text)'],
    ['.zbtn:focus-visible', 'outline-color', 'var(--tint-text)'],
    ['.stage.drag::after', 'background', 'var(--material-solid)'],
  ];
  for (const [sel, prop, val] of uses) assert.equal(decl(topRule(sel), prop), val, `${sel} ${prop}`);
  assert.match(decl(topRule('.pwa-pill'), 'background'), /var\(--material-solid\)/);
  const grip = rules.find((r) => r.sel === '.grip::before' && r.ctx.length);
  assert.equal(decl(grip.body, 'background'), 'var(--grip)');
  // Red words in a conflicting row use the text shade.
  assert.equal(decl(topRule('.rows li.conflict .tid'), 'color'), 'var(--red-text)');
});

test('dark mode: the selected segment stands 3:1 off its track', () => {
  const sel = rules.find((r) => r.sel === '.seg button[aria-pressed="true"]' && isDark(r.ctx));
  assert.ok(sel, 'a dark rule for the selected segment');
  const chip = parseColour(decl(sel.body, 'background'));
  const track = over(colour(darkTokens, 'var(--fill)'), colour(darkTokens, 'var(--bg)'));
  assert.ok(ratio(chip, track) >= UI, `${ratio(chip, track).toFixed(2)}`);
  assert.ok(ratio(colour(darkTokens, 'var(--text)'), chip) >= NORMAL);
});

test('links in running text are underlined in both themes, not marked by colour alone', () => {
  // Next to --text-2 the link blue is far under 3:1 in both themes.
  for (const [, t] of schemes) assert.ok(ratio(colour(t, 'var(--tint-text)'), colour(t, 'var(--text-2)')) < 3);
  for (const sel of ['.colophon a', '.hero-foot a', '.notes-credit a', '.doc-page .foot a']) {
    assert.equal(decl(topRule(sel), 'text-decoration'), 'underline', sel);
  }
});

test('how-it-works: the diagram’s wedge outlines reach 3:1 on its card in both themes', () => {
  const strokes = [...doc.matchAll(/<path\b[^>]*\bstroke="(#[0-9a-f]{3,6})"([^>]*)>/gi)];
  assert.ok(strokes.length >= 2);
  for (const m of strokes) {
    assert.doesNotMatch(m[0], /stroke-opacity="0?\.\d+"/, 'outlines are opaque');
    const c = parseColour(m[1]);
    for (const [, t] of schemes) assert.ok(ratio(c, colour(t, 'var(--card)')) >= UI, `${m[1]}: ${ratio(c, colour(t, 'var(--card)')).toFixed(2)}`);
  }
});

// ---------- 2. focus ----------

test('a visible focus ring for everything, removed only where something else shows focus', () => {
  const ring = topRule(':focus-visible');
  const outline = decl(ring, 'outline');
  assert.match(outline, /^(\d+)px solid /);
  assert.ok(parseInt(outline, 10) >= 2, 'at least 2px');
  // outline: none / 0 only on the photo (it draws its own crosshair) and on
  // headings focused by script (tabindex="-1", never by Tab).
  for (const r of rules) {
    if (!/(?:^|[;\s])outline(?:-style|-width)?\s*:\s*(?:none|0)\b/.test(r.body)) continue;
    for (const sel of selectorsOf(r)) {
      if (sel === '#canvas:focus-visible') continue;
      const cls = sel.match(/^\.([\w-]+)$/)?.[1];
      assert.ok(cls, `outline removed on ${sel}`);
      const tags = [...(index + doc).matchAll(new RegExp(`<[^>]*class="[^"]*\\b${cls}\\b[^"]*"[^>]*>`, 'g'))].map((m) => m[0]);
      assert.ok(tags.length, `.${cls} is in the markup`);
      for (const tag of tags) assert.match(tag, /tabindex="-1"/, `${tag} is not reached by Tab`);
    }
    assert.doesNotMatch(r.body, /outline-color\s*:\s*transparent/);
  }
  assert.ok(!/outline-color\s*:\s*transparent/.test(cssText), 'no ring is made transparent');
});

test('labels that stand in for hidden file inputs draw the ring', () => {
  for (const m of index.matchAll(/<label class="([\w-]+)[^"]*" for="([\w-]+)">[\s\S]*?<\/label>\s*<input id="\2" class="vh"/g)) {
    const r = topRule(`label.${m[1]}:has(+ .vh:focus-visible)`);
    assert.match(decl(r, 'outline'), /^\d+px solid/, m[1]);
  }
  // Every hidden input that can take focus has such a label.
  for (const m of index.matchAll(/<input id="([\w-]+)" class="vh"[^>]*>/g)) {
    assert.match(index, new RegExp(`<label class="[^"]*" for="${m[1]}"`), m[1]);
  }
});

// ---------- 3. names, headings, language, images ----------

const stripTags = (s) => s.replace(/<i\b[^>]*><\/i>/g, '').replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, '').replace(/&[a-z]+;|&#\d+;/g, 'x').trim();
const hasAria = (attrs) => /aria-label="[^"]+"|aria-labelledby="[^"]+"/.test(attrs);

for (const [file, html] of [['index.html', index], ['how-it-works.html', doc]]) {
  test(`${file}: buttons, links and summaries have a name`, () => {
    for (const m of html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)) {
      const text = stripTags(m[2]);
      assert.ok(text || hasAria(m[1]), `button without a name: ${m[0].slice(0, 90)}`);
      if (!text) assert.match(m[1], /aria-label="[^"]+"/, `icon-only button needs aria-label: ${m[0].slice(0, 90)}`);
    }
    for (const m of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)) {
      assert.ok(stripTags(m[2]) || hasAria(m[1]), `link without a name: ${m[0].slice(0, 90)}`);
    }
    for (const m of html.matchAll(/<summary\b[^>]*>([\s\S]*?)<\/summary>/g)) assert.ok(stripTags(m[1]), 'summary with text');
  });

  test(`${file}: inputs, selects and sliders have a label`, () => {
    for (const m of html.matchAll(/<(input|select|textarea)\b([^>]*)>/g)) {
      if (/type="hidden"/.test(m[2])) continue;
      const id = m[2].match(/\bid="([^"]+)"/)?.[1];
      const byFor = id && new RegExp(`<label\\b[^>]*for="${id}"`).test(html);
      const before = html.slice(0, m.index);
      const wrapped = before.lastIndexOf('<label') > before.lastIndexOf('</label>');
      assert.ok(hasAria(m[2]) || byFor || wrapped, `unlabelled ${m[1]}: ${m[0]}`);
    }
  });

  test(`${file}: one h1, and headings never skip a level`, () => {
    const levels = [...html.matchAll(/<h([1-6])[\s>]/g)].map((m) => Number(m[1]));
    assert.equal(levels.filter((l) => l === 1).length, 1);
    assert.equal(levels[0], 1, 'the first heading is the h1');
    for (let i = 1; i < levels.length; i++) assert.ok(levels[i] <= levels[i - 1] + 1, `h${levels[i - 1]} then h${levels[i]}`);
  });

  test(`${file}: a language, alt text, and named or hidden graphics`, () => {
    assert.match(html, /<html\b[^>]*\blang="[a-z]{2}(-[A-Za-z]+)?"/);
    for (const m of html.matchAll(/<img\b[^>]*>/g)) assert.match(m[0], /\balt="/, m[0]);
    for (const m of html.matchAll(/<svg\b([^>]*)>/g)) {
      const before = html.slice(0, m.index);
      const inHidden = /aria-hidden="true"[^<]*>\s*$/.test(before);
      assert.ok(inHidden || /aria-hidden="true"/.test(m[1]) || (/role="img"/.test(m[1]) && hasAria(m[1])), m[0]);
    }
    for (const m of html.matchAll(/<canvas\b([^>]*)>/g)) assert.ok(/aria-hidden="true"/.test(m[1]) || hasAria(m[1]), m[0]);
  });
}

// ---------- 4. motion ----------

const timeMs = (s) => (s.endsWith('ms') ? parseFloat(s) : parseFloat(s) * 1000);
// The longest moving part of a transition or animation value. Colour and
// opacity fades are no motion; display steps are not either.
function longestMotion(body) {
  let longest = 0;
  for (const m of body.matchAll(/(?:^|[;\s])(transition|animation)\s*:\s*([^;]+)/g)) {
    if (/^none$/.test(m[2].trim())) continue;
    for (const part of m[2].split(/,(?![^(]*\))/)) {
      const prop = part.trim().split(/\s+/)[0];
      if (m[1] === 'transition' && /^(opacity|color|background-color|box-shadow|display|border-color)$/.test(prop)) continue;
      const t = part.match(/(\d*\.?\d+m?s)\b/);
      if (t) longest = Math.max(longest, timeMs(t[1]));
    }
  }
  return longest;
}

test('motion over 200ms is stopped or reduced under prefers-reduced-motion', () => {
  const reduced = rules.filter((r) => r.ctx.some((c) => /prefers-reduced-motion:\s*reduce/.test(c)));
  assert.ok(reduced.length, 'there is a reduced-motion block');
  const calm = (sel) => reduced.some((r) => selectorsOf(r).includes(sel)
    && /animation\s*:\s*none|transition\s*:\s*none|transform\s*:\s*none|transition-property\s*:/.test(r.body));
  const long = rules.filter((r) => !r.ctx.some((c) => /prefers-reduced-motion/.test(c)) && longestMotion(r.body) > 200);
  assert.ok(long.length, 'the parser sees the long transitions');
  for (const r of long) {
    for (const sel of selectorsOf(r)) assert.ok(calm(sel), `${sel} moves for ${longestMotion(r.body)}ms with reduced motion`);
  }
  // Keyframe animations: every one is switched off.
  for (const r of rules) {
    if (r.ctx.some((c) => /prefers-reduced-motion/.test(c))) continue;
    const a = decl(r.body, 'animation');
    if (a && a !== 'none') for (const sel of selectorsOf(r)) assert.ok(calm(sel), `${sel} keeps its animation`);
  }
});

// ---------- 5. key caps, dialogs, groups and target sizes ----------

test('key caps (kbd: --text-2 on --fill) reach 4.5:1 on every card they sit on', () => {
  const k = topRule('kbd');
  assert.equal(decl(k, 'color'), 'var(--text-2)');
  assert.equal(decl(k, 'background'), 'var(--fill)');
  // The "Keyboard shortcuts" row and the How to mark note sit on cards, the
  // shortcuts dialog is a card, and a narrow dark window raises the cards.
  // On the raised cards the caps switch ink (.panel kbd, dark sheet only).
  const raisedKbd = rules.find((r) => r.sel === '.panel kbd' && isDark(r.ctx));
  assert.ok(raisedKbd, 'a dark rule for key caps on the raised sheet');
  for (const [name, t, s] of schemes) {
    for (const where of ['page', 'card', 'card hover', 'raised card', 'raised hover']) {
      if (!s[where]) continue;
      const ink = where.startsWith('raised') ? decl(raisedKbd.body, 'color') : 'var(--text-2)';
      const r = ratio(colour(t, ink), over(colour(t, 'var(--fill)'), s[where]));
      assert.ok(r >= NORMAL, `${name} key cap on ${where}: ${r.toFixed(2)}`);
    }
  }
});

test('small text links use the text shade of the tint, not plain --tint', () => {
  for (const sel of ['.ftext summary', '.text-btn', '.undo-btn', '.nav-back', '.nav-done']) {
    assert.equal(decl(topRule(sel), 'color'), 'var(--tint-text)', sel);
  }
});

test('dialogs are named by a heading in the page', () => {
  const dialogs = [...index.matchAll(/<(dialog|div)\b([^>]*?)(?:role="dialog")?([^>]*)>/g)]
    .filter((m) => m[1] === 'dialog' || /role="dialog"/.test(m[0]));
  assert.ok(dialogs.length >= 2, 'the gallery and the shortcuts list');
  for (const m of dialogs) {
    const id = m[0].match(/aria-labelledby="([\w-]+)"/)?.[1];
    assert.ok(id, `dialog without aria-labelledby: ${m[0]}`);
    const target = index.match(new RegExp(`<(h[1-6])\\b[^>]*id="${id}"[^>]*>([^<]+)</\\1>`));
    assert.ok(target, `${id} is a heading with text`);
  }
});

test('every aria-labelledby points at an id in the page or one src/app.js creates', () => {
  const app = read('src/app.js');
  for (const [file, html] of [['index.html', index], ['how-it-works.html', doc]]) {
    for (const m of html.matchAll(/aria-labelledby="([^"]+)"/g)) {
      for (const id of m[1].split(/\s+/)) {
        const inPage = new RegExp(`\\bid="${id}"`).test(html);
        const made = file === 'index.html' && new RegExp(`id(?:\\s*=|:)\\s*'${id}'`).test(app);
        assert.ok(inPage || made, `${file}: aria-labelledby="${id}" has no target`);
      }
    }
  }
});

test('button groups have a name that covers every button in them', () => {
  for (const m of index.matchAll(/<div\b[^>]*role="group"[^>]*>/g)) assert.match(m[0], /aria-label="[^"]+"/, m[0]);
  // The second floating group also holds Remove and Swap, so it is not "Undo and redo".
  assert.match(index, /<div class="zoom hist" role="group" aria-label="Edit marks">/);
});

test('landmarks: a banner, one main, a named complementary panel, and a named contents nav', () => {
  assert.match(index, /<header class="topbar"/);
  assert.equal((index.match(/<main[\s>]/g) || []).length, 1);
  assert.match(index, /<aside\b[^>]*aria-label="[^"]+"/);
  assert.match(doc, /<a class="skip" href="#content">/);
  assert.match(doc, /<nav\b[^>]*aria-label="[^"]+"/);
});

test('controls are at least 24 × 24 CSS px everywhere, 44 px on coarse pointers', () => {
  const px = (body, name) => {
    const v = decl(body, name);
    return v && /^\d+px$/.test(v) ? parseInt(v, 10) : 0;
  };
  for (const sel of ['.icon-btn', '.del', '.zbtn', '.switch']) {
    const r = topRule(sel);
    assert.ok(px(r, 'width') >= 24 && px(r, 'height') >= 24, `${sel}: ${decl(r, 'width')} × ${decl(r, 'height')}`);
  }
  for (const sel of ['.undo-btn', '.nav-back', '.nav-done', '.gpick', '.gflat']) {
    const r = topRule(sel);
    assert.ok(px(r, 'min-height') >= 24, `${sel}: min-height ${decl(r, 'min-height')}`);
  }
  const coarse = rules.filter((r) => r.ctx.some((c) => /pointer:\s*coarse/.test(c)));
  for (const sel of ['.icon-btn', '.del', '.zbtn']) {
    const r = coarse.find((x) => selectorsOf(x).includes(sel) && /width/.test(x.body));
    assert.ok(r && px(r.body, 'width') >= 44 && px(r.body, 'height') >= 44, `${sel} on coarse pointers`);
  }
});
