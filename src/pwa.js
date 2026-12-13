// Installs the service worker (../sw.js) for offline use, and shows an
// "Updated, reload" pill in the top bar when a newer version is ready.
// Without a tap, the new version takes over on the next open.
//
// The app may hold the reload once while hand-made marks are unsaved
// (src/app.js, 'pwa-reload'). A page already running the new worker's version
// wakes it quietly, with no pill. A page left on an older version (another
// tab woke a newer one) gets the pill; until it reloads, sw.js keeps serving
// it the modules of its own version.
//
// A page back from the back/forward cache may have lost its pin or its
// version's cache to a tidy-up while away. It names its version again; if
// that cache is gone, or the worker answers 'lost', it gets the pill.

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
  // The navigation itself checks for a new sw.js: it may already be
  // installing, its updatefound long gone.
  watch(reg.installing);
  reg.addEventListener('updatefound', () => watch(reg.installing));

  // An installed app on a phone can stay open for days: look again on return.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') reg.update().catch(() => {});
    else noteCache();
  });
}

// The newest installed version, as sw.js notes it in Cache Storage, or null.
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

// Whether this page's version is in Cache Storage: true, false, or null when
// unreadable (private modes, broken disk). Never throws. It checks for a file,
// not the name: an evicted cache can come back empty.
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
// Only a cache that was there and went away means the page lost its version;
// one never stored (failed install) means modules came from the network.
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
// The first install's clients.claim() is not a new version.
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
    // Startup modules bypassed sw.js, so it has no pin: name the version, or
    // a later tidy-up drops its cache.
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

// One pill however many versions install. It wakes the newest waiting
// worker: an older one is redundant and would ignore the message.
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
    // The app may hold this once for unsaved marks; a second tap reloads.
    if (!window.dispatchEvent(new CustomEvent('pwa-reload', { cancelable: true }))) return;
    reloading = true;
    pill.disabled = true;
    const next = offeredReg?.waiting || (offered?.state === 'installed' ? offered : null);
    // If another tab already woke this version, nothing waits and no
    // controllerchange will come: just reload.
    if (next) next.postMessage({ type: 'skip-waiting' });
    else location.reload();
  });
  // In the top bar after the app's name: never over the photo or sheet.
  (document.querySelector('.topbar .brand') || document.querySelector('.topbar') || document.body).append(pill);
  // The app says it once in its live region (src/app.js); focus stays put.
  window.dispatchEvent(new CustomEvent('pwa-shown'));
}
