// Shareable output: a PNG report laid out as a document, and a versioned JSON
// file that reloads the exact analysis. See the design brief for the layout.

import { CHECKS, RANK, STATUS_WORD, RESERVED_LETTERS, graphemes, cleanText, clipText } from './plain.js';
import { glyph } from './glyphs.js';

export const FORMAT = 'photo-physics/1';

const MONO = 'ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, monospace';

/** SHA-256 of an ArrayBuffer, as lowercase hex. */
export async function sha256(buffer) {
  const d = await crypto.subtle.digest('SHA-256', buffer);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** The largest distance from the origin, in pixels, a saved point may have.
 * Far beyond any photo, and well inside the solver's working range (1e7). */
export const MAX_COORD = 1e6;

/** The most of each kind of mark an opened analysis may hold. Far more than
 * anyone marks by hand, and few enough that checking them stays quick. */
export const LIMITS = { shadows: 500, reflections: 40, lineGroups: 200, linesPerGroup: 30, lines: 300, detectedOnGround: 64 };

/** How many characters of the photo's name an opened analysis keeps. */
const FILE_NAME_LIMIT = 1000;

const pt = (p) => ({ x: round(p.x), y: round(p.y) });
// Kept within MAX_COORD, so a point is always written as a number (never
// null) and reads back.
const round = (v) => {
  const c = Math.min(MAX_COORD, Math.max(-MAX_COORD, v));
  return Number.isNaN(c) ? 0 : Math.round(c * 100) / 100;
};

/** Everything needed to reproduce an analysis, as plain JSON. */
export function serialize({ name, w, h, hash, constraints, groups, reflections, autoGround = null }) {
  return {
    format: FORMAT,
    created: new Date().toISOString(),
    image: { name, width: w, height: h, sha256: hash || null },
    shadows: constraints.map((k) => (k.type === 'attached'
      ? { kind: 'attached', point: pt(k.p), litSide: pt(k.n), tolerance: k.deg }
      : { kind: 'cast', shadow: pt(k.s), object: pt(k.o), tolerance: k.deg })),
    lineGroups: groups.map((g) => ({
      name: g.name,
      // The group's look, so it comes back in the colour it was drawn in.
      color: g.color,
      dots: !!g.dots,
      flat: !!g.flat,
      lines: g.segments.map((s) => ({ a: pt(s.a), b: pt(s.b), tolerance: s.deg })),
    })),
    reflections: reflections.map((r) => ({ object: pt(r.a), reflection: pt(r.b), tolerance: r.deg })),
    // The detected line groups ticked On ground. Detection runs again when
    // the analysis is opened, so each tick keeps its group's vanishing
    // direction (unit homogeneous vector in the image's normalized frame,
    // which does not change when the photo is scaled) to find it again.
    // Left out when there was no detection to read, so opening the file
    // then leaves the ticks alone, as files without the field do.
    ...(autoGround ? {
      detectedOnGround: autoGround.map((t) => {
        const v = Array.from(t.vph, Number);
        const n = Math.hypot(...v) || 1;
        return { name: t.name, direction: v.map((x) => Math.round((x / n) * 1e6) / 1e6) };
      }),
    } : {}),
  };
}

/** Angle in degrees between two vanishing directions (homogeneous, sign-free). */
function dirAngle(u, v) {
  const d = Math.abs(u[0] * v[0] + u[1] * v[1] + u[2] * v[2]);
  const n = Math.hypot(...u) * Math.hypot(...v) || 1;
  return (Math.acos(Math.min(1, d / n)) * 180) / Math.PI;
}

/** How far apart, in degrees, a saved tick and a detected group may point and still match. */
export const TICK_MATCH_DEG = 2;

/**
 * Match saved On ground ticks ({name, vph}) to freshly detected groups.
 * Detection is deterministic for the same pixels, but a copy of another
 * size or a changed detector can renumber or shift the groups, so ticks
 * match by vanishing direction within maxDeg, closest pairs first; the name
 * only breaks ties. Vertical groups take no tick. Returns the indices of
 * the groups to tick and the saved ticks no group matched.
 */
export function matchAutoTicks(saved, groups, maxDeg = TICK_MATCH_DEG) {
  const pairs = [];
  saved.forEach((t, si) => groups.forEach((g, gi) => {
    if (g.vertical || !g.vph) return;
    const a = dirAngle(t.vph, Array.from(g.vph));
    if (a <= maxDeg) pairs.push({ si, gi, a, other: t.name === g.name ? 0 : 1 });
  }));
  pairs.sort((p, q) => p.a - q.a || p.other - q.other);
  const usedS = new Set(), usedG = new Set();
  for (const p of pairs) {
    if (usedS.has(p.si) || usedG.has(p.gi)) continue;
    usedS.add(p.si);
    usedG.add(p.gi);
  }
  return {
    ticks: [...usedG].sort((x, y) => x - y),
    missed: saved.filter((_, si) => !usedS.has(si)),
  };
}

/**
 * Validate and convert a saved analysis into the app's preset shape.
 * Throws an Error with a readable message if the file is not usable.
 */
export function parseAnalysis(obj) {
  if (!obj || typeof obj !== 'object') throw new Error('This file is not a Photo Physics analysis.');
  // A format that is not text (a list, null) is not one the app wrote.
  if (typeof obj.format !== 'string') throw new Error('That file is not a Photo Physics analysis.');
  if (obj.format !== FORMAT) {
    // Cleaned before it is cut, so hidden characters do not use up the 40.
    throw new Error(`Unsupported analysis format: ${clipText(cleanText(String(obj.format).slice(0, 1000)).trim(), 40)}`);
  }
  const ok = (v) => Number.isFinite(v) && Math.abs(v) <= MAX_COORD;
  const P = (p) => {
    if (!p || !ok(p.x) || !ok(p.y)) throw new Error('The analysis contains an invalid point.');
    return { x: p.x, y: p.y };
  };
  // A tolerance outside (0, 60] is damage and gets the default. One a
  // slider cannot show is brought to the slider's range (shadows 0.5 to 30,
  // reflections 0.5 to 15), so the slider, its caption and the analysis agree.
  // Lines have no slider and the app always writes 1 degree, so a line's
  // tolerance is kept to 0.5 to 5: a hidden 60 would let any line pass.
  const D = (v, dflt, lo = 0, hi = 60) => (Number.isFinite(v) && v > 0 && v <= 60 ? Math.min(hi, Math.max(lo, v)) : dflt);
  // A missing list (or null) is empty; anything else that is not a list is
  // a damaged file, and so is a list longer than `max`. Each entry must be
  // an object; a null or a number is a damaged file.
  const arr = (a, what, list, max) => {
    if (a == null) return [];
    if (!Array.isArray(a)) throw new Error(`The analysis contains an invalid list of ${list}.`);
    if (a.length > max) throw new Error(`The analysis has more than ${max} ${list}, more than the app can check.`);
    return a.map((x) => {
      if (!x || typeof x !== 'object' || Array.isArray(x)) throw new Error(`The analysis contains an invalid ${what}.`);
      return x;
    });
  };
  // Group names are kept when every one is a name the app gives (A to Z
  // without G, P, R, S and V, then AA, AB, …) and no two are the same, so
  // A and C stay A and C after B was removed. Otherwise (old files named
  // groups G or S) the app names them afresh, in order.
  const groupList = arr(obj.lineGroups, 'line group', 'line groups', LIMITS.lineGroups);
  const lineCount = groupList.reduce((n, g) => n + (Array.isArray(g.lines) ? g.lines.length : 0), 0);
  if (lineCount > LIMITS.lines) throw new Error(`The analysis has more than ${LIMITS.lines} lines, more than the app can check.`);
  const names = groupList.map((g) => g.name);
  const keepNames = names.every((n) => typeof n === 'string' && (/^[A-Z]$/.test(n) ? !RESERVED_LETTERS.includes(n) : /^[A-Z]{2,3}$/.test(n)))
    && new Set(names).size === names.length;
  // What the file says about its image. A name that is not text, a size
  // that is not a positive number, or a fingerprint that is not 64 hex
  // digits says nothing, so the app does not claim a match or a mismatch
  // from it. Hex is compared in lower case, as sha256() writes it.
  const img = obj.image && typeof obj.image === 'object' ? obj.image : {};
  const size = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);
  return {
    image: {
      name: typeof img.name === 'string' || typeof img.name === 'number' ? String(img.name).slice(0, FILE_NAME_LIMIT) : '',
      width: size(img.width),
      height: size(img.height),
      sha256: typeof img.sha256 === 'string' && /^[0-9a-f]{64}$/i.test(img.sha256) ? img.sha256.toLowerCase() : null,
    },
    // The app writes 'cast' or 'attached'; a shadow with no kind is cast.
    shadows: arr(obj.shadows, 'shadow', 'shadows', LIMITS.shadows).map((k) => {
      if (k.kind === 'attached') return { type: 'attached', p: P(k.point), n: P(k.litSide), deg: D(k.tolerance, 5, 0.5, 30) };
      if (k.kind === 'cast' || k.kind === undefined) return { s: P(k.shadow), o: P(k.object), deg: D(k.tolerance, 3, 0.5, 30) };
      throw new Error('The analysis contains a shadow of an unknown kind.');
    }),
    groups: groupList.map((g) => ({
      ...(keepNames ? { name: g.name } : {}),
      ...(typeof g.color === 'string' && /^#[0-9a-f]{6}$/i.test(g.color) ? { color: g.color.toLowerCase(), dots: g.dots === true } : {}),
      flat: g.flat === true,
      segments: arr(g.lines, 'line', 'lines in one group', LIMITS.linesPerGroup).map((s) => ({ a: P(s.a), b: P(s.b), deg: D(s.tolerance, 1, 0.5, 5) })),
    })),
    reflections: arr(obj.reflections, 'reflection', 'reflections', LIMITS.reflections).map((r) => ({ a: P(r.object), b: P(r.reflection), deg: D(r.tolerance, 2, 0.5, 15) })),
    // null for files from before the field: their opening leaves the ticks
    // alone. An explicit null says the same, not "none ticked".
    autoGround: obj.detectedOnGround == null ? null : arr(obj.detectedOnGround, 'detected group', 'On ground ticks', LIMITS.detectedOnGround).map((t) => {
      const v = t.direction;
      if (!Array.isArray(v) || v.length !== 3 || !v.every(Number.isFinite) || !v.some((x) => x !== 0)) {
        throw new Error('The analysis contains an invalid detected group.');
      }
      // Made unit length, largest part first: a direction near the largest
      // number would overflow when it is matched or saved again.
      const m = Math.max(...v.map(Math.abs));
      const n = Math.hypot(...v.map((x) => x / m));
      return { name: typeof t.name === 'string' && /^V[1-9][0-9]{0,2}$/.test(t.name) ? t.name : null, vph: v.map((x) => x / m / n) };
    }),
  };
}

/** How long a download's blob URL is kept, in ms (FileSaver.js uses 40 s). */
export const REVOKE_DELAY = 60000;

/** Trigger a download of a Blob under a file name. */
export function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  // iOS Safari asks before it downloads; the URL must outlive that prompt.
  setTimeout(() => URL.revokeObjectURL(url), REVOKE_DELAY);
}

