// Installs the service worker (../sw.js) so the app opens offline, and shows
// a small "Updated, reload" pill in the top bar when a newer version is ready.
// Without a tap, the new version takes over the next time the app is opened.

const sw = 'serviceWorker' in navigator ? navigator.serviceWorker : null;

if (sw && window.isSecureContext) {
  if (document.readyState === 'complete') register();
  else window.addEventListener('load', register, { once: true });
}

async function register() {
  let reg;
  try {
    reg = await sw.register(new URL('../sw.js', import.meta.url));
  } catch {
    return; // offline use is a bonus; the app works without it
  }

  // Only an update (a page already controlled) gets the pill, not the first install.
  if (reg.waiting && sw.controller) offer(reg.waiting, reg);
  reg.addEventListener('updatefound', () => {
    const next = reg.installing;
    next?.addEventListener('statechange', () => {
      if (next.state === 'installed' && sw.controller) offer(next, reg);
    });
  });

  // An installed app on a phone can stay open for days: look again on return.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') reg.update().catch(() => {});
  });
}

let reloading = false;
sw?.addEventListener('controllerchange', () => {
  if (reloading) location.reload();
});

// One pill, however many versions install while the app stays open. It
// always wakes the newest waiting worker: an older one is redundant by then
// and would ignore the message.
let pill = null;
let offered = null;
let offeredReg = null;
function offer(worker, reg) {
  offered = worker;
  offeredReg = reg;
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
    const next = offeredReg?.waiting || (offered.state === 'installed' ? offered : null);
    // Nothing waits when another tab or window already woke this version: it
    // controls this page too by now, so no controllerchange will come and a
    // reload is all that is left.
    if (next) next.postMessage({ type: 'skip-waiting' });
    else location.reload();
  });
  // Its place is the top bar, after the app's name (style.css): never over
  // the photo, the hint or the sheet.
  (document.querySelector('.topbar .brand') || document.querySelector('.topbar') || document.body).append(pill);
}
