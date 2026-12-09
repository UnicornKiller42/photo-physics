// Shareable output: a PNG report laid out as a document, and a versioned JSON
// file that reloads the exact analysis. See the design brief for the layout.

export const FORMAT = 'photo-physics/1';

const PAPER = {
  bg: '#ffffff',
  ink: '#15161a',
  ink2: '#5f636b',
  ink3: '#8a8e96',
  line: '#e3e4e8',
  chip: '#eef0f3',
  red: '#d93a2f',
  redTint: '#fdecea',
  green: '#1f9d63',
  greenTint: '#e6f5ee',
  infoTint: '#f0f1f4',
  amber: '#a36a00',
  amberTint: '#fdf3dc',
};
const SANS = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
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
  if (obj.format !== FORMAT) throw new Error(`Unsupported analysis format: ${String(obj.format).slice(0, 40)}`);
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

/** Trigger a download of a Blob under a file name. */
export function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function baseName(name) {
  const n = String(name || 'image').replace(/\.[a-z0-9]{2,5}$/i, '');
  return n.replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'image';
}

/**
 * Lay out the report page.
 * @param {HTMLCanvasElement} figure the image with overlays already drawn
 * @param {{name,w,h,hash,items,summary,date,ids}} meta  ids: item IDs to draw as chips
 * @returns {HTMLCanvasElement}
 */
export function renderReport(figure, meta) {
  const W = 1600;
  const M = 64; // page margin
  const inner = W - M * 2;
  const measure = document.createElement('canvas').getContext('2d');
  const ids = new Set(meta.ids || []);

  // Findings layout first, so the page height is known.
  const findings = meta.items.map((it) => ({ ...it, lines: wrapRich(measure, it.text, inner - 40, ids) }));
  const findingsH = findings.reduce((s, f) => s + f.lines.length * 24 + 20, 0);

  const headerH = 150;
  const figH = Math.round((figure.height * inner) / figure.width);
  const summaryH = 92;
  const footerH = 120;
  const H = M + headerH + figH + 40 + summaryH + findingsH + footerH;

  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const g = cv.getContext('2d');
  g.fillStyle = PAPER.bg;
  g.fillRect(0, 0, W, H);
  g.textBaseline = 'alphabetic';

  // Header.
  let y = M;
  g.fillStyle = PAPER.ink2;
  g.font = `600 13px ${SANS}`;
  spaced(g, 'PHOTO PHYSICS  ·  CONSISTENCY REPORT', M, y + 12, 1.4);
  g.fillStyle = PAPER.ink;
  g.font = `600 28px ${SANS}`;
  g.fillText(meta.name || 'Untitled image', M, y + 56);
  g.font = `13px ${MONO}`;
  g.fillStyle = PAPER.ink2;
  const rows = [
    ['Image', `${meta.w} × ${meta.h} px`],
    ['SHA-256', meta.hash || 'not available'],
    ['Created', meta.date],
  ];
  rows.forEach(([k, v], i) => {
    const ry = y + 88 + i * 20;
    g.fillStyle = PAPER.ink3;
    g.fillText(k, M, ry);
    g.fillStyle = PAPER.ink;
    g.fillText(v, M + 90, ry);
  });
  y += headerH;

  // Figure.
  g.drawImage(figure, M, y, inner, figH);
  g.strokeStyle = PAPER.line;
  g.lineWidth = 1;
  g.strokeRect(M + 0.5, y + 0.5, inner - 1, figH - 1);
  y += figH + 40;

  // Summary.
  const s = meta.summary;
  g.fillStyle = s.cls === 'bad' ? PAPER.red : s.cls === 'lead' ? PAPER.amber : s.cls === 'ok' ? PAPER.green : PAPER.ink3;
  g.fillRect(M, y, 4, 52);
  g.fillStyle = PAPER.ink;
  g.font = `600 24px ${SANS}`;
  g.fillText(s.title, M + 20, y + 22);
  g.fillStyle = PAPER.ink2;
  g.font = `16px ${SANS}`;
  g.fillText(s.sub, M + 20, y + 48);
  y += summaryH;

  // Findings.
  findings.forEach((f) => {
    g.fillStyle = PAPER.line;
    g.fillRect(M, y, inner, 1);
    const tint = { bad: PAPER.redTint, lead: PAPER.amberTint, ok: PAPER.greenTint, info: PAPER.infoTint }[f.status];
    const ink = { bad: PAPER.red, lead: PAPER.amber, ok: PAPER.green, info: PAPER.ink2 }[f.status];
    g.fillStyle = tint;
    roundRect(g, M, y + 12, 22, 22, 4);
    g.fill();
    g.fillStyle = ink;
    g.font = `700 13px ${MONO}`;
    const glyph = { bad: '×', lead: '!', ok: '✓', info: '–' }[f.status];
    g.fillText(glyph, M + 11 - g.measureText(glyph).width / 2, y + 28);
    drawRich(g, f.lines, M + 40, y + 28);
    y += f.lines.length * 24 + 20;
  });

  // Footer.
  y += 24;
  g.fillStyle = PAPER.line;
  g.fillRect(M, y, inner, 1);
  g.fillStyle = PAPER.ink2;
  g.font = `14px ${SANS}`;
  g.fillText('A clean result does not prove the image is genuine. Wrong pairings, several lights, sloped surfaces and image processing can also cause findings.', M, y + 30);
  g.fillStyle = PAPER.ink3;
  g.font = `13px ${SANS}`;
  g.fillText("Methods: Kee, O'Brien & Farid, ACM TOG 2013 (shadows); O'Brien & Farid, ACM TOG 2012 (reflections); vanishing-point geometry.", M, y + 56);
  g.font = `13px ${MONO}`;
  g.fillText('github.com/UnicornKiller42/photo-physics', M, y + 80);
  return cv;
}

// ---------- text helpers ----------

const ID_RE = /\b[A-Z]\d+\b/g;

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

/** Split text into runs of {text, id} and wrap them into lines. */
export function wrapRich(g, text, width, ids) {
  const runs = idRuns(text, ids);

  // Break plain runs into words, keep IDs whole.
  const tokens = [];
  for (const r of runs) {
    if (r.id) tokens.push(r);
    else for (const part of r.text.split(/(\s+)/)) if (part) tokens.push({ text: part, id: false });
  }
  const lines = [[]];
  let x = 0;
  for (const tk of tokens) {
    const w = tokenWidth(g, tk);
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

function tokenWidth(g, tk) {
  if (tk.id) {
    g.font = `500 14px ${MONO}`;
    return g.measureText(tk.text).width + 10;
  }
  g.font = `16px ${SANS}`;
  return g.measureText(tk.text).width;
}

function drawRich(g, lines, x0, y0) {
  lines.forEach((line, li) => {
    let x = x0;
    const y = y0 + li * 24;
    for (const tk of line) {
      const w = tokenWidth(g, tk);
      if (tk.id) {
        g.fillStyle = PAPER.chip;
        roundRect(g, x, y - 15, w - 2, 21, 3);
        g.fill();
        g.fillStyle = PAPER.ink;
        g.font = `500 14px ${MONO}`;
        g.fillText(tk.text, x + 4, y);
      } else {
        g.fillStyle = PAPER.ink;
        g.font = `16px ${SANS}`;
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

function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.roundRect(x, y, w, h, r);
}
