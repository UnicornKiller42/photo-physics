// The update pill when another tab (or window of the installed app) taps its
// own pill first: the new version activates and takes this page over too,
// with nothing left waiting. A tap here must still reload, not post
// skip-waiting to the already active worker (which ignores it) and then wait
// for a controllerchange that never comes, leaving a dead, disabled pill.
// src/pwa.js runs against a stub service worker container, as in
// test/pwa-update.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const listeners = (o) => {
  o.on = {};
  o.addEventListener = (t, f) => { (o.on[t] ||= []).push(f); };
  o.removeEventListener = (t, f) => { o.on[t] = (o.on[t] || []).filter((g) => g !== f); };
  o.fire = (t, e = {}) => { for (const f of [...(o.on[t] || [])]) f(e); };
  return o;
};

test('a version another tab already activated: the tap reloads at once', async () => {
  const next = listeners({ state: 'installed', sent: [], postMessage(m) { this.sent.push(m); } });
  const reg = listeners({ waiting: next, installing: null, active: {}, update: async () => {} });
  const container = listeners({ controller: {}, register: async () => reg });
  Object.defineProperty(globalThis, 'navigator', { value: { serviceWorker: container }, configurable: true, writable: true });
  globalThis.window = listeners({ isSecureContext: true });
  window.dispatchEvent = (e) => { window.fire(e.type, e); return !e.defaultPrevented; };
  const bar = { kids: [], append(n) { this.kids.push(n); } };
  globalThis.document = listeners({
    readyState: 'complete',
    visibilityState: 'visible',
    querySelector: (q) => (q === '.topbar .brand' ? bar : null),
    createElement: () => listeners({ disabled: false, setAttribute() {} }),
  });
  let reloads = 0;
  globalThis.location = { reload: () => { reloads++; } };

  await import('../src/pwa.js');
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(bar.kids.length, 1, 'an update gets the pill');
  const pill = bar.kids[0];

  // Another tab woke it: it activates and takes this page over as well.
  next.state = 'activated';
  reg.waiting = null;
  reg.active = next;
  container.controller = next;
  container.fire('controllerchange');
  assert.equal(reloads, 0, 'this page is not reloaded under the person');

  pill.fire('click');
  assert.equal(reloads, 1, 'the tap reloads into the new version');
  assert.deepEqual(next.sent, [], 'nothing is posted to the active worker');
});
