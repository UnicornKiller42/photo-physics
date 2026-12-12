// Phone checks from a mobile-web review, read from style.css, doc.css and
// index.html as text: scrolling surfaces outside the photo still let the
// page be pinch-zoomed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = (f) => readFileSync(new URL(f, root), 'utf8');
const css = read('style.css');
const docCss = read('doc.css');
const html = read('index.html');

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// The body of the first rule whose selector list is exactly `sel`.
function rule(src, sel) {
  const m = src.match(new RegExp(`(^|[}\\n])\\s*${esc(sel)}\\s*\\{([^}]*)\\}`));
  assert.ok(m, `has a rule for ${sel}`);
  return m[2];
}

test('the findings panel and the examples page can be pinch-zoomed', () => {
  // touch-action: pan-y alone rules out pinch-zoom; in the installed app
  // there is no browser zoom menu to fall back on.
  for (const sel of ['.panel-scroll', '.gallery']) {
    assert.match(rule(css, sel), /touch-action: pan-y pinch-zoom;/, sel);
  }
});

test('no pan-only touch-action outside the photo, where the page could otherwise zoom', () => {
  for (const [name, text] of [['style.css', css], ['doc.css', docCss]]) {
    const src = text.replace(/\/\*[\s\S]*?\*\//g, '');
    for (const m of src.matchAll(/(?:^|[}\n])([^{}]*)\{([^}]*)\}/g)) {
      const ta = m[2].match(/touch-action:\s*([^;]+);/);
      if (!ta || !/\bpan-[xy]\b/.test(ta[1]) || /pinch-zoom/.test(ta[1])) continue;
      // The start page sits inside the stage, whose touch-action: none already
      // rules pinch out for it (pinch-zoom is the viewport's, so every
      // ancestor counts); its pan-y only gives back the vertical scroll.
      assert.equal(m[1].trim(), '.empty', `${name}: ${m[1].trim()} { touch-action: ${ta[1]} }`);
    }
  }
  const stage = html.indexOf('<section class="stage" id="stage"');
  const empty = html.indexOf('<div class="empty" id="empty">');
  assert.ok(stage >= 0 && empty > stage && empty < html.indexOf('</section>', stage), 'the start page is inside the stage');
});
