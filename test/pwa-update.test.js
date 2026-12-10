// The update pill wakes the newest waiting service worker. A version that
// installs while the pill is already showing replaces the one it was made
// for, which is then redundant and would ignore the message. src/pwa.js runs
// here against a stub service worker container.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const listeners = (o) => {
  o.on = {};
  o.addEventListener = (t, f) => { (o.on[t] ||= []).push(f); };
  o.removeEventListener = (t, f) => { o.on[t] = (o.on[t] || []).filter((g) => g !== f); };
  o.fire = (t, e = {}) => { for (const f of [...(o.on[t] || [])]) f(e); };
  return o;
};

const worker = (name) => listeners({ name, state: 'installing', sent: [], postMessage(m) { this.sent.push(m); } });

test('the pill wakes the newest waiting worker, not the one it was made for', async () => {
  const first = worker('first');
  first.state = 'installed';
  const reg = listeners({ waiting: first, installing: null, update: async () => {} });
  const container = listeners({ controller: {}, register: async () => reg });
  Object.defineProperty(globalThis, 'navigator', { value: { serviceWorker: container }, configurable: true, writable: true });
  globalThis.window = listeners({ isSecureContext: true });
  // Events as the browser runs them: dispatchEvent is false once a listener cancels.
  window.dispatchEvent = (e) => { window.fire(e.type, e); return !e.defaultPrevented; };
  let hold = 0;
  window.addEventListener('pwa-reload', (e) => { if (hold > 0) { hold--; e.preventDefault(); } });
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

  // A newer version installs while the pill shows; the first is now redundant.
  const second = worker('second');
  reg.installing = second;
  reg.fire('updatefound');
  second.state = 'installed';
  first.state = 'redundant';
  reg.waiting = second;
  reg.installing = null;
  second.fire('statechange');
  assert.equal(bar.kids.length, 1, 'still one pill');

  // The app holds the first tap (unsaved marks): nothing is woken, the pill stays live.
  hold = 1;
  pill.fire('click');
  assert.deepEqual(second.sent, [], 'a held tap wakes nothing');
  assert.equal(pill.disabled, false);
  container.fire('controllerchange');
  assert.equal(reloads, 0, 'a held tap never reloads');

  pill.fire('click');
  assert.deepEqual(second.sent, [{ type: 'skip-waiting' }]);
  assert.deepEqual(first.sent, []);
  assert.equal(pill.disabled, true);

  // Tapped, but the version it woke was replaced before taking over: the
  // pill comes back for the next one and wakes that.
  const third = worker('third');
  reg.installing = third;
  reg.fire('updatefound');
  third.state = 'installed';
  reg.waiting = third;
  third.fire('statechange');
  assert.equal(pill.disabled, false);
  pill.fire('click');
  assert.deepEqual(third.sent, [{ type: 'skip-waiting' }]);
  assert.equal(second.sent.length, 1);

  container.fire('controllerchange');
  assert.equal(reloads, 1);
});
