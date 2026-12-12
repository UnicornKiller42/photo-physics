// Installs the service worker (../sw.js) so the app opens offline, and shows
// a small "Updated, reload" pill in the top bar when a newer version is ready.
// Without a tap, the new version takes over the next time the app is opened.
//
// The pill only reloads when tapped, and the app may hold that once while
// marks changed by hand are unsaved (src/app.js, 'pwa-reload'). A page that
// already runs the version a new worker brings (it came from the network
// after a push) wakes that worker by itself, with no pill and no reload. A
// page left on an older version, because another tab or window woke a newer
// one, gets the pill; until it reloads, sw.js keeps serving it the modules of
// the version it started with.
//
// A page back from the back/forward cache was not an open page to sw.js
// while it was away, so a tidy-up may have dropped its pin, or its version's
// cache. It names its version to the worker again; if that version's cache is
// gone, it gets the pill, since its later modules could only come from
// another version now. The worker looks again once the pin is in, and answers
// 'lost' when a tidy-up dropped the cache just before: that also gets the pill.

import { SHELL_VERSION } from './version.js';

const sw = 'serviceWorker' in navigator ? navigator.serviceWorker : null;

if (sw && window.isSecureContext) {
  if (document.readyState === 'complete') register();
  else window.addEventListener('load', register, { once: true });
  window.addEventListener('pageshow', (e) => {
    if (e && e.persisted) restored();
  });
  sw.addEventListener('message', (e) => {
    const d = e && e.data;
    if (d && d.type === 'lost' && d.version === SHELL_VERSION) show(null, null);
  });
  // Messages from the worker wait for this until the page has loaded.
  if (typeof sw.startMessages === 'function') sw.startMessages();
}

async function register() {
  let reg;
  try {
    reg = await sw.register(new URL('../sw.js', import.meta.url));
  } catch {
    return; // offline use is a bonus; the app works without it
  }
  noteCache();

  // Only an update (a page already controlled) gets the pill, not the first install.
  if (reg.waiting && sw.controller) offer(reg.waiting, reg);
  let watched = null;
  const watch = (next) => {
    if (!next || next === watched) return;
    watched = next;
    next.addEventListener('statechange', () => {
      if (next.state === 'installed' && sw.controller) offer(next, reg);
    });
  };
  // The browser checks for a new sw.js on the navigation itself, so a new
  // version is often already installing here, its updatefound long gone.
  watch(reg.installing);
  reg.addEventListener('updatefound', () => watch(reg.installing));

  // An installed app on a phone can stay open for days: look again on return.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') reg.update().catch(() => {});
    else noteCache();
  });
}

// The newest version a worker has installed, as sw.js notes it in Cache
// Storage; null when that cannot be read.
async function installedVersion() {
  try {
    const cache = await caches.open('photo-physics-meta');
    const res = await cache.match(new URL('../__meta/latest', import.meta.url).href);
    return res ? await res.json() : null;
  } catch {
    return null;
  }
}
const canAsk = () => typeof caches !== 'undefined' && !!caches;

// Whether this page's own version is in Cache Storage: true, false, or null
// when that cannot be read (private modes, a full or broken disk). Never throws.
// It looks for a file in it, not just the name: a cache the browser evicted
// can come back empty, and an empty cache is not this version.
const OWN_CACHE = `photo-physics-shell-${SHELL_VERSION}`;
const OWN_FILE = new URL('./version.js', import.meta.url).href;
async function ownCacheThere() {
  if (!canAsk()) return null;
  try {
    return !!(await caches.match(OWN_FILE, { cacheName: OWN_CACHE }));
  } catch {
    return null;
  }
}
// Seen at least once: only a cache that was there and went away means this
// page lost its version (one never stored, as while an install fails, does
// not: then the page has always loaded its modules from the network).
let hadCache = false;
function noteCache() {
  ownCacheThere().then((there) => {
    if (there) hadCache = true;
  });
}

async function restored() {
  const ctl = sw && sw.controller;
  if (!ctl) return;
  const there = await ownCacheThere();
  if (there === false) {
    if (hadCache) show(null, null);
    return;
  }
  try {
    ctl.postMessage({ type: 'pin', version: SHELL_VERSION });
  } catch { /* the worker is going away: the next one has the note */ }
  if (there) hadCache = true;
}

let reloading = false;
let reloaded = false;
let woke = false;
// A page without a worker at first is taken over by the first install
// (clients.claim()): that is not a new version.
let controlled = !!sw?.controller;
sw?.addEventListener('controllerchange', () => {
  if (reloading) {
    // Once: a second change before the page unloads must not reload again.
    if (!reloaded) location.reload();
    reloaded = true;
    return;
  }
  noteCache();
  if (!controlled) {
    controlled = true;
    // Its startup modules came from the network, past sw.js, so sw.js has
    // no pin for it: name its version, or a later tidy-up drops its cache.
    try {
      sw.controller?.postMessage({ type: 'pin', version: SHELL_VERSION });
    } catch { /* the worker is going away */ }
    return;
  }
  if (woke) {
    woke = false; // this page woke it and already runs it
    return;
  }
  // Another tab or window woke a new version: this page now runs an older one.
  if (!canAsk()) {
    show(null, null);
    return;
  }
  installedVersion().then((v) => {
    if (v !== SHELL_VERSION) show(null, null);
  });
});

// One pill, however many versions install while the app stays open. It
// always wakes the newest waiting worker: an older one is redundant by then
// and would ignore the message.
let pill = null;
let offered = null;
let offeredReg = null;
function offer(worker, reg) {
  if (!canAsk()) {
    show(worker, reg);
    return;
  }
  installedVersion().then((v) => {
    if (v === SHELL_VERSION && reg.waiting === worker) {
      // Nothing changes for this page: let the new worker take over quietly.
      woke = true;
      worker.postMessage({ type: 'skip-waiting' });
    } else {
      show(worker, reg);
    }
  });
}

function show(worker, reg) {
  if (worker) offered = worker;
  if (reg) offeredReg = reg;
  if (pill) {
    pill.disabled = false;
    return;
  }
  pill = document.createElement('button');
  pill.type = 'button';
  pill.className = 'pwa-pill';
  pill.setAttribute('aria-label', 'Updated. Reload to use the new version.');
  pill.innerHTML = 'Updated,<span>reload</span>';
  pill.addEventListener('click', () => {
    // The app may hold the reload once, while marks changed by hand are
    // unsaved (src/app.js): it says so, and a second tap reloads.
    if (!window.dispatchEvent(new CustomEvent('pwa-reload', { cancelable: true }))) return;
    reloading = true;
    pill.disabled = true;
    const next = offeredReg?.waiting || (offered?.state === 'installed' ? offered : null);
    // Nothing waits when another tab or window already woke this version: it
    // controls this page too by now, so no controllerchange will come and a
    // reload is all that is left.
    if (next) next.postMessage({ type: 'skip-waiting' });
    else location.reload();
  });
  // Its place is the top bar, after the app's name (style.css): never over
  // the photo, the hint or the sheet.
  (document.querySelector('.topbar .brand') || document.querySelector('.topbar') || document.body).append(pill);
  // The app says it once in its live region (src/app.js); focus stays put.
  window.dispatchEvent(new CustomEvent('pwa-shown'));
}
