// The boot check in index.html: when src/app.js never starts (a module graph
// that fails to link because the browser mixed cached and new files), it
// fetches the startup modules again past the HTTP cache and reloads, once per
// session, and otherwise shows a message instead of a blank page. A normal
// start must cost nothing: no fetch, no reload.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const root = new URL('../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');
const index = read('index.html');
const BASE = 'https://example.test/photo-physics/';

// The one classic inline script (no src, no type).
const inline = [...index.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);

test('index.html has one inline boot check, ahead of the module scripts', () => {
  assert.equal(inline.length, 1);
  const at = index.indexOf('<script>');
  const firstModule = index.indexOf('<script type="module"');
  assert.ok(at > 0 && at < firstModule, 'the boot check runs before any module script');
  assert.ok(at < index.indexOf('</head>'), 'the boot check sits in <head>');
  assert.doesNotThrow(() => new vm.Script(inline[0]), 'the boot check parses');
  assert.doesNotMatch(index, /http-equiv="Content-Security-Policy"/i, 'a CSP would block the inline boot check');
});

test('src/app.js marks <html> as booted at the top level, once set up', () => {
  const app = read('src/app.js');
  const lines = app.split('\n');
  const at = lines.findIndex((l) => l === "document.documentElement.setAttribute('data-booted', '');");
  assert.ok(at > 0, 'src/app.js sets data-booted as a top-level statement');
  assert.ok(at > lines.findIndex((l) => l === 'renderVerdict();'), 'after the first render');
  assert.ok(lines.length - at < 15, 'near the end of the setup');
});

// ---------- a small page to run the script in ----------

const startup = () => {
  const urls = [];
  for (const [, href] of index.matchAll(/rel="modulepreload" href="([^"]+)"/g)) urls.push({ href: new URL(href, BASE).href });
  for (const [, src] of index.matchAll(/<script type="module" src="([^"]+)"/g)) urls.push({ src: new URL(src, BASE).href });
  return urls;
};

function page({ storage = 'ok', fetchOk = true, retried = false } = {}) {
  const listeners = { window: {}, document: {} };
  const on = (where) => (type, fn) => { (listeners[where][type] ||= []).push(fn); };
  const fire = (where, type, ev = {}) => { for (const fn of listeners[where][type] || []) fn(ev); };
  const timers = [];
  const attrs = new Set();
  const store = new Map(retried ? [['pp-boot-retry', '1']] : []);
  const log = { fetched: [], reloads: 0, appended: [] };
  const body = { appendChild: (el) => log.appended.push(el) };
  const element = (tag) => {
    const kids = [];
    const el = {
      tag, style: {}, attrs: {}, kids, textContent: '', disabled: false, handlers: {},
      setAttribute: (k, v) => { el.attrs[k] = v; },
      appendChild: (c) => kids.push(c),
      addEventListener: (t, fn) => { el.handlers[t] = fn; },
    };
    return el;
  };
  const sessionStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { if (storage === 'full') throw new Error('QuotaExceededError'); store.set(k, String(v)); },
    removeItem: (k) => { store.delete(k); },
  };
  const win = {
    addEventListener: on('window'),
    get sessionStorage() { if (storage === 'blocked') throw new Error('SecurityError'); return sessionStorage; },
  };
  const context = {
    window: win,
    document: {
      documentElement: { hasAttribute: (a) => attrs.has(a), setAttribute: (a) => attrs.add(a) },
      body,
      addEventListener: on('document'),
      querySelectorAll: () => startup(),
      getElementById: (id) => log.appended.find((el) => el.id === id) || null,
      createElement: element,
    },
    location: { reload: () => { log.reloads += 1; } },
    fetch: (url, opts) => {
      log.fetched.push({ url, cache: opts && opts.cache });
      return fetchOk ? Promise.resolve({ ok: true, status: 200 }) : Promise.reject(new TypeError('Failed to fetch'));
    },
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); },
    Promise, Error, TypeError,
  };
  vm.createContext(context);
  vm.runInContext(inline[0], context);
  const settle = async () => {
    while (timers.length) timers.shift().fn();
    for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
  };
  return {
    log, store,
    boot: () => attrs.add('data-booted'),
    linkError: () => fire('window', 'error', { message: "SyntaxError: The requested module './plain.js' does not provide an export named 'x'" }),
    domReady: async () => { fire('document', 'DOMContentLoaded'); await settle(); },
    loaded: async () => { fire('window', 'load'); await settle(); },
  };
}

test('a normal start fetches nothing and never reloads', async () => {
  const p = page();
  p.boot();
  await p.domReady();
  await p.loaded();
  assert.deepEqual(p.log.fetched, []);
  assert.equal(p.log.reloads, 0);
  assert.deepEqual(p.log.appended, []);
});

test('a start after a recovery clears the once-per-session mark', async () => {
  const p = page({ retried: true });
  p.boot();
  await p.domReady();
  await p.loaded();
  assert.equal(p.store.has('pp-boot-retry'), false);
  assert.equal(p.log.reloads, 0);
});

test('a failed link refreshes every startup module past the cache, then reloads once', async () => {
  const p = page();
  p.linkError();
  await p.domReady();
  const want = startup().map((e) => e.href || e.src);
  const unique = [...new Set(want)];
  assert.deepEqual(p.log.fetched.map((f) => f.url).sort(), unique.sort(), 'each module fetched once');
  assert.ok(p.log.fetched.some((f) => f.url === `${BASE}src/app.js`));
  assert.ok(p.log.fetched.some((f) => f.url === `${BASE}src/pwa.js`));
  assert.ok(p.log.fetched.every((f) => f.cache === 'reload'));
  assert.equal(p.log.reloads, 1);
  assert.equal(p.store.get('pp-boot-retry'), '1');
  await p.loaded();
  assert.equal(p.log.reloads, 1, 'the load check does not reload again');
});

test('a start that silently never happened is caught after load', async () => {
  const p = page();
  await p.domReady();
  assert.equal(p.log.reloads, 0, 'without an error, DOMContentLoaded alone does not decide');
  await p.loaded();
  assert.equal(p.log.reloads, 1);
});

test('a second failure in the same session shows a message instead of looping', async () => {
  const p = page({ retried: true });
  p.linkError();
  await p.domReady();
  assert.equal(p.log.reloads, 0);
  assert.deepEqual(p.log.fetched, []);
  assert.equal(p.log.appended.length, 1);
  const box = p.log.appended[0];
  assert.equal(box.attrs.role, 'alert');
  const [text, button] = box.kids;
  assert.match(text.textContent, /didn’t start/);
  assert.equal(button.type, 'button');
  // The button is the person's own choice, so it may refresh and reload again.
  button.handlers.click();
  await new Promise((r) => setImmediate(r));
  assert.equal(button.disabled, true);
  assert.equal(p.log.reloads, 1);
  assert.ok(p.log.fetched.length > 0);
});

test('offline, the refresh fails and the message shows rather than a reload', async () => {
  const p = page({ fetchOk: false });
  p.linkError();
  await p.domReady();
  assert.equal(p.log.reloads, 0);
  assert.equal(p.log.appended.length, 1);
});

test('without session storage there is no automatic reload, so it cannot loop', async () => {
  for (const storage of ['blocked', 'full']) {
    const p = page({ storage });
    p.linkError();
    await p.domReady();
    assert.equal(p.log.reloads, 0, storage);
    assert.deepEqual(p.log.fetched, [], storage);
    assert.equal(p.log.appended.length, 1, storage);
  }
});
