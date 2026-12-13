// Static checks for the explainer page, how-it-works.html and doc.css:
// it prints readably, its diagram stays legible and uncluttered between
// phone and desktop width, its anchors and links into the app resolve, its
// diagram's name covers what the labels say, and the numbers it cites match src/.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const html = read('how-it-works.html');
const css = read('doc.css');

/** The body of the first `@media <query> {` block. */
function mediaBlock(src, query) {
  const at = src.indexOf(`@media ${query} {`);
  assert.ok(at >= 0, `doc.css has @media ${query}`);
  let i = src.indexOf('{', at) + 1;
  const start = i;
  for (let depth = 1; depth; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') depth--;
  }
  return src.slice(start, i - 1);
}
/** The declarations of `selector` inside `src` (first match). */
function rule(src, selector) {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = src.match(new RegExp(`(?:^|[}\\s])${esc}\\s*\\{([^}]*)\\}`));
  assert.ok(m, `found ${selector}`);
  return m[1];
}

const hex = (v) => [1, 3, 5].map((i) => parseInt(v.length === 4 ? v[(i + 1) / 2].repeat(2) : v.slice(i, i + 2), 16));
const lin = (v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const lum = (c) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
const ratio = (a, b) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

// ---------- print ----------

test('print: light colours in either theme, with 4.5:1 text on white paper', () => {
  const print = mediaBlock(css, 'print');
  const root = rule(print, ':root');
  assert.match(root, /color-scheme:\s*light/);
  const tok = Object.fromEntries([...root.matchAll(/(--[\w-]+):\s*(#[0-9a-f]{3,6})/gi)].map((m) => [m[1], m[2]]));
  for (const t of ['--bg', '--card']) assert.equal(tok[t], '#fff', `${t} is paper white`);
  for (const t of ['--text', '--text-2', '--tint']) {
    assert.ok(tok[t], `print sets ${t}`);
    const r = ratio(hex(tok[t]), [255, 255, 255]);
    assert.ok(r >= 4.5, `${t} on paper: ${r.toFixed(2)}`);
  }
  // The coloured dots are 3:1 marks when they print.
  for (const t of ['--red', '--orange', '--green']) assert.ok(ratio(hex(tok[t]), [255, 255, 255]) >= 3, t);
  assert.match(rule(print, '.verdicts h3::before'), /print-color-adjust:\s*exact/);
  // The print block comes last, so it wins over the narrow-screen rules.
  assert.ok(css.lastIndexOf('@media print {') > css.lastIndexOf('@media (max-width'));
});

test('print: no sticky bar, skip link or contents, and no shadows', () => {
  const print = mediaBlock(css, 'print');
  const hidden = print.match(/([^{}]+)\{\s*display:\s*none;\s*\}/);
  assert.ok(hidden, 'a rule hides the screen-only parts');
  const sels = hidden[1].split(',').map((s) => s.trim());
  for (const s of ['.skip', '.toc', '.doc-page .actions']) assert.ok(sels.includes(s), s);
  const bar = rule(print, '.doc-page .topbar');
  assert.match(bar, /position:\s*static/);
  assert.match(bar, /background:\s*none/);
  assert.match(bar, /box-shadow:\s*none/);
  assert.match(rule(print, '.doc'), /display:\s*block/);
  assert.match(rule(print, ':root'), /--shadow:\s*none/);
  assert.match(rule(print, '.doc figure, .verdicts > *'), /box-shadow:\s*none;\s*border:/);
});

test('print: links are underlined and show their address', () => {
  const print = mediaBlock(css, 'print');
  assert.match(rule(print, '.doc main a'), /text-decoration:\s*underline/);
  const after = rule(print, '.doc main a[href^="http"]::after');
  assert.match(after, /content:\s*" \(" attr\(href\) "\)"/);
  assert.match(after, /overflow-wrap:\s*anywhere/, 'long addresses wrap on paper');
});

// ---------- the diagram between phone and desktop ----------

// .doc: up to 960 px, 24 px padding a side, a 170 px contents column and a
// 48 px gap; under 761 px one column with 16 px padding. Figures pad 16 px
// a side, 12 px under 561 px. Read those numbers so a layout change is seen.
function layout() {
  assert.match(rule(css, '.doc'), /max-width: 960px; margin: 0 auto; padding: 44px max\(24px[^;]*; display: grid; grid-template-columns: 170px minmax\(0, 1fr\); gap: 48px;/);
  assert.match(mediaBlock(css, '(max-width: 760px), (max-height: 500px)'), /padding: 24px max\(16px/);
  assert.match(rule(css, '.doc figure'), /padding: 16px/);
  assert.match(mediaBlock(css, '(max-width: 560px)'), /\.doc figure \{ padding: 12px; \}/);
  const size = (block) => Number(/\.doc svg \.t \{ font-size: (\d+)px; \}/.exec(block)[1]);
  const base = Number(/\.doc svg \.t \{ fill: var\(--text-2\); font: (\d+)px/.exec(css)[1]);
  const mid = size(mediaBlock(css, '(max-width: 920px)'));
  const phone = size(mediaBlock(css, '(max-width: 560px)'));
  const tiny = size(mediaBlock(css, '(max-width: 400px)'));
  return {
    /** Width in CSS px of a diagram in a window `w` px wide. */
    svg: (w) => (w <= 560 ? w - 32 - 24 : w <= 760 ? w - 32 - 32 : Math.min(w, 960) - 48 - 170 - 48 - 32),
    /** Label font size in viewBox units. */
    font: (w) => (w <= 400 ? tiny : w <= 560 ? phone : w <= 920 ? mid : base),
  };
}
const diagrams = [...html.matchAll(/<svg viewBox="0 0 (\d+) (\d+)"[^>]*role="img"[^>]*>([\s\S]*?)<\/svg>/g)]
  .map((m) => ({ w: Number(m[1]), h: Number(m[2]), body: m[3] }));

test('diagram labels draw at least 12 px at every width from 320 to 1400 px', () => {
  const { svg, font } = layout();
  assert.ok(diagrams.length >= 1, 'the page has a diagram');
  for (const d of diagrams) {
    for (let w = 320; w <= 1400; w += 1) {
      const px = font(w) * svg(w) / d.w;
      assert.ok(px >= 12, `at ${w} px the labels draw ${px.toFixed(1)} px`);
    }
  }
});

// Each label's box, estimated: 0.55 em a character wide, 0.75 em above the
// baseline and 0.25 em below. Under 561 px, rules like
// `.doc svg .t.tip-a { text-anchor: …; transform: translate(…) }` move it.
function labelBoxes(d, w, font) {
  const phone = mediaBlock(css, '(max-width: 560px)');
  return [...d.body.matchAll(/<text\b([^>]*)>([^<]+)<\/text>/g)].map((m) => {
    const attr = (k) => new RegExp(`\\b${k}="([^"]*)"`).exec(m[1])?.[1];
    let x = Number(attr('x'));
    let y = Number(attr('y'));
    let anchor = attr('text-anchor') ?? 'start';
    if (w <= 560) {
      for (const cls of attr('class').split(/\s+/).filter((c) => c !== 't')) {
        const r = new RegExp(`\\.doc svg \\.t\\.${cls} \\{([^}]*)\\}`).exec(phone)?.[1];
        if (!r) continue;
        anchor = /text-anchor:\s*(\w+)/.exec(r)?.[1] ?? anchor;
        const t = /transform:\s*translate(X|Y)?\((-?[\d.]+)px(?:,\s*(-?[\d.]+)px)?\)/.exec(r);
        if (t) {
          if (t[1] === 'Y') y += Number(t[2]);
          else { x += Number(t[2]); if (t[1] !== 'X') y += Number(t[3] ?? 0); }
        }
      }
    }
    const f = font(w);
    const width = 0.55 * f * m[2].length;
    const left = anchor === 'middle' ? x - width / 2 : anchor === 'end' ? x - width : x;
    return { text: m[2], x0: left, x1: left + width, y0: y - 0.75 * f, y1: y + 0.25 * f };
  });
}

test('diagram labels stay inside the diagram and clear of each other, the points and the wedges', () => {
  const { font } = layout();
  const phone = mediaBlock(css, '(max-width: 560px)');
  const r = { pt: Number(/\.doc svg \.pt circle \{ r: (\d+)px; \}/.exec(phone)[1]), hi: Number(/\.doc svg \.pt\.hi circle \{ r: (\d+)px; \}/.exec(phone)[1]) };
  const hit = (a, b) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
  for (const d of diagrams) {
    // Points, with their phone radius under 561 px.
    const points = [...d.body.matchAll(/<g class="pt( hi)?">([\s\S]*?)<\/g>/g)].flatMap((g) =>
      [...g[2].matchAll(/<circle cx="([\d.]+)" cy="([\d.]+)" r="([\d.]+)"\/>/g)].map((c) => ({ hi: !!g[1], cx: +c[1], cy: +c[2], r: +c[3] })));
    // Straight edges of every path (M x y L x y … Z).
    const edges = [...d.body.matchAll(/<path d="([^"]+)"/g)].flatMap((p) => {
      const v = [...p[1].matchAll(/[ML]\s*(-?[\d.]+)[ ,](-?[\d.]+)/g)].map((q) => [+q[1], +q[2]]);
      return v.map((a, i) => [a, v[(i + 1) % v.length]]);
    });
    assert.ok(points.length && edges.length, 'the diagram has points and wedges');
    for (const w of [320, 375, 768, 1400]) {
      const boxes = labelBoxes(d, w, font);
      for (const b of boxes) {
        const at = `at ${w} px "${b.text}" [${b.x0.toFixed(0)}–${b.x1.toFixed(0)}, ${b.y0.toFixed(0)}–${b.y1.toFixed(0)}]`;
        assert.ok(b.x0 >= 0 && b.x1 <= d.w && b.y0 >= 0 && b.y1 <= d.h, `${at} is inside the ${d.w}×${d.h} view`);
        for (const o of boxes) if (o !== b) assert.ok(!hit(b, o), `${at} clears "${o.text}"`);
        for (const p of points) {
          const rad = w <= 560 ? (p.hi ? r.hi : r.pt) : p.r;
          assert.ok(!hit(b, { x0: p.cx - rad, x1: p.cx + rad, y0: p.cy - rad, y1: p.cy + rad }), `${at} clears the point at ${p.cx},${p.cy}`);
        }
        for (const [a, z] of edges) {
          for (let i = 0; i <= 200; i++) {
            const x = a[0] + (z[0] - a[0]) * i / 200;
            const y = a[1] + (z[1] - a[1]) * i / 200;
            assert.ok(!(x > b.x0 && x < b.x1 && y > b.y0 && y < b.y1), `${at} clears the wedge edge through ${x.toFixed(0)},${y.toFixed(0)}`);
          }
        }
      }
    }
  }
});

test('diagram outlines keep one pixel and points stay visible on a phone', () => {
  assert.match(rule(css, '.doc figure svg path'), /vector-effect:\s*non-scaling-stroke/);
  const phone = mediaBlock(css, '(max-width: 560px)');
  const r = Number(/\.doc svg \.pt circle \{ r: (\d+)px; \}/.exec(phone)[1]);
  // 320 px: 264 px for a 560-unit viewBox.
  assert.ok(2 * r * 264 / 560 >= 5, 'dots at least 5 px across at 320 px');
});

test('the diagram’s name covers every label it draws', () => {
  for (const m of html.matchAll(/<svg\b([^>]*)>([\s\S]*?)<\/svg>/g)) {
    const name = /aria-label="([^"]+)"/.exec(m[1])?.[1].toLowerCase();
    assert.ok(name, 'the diagram has a name');
    for (const t of m[2].matchAll(/<text\b[^>]*>([^<]+)<\/text>/g)) {
      assert.ok(name.includes(t[1].toLowerCase()), `"${t[1]}" is in the name`);
    }
  }
});

// ---------- anchors and links ----------

test('every in-page anchor has a target, and the contents list every section', () => {
  const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
  for (const m of html.matchAll(/href="#([^"]*)"/g)) assert.ok(ids.has(m[1]), `#${m[1]} resolves`);
  const toc = /<nav class="toc"[\s\S]*?<\/nav>/.exec(html)[0];
  const listed = [...toc.matchAll(/href="#([^"]+)"/g)].map((m) => m[1]);
  const sections = [...html.matchAll(/<section id="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(listed, sections);
});

test('links into the app use only the queries it reads', () => {
  const app = read('src/app.js');
  for (const m of html.matchAll(/href="(\.\/[^"]*)"/g)) {
    const q = m[1].split('?')[1];
    if (!q) continue;
    for (const key of q.split('&').map((p) => p.split('=')[0])) {
      assert.match(app, new RegExp(`(?:params|searchParams)\\.has\\('${key}'\\)`), `${m[1]}: the app reads ?${key}`);
    }
  }
});

// ---------- the numbers the page cites ----------

const WORD = { two: 2, three: 3, four: 4, five: 5, six: 6 };
const n = (s) => (s in WORD ? WORD[s] : Number(s));
function said(re, what) {
  const m = html.match(re);
  assert.ok(m, `the page states ${what}`);
  return m.slice(1).map(n);
}

test('shadow solver numbers match src/solver.js', () => {
  const solver = read('src/solver.js');
  const big = Number(/export const BIG = ([\d.e]+);/.exec(solver)[1]);
  assert.equal(said(/(\d+) million pixels across/, 'the search square')[0] * 1e6, 2 * big);
  assert.equal(said(/no more than (\d+) in all/, 'the pair and triple search')[0], Number(/const SMALL_SEARCH = (\d+);/.exec(solver)[1]));
  const odd = said(/With (\w+) or more matches on different lines, the tool also leaves out/, 'odd one out')[0];
  assert.equal(odd, Number(/if \(constraints\.length < (\d+)\) return \[\];/.exec(solver)[1]));
  assert.equal(odd, Number(/if \(distinctMarks\(constraints, \d+\) < (\d+)\) return \[\];/.exec(solver)[1]));
});

test('perspective and lens numbers match src/vanish.js and src/lens.js', () => {
  const vanish = read('src/vanish.js');
  const lens = read('src/lens.js');
  const [groups, edges] = said(/up to (\w+) groups of at least (\w+) edges/, 'the automatic groups');
  assert.equal(groups, Number(/opt\.maxGroups \?\? (\d+)/.exec(vanish)[1]));
  assert.equal(edges, Number(/opt\.minCount \?\? (\d+)/.exec(vanish)[1]));
  assert.equal(said(/misses by more than (\d+)°/, 'the horizon lead')[0], Number(/opt\.minDeg \?\? (\d+)/.exec(vanish)[1]));
  assert.match(html, /<em>area lead<\/em>/, 'area leads are explained');
  assert.equal(said(/at least (\w+) long edges agree/, 'the lens edges')[0], Number(/opt\.minLines \?\? (\d+)/.exec(lens)[1]));
  assert.equal(said(/\|k1\| of ([\d.]+)/, 'the lens range')[0], Number(/opt\.kMax \?\? ([\d.]+)/.exec(lens)[1]));
});

test('file and AI numbers match src/metadata.js, src/detector.js and src/support.js', () => {
  const meta = read('src/metadata.js');
  assert.equal(said(/on a (\d+)-pixel grid/, 'the thumbnail grid')[0], Number(/THUMB_GRID = (\d+);/.exec(meta)[1]));
  assert.equal(said(/lead above ([\d.]+)\)/, 'the thumbnail lead')[0], Number(/THUMB_LIMITS = \{[^}]*score: ([\d.]+)/.exec(meta)[1]));
  const det = read('src/detector.js');
  const block = (name) => new RegExp(`export const ${name} = \\{[\\s\\S]*?\\n\\};`).exec(det)[0];
  const bytesOf = (name) => Number(/\n  bytes: (\d+),/.exec(block(name))[1]);
  const probeOf = (name) => Number(/probe: \{[^}]*bytes: (\d+)/.exec(block(name))[1]);
  const wasm = Number(/bytes: (\d+), \/\/ of the wasm file/.exec(det)[1]);
  const [model, second, runtime] = said(/about (\d+)&nbsp;MB for the first model, (\d+)&nbsp;MB for the second and (\d+)&nbsp;MB for the runtime/, 'the download sizes');
  assert.equal(model, Math.round(bytesOf('MODEL') / 1e6));
  assert.equal(second, Math.round(bytesOf('SECOND') / 1e6));
  assert.equal(runtime, Math.round(wasm / 1e6));
  // The total, to the nearest 10 MB, wherever the app or its docs state it.
  const download = Math.round((bytesOf('MODEL') + bytesOf('SECOND') + wasm + probeOf('MODEL') + probeOf('SECOND')) / 1e7) * 10;
  assert.equal(said(/it downloads about (\d+)&nbsp;MB once/, 'the total download')[0], download);
  for (const f of ['README.md', 'index.html', 'src/app.js', 'src/plain.js', 'src/cards.js']) {
    const sizes = [...read(f).matchAll(/(?:about|About|one‑time) (\d+) MB(?! over the wire| more)/g)].map((m) => Number(m[1])).filter((n) => n >= 50);
    assert.ok(sizes.length > 0, `${f} states the AI download`);
    assert.ok(sizes.every((n) => n === download), `${f} states ${sizes.join(', ')} MB, not ${download}`);
  }
  // With the first model and runtime already cached, only the second is new.
  assert.equal(Number(/about (\d+) MB more/.exec(read('README.md'))[1]), Math.round(bytesOf('SECOND') / 1e6));
  const sup = read('src/support.js');
  const acc = (k) => Number(new RegExp(`${k}: (\\d+)`).exec(sup)[1]);
  const [caught, total, flagged, real] = said(/caught (\d+) of (\d+) AI images and flagged (\d+) of (\d+) genuine/, 'the AI test');
  assert.deepEqual([caught, total, flagged, real], [acc('aiCaught'), acc('aiTotal'), acc('realFlagged'), acc('realTotal')]);
  assert.deepEqual(said(/caught (\d+) of (\d+) ChatGPT/, 'the ChatGPT result'), [acc('gptCaught'), acc('gptTotal')]);
});

test('the methods the page names by author are in its references', () => {
  const refs = /<section id="refs">[\s\S]*?<\/section>/.exec(html)[0];
  for (const who of ['Kee', 'O\'Brien', 'Fitzgibbon', 'Grompone von Gioi', 'Immerkær']) assert.ok(refs.includes(who), who);
  assert.match(html, /Immerkær['’]s fast noise estimator/);
});