/** How many characters of the photo's name a saved file keeps. */
const NAME_LIMIT = 60;

/**
 * A photo's name made safe as the start of a download's file name. Letters,
 * digits and combining marks of any script stay; everything else, including
 * / \ : * ? " < > | and control characters, becomes one dash, and leading
 * dots go.
 */
export function baseName(name) {
  const n = String(name || 'image').normalize('NFC').replace(/\.[a-z0-9]{2,5}$/i, '');
  // No leading dot either: '._IMG_1234' would save as a hidden file.
  const safe = n.replace(/[^\p{L}\p{N}\p{M}_.-]+/gu, '-').replace(/-{2,}/g, '-').replace(/^[-.]+|-+$/g, '');
  return Array.from(safe).slice(0, NAME_LIMIT).join('').replace(/-+$/, '') || 'image';
}

// ---------- the PNG report ----------
// One page in the app's light look, sized for a phone: 1080 px wide, so a
// shared copy shown at phone width keeps every line readable. Light colours
// whatever the app's theme, because the page is a document.

export const SITE = 'https://unicornkiller42.github.io/photo-physics/';

const MANUAL = ['shadows', 'lines', 'reflections'];
// The hand checks named as not checked when nobody marked them, as on
// screen (uncheckedText in src/plain.js).
const UNMARKED = ['shadows', 'reflections'];
const DRAWN = ['perspective', 'shadows', 'lines', 'reflections', 'grain'];

