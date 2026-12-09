// Shareable output: a PNG report laid out as a document, and a versioned JSON
// file that reloads the exact analysis. See the design brief for the layout.

import { CHECKS, RANK, STATUS_WORD, graphemes, cleanText, clipText } from './plain.js';
import { glyph } from './glyphs.js';

export const FORMAT = 'photo-physics/1';

const MONO = 'ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, monospace';

/** SHA-256 of an ArrayBuffer, as lowercase hex. */
export async function sha256(buffer) {
  const d = await crypto.subtle.digest('SHA-256', buffer);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const pt = (p) => ({ x: round(p.x), y: round(p.y) });
const round = (v) => Math.round(v * 100) / 100;

/** Everything needed to reproduce an analysis, as plain JSON. */
export function serialize({ name, w, h, hash, constraints, groups, reflections }) {
  return {
    format: FORMAT,
    created: new Date().toISOString(),
    image: { name, width: w, height: h, sha256: hash || null },
    shadows: constraints.map((k) => (k.type === 'attached'
      ? { kind: 'attached', point: pt(k.p), litSide: pt(k.n), tolerance: k.deg }
      : { kind: 'cast', shadow: pt(k.s), object: pt(k.o), tolerance: k.deg })),
    lineGroups: groups.map((g) => ({
      name: g.name,
      flat: !!g.flat,
      lines: g.segments.map((s) => ({ a: pt(s.a), b: pt(s.b), tolerance: s.deg })),
    })),
    reflections: reflections.map((r) => ({ object: pt(r.a), reflection: pt(r.b), tolerance: r.deg })),
  };
}

/**
 * Validate and convert a saved analysis into the app's preset shape.
 * Throws an Error with a readable message if the file is not usable.
 */
export function parseAnalysis(obj) {
  if (!obj || typeof obj !== 'object') throw new Error('This file is not a Photo Physics analysis.');
  if (obj.format !== FORMAT) throw new Error(`Unsupported analysis format: ${cleanText(clipText(String(obj.format), 40))}`);
  const P = (p) => {
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) throw new Error('The analysis contains an invalid point.');
    return { x: p.x, y: p.y };
  };
  const D = (v, dflt) => (Number.isFinite(v) && v > 0 && v <= 60 ? v : dflt);
  const arr = (a) => (Array.isArray(a) ? a : []);
  return {
    image: {
      name: String(obj.image?.name ?? ''),
      width: Number(obj.image?.width) || 0,
      height: Number(obj.image?.height) || 0,
      sha256: typeof obj.image?.sha256 === 'string' ? obj.image.sha256 : null,
    },
    shadows: arr(obj.shadows).map((k) => (k.kind === 'attached'
      ? { type: 'attached', p: P(k.point), n: P(k.litSide), deg: D(k.tolerance, 5) }
      : { s: P(k.shadow), o: P(k.object), deg: D(k.tolerance, 3) })),
    groups: arr(obj.lineGroups).map((g) => ({
      flat: !!g.flat,
      segments: arr(g.lines).map((s) => ({ a: P(s.a), b: P(s.b), deg: D(s.tolerance, 1) })),
    })),
    reflections: arr(obj.reflections).map((r) => ({ a: P(r.object), b: P(r.reflection), deg: D(r.tolerance, 2) })),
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

export function baseName(name) {
  const n = String(name || 'image').replace(/\.[a-z0-9]{2,5}$/i, '');
  return n.replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'image';
}

// ---------- the PNG report ----------
// One page in the app's light look, sized for a phone: 1080 px wide, so a
// shared copy shown at phone width keeps every line readable. Light colours
// whatever the app's theme, because the page is a document.

export const SITE = 'https://unicornkiller42.github.io/photo-physics/';

const MANUAL = ['shadows', 'lines', 'reflections'];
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

/**
 * The findings as the report lists them: plain title, status word and
 * one-liner from src/plain.js, then the technical wording, worst first.
 */
export function reportFindings(cards) {
  return [...(cards || [])]
    .sort((a, b) => RANK[a.status] - RANK[b.status])
    .map((c) => ({
      id: c.id,
      title: c.title || CHECKS[c.id]?.title || c.id,
      glyph: c.glyph || CHECKS[c.id]?.glyph || c.id,
      status: c.status,
      word: STATUS_WORD[c.status] || '',
      summary: c.summary || '',
      detail: [...(c.items || [])]
        .sort((a, b) => RANK[a.status] - RANK[b.status])
        .map((it) => `${it.text || ''}${it.progress || ''}`.trim())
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
  tone: { bad: '#d92d20', lead: '#c26a00', ok: '#1d8a4a', info: '#8a8a91' },
  fill: { bad: 'rgba(217, 45, 32, 0.1)', lead: 'rgba(214, 125, 0, 0.13)', ok: 'rgba(29, 138, 74, 0.11)', info: 'rgba(120, 120, 128, 0.13)' },
};
const DISPLAY = '-apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro", system-ui, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
const TEXT = '-apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro", system-ui, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';

const W = 1080; // page width in pixels
const M = 40; // page margin
const PAD = 44; // card padding
const R = 40; // card corner radius
const TILE = 104;

/** Width the report shows the photo at; render the figure at this width. */
export const FIGURE_WIDTH = W - M * 2;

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
  const H = paint(probe.getContext('2d'), figure, meta);
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = Math.ceil(H);
  paint(cv.getContext('2d'), figure, meta);
  return cv;
}

/** Draw the page and return its height. */
function paint(g, figure, meta) {
  const ids = new Set(meta.ids || []);
  const inner = W - M * 2;
  g.textBaseline = 'alphabetic';
  g.fillStyle = LIGHT.bg;
  g.fillRect(0, 0, W, g.canvas.height);
  let y = M;

  // Brand line.
  g.fillStyle = LIGHT.text2;
  g.font = `600 30px ${TEXT}`;
  g.fillText('Photo Physics', M + 8, y + 30);
  y += 60;

  // The one answer.
  const s = meta.summary || {};
  const st = s.status || s.cls || 'info';
  const title = lines(g, s.title || '', inner - PAD * 2, `700 64px ${DISPLAY}`);
  const sub = lines(g, s.sub || '', inner - PAD * 2, `38px ${TEXT}`);
  const sumH = PAD + 120 + 36 + title.length * 74 + 14 + sub.length * 52 + PAD - 8;
  card(g, M, y, inner, sumH);
  let cy = y + PAD;
  g.fillStyle = st === 'info' ? LIGHT.tone.info : LIGHT.tone[st];
  g.beginPath();
  g.arc(M + PAD + 60, cy + 60, 60, 0, Math.PI * 2);
  g.fill();
  drawGlyph(g, st, M + PAD + 18, cy + 18, 84, '#ffffff', 2.4);
  cy += 120 + 36;
  g.fillStyle = LIGHT.text;
  g.font = `700 64px ${DISPLAY}`;
  title.forEach((l, i) => g.fillText(l, M + PAD, cy + 56 + i * 74));
  cy += title.length * 74 + 14;
  g.fillStyle = LIGHT.text2;
  g.font = `38px ${TEXT}`;
  sub.forEach((l, i) => g.fillText(l, M + PAD, cy + 40 + i * 52));
  y += sumH + 56;

  // Findings, worst first.
  const findings = reportFindings(meta.cards);
  if (findings.length) {
    header(g, 'Findings', y);
    y += 56;
    const tx = M + PAD + TILE + 32; // text column
    const tw = M + inner - PAD - tx;
    for (const f of findings) {
      const t = lines(g, f.title, tw - 60, `600 44px ${TEXT}`);
      const sm = lines(g, f.summary, tw, `38px ${TEXT}`);
      const det = f.detail.map((d) => wrapRich(g, d, tw, chipIds(f.id, ids), DETAIL));
      const detH = det.length ? 34 + det.reduce((h, l) => h + l.length * 42 + 18, -18) + 6 : 0;
      const h = PAD + t.length * 54 + 6 + 44 + 12 + sm.length * 52 + detH + PAD - 10;
      card(g, M, y, inner, Math.max(h, TILE + PAD * 2));
      let fy = y + PAD;
      // Check tile.
      g.fillStyle = LIGHT.fill[f.status];
      g.beginPath();
      g.roundRect(M + PAD, fy, TILE, TILE, 28);
      g.fill();
      drawGlyph(g, f.glyph, M + PAD + 22, fy + 22, TILE - 44, LIGHT.tone[f.status], 1.75);
      // Title, status, one-liner.
      g.fillStyle = LIGHT.text;
      g.font = `600 44px ${TEXT}`;
      t.forEach((l, i) => g.fillText(l, tx, fy + 42 + i * 54));
      fy += t.length * 54 + 6;
      statusLine(g, f, tx, fy);
      fy += 44 + 12;
      g.fillStyle = LIGHT.text2;
      g.font = `38px ${TEXT}`;
      sm.forEach((l, i) => g.fillText(l, tx, fy + 38 + i * 52));
      fy += sm.length * 52;
      // The technical wording, smaller.
      if (det.length) {
        fy += 24;
        g.fillStyle = LIGHT.sep;
        g.fillRect(tx, fy, tw, 2);
        fy += 10;
        det.forEach((dl) => {
          drawRich(g, dl, tx, fy + 32, DETAIL);
          fy += dl.length * 42 + 18;
        });
      }
      y += Math.max(h, TILE + PAD * 2) + 20;
    }
    y += 36;
  }

  // The photo, with only the marks that matter.
  if (figure) {
    const shown = [...new Set([...figureChecks(meta.cards)].map((id) => CHECKS[id === 'regions' ? 'perspective' : id]?.title))].filter(Boolean);
    header(g, 'Photo', y);
    y += 56;
    const fh = Math.round((figure.height * inner) / figure.width);
    g.save();
    g.beginPath();
    g.roundRect(M, y, inner, fh, R);
    g.clip();
    g.drawImage(figure, M, y, inner, fh);
    const k = meta.w ? inner / meta.w : 0;
    grainBoxes(meta.cards).forEach((b, i) => outline(g, M + b[0] * k, y + b[1] * k, (b[2] - b[0]) * k, (b[3] - b[1]) * k, `G${i + 1}`));
    g.restore();
    y += fh + 22;
    const cap = lines(g, shown.length ? `Marks shown: ${shown.join(', ')}.` : 'No marks drawn: no finding points at one area.', inner - 16, `30px ${TEXT}`);
    g.fillStyle = LIGHT.text2;
    g.font = `30px ${TEXT}`;
    cap.forEach((l, i) => g.fillText(l, M + 8, y + 30 + i * 40));
    y += cap.length * 40 + 56;
  }

  // Footer: what was checked, when, and where.
  g.fillStyle = LIGHT.sep;
  g.fillRect(M + 8, y, inner - 16, 2);
  y += 24;
  const rows = [
    [`600 30px ${TEXT}`, LIGHT.text, fitLines(g, meta.name || 'Untitled image', inner - 16, `600 30px ${TEXT}`, 2)],
    [`28px ${TEXT}`, LIGHT.text2, `${meta.w} × ${meta.h} px${meta.hash ? ` · SHA-256 ${meta.hash.slice(0, 16)}…` : ''}`],
    [`28px ${TEXT}`, LIGHT.text2, `Saved ${meta.date || ''}`.trim()],
    [`600 30px ${TEXT}`, LIGHT.tint, SITE],
  ];
  for (const [font, color, text] of rows) {
    for (const l of lines(g, text, inner - 16, font)) {
      g.font = font;
      g.fillStyle = color;
      g.fillText(l, M + 8, y + 32);
      y += 42;
    }
  }
  return y + M;
}

const DETAIL = { size: 30, chip: 27 };

function card(g, x, y, w, h) {
  g.save();
  g.shadowColor = 'rgba(0, 0, 0, 0.06)';
  g.shadowBlur = 24;
  g.shadowOffsetY = 6;
  g.fillStyle = LIGHT.card;
  g.beginPath();
  g.roundRect(x, y, w, h, R);
  g.fill();
  g.restore();
}

function header(g, text, y) {
  g.fillStyle = LIGHT.text2;
  g.font = `600 30px ${TEXT}`;
  spaced(g, text.toUpperCase(), M + PAD, y + 32, 1.5);
}

function statusLine(g, f, x, y) {
  const d = 40;
  if (f.status === 'info') {
    g.strokeStyle = 'rgba(120, 120, 128, 0.35)';
    g.lineWidth = 3;
    g.beginPath();
    g.arc(x + d / 2, y + d / 2, d / 2 - 1.5, 0, Math.PI * 2);
    g.stroke();
    drawGlyph(g, 'info', x + 6, y + 6, d - 12, LIGHT.text3, 2.6);
  } else {
    g.fillStyle = LIGHT.tone[f.status];
    g.beginPath();
    g.arc(x + d / 2, y + d / 2, d / 2, 0, Math.PI * 2);
    g.fill();
    drawGlyph(g, f.status, x + 6, y + 6, d - 12, '#ffffff', 2.6);
  }
  g.fillStyle = f.status === 'info' ? LIGHT.text2 : LIGHT.tone[f.status];
  g.font = `600 32px ${TEXT}`;
  g.fillText(f.word, x + d + 14, y + 32);
}

function outline(g, x, y, w, h, label) {
  g.save();
  g.strokeStyle = LIGHT.tone.bad;
  g.lineWidth = 4;
  g.setLineDash([14, 8]);
  g.strokeRect(x, y, w, h);
  g.setLineDash([]);
  g.font = `600 24px ${MONO}`;
  const lw = g.measureText(label).width + 16;
  g.fillStyle = 'rgba(13, 14, 16, 0.86)';
  g.beginPath();
  g.roundRect(x, Math.max(y - 40, 0), lw, 32, 6);
  g.fill();
  g.fillStyle = '#ff5b4f';
  g.fillText(label, x + 8, Math.max(y - 40, 0) + 24);
  g.restore();
}

/** Cut a word wider than `width` into pieces that fit, between characters
 * (never inside an emoji). Uses the current font. */
export function breakWord(g, word, width) {
  const out = [];
  let cur = '';
  for (const ch of graphemes(word)) {
    if (cur && g.measureText(cur + ch).width > width) {
      out.push(cur);
      cur = ch;
    } else cur += ch;
  }
  if (cur) out.push(cur);
  return out;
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
 */
export function wrapRich(g, text, width, ids, f = { size: 16, chip: 14 }) {
  const runs = idRuns(text, ids);

  // Break plain runs into words, keep IDs whole. A word wider than the line
  // is cut between characters so it cannot run off the page.
  const tokens = [];
  for (const r of runs) {
    if (r.id) { tokens.push(r); continue; }
    for (const part of r.text.split(/(\s+)/)) {
      if (!part) continue;
      const tk = { text: part, id: false };
      if (/^\s+$/.test(part) || tokenWidth(g, tk, f) <= width) tokens.push(tk);
      else for (const piece of breakWord(g, part, width)) tokens.push({ text: piece, id: false });
    }
  }
  const lines = [[]];
  let x = 0;
  for (const tk of tokens) {
    const w = tokenWidth(g, tk, f);
    if (x + w > width && x > 0 && !/^\s+$/.test(tk.text)) {
      lines.push([]);
      x = 0;
    }
    if (x === 0 && /^\s+$/.test(tk.text)) continue;
    lines[lines.length - 1].push(tk);
    x += w;
  }
  return lines;
}

const chipPad = (f) => Math.round(f.chip * 0.7);

function tokenWidth(g, tk, f) {
  if (tk.id) {
    g.font = `500 ${f.chip}px ${MONO}`;
    return g.measureText(tk.text).width + chipPad(f);
  }
  g.font = `${f.size}px ${TEXT}`;
  return g.measureText(tk.text).width;
}

function drawRich(g, lines, x0, y0, f) {
  const lh = Math.round(f.size * 1.4);
  lines.forEach((line, li) => {
    let x = x0;
    const y = y0 + li * lh;
    for (const tk of line) {
      const w = tokenWidth(g, tk, f);
      if (tk.id) {
        g.fillStyle = LIGHT.chip;
        g.beginPath();
        g.roundRect(x, y - f.size * 0.95, w - 3, f.size * 1.3, 6);
        g.fill();
        g.fillStyle = LIGHT.text;
        g.font = `500 ${f.chip}px ${MONO}`;
        g.fillText(tk.text, x + chipPad(f) / 2 - 1, y);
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
