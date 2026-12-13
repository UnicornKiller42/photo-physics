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

export const countMarks = (a) => (a?.shadows?.length || 0) + (a?.reflections?.length || 0)
  + (a?.lineGroups || []).reduce((n, g) => n + (g.lines?.length || 0), 0);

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
 * Keep the photo's marks, at most KEEP_MAX photos. No marks drops the entry;
 * marks still as the photo came (`changed` false) leave it. Full or blocked
 * storage keeps nothing, quietly.
 */
export function saveKept(state, serialize, changed, store = local(), now = Date.now()) {
  const hash = state?.hashDone && state.hash;
  if (!hash || !store || typeof serialize !== 'function') return false;
  const key = PREFIX + hash;
  try {
    const data = analysisOf(state, serialize);
    if (!countMarks(data)) { store.removeItem(key); return false; }
    if (!changed) return false;
    const old = entries(store).filter((e) => e.k !== key);
    for (const e of old.slice(0, Math.max(0, old.length - KEEP_MAX + 1))) store.removeItem(e.k);
    store.setItem(key, JSON.stringify({ at: now, analysis: data }));
    return true;
  } catch {
    return false;
  }
}

/** What to offer back for the photo on screen, { n, json }, or null. */
export function pendingRestore(state, serialize, store = local()) {
  const hash = state?.hashDone && state.hash;
  const kept = readKept(hash, store);
  const n = countMarks(kept);
  try {
    return n && kept.image?.sha256 === hash && marksOf(kept) !== marksOf(analysisOf(state, serialize)) ? { n, json: JSON.stringify(kept) } : null;
  } catch {
    return null;
  }
}

let pill = null;
let timer = 0;
// The Clear all pill in src/app.js takes this one's place.
export function hide() {
  clearTimeout(timer);
  pill?.remove();
  pill = null;
}

/** Offer the kept marks in a pill over the photo; `restore` gets them as an analysis file. */
export function offer(state, serialize, restore, say, store = local(), doc = globalThis.document) {
  hide();
  const p = pendingRestore(state, serialize, store);
  if (!p || !doc) return null;
  const make = (tag, cls, text) => Object.assign(doc.createElement(tag), { className: cls, textContent: text });
  pill = make('div', 'undo-pill', '');
  const t = make('span', 'undo-text', `Restore your ${p.n} mark${p.n === 1 ? '' : 's'} from earlier?`);
  const b = make('button', 'undo-btn', 'Restore');
  b.type = 'button';
  b.addEventListener('click', () => {
    hide();
    restore(new Blob([p.json], { type: 'application/json' }));
  });
  pill.append(t, b);
  const h = doc.getElementById('hint');
  if (h && !h.hidden) pill.style.top = `${h.offsetTop + h.offsetHeight + 8}px`;
  doc.getElementById('stage')?.append(pill);
  say?.(`${t.textContent} Restore is above the photo for a few seconds.`);
  // It stays while its button has focus.
  const later = () => {
    if (pill?.contains(doc.activeElement)) timer = setTimeout(later, 15000);
    else hide();
  };
  timer = setTimeout(later, 15000);
  return pill;
}

/** The notice for the note ('8064×6048', or a size in bytes) a crashed start left. */
export function crashText(v) {
  const s = String(v);
  const n = /^\d+$/.test(s) ? Number(s) : 0;
  return `The last photo (${n ? `${(n / 1e6).toFixed(n < 1e7 ? 1 : 0)} MB` : s.slice(0, 40)}) may have been too large for this device's memory. Try a smaller copy, or a computer.`;
}

/** The photo sw.js kept from the share sheet, as a File, with the entry gone; null without one. */
export async function takeShared(cs = globalThis.caches, base = new URL('../', import.meta.url)) {
  const res = await (await cs.open(SHARE_CACHE)).match(new URL('__share/photo', base).href);
  await cs.delete(SHARE_CACHE);
  if (!res) return null;
  const blob = await res.blob();
  let name = '';
  try { name = decodeURIComponent(res.headers.get('x-name') || ''); } catch { /* broken name */ }
  return new File([blob], name || 'Shared photo', { type: blob.type || res.headers.get('content-type') || '' });
}

/** Photos handed to the app (?shared from Android, or launchQueue) go to `open`. */
export async function incoming(open, say, w = globalThis.window) {
  w.launchQueue?.setConsumer?.(async (p) => {
    const f = await p?.files?.[0]?.getFile?.();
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