/**
 * The checks whose marks belong on the report's photo: the user's own marks,
 * and the automatic checks only where they found something to look at.
 * 'regions' means the perspective check's outlined areas without its lines.
 * @param {{id:string,status:string,items?:object[]}[]} cards
 * @returns {Set<string>}
 */
export function figureChecks(cards) {
  const show = new Set();
  for (const c of cards || []) {
    if (!DRAWN.includes(c.id)) continue;
    if (MANUAL.includes(c.id)) {
      if ((c.items || []).length) show.add(c.id);
    } else if (c.status === 'bad' || c.status === 'lead') {
      // An area lead needs only its outline; a line lead needs the lines.
      const keys = (c.items || []).filter((x) => x.status === 'bad' || x.status === 'lead').map((x) => x.key);
      show.add(c.id === 'perspective' && keys.length && keys.every((k) => k === 'region') ? 'regions' : c.id);
    }
  }
  return show;
}

/** A check's title as the report prints it: a card can word it for a
 * reader who did not make the marks (Marked lines, not Your lines). */
function printTitle(c) {
  return c.printTitle || CHECKS[c.id]?.printTitle || c.title || CHECKS[c.id]?.title || c.id;
}

/**
 * What the report did not check, as the summary on screen says it
 * (uncheckedText in src/plain.js): the hand checks nobody marked, shadows
 * and reflections (the app leaves their cards out; lines have the automatic
 * perspective check, so unmarked lines are not a gap), and the AI check when
 * it gave no answer.
 * @returns {string} one sentence, or '' when everything was checked
 */
export function notChecked(cards) {
  const list = cards || [];
  const marked = (id) => list.some((c) => c.id === id && (c.items || []).length);
  // Plain names: "Marked lines (nothing was marked)" would contradict itself.
  const manual = UNMARKED.filter((id) => !marked(id)).map((id) => id[0].toUpperCase() + id.slice(1));
  const ai = list.find((c) => c.id === 'ai');
  const parts = [];
  if (manual.length) parts.push(`${manual.join(', ')} (nothing was marked)`);
  // Read the AI card's own item, not its wording: off never ran, error tried
  // and failed, running (and wait, queued behind the automatic checks, which
  // the summary also calls still running) had not finished, unsupported
  // can't run in the browser that made the report. Any other key without a
  // result counts as not run, as on screen.
  const key = ai && ((ai.items || []).find((x) => x.check === 'ai')?.key ?? (ai.print === 'Not run.' ? 'off' : ''));
  const why = !ai || !key || key === 'clean' || key === 'hit' ? ''
    : { off: 'not run', wait: 'still running', error: 'could not run', running: 'still running', unsupported: "the browser used can't run it" }[key] || 'not run';
  if (why) parts.push(`${printTitle(ai)} (${why})`);
  return parts.length ? `Not checked: ${parts.join('; ')}.` : '';
}

/**
 * Said under the photo whenever the report rests on hand-placed marks,
 * naming only the checks that were marked.
 */
export function handNote(cards) {
  const list = cards || [];
  const ids = MANUAL.filter((id) => list.some((c) => c.id === id && (c.items || []).length));
  const names = ids.length ? ids : MANUAL;
  const said = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0];
  return `${said[0].toUpperCase()}${said.slice(1)} were marked by hand by whoever made this report. A misplaced mark can make a genuine photo fail.`;
}

/** The footer's last line. */
export const CAVEAT = 'Leads are not proof. A clean result does not prove a photo is genuine.';

const HASH_LABEL = 'SHA-256 of the file checked:';

/**
 * The footer's words, for the PNG and the text report alike: the file's
 * name, its size, its fingerprint, and when and with which version the
 * report was made ('' when neither is known).
 */
export function footer(meta) {
  const m = meta || {};
  const made = m.date || m.version
    ? [`Report made ${m.date || ''}`.trim(), m.version ? `with Photo Physics version ${m.version}` : ''].filter(Boolean).join(' ')
    : '';
  return { name: m.name || 'Untitled image', size: `${m.w} × ${m.h} px`, hash: m.hash ? String(m.hash) : '', made };
}

/** Whether any check in the report rests on marks placed by hand. */
const handMarked = (cards) => (cards || []).some((c) => MANUAL.includes(c.id) && (c.items || []).length);

/** The text report's last line: what to do next, and what the tool did not do. */
export const NEXT_STEP = 'Next step: look for earlier copies of the photo with a reverse image search, such as Google Lens or TinEye. An older copy can show where it came from and what changed. Photo Physics itself uploads nothing, but a reverse image search sends the photo to that search engine.';

/** One paragraph of the text report: no control or direction characters,
 * and no line breaks, so a file name or a metadata field cannot start a
 * line of its own or turn the text around. */
const para = (s) => cleanText(s).replace(/\s+/g, ' ').trim();

/**
 * The report as plain text to paste into an email or a write-up, with the
 * same words as the PNG (renderReport): the answer, the note on hand marks,
 * every finding with its technical lines, what was not checked, and the
 * footer, then a next step. A title line, blank lines between sections and
 * "- " bullets; no HTML.
 * @param {{name,w,h,hash,date,version,summary:{status,title,sub,print},cards}} meta
 * @returns {string}
 */
