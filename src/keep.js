// Loaded on demand by src/app.js. Marks kept in this browser, since iOS often
// discards a tab in the background and marking takes minutes: the marks as
// Save analysis writes them, in localStorage under the photo's SHA-256, never
// the photo or its name. Also the crash notice's words, and photos handed over
// by Android's share sheet (via sw.js) or a desktop's Open with (launchQueue).

export const PREFIX = 'pp-marks:';
export const KEEP_MAX = 5;
export const SHARE_CACHE = 'photo-physics-share';

const local = () => { try { return globalThis.localStorage || null; } catch { return null; } };

/** The marks as exportAnalysis in src/app.js builds them, without the file name. */
export function analysisOf(state, serialize) {
  const auto = state.auto?.groups ? state.auto.groups.filter((g) => g.flat && !g.vertical && g.vph).map((g) => ({ name: g.name, vph: g.vph }))
    : state.autoPending;
  return serialize({ name: null, w: state.w, h: state.h, hash: state.hash, constraints: state.constraints, groups: state.groups, reflections: state.reflections, autoGround: auto });
}

// Lists only: a damaged entry ('abc' as shadows, {} as groups) counts none.
const list = (v) => (Array.isArray(v) ? v : []);
export const countMarks = (a) => list(a?.shadows).length + list(a?.reflections).length
  + list(a?.lineGroups).reduce((n, g) => n + list(g?.lines).length, 0);

const marksOf = (a) => JSON.stringify([a.shadows, a.lineGroups?.filter((g) => g.lines?.length), a.reflections, a.detectedOnGround || null]);

/** Kept entries, oldest first. */
function entries(store) {
  const out = [];
  for (let i = 0; i < store.length; i++) {
    const k = store.key(i);
    if (!k?.startsWith(PREFIX)) continue;
    let at = 0;
    try { at = JSON.parse(store.getItem(k)).at || 0; } catch { /* damaged: goes first */ }
    out.push({ k, at });
  }
  return out.sort((a, b) => a.at - b.at);
}

export function readKept(hash, store = local()) {
  try {
    const v = hash && JSON.parse(store.getItem(PREFIX + hash));
    return v?.analysis && typeof v.analysis === 'object' ? v.analysis : null;
  } catch {
    return null;
  }
}

/**
 * Keep the photo's marks, at most KEEP_MAX photos. Only once the user has
 * changed them (`changed`), and never over marks still on offer. No marks
 * drops the entry only once marks were on screen since this page opened
 * it: On ground ticks alone are no marking. Full or blocked storage keeps nothing, quietly.
 */
export function saveKept(state, serialize, changed, store = local(), now = Date.now()) {
  const hash = state?.hashDone && state.hash;
  if (!changed || !hash || !store || typeof serialize !== 'function') return false;
  const key = PREFIX + hash;
  try {
    const data = analysisOf(state, serialize);
    const n = countMarks(data);
    if (n) mine = hash;
    if (hash === offered) return false;
    if (!n) { if (mine === hash) store.removeItem(key); return false; }
    const fresh = store.getItem(key) === null;
    const value = JSON.stringify({ at: now, analysis: data });
    // Write first, so a write that fails never costs older entries.
    if (!write(store, key, value)) return false;
    // Only a new photo can push out the oldest, so entries are read only then.
    if (fresh) {
      const old = entries(store).filter((e) => e.k !== key);
      for (const e of old.slice(0, Math.max(0, old.length - KEEP_MAX + 1))) store.removeItem(e.k);
    }
    return true;
  } catch {
    return false;
  }
}

const isQuota = (e) => e?.name === 'QuotaExceededError' || e?.name === 'NS_ERROR_DOM_QUOTA_REACHED' || e?.code === 22 || e?.code === 1014;

/**
 * setItem; when storage is full, our own older entries go one at a time,
 * oldest first, until the write fits. If it never fits they are put back, so
 * a failed write costs nothing. Other errors (storage blocked) and keys that
 * are not ours are left alone.
 */
function write(store, key, value) {
  const gone = [];
  for (;;) {
    try {
      store.setItem(key, value);
      return true;
    } catch (e) {
      const oldest = isQuota(e) && entries(store).find((x) => x.k !== key && !gone.some(([k]) => k === x.k));
      if (!oldest) break;
      gone.push([oldest.k, store.getItem(oldest.k)]);
      store.removeItem(oldest.k);
    }
  }
  for (const [k, v] of gone.reverse()) {
    try { if (v !== null) store.setItem(k, v); } catch { /* nothing more to do */ }
  }
  return false;
}

