// Head metadata and a few screen-reader details of the two static pages.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');
const pages = { 'index.html': read('index.html'), 'how-it-works.html': read('how-it-works.html') };
const SITE = 'https://unicornkiller42.github.io/photo-physics/';

for (const [name, html] of Object.entries(pages)) {
  test(`${name}: install and sharing metadata`, () => {
    assert.match(html, /<html lang="en">/);
    assert.match(html, /<link rel="manifest" href="manifest\.webmanifest">/, 'links the manifest so the page can be installed');
    assert.match(html, /<link rel="apple-touch-icon" href="icons\/apple-touch-icon\.png">/);
    assert.match(html, /<meta name="description" content="[^"]{50,}">/);
    const viewport = html.match(/<meta name="viewport" content="([^"]*)">/)[1];
    assert.doesNotMatch(viewport, /user-scalable\s*=\s*(no|0)|maximum-scale/, 'pinch zoom stays allowed');
    assert.match(html, /<meta name="theme-color" media="\(prefers-color-scheme: light\)"/);
    assert.match(html, /<meta name="theme-color" media="\(prefers-color-scheme: dark\)"/);
    for (const p of ['og:title', 'og:description', 'og:url', 'og:image', 'og:image:alt']) {
      assert.match(html, new RegExp(`<meta property="${p}" content="[^"]+">`), p);
    }
    const canonical = html.match(/<link rel="canonical" href="([^"]+)">/)[1];
    const ogUrl = html.match(/<meta property="og:url" content="([^"]+)">/)[1];
    assert.equal(ogUrl, canonical);
    assert.ok(canonical.startsWith(SITE));
    const img = html.match(/<meta property="og:image" content="([^"]+)">/)[1];
    assert.ok(img.startsWith(SITE), 'og:image is an absolute URL on the site');
    assert.ok(existsSync(new URL(img.slice(SITE.length), root)), `${img} exists in the repo`);
  });

  test(`${name}: aria id references resolve and new tabs are safe`, () => {
    // Ids app.js creates at run time.
    const runtime = new Set(['sumTitle', 'cmpTitle']);
    const ids = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
    for (const m of html.matchAll(/aria-(?:labelledby|describedby|controls)="([^"]+)"/g)) {
      for (const id of m[1].split(/\s+/)) assert.ok(ids.has(id) || runtime.has(id), `aria reference #${id} exists`);
    }
    for (const m of html.matchAll(/<a\b[^>]*target="_blank"[^>]*>/g)) assert.match(m[0], /rel="[^"]*noopener/);
  });
}

test('the "tolerance" column hint is not read into the heading name', () => {
  const html = pages['index.html'];
  const hints = [...html.matchAll(/<span class="label-hint"[^>]*>/g)];
  assert.ok(hints.length >= 2);
  for (const m of hints) assert.match(m[0], /aria-hidden="true"/);
});