export function reportText(meta) {
  const m = meta || {};
  const s = m.summary || {};
  const blocks = ['Photo Physics report'];
  blocks.push([para(s.title), para(s.print || s.sub)].filter(Boolean).join('\n'));
  if (handMarked(m.cards)) blocks.push(para(handNote(m.cards)));
  const findings = reportFindings(m.cards);
  if (findings.length) {
    blocks.push(['Findings', ...findings.map((f) => {
      const head = [`- ${para(f.title)}: ${para(f.word)}.`, para(f.summary)].filter(Boolean).join(' ');
      return [head, ...f.detail.map(para).filter(Boolean).map((d) => `  - ${d}`)].join('\n');
    })].join('\n'));
  }
  const skipped = notChecked(m.cards);
  if (skipped) blocks.push(para(skipped));
  const foot = footer(m);
  blocks.push([
    `File: ${clipText(para(foot.name), FILE_NAME_LIMIT) || 'Untitled image'}`,
    `Size: ${para(foot.size)}`,
    // Copy as text only: the report image never shows where a photo was taken.
    ...(m.location ? [`Location: ${para(m.location)} (from the file's GPS data)`] : []),
    ...(foot.hash ? [`${HASH_LABEL} ${para(foot.hash)}`] : []),
    ...(foot.made ? [para(foot.made)] : []),
    SITE,
  ].join('\n'));
  blocks.push(CAVEAT, NEXT_STEP);
  return `${blocks.filter(Boolean).join('\n\n')}\n`;
}

/**
 * The findings as the report lists them: plain title, status word and
 * one-liner from src/plain.js, then the technical wording, worst first.
 */
export function reportFindings(cards) {
  return [...(cards || [])]
    .sort((a, b) => RANK[a.status] - RANK[b.status])
    .map((c) => ({
      id: c.id,
      title: printTitle(c),
      glyph: c.glyph || CHECKS[c.id]?.glyph || c.id,
      status: c.status,
      word: STATUS_WORD[c.status] || '',
      // A report is read by someone else: a check can word its row for them.
      summary: c.print || c.summary || '',
      detail: [...(c.items || [])]
        .sort((a, b) => RANK[a.status] - RANK[b.status])
        .map((it) => `${it.print || it.text || ''}${it.progress || ''}`.trim())
        .filter(Boolean),
    }));
}

/** Grain areas to outline on the report's photo, in image pixels. */
function grainBoxes(cards) {
  const c = (cards || []).find((x) => x.id === 'grain');
  return (c?.items || []).filter((x) => x.key === 'patch' && x.box).map((x) => x.box);
}

const LIGHT = {
  bg: '#f2f2f7',
  card: '#ffffff',
  text: '#111113',
  text2: '#5f5f66',
  text3: '#8a8a91',
  sep: 'rgba(60, 60, 67, 0.18)',
  chip: 'rgba(120, 120, 128, 0.12)',
  tint: '#0a66e0',
  tone: { bad: '#d92d20', lead: '#c26a00', ok: '#5f5f66', info: '#8a8a91' },
  fill: { bad: 'rgba(217, 45, 32, 0.1)', lead: 'rgba(214, 125, 0, 0.13)', ok: 'rgba(120, 120, 128, 0.13)', info: 'rgba(120, 120, 128, 0.13)' },
};
const DISPLAY = '-apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro", system-ui, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
const TEXT = '-apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro", system-ui, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';

// One grid for the whole page: every line of text outside a card starts where
// the text inside the cards starts (M + PAD), so the page has one left edge.
// Vertical spacing comes in steps of 8.
const W = 1080; // page width in pixels
const M = 40; // page margin
const PAD = 44; // card padding, and the inset of all text
const R = 32; // card corner radius
const TILE = 88; // a finding's check tile
const GAP = 64; // space between sections
const X = M + PAD; // the page's one text edge
const INNER = W - M * 2;

// Type scale, in pixels at 1080 wide (a phone at 3x): about 22, 15, 13 and
// 11 pt, so a shared copy at phone width still reads like a phone screen.
const F = {
  head: `700 66px ${DISPLAY}`,
  sub: `40px ${TEXT}`,
  title: `600 46px ${TEXT}`,
  status: `600 32px ${TEXT}`,
  summary: `40px ${TEXT}`,
  label: `600 30px ${TEXT}`,
  small: `32px ${TEXT}`,
  name: `600 32px ${TEXT}`,
};
const DETAIL = { size: 34, chip: 30 };

/** Width the report shows the photo at; render the figure at this width. */
export const FIGURE_WIDTH = INNER;

/** Tallest the photo is drawn on the page: a very tall screenshot is scaled
 * down to this height, keeping its aspect, so the page stays a page. */
export const MAX_FIGURE_HEIGHT = INNER * 3;
/** Largest page in pixels: Safari refuses canvases above 16,777,216 (its
 * toBlob then gives null), so the page keeps some room below that. */
export const MAX_PAGE_PIXELS = 16000000;

/**
 * Where the photo goes inside the INNER-wide column: full width, or narrower
 * and centred when its height is capped.
 * @returns {{x:number,w:number,h:number}} offset from M, drawn width and height
 */
export function figureBox(fw, fh, maxH = MAX_FIGURE_HEIGHT) {
  const full = fw > 0 ? (fh * INNER) / fw : 0;
  const h = Math.max(1, Math.round(Math.min(full, Math.max(1, maxH))));
  const w = h < full ? Math.max(1, Math.round((INNER * h) / full)) : INNER;
  return { x: Math.round((INNER - w) / 2), w, h };
}

/**
 * Lay out the report page.
 * @param {HTMLCanvasElement} figure the photo with the relevant marks drawn
 * @param {{name,w,h,hash,date,ids,summary:{status,title,sub},cards}} meta
 * @returns {HTMLCanvasElement}
 */