/** What to offer back for the photo on screen, { n, json }, or null. */
export function pendingRestore(state, serialize, store = local()) {
  const hash = state?.hashDone && state.hash;
  try {
    const kept = readKept(hash, store);
    const n = countMarks(kept);
    return n && kept.image?.sha256 === hash && marksOf(kept) !== marksOf(analysisOf(state, serialize)) ? { n, json: JSON.stringify(kept) } : null;
  } catch {
    return null;
  }
}

let pill = null;
let out = null; // where focus on the pill goes as it hides
let offered = null; // the hash whose marks are on offer: saveKept leaves them
let mine = null; // the last hash saved with marks on screen
/** True while the Restore pill is on screen. */
export const shown = () => !!pill;

/** Ends the offer: src/app.js calls it on each change to the marks and for another photo. */
export function hide() {
  const back = out?.();
  pill?.remove();
  pill = offered = out = null;
  back?.();
}

/**
 * Offer the kept marks in a pill over the photo, until used, dismissed or
 * hidden; `restore` gets them as an analysis file. Focus on a button the pill
 * takes with it goes to `back` (src/app.js: the open page's start).
 */
export function offer(state, serialize, restore, say, store = local(), doc = globalThis.document, back = null) {
  hide();
  const p = pendingRestore(state, serialize, store);
  if (!p || !doc) return null;
  const make = (tag, cls, text) => Object.assign(doc.createElement(tag), { className: cls, textContent: text });
  pill = make('div', 'undo-pill keep-pill', '');
  // Honest about the decline: the kept marks stay only until the next mark.
  const t = make('span', 'undo-text', `Restore your ${p.n} mark${p.n === 1 ? '' : 's'} from earlier? Marking again replaces ${p.n === 1 ? 'it' : 'them'}.`);
  const b = make('button', 'undo-btn', 'Restore');
  const x = make('button', 'undo-btn', 'Start fresh');
  b.type = x.type = 'button';
  b.addEventListener('click', () => {
    hide();
    // Marked as kept marks, so src/app.js does not word it as a file opened.
    restore(Object.assign(new Blob([p.json], { type: 'application/json' }), { kept: true }));
  });
  x.addEventListener('click', hide);
  pill.append(t, b, x);
  out = () => (pill.contains(doc.activeElement) ? back : null);
  offered = state.hash;
  const h = doc.getElementById('hint');
  if (h && !h.hidden) pill.style.top = `${h.offsetTop + h.offsetHeight + 8}px`;
  doc.getElementById('stage')?.append(pill);
  say?.(`${t.textContent} Restore and Start fresh are above the photo.`);
  return pill;
}

/** The notice for the note ('8064×6048', or a size in bytes) a crashed start left. */
export function crashText(v) {
  const s = String(v);
  const n = /^\d+$/.test(s) ? Number(s) : 0;
  // Under 1 MB in KB (or bytes), so a small photo never reads as 0.0 MB.
  const bytes = n < 1e3 ? `${n} byte${n === 1 ? '' : 's'}`
    : n < 999500 ? `${Math.round(n / 1e3)} KB`
      : `${(n / 1e6).toFixed(n < 9.95e6 ? 1 : 0)} MB`;
  return `The last photo (${n ? bytes : s.slice(0, 40)}) may have been too large for this device's memory. Try a smaller copy, or a computer.`;
}

/** The photo sw.js kept from the share sheet, as a File, with the entry gone; null without one. */
export async function takeShared(cs = globalThis.caches, base = new URL('../', import.meta.url)) {
  const res = await (await cs.open(SHARE_CACHE)).match(new URL('__share/photo', base).href);
  // Read before the cache goes, so its body is not dropped with it. The entry
  // goes even when the read fails, so a broken photo is not kept around.
  let blob;
  try { blob = await res?.blob(); } finally { await cs.delete(SHARE_CACHE); }
  if (!res) return null;
  let name = '';
  try { name = decodeURIComponent(res.headers.get('x-name') || ''); } catch { /* broken name */ }
  return new File([blob], name || 'Shared photo', { type: blob.type || res.headers.get('content-type') || '' });
}

/** Photos handed to the app (?shared from Android, or launchQueue) go to `open`. */
export async function incoming(open, say, w = globalThis.window) {
  w.launchQueue?.setConsumer?.(async (p) => {
    let f = null;
    try { f = await p?.files?.[0]?.getFile?.(); } catch {
      say('The photo could not be opened. Open it from Photo Physics instead.');
    }
    if (f) open(f);
  });
  const q = new URLSearchParams(w.location.search);
  if (!q.has('shared')) return;
  q.delete('shared');
  const rest = q.toString();
  w.history.replaceState(w.history.state, '', `${w.location.pathname}${rest ? `?${rest}` : ''}${w.location.hash}`);
  let f = null;
  try { f = await takeShared(w.caches); } catch { /* Cache Storage failed */ }
  if (f) open(f);
  else say('The shared photo could not be opened. Open it from Photo Physics instead.');
}