export function renderReport(figure, meta) {
  const probe = document.createElement('canvas');
  probe.width = W;
  probe.height = 1;
  // The page may be laid out several times; each detail row is wrapped once.
  const wrapped = new Map();
  let maxH = MAX_FIGURE_HEIGHT;
  let H = paint(probe.getContext('2d'), figure, meta, maxH, 0, wrapped);
  // Still too big (a long list of findings): give the photo less room.
  if (figure && Math.ceil(H) * W > MAX_PAGE_PIXELS) {
    const fh = figureBox(figure.width, figure.height, maxH).h;
    maxH = Math.max(INNER / 4, fh - (Math.ceil(H) - Math.floor(MAX_PAGE_PIXELS / W)));
    H = paint(probe.getContext('2d'), figure, meta, maxH, 0, wrapped);
  }
  // Still too big (hundreds of marks, a file with a hundred groups): list
  // fewer rows per finding and fewer lines per row, so the page ends with
  // its footer instead of being cut off.
  let cap = 0;
  for (const c of DETAIL_CAPS) {
    if (Math.ceil(H) * W <= MAX_PAGE_PIXELS) break;
    cap = c;
    H = paint(probe.getContext('2d'), figure, meta, maxH, cap, wrapped);
  }
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = Math.min(Math.ceil(H), Math.floor(MAX_PAGE_PIXELS / W));
  paint(cv.getContext('2d'), figure, meta, maxH, cap, wrapped);
  return cv;
}

/** Rows per finding, and lines per row, tried in turn when the page is too big. */
const DETAIL_CAPS = [12, 6, 3, 1];

/** Detail lines that make a page too tall even with the photo at its
 * tallest: an uncapped page that wraps this many is cut down anyway (see
 * renderReport), so its rows need not be wrapped further. */
const lineBudget = () => ({ lines: Math.ceil((MAX_PAGE_PIXELS / W + MAX_FIGURE_HEIGHT) / Math.round(DETAIL.size * 1.4)) + 1 });

/** Draw the page and return its height. The order follows how a reader
 * checks a claim: the answer, the photo it is about, then the reasons. */
function paint(g, figure, meta, maxH = MAX_FIGURE_HEIGHT, cap = 0, wrapped = null) {
  const ids = new Set(meta.ids || []);
  g.textBaseline = 'alphabetic';
  g.fillStyle = LIGHT.bg;
  g.fillRect(0, 0, W, g.canvas.height);
  let y = M;

  // Brand line.
  g.fillStyle = LIGHT.text2;
  g.font = F.label;
  g.fillText('Photo Physics', X, y + 30);
  y += 30 + 26;

  // The one answer.
  const s = meta.summary || {};
  const st = LIGHT.tone[s.status || s.cls] ? s.status || s.cls : 'info';
  const tw0 = INNER - PAD * 2;
  const title = lines(g, s.title || '', tw0, F.head);
  const sub = lines(g, s.print || s.sub || '', tw0, F.sub);
  const MARK = 72;
  const sumH = PAD + MARK + 24 + 52 + (title.length - 1) * 76 + (sub.length ? 20 + sub.length * 54 : 0) + PAD - 8;
  card(g, M, y, INNER, sumH);
  let cy = y + PAD;
  g.fillStyle = LIGHT.tone[st];
  g.beginPath();
  g.arc(X + MARK / 2, cy + MARK / 2, MARK / 2, 0, Math.PI * 2);
  g.fill();
  drawGlyph(g, st, X + 14, cy + 14, MARK - 28, '#ffffff', 2.6);
  cy += MARK + 24 + 52; // first baseline of the headline
  g.fillStyle = LIGHT.text;
  g.font = F.head;
  title.forEach((l, i) => g.fillText(l, X, cy + i * 76));
  cy += (title.length - 1) * 76 + 20;
  g.fillStyle = LIGHT.text2;
  g.font = F.sub;
  sub.forEach((l, i) => g.fillText(l, X, cy + 40 + i * 54));
  y += sumH + GAP;

  // The photo, with only the marks that matter. Marks placed by hand are
  // only as good as the hand, and the reader should know whose it was.
  const hand = handMarked(meta.cards);
  if (figure) {
    const shown = [...new Set([...figureChecks(meta.cards)].map((id) => printTitle({ id: id === 'regions' ? 'perspective' : id })))].filter(Boolean);
    y = header(g, 'Photo', y);
    // The marks are drawn into the figure, so they scale with the photo.
    const box = figureBox(figure.width, figure.height, maxH);
    const fx = M + box.x;
    const fwd = box.w;
    const fh = box.h;
    g.save();
    g.beginPath();
    g.roundRect(fx, y, fwd, fh, R);
    g.clip();
    g.drawImage(figure, fx, y, fwd, fh);
    const k = meta.w ? fwd / meta.w : 0;
    const fig = { x: fx, y, w: fwd, h: fh };
    const taken = [];
    grainBoxes(meta.cards).forEach((b, i) => outline(g, fx + b[0] * k, y + b[1] * k, (b[2] - b[0]) * k, (b[3] - b[1]) * k, `G${i + 1}`, fig, taken));
    g.restore();
    // A hairline edge, so a pale photo does not dissolve into the page.
    g.strokeStyle = LIGHT.sep;
    g.lineWidth = 2;
    g.beginPath();
    g.roundRect(fx + 1, y + 1, fwd - 2, fh - 2, R - 1);
    g.stroke();
    y += fh + 16;
    const cap = lines(g, shown.length ? `Marks shown: ${shown.join(', ')}.` : 'No marks drawn: no finding points at one area.', tw0, F.small);
    g.fillStyle = LIGHT.text2;
    g.font = F.small;
    cap.forEach((l, i) => g.fillText(l, X, y + 32 + i * 44));
    y += cap.length * 44;
    if (hand) y = note(g, handNote(meta.cards), y + 16, tw0);
    y += GAP;
  } else if (hand) {
    y = note(g, handNote(meta.cards), y - 16, tw0) + GAP;
  }

  // Findings, worst first, as rows of one grouped list.
  const findings = reportFindings(meta.cards);
  if (findings.length) {
    y = header(g, 'Findings', y);
    const measure = lineBudget();
    const heights = findings.map((f) => finding(g, f, ids, 0, false, cap, measure, wrapped));
    const total = heights.reduce((a, b) => a + b, 0);
    card(g, M, y, INNER, total);
    let ry = y;
    const drawn = lineBudget();
    findings.forEach((f, i) => {
      if (i) {
        // Inset separator, from the text column to the edge, as in iOS lists.
        g.fillStyle = LIGHT.sep;
        g.fillRect(X + TILE + 32, ry - 1, M + INNER - (X + TILE + 32), 2);
      }
      finding(g, f, ids, ry, true, cap, drawn, wrapped);
      ry += heights[i];
    });
    y += total;
  }
  // What was not checked, so a short list of findings is not read as a full one.
  const skipped = notChecked(meta.cards);
  if (skipped) y = note(g, skipped, findings.length ? y + 16 : y - 16, tw0);
  if (findings.length || skipped) y += GAP;

  // Footer: what was checked, when, with what, and where. Everything a
  // reader needs to check the report against the file: the full fingerprint.
  // Which build gave the verdict, as thresholds change between versions.
  // The words come from footer(), which the text report uses too.
  const foot = footer(meta);
  const rows = [
    [F.name, LIGHT.text, fitLines(g, foot.name, tw0, F.name, 2)],
    [F.small, LIGHT.text2, foot.size],
    ...(foot.hash ? [
      [F.small, LIGHT.text2, HASH_LABEL],
      [HASH_FONT, LIGHT.text2, hexLines(g, foot.hash, tw0, HASH_FONT)],
    ] : []),
    ...(foot.made ? [[F.small, LIGHT.text2, foot.made]] : []),
    [F.name, LIGHT.tint, SITE],
    [F.small, LIGHT.text2, CAVEAT],
  ];
  y -= 16;
  for (const [font, color, text] of rows) {
    for (const l of Array.isArray(text) ? text : lines(g, text, tw0, font)) {
      g.font = font;
      g.fillStyle = color;
      g.fillText(l, X, y + 32);
      y += 44;
    }
  }
  return y + M;
}

/** The fingerprint in the footer: monospaced, so it can be read off and compared. */
const HASH_FONT = `32px ${MONO}`;

/** A hex string as the fewest lines of equal length that fit `width`, so a
 * 64-digit hash splits 32 and 32 instead of 47 and 17. */
function hexLines(g, hex, width, font) {
  g.font = font;
  const seg = graphemes(hex);
  for (let n = 1; n <= seg.length; n++) {
    const per = Math.ceil(seg.length / n);
    const out = [];
    for (let i = 0; i < seg.length; i += per) out.push(seg.slice(i, i + per).join(''));
    if (out.every((l) => g.measureText(l).width <= width)) return out;
  }
  return [hex];
}

/** A paragraph in the caption style, starting at `y`; returns where it ends. */
function note(g, text, y, width) {
  const ls = lines(g, text, width, F.small);
  g.fillStyle = LIGHT.text2;
  g.font = F.small;
  ls.forEach((l, i) => g.fillText(l, X, y + 32 + i * 44));
  return y + ls.length * 44;
}

/**
 * One finding row: check tile, title, status word, the plain one-liner, then
 * the technical wording in smaller type. Returns the row's height; draws only
 * when `draw` is set, so the same code measures and paints.
 */
function finding(g, f, ids, ry, draw, cap = 0, budget = null, wrapped = null) {
  const tx = X + TILE + 32; // text column
  const tw = M + INNER - PAD - tx;
  // Wrapped rows are reused between layouts of the page (they are not changed).
  const wrap = (d, max = Infinity) => {
    if (!wrapped) return wrapRich(g, d, tw, chipIds(f.id, ids), DETAIL, max);
    const key = `${f.id}\u0000${max}\u0000${d}`;
    if (!wrapped.has(key)) wrapped.set(key, wrapRich(g, d, tw, chipIds(f.id, ids), DETAIL, max));
    return wrapped.get(key);
  };
  const t = lines(g, f.title, tw, F.title);
  const sm = lines(g, f.summary, tw, F.summary);
  let det;
  if (cap) {
    // At most `cap` rows of at most `cap` lines; a cut row ends in an ellipsis.
    // Only those rows are wrapped, each to one line past the cap (which shows
    // it was cut), so a crowded file does not wrap text it will not show.
    const more = f.detail.length - cap;
    det = f.detail.slice(0, cap).map((d) => wrap(d, cap + 1)).map((rows) => {
      if (rows.length <= cap) return rows;
      const kept = rows.slice(0, cap);
      kept[cap - 1] = ellipsize(g, kept[cap - 1], tw, DETAIL);
      return kept;
    });
    if (more > 0) det.push(wrapRich(g, `…and ${more} more not shown.`, tw, NO_IDS, DETAIL));
  } else {
    // Uncapped, wrapping stops once the page's line budget is spent: the page
    // is then too tall in any case, and is drawn again with caps.
    det = f.detail.map((d) => {
      if (!budget) return wrap(d);
      const rows = wrap(d, Math.max(1, budget.lines));
      budget.lines -= rows.length;
      return rows;
    });
  }
  const lh = Math.round(DETAIL.size * 1.4);
  let fy = ry + 40; // top padding
  if (draw) {
    g.fillStyle = LIGHT.fill[f.status] || LIGHT.fill.info;
    g.beginPath();
    g.roundRect(X, fy, TILE, TILE, 22);
    g.fill();
    drawGlyph(g, f.glyph, X + 20, fy + 20, TILE - 40, LIGHT.tone[f.status] || LIGHT.tone.info, 1.75);
    g.fillStyle = LIGHT.text;
    g.font = F.title;
    t.forEach((l, i) => g.fillText(l, tx, fy + 38 + i * 56));
  }
  fy += 38 + (t.length - 1) * 56; // last title baseline
  fy += 46;
  if (draw) {
    g.fillStyle = f.status === 'info' ? LIGHT.text2 : LIGHT.tone[f.status] || LIGHT.text2;
    g.font = F.status;
    g.fillText(f.word, tx, fy);
  }
  if (sm.length) {
    if (draw) {
      g.fillStyle = LIGHT.text;
      g.font = F.summary;
      sm.forEach((l, i) => g.fillText(l, tx, fy + 56 + i * 54));
    }
    fy += 56 + (sm.length - 1) * 54;
  }
  for (let i = 0; i < det.length; i++) {
    fy += i ? 16 + lh : 28 + lh;
    if (draw) drawRich(g, det[i], tx, fy, DETAIL);
    fy += (det[i].length - 1) * lh;
  }
  // Bottom padding below the last baseline; never shorter than the tile.
  return Math.max(fy + 12, ry + 40 + TILE) + 40 - ry;
}

/** A cut line of runs ending in ' …' that still fits `width`: its last word
 * goes (the cut shows), then more words, or letters of a word too long to
 * drop, until the ellipsis fits too. */
function ellipsize(g, line, width, f) {
  const ell = { text: ' …', id: false };
  const out = (line.length > 1 ? line.slice(0, -1) : line).map((tk) => ({ ...tk }));
  const wOf = (l) => l.reduce((a, tk) => a + tokenWidth(g, tk, f), 0);
  const room = width - tokenWidth(g, ell, f);
  while (out.length && (wOf(out) > room || /^\s+$/.test(out[out.length - 1].text))) {
    const tk = out[out.length - 1];
    const seg = tk.id ? [] : graphemes(tk.text);
    if (seg.length > 1 && out.length === 1) tk.text = seg.slice(0, -1).join('');
    else out.pop();
  }
  return [...out, ell];
}

function card(g, x, y, w, h) {
  g.fillStyle = LIGHT.card;
  g.beginPath();
  g.roundRect(x, y, w, h, R);
  g.fill();
}

/** A section header; returns where the section's card starts. */
function header(g, text, y) {
  g.fillStyle = LIGHT.text2;
  g.font = F.label;
  spaced(g, text.toUpperCase(), X, y + 30, 1.5);
  return y + 30 + 18;
}


/** A dashed box with its label (G1, …) above it. The figure is clipped to
 * `fig`, so a label that would sit above the photo's top edge, or run past its
 * right edge, is moved inside: the findings name it, so it must show. */
function outline(g, x, y, w, h, label, fig, taken = []) {
  g.save();
  g.strokeStyle = LIGHT.tone.bad;
  g.lineWidth = 4;
  g.setLineDash([14, 8]);
  g.strokeRect(x, y, w, h);
  g.setLineDash([]);
  g.font = `600 24px ${MONO}`;
  const lw = g.measureText(label).width + 16;
  const lx = Math.max(fig.x, Math.min(x, fig.x + fig.w - lw));
  let ly = Math.max(fig.y, Math.min(y - 40 >= fig.y ? y - 40 : y + 8, fig.y + fig.h - 32));
  // A large photo is drawn small, so nearby areas can put their labels on
  // one spot: step below any label already there, while the photo has room.
  for (let n = 0; n < taken.length; n++) {
    const hit = taken.find((t) => lx < t.x + t.w && t.x < lx + lw && ly < t.y + 34 && t.y < ly + 34);
    if (!hit || hit.y + 34 > fig.y + fig.h - 32) break;
    ly = hit.y + 34;
  }
  taken.push({ x: lx, y: ly, w: lw });
  g.fillStyle = 'rgba(13, 14, 16, 0.86)';
  g.beginPath();
  g.roundRect(lx, ly, lw, 32, 6);
  g.fill();
  g.fillStyle = '#ff5b4f';
  g.fillText(label, lx + 8, ly + 24);
  g.restore();
}

/** Cut a word wider than `width` into pieces that fit, between characters
 * (never inside an emoji). Uses the current font. */
export function breakWord(g, word, width) {
  return [...wordPieces(g, word, width)];
}

/** breakWord's pieces one at a time, so a caller with enough lines can stop. */
function* wordPieces(g, word, width) {
  let cur = '';
  for (const ch of graphemes(word)) {
    if (cur && g.measureText(cur + ch).width > width) {
      yield cur;
      cur = ch;
    } else cur += ch;
  }
  if (cur) yield cur;
}

/** Plain word wrap, as strings. A word too long for a line (a file name or
 * a software string without spaces) is cut between characters. */
export function lines(g, text, width, font) {
  g.font = font;
  const out = [];
  let cur = '';
  for (const word of String(text).split(/\s+/).filter(Boolean)) {
    const next = cur ? `${cur} ${word}` : word;
    if (g.measureText(next).width <= width) {
      cur = next;
      continue;
    }
    if (cur) out.push(cur);
    if (g.measureText(word).width <= width) {
      cur = word;
      continue;
    }
    const parts = breakWord(g, word, width);
    cur = parts.pop();
    out.push(...parts);
  }
  if (cur) out.push(cur);
  return out;
}

/** The text as at most `max` wrapped lines: if it needs more, the middle is
 * cut, so the end (the part that tells file names apart) stays. */
export function fitLines(g, text, width, font, max) {
  const all = lines(g, text, width, font);
  if (all.length <= max) return text;
  const seg = graphemes(String(text));
  const tail = seg.slice(-16).join('');
  let lo = 0;
  let hi = seg.length - 16;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (lines(g, `${seg.slice(0, mid).join('')}…${tail}`, width, font).length <= max) lo = mid;
    else hi = mid - 1;
  }
  return `${seg.slice(0, lo).join('')}…${tail}`;
}

/** Draw one of the app's line glyphs (src/glyphs.js) onto a canvas. */
function drawGlyph(g, name, x, y, size, color, width) {
  const svg = glyph(name);
  const k = size / 24;
  g.save();
  g.translate(x, y);
  g.scale(k, k);
  g.strokeStyle = color;
  g.fillStyle = color;
  g.lineWidth = width;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  for (const el of svg.children) {
    const a = (n) => Number(el.getAttribute(n) || 0);
    g.globalAlpha = el.getAttribute('opacity') ? Number(el.getAttribute('opacity')) : 1;
    const dash = el.getAttribute('stroke-dasharray');
    g.setLineDash(dash ? dash.split(/[\s,]+/).map(Number) : []);
    let p;
    if (el.tagName === 'path') p = new Path2D(el.getAttribute('d'));
    else if (el.tagName === 'circle') {
      p = new Path2D();
      p.arc(a('cx'), a('cy'), a('r'), 0, Math.PI * 2);
    } else if (el.tagName === 'rect') {
      p = new Path2D();
      p.roundRect(a('x'), a('y'), a('width'), a('height'), a('rx'));
    } else continue;
    if (el.getAttribute('fill') === 'currentColor') g.fill(p);
    g.stroke(p);
  }
  g.restore();
}

// ---------- text helpers ----------

const ID_RE = /\b[A-Z]{1,2}\d+\b/g;
const NO_IDS = new Set();

/**
 * The item IDs that may become chips in a check's findings. The file check
 * quotes the file's own metadata ("EOS R3", "Photoshop V2"), so nothing in
 * it is ever a chip, even when the analysis has an item V2.
 * @param {string} checkId
 * @param {Set<string>} ids item IDs of the current analysis
 */
export function chipIds(checkId, ids) {
  return checkId === 'file' ? NO_IDS : ids;
}

/**
 * Split text into runs of {text, id}. Only words in `ids` (the item IDs of
 * the current analysis, such as S3, C1 or P1) become chips, so metadata like
 * "EOS R3" stays plain text.
 * @param {string} text
 * @param {Iterable<string>} [ids]
 */
export function idRuns(text, ids) {
  const known = ids instanceof Set ? ids : new Set(ids || []);
  const runs = [];
  let last = 0;
  for (const m of text.matchAll(ID_RE)) {
    if (!known.has(m[0])) continue;
    if (m.index > last) runs.push({ text: text.slice(last, m.index), id: false });
    runs.push({ text: m[0], id: true });
    last = m.index + m[0].length;
  }
  if (last < text.length) runs.push({ text: text.slice(last), id: false });
  return runs;
}

/**
 * Split text into runs of {text, id} and wrap them into lines.
 * @param {{size:number, chip:number}} [f] font sizes for words and ID chips
 * @param {number} [maxLines] stop once this many lines are full: the report
 *   shows no more of a capped row, and a very long one costs no more to wrap
 */
export function wrapRich(g, text, width, ids, f = { size: 16, chip: 14 }, maxLines = Infinity) {
  // Break plain runs into words, keep IDs whole. A word wider than the line
  // is cut between characters so it cannot run off the page. Tokens are made
  // as the lines fill, so wrapping can stop at maxLines.
  function* tokens() {
    for (const r of idRuns(text, ids)) {
      if (r.id) { yield { ...r }; continue; }
      for (const part of r.text.split(/(\s+)/)) {
        if (!part) continue;
        const tk = { text: part, id: false };
        if (/^\s+$/.test(part) || tokenWidth(g, tk, f) <= width) yield tk;
        else for (const piece of wordPieces(g, part, width)) yield { text: piece, id: false };
      }
    }
  }
  const it = tokens();
  const lines = [[]];
  let x = 0;
  let prev = null;
  let tk = it.next().value;
  while (tk) {
    const next = it.next().value;
    // Punctuation hugs a chip: "S3, S4" and "(S3)" keep no gap beside the pill.
    if (tk.id) {
      if (prev && !prev.id && OPEN_PUNCT.test(prev.text)) tk.tightL = true;
      if (next && !next.id && CLOSE_PUNCT.test(next.text)) tk.tightR = true;
    }
    const w = tokenWidth(g, tk, f);
    if (x + w > width && x > 0 && !/^\s+$/.test(tk.text)) {
      if (lines.length >= maxLines) break;
      lines.push([]);
      x = 0;
    }
    if (!(x === 0 && /^\s+$/.test(tk.text))) {
      lines[lines.length - 1].push(tk);
      x += w;
    }
    prev = tk;
    tk = next;
  }
  return lines;
}

const OPEN_PUNCT = /[([{\u2018\u201c]$/;
const CLOSE_PUNCT = /^[,.;:!?)\]}\u2019\u201d\u2026]/;

// A chip's advance is its text plus chipPad: the pill's own padding
// (chipInset each side) and a small margin (chipMargin) outside it on each
// side. The margin is dropped next to punctuation, so a comma sits right
// after the pill instead of a space-wide gap away.
const chipPad = (f) => Math.round(f.chip * 0.7);
const chipInset = (f) => Math.round(f.chip * 0.2);
const chipMargin = (f) => (chipPad(f) - chipInset(f) * 2) / 2;

function tokenWidth(g, tk, f) {
  if (tk.id) {
    g.font = `500 ${f.chip}px ${MONO}`;
    const m = chipMargin(f);
    return g.measureText(tk.text).width + chipPad(f) - (tk.tightL ? m : 0) - (tk.tightR ? m : 0);
  }
  g.font = `${f.size}px ${TEXT}`;
  return g.measureText(tk.text).width;
}

function drawRich(g, lines, x0, y0, f) {
  const lh = Math.round(f.size * 1.4);
  lines.forEach((line, li) => {
    let x = x0;
    const y = y0 + li * lh;
    // Neighbouring words go out in one call: a canvas orders right-to-left
    // text only within one fillText, so word by word it would read backwards.
    const runs = [];
    for (const tk of line) {
      const last = runs[runs.length - 1];
      if (!tk.id && last && !last.id) last.text += tk.text;
      else runs.push({ ...tk });
    }
    for (const tk of runs) {
      const w = tokenWidth(g, tk, f);
      if (tk.id) {
        g.font = `500 ${f.chip}px ${MONO}`;
        const inset = chipInset(f);
        const left = x + (tk.tightL ? 0 : chipMargin(f));
        g.fillStyle = LIGHT.chip;
        g.beginPath();
        g.roundRect(left, y - f.size * 0.9, g.measureText(tk.text).width + inset * 2, f.size * 1.22, 7);
        g.fill();
        g.fillStyle = LIGHT.text;
        g.fillText(tk.text, left + inset, y);
      } else {
        g.fillStyle = LIGHT.text2;
        g.font = `${f.size}px ${TEXT}`;
        g.fillText(tk.text, x, y);
      }
      x += w;
    }
  });
}

function spaced(g, text, x, y, tracking) {
  let cx = x;
  for (const ch of text) {
    g.fillText(ch, cx, y);
    cx += g.measureText(ch).width + tracking;
  }
}
