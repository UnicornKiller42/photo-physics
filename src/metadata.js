// File check: reads what an image file says about itself (quantization
// tables, EXIF, the EXIF thumbnail, XMP, text chunks, content credentials).
// Metadata is easy to edit or strip, so nothing here is more than a lead.

import { cleanText, clipText, isolate, blankText, MONTHS, MODULE_ERROR } from './plain.js';

// ---------- JPEG quantization ----------

/** Zigzag position k -> natural (row-major) index. */
export const ZIGZAG = [
  0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5,
  12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28,
  35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51,
  58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63,
];

/** JPEG Annex K tables (natural order), the base of libjpeg's quality scale. */
export const IJG_LUMA = [
  16, 11, 10, 16, 24, 40, 51, 61,
  12, 12, 14, 19, 26, 58, 60, 55,
  14, 13, 16, 24, 40, 57, 69, 56,
  14, 17, 22, 29, 51, 87, 80, 62,
  18, 22, 37, 56, 68, 109, 103, 77,
  24, 35, 55, 64, 81, 104, 113, 92,
  49, 64, 78, 87, 103, 121, 120, 101,
  72, 92, 95, 98, 112, 100, 103, 99,
];
export const IJG_CHROMA = [
  17, 18, 24, 47, 99, 99, 99, 99,
  18, 21, 26, 66, 99, 99, 99, 99,
  24, 26, 56, 99, 99, 99, 99, 99,
  47, 66, 99, 99, 99, 99, 99, 99,
  ...new Array(32).fill(99),
];

/** libjpeg's jpeg_quality_scaling + jpeg_add_quant_table (baseline). */
export function ijgTable(base, quality) {
  const q = Math.min(100, Math.max(1, Math.round(quality)));
  const scale = q < 50 ? Math.floor(5000 / q) : 200 - q * 2;
  return base.map((b) => Math.min(255, Math.max(1, Math.floor((b * scale + 50) / 100))));
}

/**
 * Estimate JPEG quality from natural-order tables. standard: exactly libjpeg's
 * scaled tables; error: mean absolute difference to the closest one.
 */
export function estimateQuality(luma, chroma = null) {
  if (!luma || luma.length !== 64) return null;
  let best = { quality: 0, error: Infinity, standard: false };
  for (let q = 1; q <= 100; q++) {
    const tl = ijgTable(IJG_LUMA, q);
    let err = 0;
    let max = 0;
    for (let i = 0; i < 64; i++) {
      const d = Math.abs(tl[i] - luma[i]);
      err += d;
      if (d > max) max = d;
    }
    let n = 64;
    if (chroma) {
      const tc = ijgTable(IJG_CHROMA, q);
      for (let i = 0; i < 64; i++) {
        const d = Math.abs(tc[i] - chroma[i]);
        err += d;
        if (d > max) max = d;
      }
      n = 128;
    }
    err /= n;
    if (err < best.error) best = { quality: q, error: err, standard: max === 0 };
  }
  best.error = Math.round(best.error * 100) / 100;
  // At 98+ every encoder's tables look alike (entries of 1 or 2).
  best.ambiguous = best.quality >= 98;
  return best;
}

function tablesQuality(tables, components) {
  if (!tables || !tables.length) return null;
  const byId = new Map(tables.map((t) => [t.id, t.q]));
  const lumaId = components?.[0]?.tq ?? 0;
  const chromaId = components?.[1]?.tq ?? (byId.has(1) ? 1 : null);
  const luma = byId.get(lumaId) || tables[0].q;
  const chroma = chromaId != null && chromaId !== lumaId ? byId.get(chromaId) || null : null;
  return estimateQuality(luma, chroma);
}

// ---------- byte helpers ----------

const ascii = (u8, a, b) => {
  // In pieces: byte-at-a-time += costs far more memory.
  const end = Math.min(b, u8.length);
  let s = '';
  for (let i = a; i < end; i += 8192) s += String.fromCharCode.apply(null, u8.subarray(i, Math.min(end, i + 8192)));
  return s;
};
const latin1 = ascii;
const utf8 = (u8, a = 0, b = u8.length) => new TextDecoder('utf-8', { fatal: false }).decode(u8.subarray(a, b));
/** EXIF text: UTF-8 if valid, else Latin-1, which older cameras write. */
const exifText = (u8, a = 0, b = u8.length) => {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(u8.subarray(a, b));
  } catch {
    return latin1(u8, a, b);
  }
};
const u16be = (u8, o) => (u8[o] << 8) | u8[o + 1];
const u32be = (u8, o) => ((u8[o] << 24) >>> 0) + (u8[o + 1] << 16) + (u8[o + 2] << 8) + u8[o + 3];
const u32le = (u8, o) => u8[o] + (u8[o + 1] << 8) + (u8[o + 2] << 16) + ((u8[o + 3] << 24) >>> 0);

function indexOf(u8, needle, from = 0, to = u8.length) {
  const n = needle.length;
  const first = needle.charCodeAt(0);
  outer: for (let i = from; i <= to - n; i++) {
    if (u8[i] !== first) continue;
    for (let j = 1; j < n; j++) if (u8[i + j] !== needle.charCodeAt(j)) continue outer;
    return i;
  }
  return -1;
}

/** s without trailing NULs. A loop, as /\0+$/ is quadratic on long NUL runs. */
function trimNulls(s) {
  let e = s.length;
  while (e > 0 && s.charCodeAt(e - 1) === 0) e--;
  return e === s.length ? s : s.slice(0, e);
}

// trim(), not /\s+$/, which is quadratic.
const clean = (s) => (s == null ? null : trimNulls(String(s)).trim() || null);

function toU8(input) {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  throw new TypeError('Expected bytes');
}

// ---------- EXIF (TIFF) ----------

/** Most bytes kept from an EXIF tag of a byte type (UNDEFINED, BYTE, ...). */
const EXIF_BYTES_LIMIT = 64 * 1024;

// 13 is IFD (an offset, like LONG); 16-18 are BigTIFF's 8-byte types.
// 129 is EXIF 3.0's UTF-8 text, read like ASCII (2).
const TYPE_SIZE = { 1: 1, 2: 1, 129: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 13: 4, 16: 8, 17: 8, 18: 8 };

/**
 * Readers over a classic or BigTIFF structure, or null for another header.
 * Never throws. readIfd(off) gives { tags, next, cut, past, bad }: cut when the IFD
 * runs past the end, past the tags whose values do, bad for over 1000 entries. Each IFD is read once.
 */
function tiffReader(u8) {
  if (u8.length < 8) return null;
  const le = u8[0] === 0x49 && u8[1] === 0x49;
  if (!le && !(u8[0] === 0x4d && u8[1] === 0x4d)) return null;
  const r16 = (o) => (le ? u8[o] | (u8[o + 1] << 8) : u16be(u8, o));
  const r32 = (o) => (le ? u32le(u8, o) : u32be(u8, o));
  /** An unsigned 8-byte value; Infinity past 2^53 (past any file). */
  const r64 = (o) => {
    const hi = le ? r32(o + 4) : r32(o);
    const lo = le ? r32(o) : r32(o + 4);
    return hi >= 0x200000 ? Infinity : hi * 0x100000000 + lo;
  };
  /** A signed 8-byte value (SLONG8). */
  const s64 = (o) => {
    const hi = (le ? r32(o + 4) : r32(o)) | 0;
    const lo = le ? r32(o) : r32(o + 4);
    return hi * 0x100000000 + lo;
  };
  const version = r16(2);
  const big = version === 43;
  if (!big && version !== 42) return null;
  // BigTIFF: offset size 8, then 2 reserved bytes, then IFD0's 8-byte offset.
  if (big && (u8.length < 16 || r16(4) !== 8)) return null;
  const rOff = big ? r64 : r32; // offsets, counts and the IFD's entry count
  const first = big ? r64(8) : r32(4);
  const head = big ? 8 : 2; // bytes of an IFD's entry count
  const entry = big ? 20 : 12;
  const inline = big ? 8 : 4; // value bytes kept in the entry itself
  const valAt = big ? 12 : 8;

  const seen = new Set();
  function readIfd(off) {
    const tags = new Map();
    const past = new Set();
    if (typeof off !== 'number' || !off || seen.has(off)) return { tags, next: 0, cut: false, past };
    if (off + head > u8.length) return { tags, next: 0, cut: true, past };
    seen.add(off);
    const n = big ? r64(off) : r16(off);
    if (n > 1000) return { tags, next: 0, cut: false, past, bad: true };
    for (let i = 0; i < n; i++) {
      const e = off + head + i * entry;
      if (e + entry > u8.length) break;
      const tag = r16(e);
      const type = r16(e + 2);
      const count = rOff(e + 4);
      const size = (TYPE_SIZE[type] || 1) * count;
      const at = size <= inline ? e + valAt : rOff(e + valAt);
      if (at + size > u8.length) {
        past.add(tag);
        continue;
      }
      tags.set(tag, { type, count, at, size });
    }
    const nx = off + head + n * entry;
    const end = nx + inline > u8.length;
    return { tags, next: end ? 0 : rOff(nx), cut: end, past };
  }
  /** Element i of an integer tag. */
  function num(type, at, i) {
    if (type === 3) return r16(at + 2 * i);
    if (type === 4 || type === 13) return r32(at + 4 * i);
    if (type === 9) return r32(at + 4 * i) | 0; // SLONG
    if (type === 16 || type === 18) return r64(at + 8 * i);
    if (type === 17) return s64(at + 8 * i);
    return null;
  }
  function value(t) {
    if (!t) return null;
    const { type, count, at } = t;
    if (type === 2 || type === 129) {
      // Cut at the first NUL: padding must not decide UTF-8 versus Latin-1.
      let end = at;
      while (end < at + count && u8[end] !== 0) end++;
      return clean(exifText(u8, at, end));
    }
    if ([3, 4, 9, 13, 16, 17, 18].includes(type)) return count === 1 ? num(type, at, 0) : Array.from({ length: Math.min(count, 16) }, (_, i) => num(type, at, i));
    if (type === 5 || type === 10) {
      // SRATIONAL is signed: a negative value must not read as about 4 billion.
      const sg = type === 10 ? (x) => x | 0 : (x) => x;
      const d = sg(r32(at + 4));
      return d ? sg(r32(at)) / d : null;
    }
    // A copy: a view would keep the file's buffer alive.
    return u8.slice(at, at + Math.min(count, EXIF_BYTES_LIMIT));
  }
  /** Element i of an offset-like integer tag, else null. */
  function item(t, i) {
    return [3, 4, 13, 16, 18].includes(t.type) ? num(t.type, t.at, i) : null;
  }
  /** First n elements of a (S)RATIONAL tag, null where the denominator is 0;
   * with zeroZero, 0/0 after the first element reads as 0. */
  function rationals(t, n, zeroZero = false) {
    if (!t || (t.type !== 5 && t.type !== 10) || t.count < n) return null;
    return Array.from({ length: n }, (_, i) => {
      const a = t.at + 8 * i;
      const d = t.type === 10 ? r32(a + 4) | 0 : r32(a + 4);
      if (!d && zeroZero && i > 0 && !r32(a)) return 0;
      return d ? (t.type === 10 ? r32(a) | 0 : r32(a)) / d : null;
    });
  }
  /** True when a (S)RATIONAL tag holds only zeros (0/1, 0/100); 0/0 is
   * damage unless zz. */
  function zeros(t, zz) {
    if (!t || (t.type !== 5 && t.type !== 10) || !t.count) return false;
    for (let i = 0; i < Math.min(t.count, 3); i++) if (r32(t.at + 8 * i) || (!zz && !r32(t.at + 8 * i + 4))) return false;
    return true;
  }
  const nul = (t) => t && !u8.subarray(t.at, t.at + t.size).some(Boolean);
  return { le, big, first, readIfd, value, item, rationals, zeros, nul };
}

/** Parse a TIFF/EXIF block. Never throws on damaged data. */
export function parseExif(u8) {
  const rd = tiffReader(u8);
  if (!rd) return null;
  const { le, first, readIfd, value } = rd;
  /** A byte-type tag's bytes as a view, for decoding on the spot; never stored. */
  function view(t) {
    if (!t || [2, 3, 4, 5, 9, 10, 13, 16, 17, 18, 129].includes(t.type)) return null;
    return u8.subarray(t.at, t.at + Math.min(t.count, 8 + 2 * TEXT_LIMIT));
  }

  const ifd0 = readIfd(first);
  const v0 = (tag) => value(ifd0.tags.get(tag));
  const exifIfd = readIfd(v0(0x8769));
  const ve = (tag) => value(exifIfd.tags.get(tag));
  const ifd1 = readIfd(ifd0.next);
  const v1 = (tag) => value(ifd1.tags.get(tag));
  // Damaged types: text fields accept strings, or BYTE/UNDEFINED bytes as
  // some writers use; sizes and orientation only whole numbers.
  const text = (t) => {
    const x = value(t);
    if (typeof x === 'string') return x;
    if (!(x instanceof Uint8Array) || !(t.type === 1 || t.type === 7)) return null;
    let end = 0;
    while (end < x.length && x[end] !== 0) end++;
    return clean(exifText(x, 0, Math.min(end, TEXT_LIMIT)));
  };
  const t0 = (tag) => text(ifd0.tags.get(tag));
  /** A pixel count: a whole number above 0, else null. */
  const size = (x) => (Number.isSafeInteger(x) && x > 0 ? x : null);
  const te = (tag) => text(exifIfd.tags.get(tag));
  // An unknown date is written as blanks and colons: no date.
  const day = (x) => (/\d/.test(x) ? x : null);

  const out = {
    make: t0(0x010f),
    model: t0(0x0110),
    software: t0(0x0131),
    modifyDate: day(t0(0x0132)),
    description: t0(0x010e),
    orientation: Number.isSafeInteger(v0(0x0112)) ? v0(0x0112) : null,
    dateTimeOriginal: day(te(0x9003)),
    offsetTime: te(0x9010),
    offsetTimeOriginal: te(0x9011),
    pixelX: size(ve(0xa002)),
    pixelY: size(ve(0xa003)),
    lens: te(0xa434),
    userComment: decodeUserComment(view(exifIfd.tags.get(0x9286)), le),
    gps: null,
    thumb: null,
    // IFD0 or the EXIF IFD unreadable, or a camera or date field past the end or of no known type.
    damaged: !first || [ifd0, exifIfd].some((d) => d.cut || d.bad || [0x010f, 0x0110, 0x0131, 0x0132, 0x9003].some((t) => d.past.has(t) || (d.tags.has(t) && !TYPE_SIZE[d.tags.get(t).type]))),
  };
  const tOff = v1(0x0201);
  const tLen = v1(0x0202);
  if (typeof tOff === 'number' && typeof tLen === 'number' && tLen > 0 && tOff + tLen <= u8.length) {
    out.thumb = { bytes: u8.slice(tOff, tOff + tLen) };
  }
  // After IFD1, so a GPS pointer at another IFD cannot hide it.
  if (ifd0.tags.has(0x8825)) out.gps = parseGps(rd, readIfd(v0(0x8825)));
  return out;
}

/**
 * The GPS position: { lat, lon, alt, time }, signed degrees (S and W
 * negative), metres, and UTC "YYYY:MM:DD HH:MM:SS". A missing reference, a
 * zero denominator or a value out of range leaves lat and lon null; so does
 * 0° N, 0° E, which devices write without a fix. Zeros only (0/1, not the
 * damaged 0/0), references or not, also set blank, as phones write without a
 * fix; so does Android's wipe (0/0, zero-byte references). Never throws.
 */
function parseGps(rd, g) {
  const out = { lat: null, lon: null, alt: null, time: null };
  const tag = (n) => g.tags.get(n);
  // ASCII as specified, or a byte as some writers use.
  const ref = (t) => {
    const x = rd.value(t);
    const c = typeof x === 'string' ? x.trim()[0] : x instanceof Uint8Array && x.length ? String.fromCharCode(x[0]) : '';
    return (c || '').toUpperCase();
  };
  const coord = (refTag, valTag, pos, neg, max) => {
    const r = ref(tag(refTag));
    const sign = r === pos ? 1 : r === neg ? -1 : 0;
    // A minute or second written 0/0 counts as 0; any other x/0 is damage.
    // Apple's ImageIO writes 59.996" as 60.00", so 60 is kept.
    const dms = rd.rationals(tag(valTag), 3, true);
    if (!sign || !dms || dms.some((x) => x == null || !Number.isFinite(x) || x < 0)) return null;
    const [d, m, s] = dms;
    if (m >= 60 || s > 60) return null;
    const v = d + m / 60 + s / 3600;
    return v <= max ? sign * v : null;
  };
  const zz = rd.nul(tag(0x0001)) && rd.nul(tag(0x0003));
  if (rd.zeros(tag(0x0002), zz) && rd.zeros(tag(0x0004), zz)) {
    out.blank = true;
    return out;
  }
  const lat = coord(0x0001, 0x0002, 'N', 'S', 90);
  const lon = coord(0x0003, 0x0004, 'E', 'W', 180);
  if (lat == null || lon == null || (lat === 0 && lon === 0)) return out;
  out.lat = lat;
  out.lon = lon;
  // Altitude ref: 0 above (or missing), 1 below sea level; EXIF 3.0's 2 and 3
  // are the same over the WGS 84 ellipsoid, which is not sea level.
  const a = rd.rationals(tag(0x0006), 1)?.[0];
  const rv = tag(0x0005) ? rd.value(tag(0x0005)) : 0;
  const aref = rv instanceof Uint8Array ? rv[0] : rv;
  if (a != null && Number.isFinite(a) && a >= 0 && a < 100000 && [0, 1, 2, 3].includes(aref)) {
    out.alt = aref % 2 ? -a : a;
    if (aref >= 2) out.altEllipsoid = true;
  }
  const day = rd.value(tag(0x001d));
  const hms = rd.rationals(tag(0x0007), 3);
  const dm = typeof day === 'string' ? /^(\d{4})[:-](\d{2})[:-](\d{2})$/.exec(day.trim()) : null;
  if (dm && +dm[1] && +dm[2] >= 1 && +dm[2] <= 12 && +dm[3] >= 1 && +dm[3] <= monthDays(+dm[1], +dm[2]) && hms && hms.every((x) => x != null && Number.isFinite(x) && x >= 0)) {
    const [h, mi, s] = hms.map(Math.floor);
    if (h < 24 && mi < 60 && s < 61) out.time = `${dm[1]}:${dm[2]}:${dm[3]} ${p2(h)}:${p2(mi)}:${p2(Math.min(s, 59))}`;
  }
  return out;
}

function decodeUserComment(raw, le) {
  if (!(raw instanceof Uint8Array) || raw.length <= 8) return null;
  const head = ascii(raw, 0, 8);
  const body = raw.subarray(8);
  let s;
  if (head.startsWith('UNICODE')) {
    // UCS-2 in an unreliable byte order: guess from the zeros. Text without
    // Latin letters (CJK) has none, so then the TIFF header's order decides.
    let zEven = 0;
    let zOdd = 0;
    for (let i = 0; i < Math.min(body.length, 200); i++) if (!body[i]) (i % 2 ? zOdd++ : zEven++);
    const be = zEven === zOdd ? !le : zEven > zOdd;
    s = new TextDecoder(be ? 'utf-16be' : 'utf-16le').decode(body.subarray(0, body.length - (body.length % 2)));
  } else if (head.startsWith('ASCII') || head === '\0\0\0\0\0\0\0\0') {
    s = exifText(body);
  } else {
    return null;
  }
  // Padding nulls go; a null inside the text separates words.
  return clean(trimNulls(s).replace(/\0/g, ' '));
}

// ---------- XMP ----------

const XML_NAMED = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' };
/** One pass, so "&#38;amp;" stays "&amp;"; hex and astral references too.
 * A reference past U+10FFFF is left as written. */
function xmlDecode(s) {
  return s.replace(/&(?:(lt|gt|quot|apos|amp)|#x([0-9a-fA-F]{1,8})|#(\d{1,10}));/g, (r, n, h, d) => {
    if (n) return XML_NAMED[n];
    const c = h ? parseInt(h, 16) : +d;
    return c <= 0x10ffff ? String.fromCodePoint(c) : r;
  });
}

// Every XMP search is indexOf-based and linear: lazy regexes rescan to the
// end for each unclosed tag, which a hostile file turns into a frozen tab.

/** The prefix `xmlns:p="uri"` binds, or `fallback`: legacy Adobe files
 * (Photoshop 7 to CS2) bind the xmp and xmpMM namespaces to "xap" / "xapMM". */
function xmpPrefix(xml, uri, fallback) {
  for (let i = xml.indexOf(uri), n = 0; i >= 0 && n < 8; i = xml.indexOf(uri, i + 1), n++) {
    if (xml[i + uri.length] !== '"' && xml[i + uri.length] !== "'") continue;
    const m = /xmlns:([A-Za-z_][\w.-]{0,40})\s*=\s*["']$/.exec(xml.slice(Math.max(0, i - 60), i));
    if (m) return m[1];
  }
  return fallback;
}

/** Longest XMP text read, in characters. */
export const XMP_LIMIT = 512 * 1024;

const isWord = (c) => c !== undefined && /\w/.test(c);
const isSpace = (c) => c !== undefined && /\s/.test(c);

/** Value of attribute `name="..."` (or '...'), name at a word start; null if none. */
function xmpAttr(xml, name) {
  const missing = {}; // quote characters known to be absent from some point on
  for (let i = xml.indexOf(name); i >= 0; i = xml.indexOf(name, i + 1)) {
    if (isWord(xml[i - 1])) continue;
    let j = i + name.length;
    while (isSpace(xml[j])) j++;
    if (xml[j] !== '=') continue;
    j++;
    while (isSpace(xml[j])) j++;
    const qc = xml[j];
    if (qc !== '"' && qc !== "'") continue;
    if (missing[qc] != null && missing[qc] <= j) continue;
    const end = xml.indexOf(qc, j + 1);
    if (end < 0) { missing[qc] = j; continue; }
    return xml.slice(j + 1, end);
  }
  return null;
}

/** Inner text of the first <name ...>...</name>, or null. */
function xmpElement(xml, name) {
  const open = `<${name}`;
  const close = `</${name}>`;
  for (let i = xml.indexOf(open); i >= 0; i = xml.indexOf(open, i + 1)) {
    const j = i + open.length;
    if (xml[j] !== '>' && !isSpace(xml[j])) continue;
    const gt = xml.indexOf('>', j);
    if (gt < 0) return null;
    if (xml[gt - 1] === '/') { i = gt; continue; } // self-closing: no inner text
    const end = xml.indexOf(close, gt + 1);
    // No close after this open: none after any later open either.
    return end < 0 ? null : xml.slice(gt + 1, end);
  }
  return null;
}

/** rdf:resource of the first self-closing <name rdf:resource="..."/> (IPTC URIs), or null. */
function xmpResource(xml, name) {
  const open = `<${name}`;
  for (let i = xml.indexOf(open); i >= 0; i = xml.indexOf(open, i + 1)) {
    const j = i + open.length;
    if (!isSpace(xml[j])) continue;
    const gt = xml.indexOf('>', j);
    if (gt < 0) return null;
    if (xml[gt - 1] !== '/') { i = gt; continue; }
    const m = /\srdf:resource\s*=\s*(?:"([^"]*)"|'([^']*)')/.exec(xml.slice(j, gt));
    if (m) return clean(xmlDecode(m[1] ?? m[2]));
    i = gt;
  }
  return null;
}

/** Inner text of the first <rdf:li ...>...</rdf:li>; null if none. */
function firstLi(xml) {
  const i = xml.indexOf('<rdf:li');
  if (i < 0) return null;
  const gt = xml.indexOf('>', i + 7);
  if (gt < 0) return null;
  const end = xml.indexOf('</rdf:li>', gt + 1);
  return end < 0 ? null : xml.slice(gt + 1, end);
}

/** Text with <...> tags removed, in linear time. */
function stripTags(s) {
  let out = '';
  let i = 0;
  for (;;) {
    const lt = s.indexOf('<', i);
    if (lt < 0) return out + s.slice(i);
    const gt = s.indexOf('>', lt + 1);
    if (gt < 0) return out + s.slice(i);
    out += gt === lt + 1 ? s.slice(i, gt + 1) : s.slice(i, lt);
    i = gt + 1;
  }
}

/** A property written as an attribute or a (possibly rdf:Alt) element. */
function xmpProp(xml, name) {
  const a = xmpAttr(xml, name);
  if (a != null) return clean(xmlDecode(a));
  const inner = xmpElement(xml, name);
  if (inner == null) return xmpResource(xml, name);
  const li = firstLi(inner);
  return clean(xmlDecode(stripTags(li != null ? li : inner)));
}

/** XMP history steps kept; a longer history is marked historyMore. */
export const HISTORY_MAX = 50;

/** How many steps an XMP history records, as words. */
function stepsText(xmp) {
  const n = xmp.history.length;
  return xmp.historyMore ? `more than ${n} steps` : `${n} step${n === 1 ? '' : 's'}`;
}

// China's AI-content label (GB 45438-2025, TC260 guide): an XMP namespace,
// found by its URI as any prefix may be bound, with Label and ContentProducer
// as attributes, elements or one JSON value.
const AIGC_MEANING = { 1: 'AI-generated', 2: 'possibly AI-generated', 3: 'suspected to be AI-generated' };
const AIGC_NS = 'www.tc260.org.cn/ns/AIGC/1.0';
const AIGC_DECL_RE = /xmlns(?::([A-Za-z_][\w.-]{0,40}))?\s*=\s*["']https?:\/\/$/;

/** The AIGC label in an XMP packet, or null: {label: '1'|'2'|'3'|null, producer}. */
function xmpAigc(xml) {
  let label = null;
  let producer = null;
  let n = 0;
  for (let i = xml.indexOf(AIGC_NS); i >= 0 && n < 8; i = xml.indexOf(AIGC_NS, i + 1), n++) {
    const decl = AIGC_DECL_RE.exec(xml.slice(Math.max(0, i - 80), i));
    if (!decl) continue;
    const p = decl[1];
    const read = (k) => {
      if (p) return xmpProp(xml, `${p}:${k}`);
      const inner = xmpElement(xml.slice(i), k);
      return inner == null ? null : clean(xmlDecode(stripTags(inner)));
    };
    let l = read('Label');
    let c = read('ContentProducer');
    const json = l == null ? read('AIGC') : null;
    if (json) {
      l = /"Label"\s*:\s*"?\s*(\d)/.exec(json)?.[1] ?? null;
      c = c ?? /"ContentProducer"\s*:\s*"([^"]{0,200})"/.exec(json)?.[1] ?? null;
    }
    if (label == null && l != null && /^[123]$/.test(l.trim())) label = l.trim();
    if (producer == null && c) producer = clean(c);
  }
  return label || producer ? { label, producer } : null;
}

/** Longest photoshop:History edit log kept, in characters. */
const HISTORY_LOG_MAX = 2000;

/**
 * Minimal XMP reader: CreatorTool, dates, history, IPTC digital source type and credit,
 * AIGC label, Photoshop's edit log and ancestors, embedded GDepth/GImage.
 * `limit` is the longest text read (larger for extended XMP).
 */
export function parseXmp(xml, limit = XMP_LIMIT) {
  if (!xml) return null;
  if (xml.length > limit) xml = xml.slice(0, limit);
  if (!/x:xmpmeta|rdf:RDF/.test(xml)) return null;
  const xmp = xmpPrefix(xml, 'http://ns.adobe.com/xap/1.0/', 'xmp');
  const out = {
    creatorTool: xmpProp(xml, `${xmp}:CreatorTool`),
    createDate: xmpProp(xml, `${xmp}:CreateDate`),
    modifyDate: xmpProp(xml, `${xmp}:ModifyDate`),
    dateCreated: xmpProp(xml, 'photoshop:DateCreated'),
    // Exiv2 binds IPTC Extension to "iptcExt".
    digitalSourceType: xmpProp(xml, `${xmpPrefix(xml, 'http://iptc.org/std/Iptc4xmpExt/2008-02-29/', 'Iptc4xmpExt')}:DigitalSourceType`),
    credit: xmpProp(xml, 'photoshop:Credit'),
    aigc: xmpAigc(xml),
    history: [],
    historyMore: false, // the history has more than the steps kept
    documentAncestors: 0,
    // Photoshop's text edit log, written when its history log setting is on.
    historyLog: null,
    // Google camera payloads (portrait depth map, original image); never decoded.
    embedded: null,
  };
  const log = xmpProp(xml, 'photoshop:History');
  if (log) out.historyLog = log.length > HISTORY_LOG_MAX ? `${log.slice(0, HISTORY_LOG_MAX)}…` : log;
  const depth = xml.indexOf('GDepth:Data') >= 0;
  const image = xml.indexOf('GImage:Data') >= 0;
  if (depth || image) out.embedded = { depth, image };
  const hist = xmpElement(xml, `${xmpPrefix(xml, 'http://ns.adobe.com/xap/1.0/mm/', 'xmpMM')}:History`);
  if (hist != null) {
    let noClose = -1; // from here on there is no </rdf:li>
    let i = hist.indexOf('<rdf:li');
    // One step past the limit tells whether there are more.
    while (i >= 0 && out.history.length <= HISTORY_MAX) {
      const k = i + 7;
      // The tag ends at the last '>' before the next '<': an attribute value
      // may hold an unescaped '>' but never a '<'. Each scan stops at the
      // next '<', so many unclosed '<rdf:li ' stay linear.
      let gt = -2;
      if (!isWord(hist[k])) {
        const lt = hist.indexOf('<', k);
        gt = lt < 0 ? hist.length : lt;
        while (--gt >= k && hist[gt] !== '>');
        if (gt < k) gt = lt < 0 ? -1 : -2;
      }
      if (gt === -1) break;
      let next = k;
      let chunk = null;
      if (gt >= 0 && hist[gt - 1] === '/') {
        chunk = `${hist.slice(k, gt - 1)} `;
        next = gt + 1;
      } else if (gt >= 0 && !(noClose >= 0 && noClose <= gt)) {
        const end = hist.indexOf('</rdf:li>', gt + 1);
        if (end < 0) noClose = gt;
        else {
          chunk = `${hist.slice(k, gt)} ${hist.slice(gt + 1, end)}`;
          next = end + 9;
        }
      }
      if (chunk != null) {
        const ev = {
          action: xmpProp(chunk, 'stEvt:action'),
          agent: xmpProp(chunk, 'stEvt:softwareAgent'),
          when: xmpProp(chunk, 'stEvt:when'),
          changed: xmpProp(chunk, 'stEvt:changed'),
        };
        if (ev.action || ev.agent) out.history.push(ev);
      }
      i = hist.indexOf('<rdf:li', next);
    }
    if (out.history.length > HISTORY_MAX) {
      out.history.length = HISTORY_MAX;
      out.historyMore = true;
    }
  }
  const anc = xmpElement(xml, 'photoshop:DocumentAncestors');
  if (anc != null) for (let i = anc.indexOf('<rdf:li'); i >= 0; i = anc.indexOf('<rdf:li', i + 7)) out.documentAncestors++;
  return out;
}

// ---------- extended XMP ----------

// A JPEG segment holds at most 64 KB, so a large XMP (Photoshop's
// DocumentAncestors and history, Google cameras' GDepth/GImage) goes into
// extension segments: namespace, a 32-character GUID (the MD5 of the whole
// extension, named by xmpNote:HasExtendedXMP in the main packet), the full
// length and this chunk's offset (4 bytes each, big-endian), then the chunk.

export const XMP_EXT_NS = 'http://ns.adobe.com/xmp/extension/\0';
/** Longest extended XMP assembled, in bytes; a longer one is read up to here. */
export const XMP_EXT_LIMIT = 8 * 1024 * 1024;
/** Most extension segments kept from one file (8 MB is about 130). */
const XMP_EXT_CHUNKS = 1024;

/** One extension segment's payload (after the namespace): {guid, full, offset, data}, or null. */
function xmpExtChunk(u8, s, e) {
  if (e - s < 40) return null;
  const guid = ascii(u8, s, s + 32);
  if (!/^[0-9A-Fa-f]{32}$/.test(guid)) return null;
  return { guid: guid.toUpperCase(), full: u32be(u8, s + 32), offset: u32be(u8, s + 36), data: u8.subarray(s + 40, e) };
}

/**
 * Join the extension chunks whose GUID matches `guid`, by offset (any order,
 * a repeated offset counts once). Returns {text, status, chunks, bytes}:
 * status 'ok', 'capped' (longer than XMP_EXT_LIMIT, the start read),
 * 'missing' (a gap: nothing read), 'none' (no chunk has the GUID).
 */
export function joinXmpExtension(chunks, guid) {
  const want = String(guid || '').trim().toUpperCase();
  const mine = chunks.filter((c) => c.guid === want);
  if (!want || !mine.length) return { text: null, status: 'none', chunks: 0, bytes: 0 };
  // The full length the first chunk states; chunks that disagree are not this packet.
  const full = mine[0].full;
  const parts = mine.filter((c) => c.full === full && c.offset < full).sort((a, b) => a.offset - b.offset);
  const size = Math.min(full, XMP_EXT_LIMIT);
  // Check that the chunks cover [0, size) before allocating anything.
  let covered = 0;
  const used = [];
  for (const c of parts) {
    if (c.offset > covered) break;
    const end = Math.min(c.offset + c.data.length, full);
    if (end > covered) { used.push(c); covered = end; }
    if (covered >= size) break;
  }
  const res = { text: null, status: 'missing', chunks: new Set(parts.map((c) => c.offset)).size, bytes: full };
  // A stated length of 0 leaves no chunk to read: nothing was read, not an empty packet.
  if (covered < size || !used.length) return res;
  const buf = new Uint8Array(size);
  for (const c of used) {
    const n = Math.min(c.data.length, size - c.offset);
    if (n > 0) buf.set(c.data.subarray(0, n), c.offset);
  }
  res.text = utf8(buf);
  res.status = full > XMP_EXT_LIMIT ? 'capped' : 'ok';
  return res;
}

const XMP_SCALARS = ['creatorTool', 'createDate', 'modifyDate', 'dateCreated', 'digitalSourceType', 'credit', 'aigc', 'historyLog', 'embedded'];

/**
 * The main packet with fields only the extension has filled in: the main
 * packet wins wherever it has a value. `fromExtended` lists the fields taken.
 */
export function mergeXmp(main, ext) {
  if (!main || !ext) return main || ext || null;
  const out = { ...main };
  const taken = [];
  for (const k of XMP_SCALARS) if (out[k] == null && ext[k] != null) { out[k] = ext[k]; taken.push(k); }
  if (!out.history.length && ext.history.length) {
    out.history = ext.history;
    out.historyMore = ext.historyMore;
    taken.push('history');
  }
  if (!out.documentAncestors && ext.documentAncestors) { out.documentAncestors = ext.documentAncestors; taken.push('documentAncestors'); }
  out.fromExtended = taken;
  return out;
}

// ---------- C2PA / JUMBF ----------

/**
 * Reassemble the JUMBF boxes in JPEG APP11 segments (JPEG XT, ISO/IEC
 * 18477-3, used by ISO/IEC 19566-5). `segments` are the payloads: 'JP', En
 * (box instance, 2 bytes), Z (packet sequence, 4 bytes), then the superbox's
 * LBox/TBox (and XLBox when LBox is 1), repeated in every packet. Packets are
 * grouped by En in order of first appearance and sorted by Z (a repeated Z
 * counts once); only the first keeps its box header, so a string split
 * across two segments reads whole.
 */
export function joinJumbf(segments) {
  const groups = new Map();
  for (const seg of segments) {
    if (seg.length < 8) continue;
    const en = (seg[2] << 8) | seg[3];
    const z = u32be(seg, 4);
    if (!groups.has(en)) groups.set(en, new Map());
    const g = groups.get(en);
    if (!g.has(z)) g.set(z, seg);
  }
  const parts = [];
  for (const g of groups.values()) {
    const packets = [...g.entries()].sort((a, b) => a[0] - b[0]).map((x) => x[1]);
    packets.forEach((p, k) => {
      if (k === 0) { parts.push(p.subarray(8)); return; }
      // A continuation repeats LBox/TBox, plus XLBox when LBox is 1.
      const head = 8 + 8 + (p.length >= 12 && u32be(p, 8) === 1 ? 8 : 0);
      if (p.length > head) parts.push(p.subarray(head));
    });
  }
  let total = 0;
  for (const p of parts) total += p.length;
  const all = new Uint8Array(total);
  let o = 0;
  for (const p of parts) { all.set(p, o); o += p.length; }
  return all;
}

/** Unverified hints readable in a JUMBF/C2PA payload. */
function c2paHints(u8) {
  const out = { label: indexOf(u8, 'c2pa') >= 0 ? 'c2pa' : 'jumbf', generator: null, aiSource: null };
  // CBOR: "claim_generator" key, then a text string header.
  let i = indexOf(u8, 'claim_generator');
  while (i >= 0) {
    const after = i + 15;
    if (u8[after] !== 0x5f /* '_' as in claim_generator_info */) {
      const h = u8[after];
      let len = -1;
      let start = after + 1;
      if (h >= 0x60 && h <= 0x77) len = h - 0x60;
      else if (h === 0x78) { len = u8[after + 1]; start = after + 2; }
      else if (h === 0x79) { len = u16be(u8, after + 1); start = after + 3; }
      if (len > 0 && len < 500) { out.generator = clean(utf8(u8, start, start + len)); break; }
    }
    i = indexOf(u8, 'claim_generator', i + 1);
  }
  if (!out.generator) {
    // claim_generator_info: {"name": "..."}
    const k = indexOf(u8, 'claim_generator_info');
    if (k >= 0) {
      const n = indexOf(u8, 'name', k, Math.min(u8.length, k + 200));
      if (n >= 0) {
        const h = u8[n + 4];
        if (h >= 0x61 && h <= 0x77) out.generator = clean(utf8(u8, n + 5, n + 5 + h - 0x60));
        else if (h === 0x78) out.generator = clean(utf8(u8, n + 6, n + 6 + u8[n + 5]));
      }
    }
  }
  const src = new RegExp(AI_SOURCES).exec(latin1(u8, 0, Math.min(u8.length, 2_000_000)));
  if (src) out.aiSource = src[1];
  return out;
}

// ---------- generators and editors ----------

// IPTC digital source types for generated media (algorithmicallyEnhanced,
// a minor correction, is not one of them).
const AI_SOURCES = '(compositeWithTrainedAlgorithmicMedia|trainedAlgorithmicMedia|algorithmicMedia|compositeSynthetic)';
const AI_SOURCE_RE = new RegExp(`^${AI_SOURCES}$`);

const GENERATOR_RE = /\b(stable[\s-]?diffusion|sdxl|midjourney|dall[\s·-]?e|openai|chatgpt|gpt-4o|gpt-image|sora|adobe firefly|firefly|imagen|gemini|google ai|nano[\s-]?banana|flux(?:\.1)?(?:[\s-](?:dev|schnell|pro))?|black forest labs|comfyui|automatic1111|stable diffusion web ?ui|novelai|invokeai|fooocus|dreamstudio|stability ai|leonardo\.ai|ideogram|runway|bing image creator|image creator from (?:microsoft|designer)|microsoft[\s_]responsible[\s_]ai|craiyon|nightcafe|playground ?ai|trainedAlgorithmicMedia|compositeWithTrainedAlgorithmicMedia)\b/i;

const EDITOR_RE = /\b(photoshop|imageready|picasa|lightroom|camera raw|gimp|affinity|pixelmator|snapseed|capture one|darktable|rawtherapee|luminar|paint\.net|picsart|facetune|canva|acdsee|photoscape|krita|corel|paintshop|paint shop pro|dxo|on1 photo|photopea|vsco|polarr|fotor|picmonkey|meitu|photodirector|photo editor|lightroom mobile|apple photos|photos \d|preview|faceapp|remini|lensa|airbrush|youcam|inpaint|photoroom|luminar neo)\b/i;

// Generator names that are also everyday words: they count only in a
// Software or CreatorTool field, never in prose.
const EVERYDAY_RE = /^(runway|imagen|gemini|sora|firefly|flux)$/i;

// In prose a name counts only as the maker: "made with Midjourney",
// "FLUX.1 dev, seed 42"; news captions name the companies too.
const GEN_BEFORE_RE = /\b(?:made|generated|created|rendered|drawn|painted|produced|imagined|upscaled)\s+(?:with|by|using|in|on|via)\s+(?:the\s+)?$/i;
const GEN_AFTER_RE = /^[\s,:;(-]*(?:v\s?\d|\d|version|seed|steps|render|prompt|model|gen-?\d|xl\b|turbo|ultra|dev\b|schnell)/i;
// Company and app names are brands captions name ("OpenAI model shown on
// stage", "Google AI Ultra"): in prose they count only after "made with" etc.
const proseGen = (text, m) => /^(?:composite)?with|^trained/i.test(m[1])
  || !EVERYDAY_RE.test(m[1]) && (/\d/.test(m[1]) || GEN_BEFORE_RE.test(text.slice(Math.max(0, m.index - 40), m.index)) || !/^(?:google ai|openai|chatgpt|stability ai|black forest labs)$/i.test(m[1]) && GEN_AFTER_RE.test(text.slice(m.index + m[1].length, m.index + m[1].length + 24)));

/**
 * A generator name or AI-settings signature in metadata text. With prose
 * set, a name needs a generation phrase or a version token (see proseGen).
 */
export function generatorIn(text, { prose = false } = {}) {
  if (!text) return null;
  // Only the start: names come first, and the searches stay bounded.
  if (text.length > GEN_SCAN) text = text.slice(0, GEN_SCAN);
  const re = new RegExp(GENERATOR_RE.source, 'gi');
  for (let m = re.exec(text); m; m = re.exec(text)) if (!prose || proseGen(text, m)) return m[1];
  // SD WebUI settings: "Steps: N", later "Sampler:". Two linear searches, as
  // /Steps:\s*\d+.*Sampler:/s rescans for every "Steps:".
  if (hasStepsThenSampler(text) || /\bCFG scale:\s*[\d.]+/i.test(text)) return 'Stable Diffusion settings';
  if (/"class_type"\s*:\s*"(KSampler|CheckpointLoaderSimple|CLIPTextEncode)/.test(text)) return 'ComfyUI workflow';
  return null;
}

const BFL_MAKE_RE = /^\s*black forest labs\b/i;
/** FLUX by Black Forest Labs, when a Software field says "AI generated" and "flux". */
function bflSoftware(text) {
  return /\bAI[\s-]generated\b/i.test(text) && /flux/i.test(text) ? 'FLUX (Black Forest Labs)' : null;
}

/** Characters of a metadata text that generatorIn reads. */
export const GEN_SCAN = 20_000;

function hasStepsThenSampler(text) {
  const steps = /\bSteps:\s*\d+/.exec(text);
  if (!steps) return false;
  for (let i = text.indexOf('Sampler:', steps.index + steps[0].length); i >= 0; i = text.indexOf('Sampler:', i + 1)) {
    if (!isWord(text[i - 1])) return true;
  }
  return false;
}

/** An image editor named in a Software or CreatorTool field. */
export function editorIn(text) {
  if (!text) return null;
  const m = EDITOR_RE.exec(text);
  return m ? m[1] : null;
}

// PNG text keywords that image generators write.
const PNG_GEN_KEYS = {
  parameters: 'Stable Diffusion WebUI settings',
  prompt: 'ComfyUI prompt',
  workflow: 'ComfyUI workflow',
  'sd-metadata': 'InvokeAI settings',
  invokeai_metadata: 'InvokeAI settings',
  dream: 'InvokeAI settings',
  'generation_data': 'generator settings',
};

// ---------- JPEG ----------

function parseSof(u8, p, len, marker) {
  const comps = [];
  // A damaged count must not read past the segment.
  const nc = Math.min(u8[p + 9] || 0, Math.max(0, Math.floor((len - 8) / 3)));
  for (let c = 0; c < nc; c++) {
    const o = p + 10 + c * 3;
    comps.push({ id: u8[o], h: u8[o + 1] >> 4, v: u8[o + 1] & 15, tq: u8[o + 2] });
  }
  return {
    width: u16be(u8, p + 7),
    height: u16be(u8, p + 5),
    progressive: marker === 0xc2 || marker === 0xc6 || marker === 0xca || marker === 0xce,
    // Lossless (SOF3, 7, 11, 15) and over 8-bit JPEGs are valid; most browsers can't decode them.
    lossless: marker === 0xc3 || marker === 0xc7 || marker === 0xcb || marker === 0xcf,
    precision: u8[p + 4],
    components: comps,
    len,
  };
}

function subsampling(comps) {
  if (!comps || comps.length < 3) return comps?.length === 1 ? 'grey' : null;
  // Four components are CMYK (or YCCK, CMYK stored as YCC plus K): print
  // inks, not luma and chroma, so there is no chroma subsampling to give.
  if (comps.length === 4) return null;
  const [y, cb] = comps;
  const h = y.h / cb.h;
  const v = y.v / cb.v;
  if (h === 1 && v === 1) return '4:4:4';
  if (h === 2 && v === 1) return '4:2:2';
  if (h === 2 && v === 2) return '4:2:0';
  if (h === 1 && v === 2) return '4:4:0';
  if (h === 4 && v === 1) return '4:1:1';
  return `${y.h}x${y.v},${cb.h}x${cb.v}`;
}

/**
 * Whether the photo's own FF D9 comes from `from` on. Embedded pictures (the
 * EXIF thumbnail, maker-note previews) carry their own FF D8 FF ... FF D9, so
 * each start marker cancels the next end marker, but only when the bytes
 * between are one whole picture (see onePicture); otherwise that end marker
 * is the photo's. The first end marker left over is the photo's.
 */
function hasEnd(u8, from) {
  let depth = 0;
  let start = -1; // the latest start marker
  let prevEnd = -1; // the latest end marker that closed an embedded picture
  for (let i = u8.indexOf(0xff, from); i >= 0 && i + 1 < u8.length; i = u8.indexOf(0xff, i + 1)) {
    const m = u8[i + 1];
    if (m === 0xd8 && u8[i + 2] === 0xff) {
      depth++;
      start = i;
    } else if (m === 0xd9) {
      if (depth-- === 0) return true;
      // Start already closed, or not one picture: this end is the photo's.
      if (start < prevEnd || !onePicture(u8, start, i)) return true;
      prevEnd = i;
    }
  }
  return false;
}

const isFrame = (m) => m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc;

/**
 * Whether u8[s..end] is one whole JPEG: segments chained by length, exactly
 * one frame header, ending exactly at `end`. Spans are caller-bounded, so the
 * cost stays linear.
 */
function onePicture(u8, s, end) {
  let p = s + 2;
  let frames = 0;
  while (p < end) {
    if (u8[p] !== 0xff) return false;
    const m = u8[p + 1];
    if (m === 0xff) { p++; continue; }
    if (m === 0xd8 || m === 0xd9 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) return false;
    if (isFrame(m) && ++frames > 1) return false;
    if (p + 4 > end) return false;
    const len = u16be(u8, p + 2);
    if (len < 2) return false;
    p += 2 + len;
    if (m === 0xda) {
      for (; p < end; p++) {
        if (u8[p] !== 0xff) continue;
        const n = u8[p + 1];
        if (n !== 0 && n !== 0xff && !(n >= 0xd0 && n <= 0xd7)) break;
      }
    }
  }
  return p === end && frames === 1;
}

/** Walk the segments of a JPEG up to the first scan. */
export function parseJpeg(u8, { nested = false } = {}) {
  const out = {
    format: 'jpeg', width: 0, height: 0, progressive: false, subsampling: null, cmyk: false, form: null,
    tables: [], quality: null, exif: null, exifBlocks: 0, xmpRaw: null, xmpExt: [], comments: [], jumbf: [], adobe: false,
    truncated: false,
  };
  if (u8[0] !== 0xff || u8[1] !== 0xd8) return null;
  let p = 2;
  let comps = null;
  let lost = 0; // bytes skipped after a segment length that did not end on a marker
  let junk = 0; // of those, the ones not zero: zero padding is a known writer quirk
  for (;;) {
    if (p + 4 > u8.length) {
      // Ended in the headers: cut off, unless an end marker makes it header-only.
      if (!nested) out.truncated = !(u8[p] === 0xff && u8[p + 1] === 0xd9);
      break;
    }
    if (u8[p] !== 0xff) { lost++; if (u8[p]) junk++; p++; continue; } // tolerate padding
    const m = u8[p + 1];
    if (m === 0xff) { p++; continue; }
    // Out of step after a damaged length, FF D8 is an embedded picture: stop
    // rather than read its size and tables as the photo's.
    if (lost && m === 0xd8) {
      if (!nested) out.truncated = !hasEnd(u8, p);
      if (junk > 3) out.damaged = true;
      break;
    }
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { p += 2; continue; }
    if (m === 0xd9) break;
    const len = u16be(u8, p + 2);
    // A length that skips bytes, is too short, or runs past a file that still
    // ends: damaged headers, so later metadata may go unread.
    if (junk > 3 || len < 2) out.damaged = true;
    if (len < 2) break;
    if (p + 2 + len > u8.length) {
      if (!nested) out.damaged = !(out.truncated = !hasEnd(u8, p + 4));
      break;
    }
    const s = p + 4; // payload start
    const e = p + 2 + len; // payload end
    if (m === 0xdb) {
      let q = s;
      while (q < e) {
        const pq = u8[q] >> 4;
        const id = u8[q] & 15;
        if (q + 1 + 64 * (pq ? 2 : 1) > e) break; // damaged length: no partial table
        const t = new Array(64);
        for (let k = 0; k < 64; k++) t[ZIGZAG[k]] = pq ? u16be(u8, q + 1 + 2 * k) : u8[q + 1 + k];
        out.tables.push({ id, precision: pq ? 16 : 8, q: t });
        q += 1 + 64 * (pq ? 2 : 1);
      }
    } else if ((m >= 0xc0 && m <= 0xcf) && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      const sof = parseSof(u8, p, len, m);
      out.width = sof.width;
      out.height = sof.height;
      out.progressive = sof.progressive;
      out.form = sof.lossless ? 'lossless' : sof.precision > 8 && sof.precision <= 16 ? 'deep' : null;
      comps = sof.components;
      out.subsampling = subsampling(comps);
      out.cmyk = comps.length === 4;
    } else if (m === 0xda) {
      // Scan data follows. Inside it 0xFF is always followed by 0x00 or a
      // restart marker, so FF D9 is the end.
      if (!nested) out.truncated = !hasEnd(u8, e);
      break;
    } else if (m === 0xe1 && !nested) {
      if (ascii(u8, s, s + 6) === 'Exif\0\0') {
        // Browsers take orientation from the first EXIF block, so it wins;
        // a later one is only counted.
        if (!out.exifBlocks++) out.exif = parseExif(u8.subarray(s + 6, e));
      } else if (ascii(u8, s, s + 29) === 'http://ns.adobe.com/xap/1.0/\0' && (out.xmpRaw || '').length < XMP_LIMIT) {
        out.xmpRaw = (out.xmpRaw || '') + utf8(u8, s + 29, e);
      } else if (ascii(u8, s, s + 35) === XMP_EXT_NS && out.xmpExt.length < XMP_EXT_CHUNKS) {
        const c = xmpExtChunk(u8, s + 35, e);
        if (c) out.xmpExt.push(c);
      }
    } else if (m === 0xeb && !nested) {
      // APP11: JUMBF boxes ("JP"), where C2PA lives.
      if (u8[s] === 0x4a && u8[s + 1] === 0x50) out.jumbf.push(u8.subarray(s, e));
    } else if (m === 0xee && ascii(u8, s, s + 5) === 'Adobe') {
      out.adobe = true;
    } else if (m === 0xfe && !nested && out.comments.length < TEXT_ITEMS) {
      const c = clean(utf8(u8, s, e));
      if (c) out.comments.push(c);
    }
    p = e;
  }
  out.quality = tablesQuality(out.tables, comps);
  return out;
}

// ---------- PNG ----------

const TEXT_LIMIT = 200_000;
/** Most text pieces (PNG text chunks, JPEG comments) read from one file:
 * each costs a decode or inflate and a compare with every generator. */
const TEXT_ITEMS = 500;
/** Most bytes a PNG without IEND is inflated to when checked for wholeness. */
const PNG_WHOLE_LIMIT = 256 * 1024 * 1024;

/** Compressed bytes per step; deflate's ~1032:1 caps a step's output near 1 MB. */
const INFLATE_STEP = 1024;

/** A reader of zlib pieces decompressed, fed INFLATE_STEP bytes at a time. */
function inflater(pieces) {
  let i = 0;
  let at = 0;
  const source = new ReadableStream({
    pull(ctrl) {
      while (i < pieces.length && at >= pieces[i].length) { i++; at = 0; }
      if (i >= pieces.length) { ctrl.close(); return; }
      ctrl.enqueue(pieces[i].slice(at, at + INFLATE_STEP));
      at += INFLATE_STEP;
    },
  }, { highWaterMark: 0 });
  return source.pipeThrough(new DecompressionStream('deflate')).getReader();
}

/**
 * Decompress zlib data to at most `limit` bytes, fed in small pieces so a
 * decompression bomb stops early. Null if it cannot be read.
 */
export async function inflate(bytes, limit = TEXT_LIMIT) {
  if (typeof DecompressionStream === 'undefined') return null;
  let reader = null;
  try {
    reader = inflater([bytes]);
    const parts = [];
    let total = 0;
    while (total < limit) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      total += value.length;
    }
    if (total >= limit) reader.cancel().catch(() => {});
    const out = new Uint8Array(Math.min(total, limit));
    let o = 0;
    for (const part of parts) {
      if (o >= out.length) break;
      const n = Math.min(part.length, out.length - o);
      out.set(n === part.length ? part : part.subarray(0, n), o);
      o += n;
    }
    return out;
  } catch {
    if (reader) reader.cancel().catch(() => {});
    return null;
  }
}

/**
 * Bytes a zlib stream in pieces decompresses to, counted, not kept. Null
 * unless it ends whole (checksum included) within `limit`.
 */
async function inflatedSize(pieces, limit) {
  if (typeof DecompressionStream === 'undefined') return null;
  let reader = null;
  try {
    reader = inflater(pieces);
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return total;
      total += value.length;
      if (total > limit) { reader.cancel().catch(() => {}); return null; }
    }
  } catch {
    if (reader) reader.cancel().catch(() => {});
    return null;
  }
}

/** Channels per PNG colour type, and the bit depths each allows. */
const PNG_COLOUR = { 0: [1, [1, 2, 4, 8, 16]], 2: [3, [8, 16]], 3: [1, [1, 2, 4, 8]], 4: [2, [8, 16]], 6: [4, [8, 16]] };
/** Adam7 passes: first column and row, column and row steps. */
const ADAM7 = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]];

/** Bytes a PNG's picture data inflates to (rows with filter bytes, per Adam7 pass when interlaced); null for invalid IHDR values. */
function pngDataSize(w, h, depth, colour, interlace) {
  const c = PNG_COLOUR[colour];
  if (!c || !c[1].includes(depth) || !(w > 0) || !(h > 0) || interlace > 1) return null;
  const rows = (pw, ph) => (pw > 0 && ph > 0 ? ph * (1 + Math.ceil((pw * c[0] * depth) / 8)) : 0);
  if (!interlace) return rows(w, h);
  let n = 0;
  for (const [x0, y0, dx, dy] of ADAM7) n += rows(Math.ceil((w - x0) / dx), Math.ceil((h - y0) / dy));
  return n;
}

/** Characters read from all of a PNG's text chunks together. */
const PNG_TEXT_TOTAL = 2_000_000;

/** PNG text keys holding metadata blocks; hex profiles take two characters a byte. */
const PNG_XMP_KEY = 'XML:com.adobe.xmp';
const PROFILE_RE = /^Raw profile type (exif|APP1|xmp)$/i;
const PNG_BLOCK_LIMIT = 2 * XMP_LIMIT + 256;

/** Bytes of an ImageMagick "Raw profile" chunk (name, length, hex lines); null if damaged or short. */
function rawProfile(b) {
  const m = /^\s*[A-Za-z0-9-]+[ \t]*\r?\n\s*(\d{1,9})\s/.exec(latin1(b, 0, 64));
  const n = m ? +m[1] : 0;
  if (!n || n > XMP_LIMIT) return null;
  const out = new Uint8Array(n);
  let k = 0;
  let hi = -1;
  for (let i = m[0].length; i < b.length && k < n; i++) {
    const c = b[i];
    const v = c >= 48 && c <= 57 ? c - 48 : c >= 97 && c <= 102 ? c - 87 : c >= 65 && c <= 70 ? c - 55 : -1;
    if (v < 0) {
      if (c === 10 || c === 13 || c === 32 || c === 9) continue;
      return null;
    }
    if (hi < 0) hi = v;
    else { out[k++] = hi * 16 + v; hi = -1; }
  }
  return k === n ? out : null;
}

const p2 = (n) => String(n).padStart(2, '0');
const exifBlock = (b) => parseExif(ascii(b, 0, 6) === 'Exif\0\0' ? b.subarray(6) : b);

async function parsePng(u8) {
  const out = { format: 'png', width: 0, height: 0, text: [], exif: null, xmpRaw: null, c2pa: null, time: null, truncated: true };
  let p = 8;
  let budget = PNG_TEXT_TOTAL;
  const take = (n, cap = TEXT_LIMIT) => { const k = Math.max(0, Math.min(n, cap, budget)); budget -= k; return k; };
  // EXIF and XMP found in text chunks; the eXIf and iTXt XMP chunks win.
  let textExif = null;
  let textXmp = null;
  /** A text chunk's bytes (decompressed), as metadata or as text. */
  const addText = (key, body, decode) => {
    if (key === PNG_XMP_KEY) {
      const v = utf8(body, 0, take(body.length, XMP_LIMIT));
      if (decode === utf8) out.xmpRaw = v;
      else textXmp = textXmp || v;
      return;
    }
    const prof = PROFILE_RE.exec(key);
    if (prof) {
      const b = rawProfile(body.subarray(0, take(body.length, PNG_BLOCK_LIMIT)));
      if (!b) return;
      if (prof[1].toLowerCase() === 'xmp') textXmp = textXmp || utf8(b);
      else textExif = textExif || exifBlock(b);
      return;
    }
    out.text.push({ key, value: decode(body, 0, take(body.length)) });
  };
  /** Most output to inflate for a text chunk with this key. */
  const room = (key) => Math.min(key === PNG_XMP_KEY ? XMP_LIMIT : PROFILE_RE.test(key) ? PNG_BLOCK_LIMIT : TEXT_LIMIT, budget);
  const idat = []; // the IDAT chunks' data, in order (views, not copies)
  let ihdr = null;
  // APNG: acTL frame count, fcTL headers seen, and the last frame's size and data.
  let animFrames = -1;
  let fctls = 0;
  let last = null;
  let texts = 0; // text chunks seen
  while (p + 12 <= u8.length) {
    const len = u32be(u8, p);
    const type = ascii(u8, p + 4, p + 8);
    const s = p + 8;
    const e = s + len;
    if (e + 4 > u8.length) break;
    if (type === 'IHDR') {
      out.width = u32be(u8, s);
      out.height = u32be(u8, s + 4);
      if (len >= 13) ihdr = { depth: u8[s + 8], colour: u8[s + 9], interlace: u8[s + 12] };
    } else if ((type === 'tEXt' || type === 'zTXt' || type === 'iTXt') && ++texts > TEXT_ITEMS) {
      // Past the cap: skipped.
    } else if (type === 'tEXt') {
      const z = u8.subarray(s, e).indexOf(0) + s;
      if (z > s && budget > 0) addText(latin1(u8, s, Math.min(z, s + 80)), u8.subarray(z + 1, e), latin1);
    } else if (type === 'zTXt') {
      const z = u8.subarray(s, e).indexOf(0) + s;
      if (z > s && budget > 0) {
        const key = latin1(u8, s, Math.min(z, s + 80));
        const raw = await inflate(u8.subarray(z + 2, e), room(key));
        if (raw) addText(key, raw, latin1);
      }
    } else if (type === 'iTXt') {
      const z = u8.subarray(s, e).indexOf(0) + s;
      if (z > s && z + 3 < e) {
        const key = latin1(u8, s, Math.min(z, s + 80));
        const compressed = u8[z + 1] === 1;
        const lang = u8.indexOf(0, z + 3);
        const tkey = lang >= 0 ? u8.indexOf(0, lang + 1) : -1;
        if (tkey >= 0 && tkey < e && budget > 0) {
          let body = u8.subarray(tkey + 1, e);
          if (compressed) body = (await inflate(body, room(key))) || new Uint8Array();
          addText(key, body, utf8);
        }
      }
    } else if (type === 'eXIf') {
      // The spec says a bare TIFF block; some converters keep the JPEG header.
      out.exif = exifBlock(u8.subarray(s, e));
    } else if (type === 'caBX') {
      out.c2pa = c2paHints(u8.subarray(s, e));
    } else if (type === 'tIME' && len === 7) {
      // UTC, written as EXIF dates are for dateText; out of range, unread.
      const y = u16be(u8, s);
      const [mo, d, h, mi, sec] = u8.subarray(s + 2, s + 7);
      if (y && y <= 9999 && mo && mo <= 12 && d && d <= monthDays(y, mo) && h < 24 && mi < 60 && sec <= 60) out.time = `${String(y).padStart(4, '0')}:${p2(mo)}:${p2(d)} ${p2(h)}:${p2(mi)}:${p2(Math.min(sec, 59))}`;
    } else if (type === 'IDAT') {
      const v = u8.subarray(s, e);
      idat.push(v);
      if (last) last.data.push(v);
    } else if (type === 'acTL' && len >= 8) {
      animFrames = u32be(u8, s);
    } else if (type === 'fcTL' && len >= 26) {
      fctls++;
      last = { w: u32be(u8, s + 4), h: u32be(u8, s + 8), data: [] };
    } else if (type === 'fdAT' && len >= 4) {
      if (last) last.data.push(u8.subarray(s + 4, e));
    } else if (type === 'IEND') {
      out.truncated = false;
      break;
    }
    p = e + 4;
  }
  // No IEND, but the chunks end exactly at the file's end. A cut at an IDAT
  // boundary looks the same, so the data must be a whole zlib stream with
  // every row. An APNG also needs every frame header the acTL counts and
  // the last frame's data whole.
  if (out.truncated && p === u8.length && idat.length && ihdr) {
    const need = pngDataSize(out.width, out.height, ihdr.depth, ihdr.colour, ihdr.interlace);
    let whole = need != null && need <= PNG_WHOLE_LIMIT && (await inflatedSize(idat, need)) === need;
    if (whole && animFrames >= 0) {
      whole = animFrames > 0 && fctls === animFrames && last !== null && last.data.length > 0;
      if (whole && last.data[0] !== idat[0]) {
        const n = pngDataSize(last.w, last.h, ihdr.depth, ihdr.colour, ihdr.interlace);
        whole = n != null && (await inflatedSize(last.data, n)) === n;
      }
    }
    if (whole) {
      out.truncated = false;
      out.noEnd = true;
    }
  }
  out.exif = out.exif || textExif;
  out.xmpRaw = out.xmpRaw || textXmp;
  // Frame headers that arrived (the acTL count can be anything); no acTL: one image.
  out.frames = animFrames >= 0 ? fctls : 1;
  // A colour palette, or grey in fewer than 8 bits: at most 256 colours.
  out.palette = !!ihdr && (ihdr.colour === 3 || (ihdr.colour === 0 && ihdr.depth < 8));
  return out;
}

// ---------- WebP ----------

function parseWebp(u8) {
  const out = { format: 'webp', width: 0, height: 0, exif: null, xmpRaw: null, c2pa: null, truncated: false };
  // Shorter than the RIFF size: cut off only if image data is missing.
  const short = 8 + u32le(u8, 4) > u8.length;
  let image = false; // a complete image chunk was read
  let frames = false; // animated: later frames may be missing
  let anmf = 0; // animation frames (ANMF chunks) that arrived whole
  let tail = false; // EXIF or XMP began after the frames, which come last
  let p = 12;
  while (p + 8 <= u8.length) {
    const type = ascii(u8, p, p + 4);
    const len = u32le(u8, p + 4);
    const s = p + 8;
    const e = s + len;
    if (type === 'EXIF' || type === 'XMP ') tail = anmf > 0;
    if (e > u8.length) {
      if (WEBP_IMAGE[type]) image = false;
      break;
    }
    if (WEBP_IMAGE[type] && type !== 'ALPH') image = true; // ALPH comes before its VP8
    if (type === 'ANMF') {
      frames = true;
      tail = false;
      anmf++;
    }
    if (type === 'VP8X') {
      out.width = 1 + (u8[s + 4] | (u8[s + 5] << 8) | (u8[s + 6] << 16));
      out.height = 1 + (u8[s + 7] | (u8[s + 8] << 8) | (u8[s + 9] << 16));
    } else if (type === 'VP8 ' && !out.width) {
      out.width = (u8[s + 6] | (u8[s + 7] << 8)) & 0x3fff;
      out.height = (u8[s + 8] | (u8[s + 9] << 8)) & 0x3fff;
    } else if (type === 'VP8L' && !out.width) {
      const b = u32le(u8, s + 1);
      out.width = (b & 0x3fff) + 1;
      out.height = ((b >> 14) & 0x3fff) + 1;
    } else if (type === 'EXIF') {
      const off = ascii(u8, s, s + 6) === 'Exif\0\0' ? 6 : 0;
      out.exif = parseExif(u8.subarray(s + off, e));
    } else if (type === 'XMP ') {
      out.xmpRaw = utf8(u8, s, Math.min(e, s + XMP_LIMIT));
    } else if (type === 'C2PA') {
      out.c2pa = c2paHints(u8.subarray(s, e));
    }
    p = e + (len & 1);
  }
  out.truncated = short && (!image || (frames && !tail));
  out.frames = Math.max(1, anmf);
  return out;
}

/** WebP chunks that hold picture data. */
const WEBP_IMAGE = { 'VP8 ': 1, VP8L: 1, ALPH: 1, ANMF: 1 };

// ---------- HEIC / HEIF / AVIF (ISO BMFF still images) ----------

/** ftyp brands of HEIF still images (HEVC or AV1 coded); others stay unread. */
const HEIF_BRANDS = { heic: 'heic', heix: 'heic', heim: 'heic', heis: 'heic', hevc: 'heic', mif1: 'heif', msf1: 'heif', avif: 'avif', avis: 'avif' };
/** Box count and nesting caps against hostile files. */
const HEIF_BOXES = 20_000;
const HEIF_DEPTH = 8;
/** Items, extents and property associations read from one file. */
const HEIF_ITEMS = 10_000;
/** Most bytes kept from the Exif item (JPEG's APP1 holds at most 64 KB). */
const HEIF_EXIF_LIMIT = 1024 * 1024;
/** The C2PA manifest store box in BMFF files: a 'uuid' box with this type. */
const C2PA_UUID = 'd8fec3d61b0e483c92975828877ec481';

/** An unsigned big-endian integer of 0, 4 or 8 bytes; Infinity past 2^53. */
function uintBE(u8, o, n) {
  if (n === 0) return 0;
  if (n === 4) return u32be(u8, o);
  if (n === 8) {
    const hi = u32be(u8, o);
    return hi >= 0x200000 ? Infinity : hi * 4294967296 + u32be(u8, o + 4);
  }
  if (n === 2) return u16be(u8, o);
  return NaN;
}

/**
 * Call fn(type, payloadStart, payloadEnd, boxStart) for each box in
 * [start, end). Past the file: cut off, read as far as it goes. Past its
 * parent only: damaged, and that parent's walk ends.
 */
function heifBoxes(u8, start, end, st, fn) {
  let p = start;
  while (p + 8 <= end) {
    if (++st.boxes > HEIF_BOXES) { st.damaged = true; return; }
    let size = u32be(u8, p);
    const type = ascii(u8, p + 4, p + 8);
    let head = 8;
    if (size === 1) {
      if (p + 16 > end) { if (end >= u8.length) st.truncated = true; return; }
      size = uintBE(u8, p + 8, 8);
      head = 16;
    } else if (size === 0) {
      size = end - p; // to the end of the file (or of the parent)
    }
    if (type === 'uuid') head += 16;
    if (size < head) { st.damaged = true; return; }
    const e = p + size;
    if (e > end) {
      if (e > u8.length && end >= u8.length) {
        st.truncated = true;
        if (p + head <= u8.length) fn(type, p + head, u8.length, p);
      } else {
        st.damaged = true; // past its parent, inside the file
      }
      return;
    }
    if (p + head > e) { st.damaged = true; return; }
    fn(type, p + head, e, p);
    p = e;
  }
  if (p < end && end >= u8.length) st.truncated = true;
}

/** A NUL-terminated string within [s, e); its end is after the NUL. */
function cString(u8, s, e) {
  let z = s;
  while (z < e && u8[z] !== 0) z++;
  // The name capped: a hostile box can run to the end of the file.
  return { text: latin1(u8, s, Math.min(z, s + 256)), next: Math.min(e, z + 1) };
}

/** Parse the iloc box: item ID -> { method, extents: [{ off, len }] }. */
function parseIloc(u8, s, e, st) {
  const items = new Map();
  // Until read whole, a missing item says nothing about the file's end.
  st.ilocPartial = true;
  if (s + 8 > e) return items;
  const v = u8[s];
  if (v > 2) return items;
  let p = s + 4;
  const offSize = u8[p] >> 4;
  const lenSize = u8[p] & 15;
  const baseSize = u8[p + 1] >> 4;
  const idxSize = v >= 1 ? u8[p + 1] & 15 : 0;
  const ok = (n) => n === 0 || n === 4 || n === 8;
  if (!ok(offSize) || !ok(lenSize) || !ok(baseSize) || !ok(idxSize)) return items;
  p += 2;
  const count = v < 2 ? u16be(u8, p) : u32be(u8, p);
  p += v < 2 ? 2 : 4;
  for (let i = 0; i < count; i++) {
    const idSize = v < 2 ? 2 : 4;
    const fixed = idSize + (v >= 1 ? 2 : 0) + 2 + baseSize + 2;
    if (p + fixed > e || st.items++ > HEIF_ITEMS) { if (p + fixed > e) st.damaged = true; return items; }
    const id = v < 2 ? u16be(u8, p) : u32be(u8, p);
    p += idSize;
    let method = 0;
    if (v >= 1) { method = u8[p + 1] & 15; p += 2; }
    p += 2; // data_reference_index
    const base = uintBE(u8, p, baseSize);
    p += baseSize;
    const n = u16be(u8, p);
    p += 2;
    const extents = [];
    const each = idxSize + offSize + lenSize;
    for (let k = 0; k < n; k++) {
      if (p + each > e || st.items++ > HEIF_ITEMS) { if (p + each > e) st.damaged = true; return items; }
      p += idxSize;
      const off = uintBE(u8, p, offSize);
      p += offSize;
      const len = uintBE(u8, p, lenSize);
      p += lenSize;
      extents.push({ off: base + off, len });
    }
    if (!items.has(id)) items.set(id, { method, extents });
  }
  st.ilocPartial = false;
  return items;
}

/** An item's extents joined, at most `limit` bytes; null if not all in the file. */
function itemBytes(u8, item, idat, limit) {
  if (!item || (item.method !== 0 && item.method !== 1)) return null;
  const src = item.method === 1 ? idat : u8;
  if (!src) return null;
  const parts = [];
  let total = 0;
  for (const x of item.extents) {
    const len = x.len === 0 ? src.length - x.off : x.len; // 0: to the end
    if (!(x.off >= 0) || !(len >= 0) || x.off + len > src.length) return null;
    const take = Math.min(len, limit - total);
    if (take > 0) parts.push(src.subarray(x.off, x.off + take));
    total += take;
    if (total >= limit) break;
  }
  if (parts.length === 1) return parts[0];
  const out = new Uint8Array(total);
  let o = 0;
  for (const b of parts) { out.set(b, o); o += b.length; }
  return out;
}

/** Whether all of an item's extents lie inside the file (or the idat box). */
function itemWhole(u8, item, idat) {
  if (item.method === 2) return true; // within another item: not followed here
  const src = item.method === 1 ? idat : u8;
  if (!src) return false;
  for (const x of item.extents) if (!(x.off >= 0) || !(x.len >= 0) || x.off + x.len > src.length || x.off > src.length) return false;
  return true;
}

/**
 * Frames in the longest picture track ('pict' handler) of a moov box: the
 * sample count of its stsz or stz2 box, no more than its size table holds.
 * Alpha ('auxv') and other tracks are not counted. 0 when there is none.
 */
function sequenceFrames(u8, moov, st) {
  let most = 0;
  const kids = (box, fn) => heifBoxes(u8, box.s, box.e, st, (t, s, e) => fn(t, { s, e }));
  kids(moov, (t, trak) => {
    if (t !== 'trak') return;
    let pict = false;
    let count = 0;
    kids(trak, (t2, mdia) => {
      if (t2 !== 'mdia') return;
      kids(mdia, (t3, b3) => {
        if (t3 === 'hdlr' && b3.s + 12 <= b3.e) pict = ascii(u8, b3.s + 8, b3.s + 12) === 'pict';
        else if (t3 === 'minf') {
          kids(b3, (t4, stbl) => {
            if (t4 !== 'stbl') return;
            kids(stbl, (t5, b5) => {
              // Full boxes: stsz has a sample size before its count, stz2 a
              // field size. A size table counts only the entries that arrived.
              if ((t5 !== 'stsz' && t5 !== 'stz2') || b5.s + 12 > b5.e) return;
              const n = u32be(u8, b5.s + 8);
              const bits = t5 === 'stz2' ? u8[b5.s + 7] : u32be(u8, b5.s + 4) === 0 ? 32 : 0;
              if (t5 === 'stz2' && !bits) return;
              count = bits ? Math.min(n, Math.floor(((b5.e - b5.s - 12) * 8) / bits)) : n;
            });
          });
        }
      });
    });
    if (pict && count > most) most = count;
  });
  return most;
}

/** HEIF brands named in the ftyp box: major brand and compatible ones. */
function heifBrands(u8) {
  if (ascii(u8, 4, 8) !== 'ftyp') return null;
  const size = u32be(u8, 0);
  const end = Math.min(u8.length, size >= 16 ? size : 16, 8 + 4 * 64);
  const brands = [];
  for (let o = 8; o + 4 <= end; o += 4) if (o !== 12) brands.push(ascii(u8, o, o + 4));
  return brands;
}

/** Read a HEIC, HEIF or AVIF still image; null for another brand. */
function parseHeif(u8) {
  const brands = heifBrands(u8);
  if (!brands) return null;
  const kinds = brands.map((b) => HEIF_BRANDS[b]).filter(Boolean);
  if (!kinds.length) return null;
  const out = {
    format: kinds.includes('avif') ? 'avif' : kinds.includes('heic') ? 'heic' : 'heif',
    width: 0, height: 0, exif: null, xmpRaw: null, c2pa: null, truncated: false, rotation: 0, mirror: null,
  };
  const st = { boxes: 0, items: 0, truncated: false, damaged: false };
  let meta = null;
  let moov = null;
  heifBoxes(u8, 0, u8.length, st, (type, s, e) => {
    if (type === 'meta' && !meta) meta = { s, e };
    else if (type === 'moov' && !moov) moov = { s, e };
    else if (type === 'uuid' && !out.c2pa && hex(u8, s - 16, s) === C2PA_UUID) out.c2pa = c2paHints(u8.subarray(s, e));
  });
  // An image sequence (animated AVIF or HEIF) keeps its frames in a picture
  // track; the browser draws only one of them on a canvas.
  out.frames = moov ? Math.max(1, sequenceFrames(u8, moov, st)) : 1;
  if (!meta) {
    out.truncated = st.truncated;
    out.damaged = st.damaged;
    return out;
  }
  // meta is a full box; QuickTime writes it without version and flags.
  let ms = meta.s + 4;
  if (ascii(u8, meta.s + 4, meta.s + 8) === 'hdlr') ms = meta.s;
  let handler = null;
  let primary = null;
  let iloc = new Map();
  let idat = null;
  const infos = new Map(); // item ID -> { type, mime }
  const props = []; // ipco children, in order: { type, s, e }
  const assoc = new Map(); // item ID -> property indices (1-based)
  const walk = (s, e, depth, fn) => { if (depth <= HEIF_DEPTH) heifBoxes(u8, s, e, st, (t, a, b) => fn(t, a, b, depth)); };
  walk(ms, meta.e, 1, (type, s, e, depth) => {
    if (type === 'hdlr' && s + 12 <= e) handler = ascii(u8, s + 8, s + 12);
    else if (type === 'pitm' && s + 6 <= e) primary = u8[s] === 0 ? u16be(u8, s + 4) : s + 8 <= e ? u32be(u8, s + 4) : null;
    else if (type === 'iloc') iloc = parseIloc(u8, s, e, st);
    else if (type === 'idat') idat = u8.subarray(s, e);
    else if (type === 'iinf' && s + 6 <= e) {
      const first = s + 4 + (u8[s] === 0 ? 2 : 4);
      walk(first, e, depth + 1, (t, a, b) => {
        if (t !== 'infe' || a + 12 > b || u8[a] < 2 || st.items++ > HEIF_ITEMS) return;
        const v = u8[a];
        let p = a + 4;
        const id = v === 2 ? u16be(u8, p) : u32be(u8, p);
        p += (v === 2 ? 2 : 4) + 2; // ID, protection index
        if (p + 4 > b) return;
        const itemType = ascii(u8, p, p + 4);
        const name = cString(u8, p + 4, b);
        const mime = itemType === 'mime' ? cString(u8, name.next, b).text.trim().toLowerCase() : null;
        if (!infos.has(id)) infos.set(id, { type: itemType, mime });
      });
    } else if (type === 'iprp') {
      walk(s, e, depth + 1, (t, a, b, d) => {
        if (t === 'ipco') {
          walk(a, b, d + 1, (pt, pa, pb) => { if (props.length < HEIF_ITEMS) props.push({ type: pt, s: pa, e: pb }); });
        } else if (t === 'ipma' && a + 8 <= b) {
          const v = u8[a];
          const big = u8[a + 3] & 1;
          let p = a + 4;
          const n = u32be(u8, p);
          p += 4;
          for (let i = 0; i < n; i++) {
            const idSize = v < 1 ? 2 : 4;
            if (p + idSize + 1 > b || st.items++ > HEIF_ITEMS) return;
            const id = v < 1 ? u16be(u8, p) : u32be(u8, p);
            p += idSize;
            const k = u8[p++];
            const list = [];
            for (let j = 0; j < k; j++) {
              if (p + (big ? 2 : 1) > b) return;
              list.push(big ? u16be(u8, p) & 0x7fff : u8[p] & 0x7f);
              p += big ? 2 : 1;
            }
            if (!assoc.has(id)) assoc.set(id, list);
          }
        }
      });
    }
  });
  if (handler && handler !== 'pict') {
    out.truncated = st.truncated;
    out.damaged = st.damaged;
    return out;
  }
  // Size and turn of the primary image (for a grid, the grid's own ispe).
  for (const i of assoc.get(primary) || []) {
    const pr = props[i - 1];
    if (!pr) continue;
    if (pr.type === 'ispe' && pr.s + 12 <= pr.e && !out.width) {
      out.width = u32be(u8, pr.s + 4);
      out.height = u32be(u8, pr.s + 8);
    } else if (pr.type === 'irot' && pr.s < pr.e) {
      out.rotation = (u8[pr.s] & 3) * 90;
      out.mirrorFirst = !!out.mirror;
    } else if (pr.type === 'imir' && pr.s < pr.e) out.mirror = u8[pr.s] & 1 ? 'left-right' : 'top-bottom';
  }
  let xmp = '';
  for (const [id, inf] of infos) {
    if (inf.type === 'Exif' && !out.exif) {
      const b = itemBytes(u8, iloc.get(id), idat, HEIF_EXIF_LIMIT);
      if (b && b.length > 4) {
        // A 4-byte offset to the TIFF header, counted after itself.
        const skip = u32be(b, 0);
        const tiffAt = 4 + skip;
        out.exif = tiffAt < b.length ? exifBlock(b.subarray(tiffAt)) : null;
        if (!out.exif) out.exif = exifBlock(b.subarray(4));
      }
    } else if (inf.type === 'mime' && /^application\/rdf\+xml\b/.test(inf.mime || '') && xmp.length < XMP_LIMIT) {
      const b = itemBytes(u8, iloc.get(id), idat, XMP_LIMIT - xmp.length);
      if (b) xmp += utf8(b);
    }
  }
  out.xmpRaw = xmp || null;
  // Cut off: any item's data not all in the file, or the primary image's data missing.
  for (const item of iloc.values()) if (!itemWhole(u8, item, idat)) st.truncated = true;
  // An 'iden' item is derived from another and has no data of its own. After
  // damage the iloc box may just be unread, which says nothing about the end.
  if (primary != null && !iloc.has(primary) && !st.ilocPartial && !st.damaged && infos.get(primary)?.type !== 'iden') st.truncated = true;
  out.truncated = st.truncated;
  // A box or item past its parent: what it held may be unread.
  out.damaged = st.damaged;
  return out;
}

// ---------- TIFF (and DNG) ----------

/** Most IFDs walked in a TIFF file: pages, SubIFDs and the EXIF IFD. */
const TIFF_IFDS = 64;
/** Most strip or tile entries checked against the file's end, in all. */
const TIFF_STRIPS = 1_000_000;
/** C2PA manifest store in a TIFF (and DNG). */
const TIFF_C2PA = 0xcd41;

/** A TIFF file is one TIFF structure, read by the EXIF reader. Offsets past the file mean cut off. */
function parseTiff(u8) {
  const big = u8[2] === 43 || u8[3] === 43;
  const out = { format: 'tiff', big, width: 0, height: 0, exif: null, xmpRaw: null, c2pa: null, truncated: false };
  const rd = tiffReader(u8);
  if (!rd) {
    // A BigTIFF header whose offset size is not 8: named, not read.
    if (big && u8.length >= 16) return null;
    out.truncated = true;
    return out;
  }
  out.exif = parseExif(u8);
  const { first, readIfd, value, item } = rd;
  let cut = false;
  let strips = TIFF_STRIPS;
  const pics = []; // { sub, w, h, child }: the IFDs that hold pictures
  /** Read an IFD and check its strips or tiles against the end. */
  const visit = (off, child) => {
    const d = readIfd(off);
    if (d.cut) cut = true;
    for (const t of [273, 279, 324, 325]) if (d.past.has(t)) cut = true;
    for (const [o, c] of [[273, 279], [324, 325]]) {
      const ot = d.tags.get(o);
      const ct = d.tags.get(c);
      if (!ot || !ct) continue;
      const n = Math.min(ot.count, ct.count, strips);
      strips -= n;
      for (let i = 0; i < n; i++) {
        const a = item(ot, i);
        const b = item(ct, i);
        if (a == null || b == null) break;
        if (a + b > u8.length) { cut = true; break; }
      }
    }
    const w = value(d.tags.get(256));
    const h = value(d.tags.get(257));
    const sub = value(d.tags.get(254));
    // Whole and above 0: a LONG8 past 2^53 reads as Infinity, a RATIONAL as a fraction.
    if (Number.isSafeInteger(w) && Number.isSafeInteger(h) && w > 0 && h > 0) pics.push({ sub: typeof sub === 'number' ? sub : 0, w, h, child });
    return d;
  };
  const ifd0 = visit(first, false);
  let budget = TIFF_IFDS;
  // SubIFDs (DNG keeps the full-size picture there), then the EXIF IFD.
  const subs = ifd0.tags.get(330);
  for (let i = 0; subs && i < Math.min(subs.count, TIFF_IFDS); i++) {
    const o = item(subs, i);
    if (o != null && budget-- > 0) visit(o, true);
  }
  const exifAt = value(ifd0.tags.get(0x8769));
  if (typeof exifAt === 'number') { const d = readIfd(exifAt); if (d.cut) cut = true; }
  // Further pages: the IFD chain (the reader stops at loops).
  for (let next = ifd0.next; next && budget-- > 0;) next = visit(next, false).next;
  // Size: IFD0, unless it is a preview (NewSubfileType bit 0) and a SubIFD holds the full picture.
  const main = (pics[0] && !pics[0].child && !(pics[0].sub & 1) ? pics[0] : null) || pics.find((x) => x.child && !(x.sub & 1)) || pics[0];
  if (main) { out.width = main.w; out.height = main.h; }
  // XMP: tag 700 (XMLPacket), BYTE or UNDEFINED by the spec.
  const xmp = ifd0.tags.get(700);
  if (xmp) out.xmpRaw = utf8(u8, xmp.at, xmp.at + Math.min(xmp.size, XMP_LIMIT));
  const c2pa = ifd0.tags.get(TIFF_C2PA);
  if (c2pa && c2pa.size > 0) out.c2pa = c2paHints(u8.subarray(c2pa.at, c2pa.at + c2pa.size));
  out.truncated = cut;
  return out;
}

// ---------- GIF ----------

const GIF_XMP_ID = 'XMP DataXMP';

/** Index after GIF sub-blocks from p, or -1 past the end. */
function gifSkip(u8, p) {
  while (p < u8.length) {
    const n = u8[p];
    if (n === 0) return p + 1;
    p += n + 1;
  }
  return -1;
}

/** GIF has no place for EXIF; XMP may sit in an Application Extension. */
function parseGif(u8) {
  // Shorter than its header and screen descriptor: named, not read.
  if (u8.length < 13) return null;
  // Every GIF frame draws from a palette of at most 256 colours.
  const out = { format: 'gif', width: 0, height: 0, exif: null, xmpRaw: null, c2pa: null, truncated: true, palette: true };
  out.width = u8[6] | (u8[7] << 8);
  out.height = u8[8] | (u8[9] << 8);
  let p = 13;
  if (u8[10] & 0x80) p += 3 << ((u8[10] & 7) + 1); // global colour table
  let frames = 0;
  let looping = false; // a NETSCAPE2.0 or ANIMEXTS1.0 extension: an animation
  while (p < u8.length) {
    const b = u8[p];
    if (b === 0x3b) {
      out.truncated = false;
      break;
    }
    if (b === 0x21) {
      if (p + 2 > u8.length) break;
      const label = u8[p + 1];
      p += 2;
      if (label === 0xff && u8[p] === 11 && /^(NETSCAPE2\.0|ANIMEXTS1\.0)$/.test(ascii(u8, p + 1, p + 12))) looping = true;
      if (label === 0xff && u8[p] === 11 && ascii(u8, p + 1, p + 9) === 'C2PA_GIF' && !out.c2pa) {
        // Content credentials (c2pa-rs's GIF handler): JUMBF in sub-blocks.
        const b = new Uint8Array(u8.length - p);
        let n = 0;
        for (let q = p + 12; u8[q]; q += u8[q] + 1) for (let k = q + 1; k <= q + u8[q] && k < u8.length; k++) b[n++] = u8[k];
        out.c2pa = c2paHints(b.subarray(0, n));
      }
      if (label === 0xff && u8[p] === 11 && ascii(u8, p + 1, p + 12) === GIF_XMP_ID && out.xmpRaw == null) {
        // XMP is stored raw, then a "magic trailer" (0x01, 0xFF..0x00) for
        // sub-block readers. Keep the packet, not the trailer.
        const s = p + 12;
        const lim = Math.min(u8.length, s + XMP_LIMIT + 300);
        let e = -1;
        const endTag = indexOf(u8, '<?xpacket end', s, lim);
        if (endTag >= 0) {
          const close = indexOf(u8, '?>', endTag, Math.min(lim, endTag + 64));
          if (close >= 0) e = close + 2;
        }
        if (e < 0) e = indexOf(u8, '\x01\xff\xfe', s, lim);
        if (e < 0) e = lim;
        out.xmpRaw = utf8(u8, s, Math.min(e, s + XMP_LIMIT));
      }
      p = gifSkip(u8, p);
      if (p < 0) break;
    } else if (b === 0x2c) {
      // Image descriptor, local colour table, LZW code size, image data.
      if (p + 10 > u8.length) break;
      const f = u8[p + 9];
      p += 10;
      if (f & 0x80) p += 3 << ((f & 7) + 1);
      p = gifSkip(u8, p + 1);
      if (p < 0) break;
      frames++;
    } else {
      // Not a block: damaged rather than cut off; stop reading.
      out.truncated = false;
      break;
    }
  }
  // Blocks end exactly at the file's end with one whole frame: only the 0x3B
  // trailer is missing, which many pipelines drop. An animation cut after a
  // whole frame looks the same, so more frames or a looping extension mean cut off.
  if (out.truncated && p === u8.length && frames === 1 && !looping) {
    out.truncated = false;
    out.noTrailer = true;
  }
  out.frames = frames;
  return out;
}

const hex = (u8, a, b) => {
  let s = '';
  for (let i = a; i < b; i++) s += (u8[i] < 16 ? '0' : '') + u8[i].toString(16);
  return s;
};

// ---------- entry point ----------

/**
 * The file kind its first bytes say: 'empty', an image format, or null.
 */
export function sniffFormat(input) {
  const u8 = toU8(input);
  if (!u8.length) return 'empty';
  if (u8[0] === 0xff && u8[1] === 0xd8 && u8[2] === 0xff) return 'jpeg';
  if (u8[0] === 0x89 && ascii(u8, 1, 4) === 'PNG') return 'png';
  if (ascii(u8, 0, 4) === 'RIFF' && ascii(u8, 8, 12) === 'WEBP') return 'webp';
  if (ascii(u8, 0, 4) === 'GIF8') return 'gif';
  if (ascii(u8, 0, 2) === 'BM') return 'bmp';
  // BigTIFF ('+' for '*', version 43) too: browsers open it no better.
  if (/^(II([*+U]\0|R[OS])|MM\0[*+])$/.test(ascii(u8, 0, 4))) return 'tiff';
  if (ascii(u8, 0, 15) === 'FUJIFILMCCD-RAW') return 'raf';
  if (ascii(u8, 4, 8) === 'ftyp') {
    if (ascii(u8, 8, 12) === 'crx ') return 'cr3'; // Canon's major brand
    const brands = ascii(u8, 8, Math.min(u8.length, 8 + Math.min(64, Math.max(8, u32be(u8, 0) - 8))));
    if (/avi[fs]/.test(brands)) return 'avif';
    if (/hei[cfsx]|hev[cx]|mif1|msf1/.test(brands)) return 'heic';
    return null; // MP4, MOV and other ISO media
  }
  // JPEG XL: the ISO BMFF-style container's signature box, or a bare codestream.
  if (ascii(u8, 0, 12) === '\0\0\0\x0cJXL \r\n\x87\n' || (u8[0] === 0xff && u8[1] === 0x0a)) return 'jxl';
  // SVG: the root element near the start, after any declaration, comments or BOM.
  const head = utf8(u8, 0, Math.min(u8.length, 1024));
  if (/<svg[\s>]/i.test(head) && /^\s*(\ufeff)?\s*(<\?xml|<!--|<!doctype svg|<svg)/i.test(head)) return 'svg';
  return null;
}

/** 'lossless', 'deep' (over 8 bits a sample) or null, from a JPEG's headers. */
export function jpegForm(input) {
  const u8 = toU8(input);
  return parseJpeg(u8, { nested: true })?.form || null;
}

/**
 * Read everything the File check needs from a file's bytes.
 */
export async function readFileInfo(input) {
  const u8 = toU8(input);
  let info;
  if (u8[0] === 0xff && u8[1] === 0xd8) info = parseJpeg(u8);
  else if (u8[0] === 0x89 && ascii(u8, 1, 4) === 'PNG') info = await parsePng(u8);
  else if (ascii(u8, 0, 4) === 'RIFF' && ascii(u8, 8, 12) === 'WEBP') info = parseWebp(u8);
  else if (ascii(u8, 4, 8) === 'ftyp') info = parseHeif(u8);
  else if (ascii(u8, 0, 4) === 'GIF8') info = parseGif(u8);
  else if (/^(II[*+]\0|MM\0[*+])$/.test(ascii(u8, 0, 4))) info = parseTiff(u8);
  // Formats without a reader here (BMP, SVG, ...) still get their name shown.
  if (!info) {
    const kind = sniffFormat(u8);
    // A bare JPEG XL codestream, unlike the container, has no place for metadata.
    const bare = kind === 'jxl' && u8[0] === 0xff ? { bare: true } : {};
    return { format: 'other', kind, ...bare, bytes: u8.length, exif: null, xmp: null, c2pa: null, text: [], generators: [], editors: [] };
  }
  info.bytes = u8.length;
  info.text = info.text || [];

  // JPEG comments and EXIF text fields join the text list.
  for (const c of info.comments || []) info.text.push({ key: 'Comment', value: c });
  // Marked as EXIF: in a PNG they are not text chunks.
  if (info.exif?.userComment) info.text.push({ key: 'EXIF UserComment', value: info.exif.userComment, exif: true });
  if (info.exif?.description) info.text.push({ key: 'EXIF ImageDescription', value: info.exif.description, exif: true });

  // EXIF thumbnail: read its own tables and size.
  if (info.exif?.thumb) {
    const t = parseJpeg(info.exif.thumb.bytes, { nested: true });
    if (t) Object.assign(info.exif.thumb, { width: t.width, height: t.height, quality: t.quality, tables: t.tables });
    else info.exif.thumb = null;
  }

  info.xmp = info.xmpRaw ? parseXmp(info.xmpRaw) : null;
  // Extended XMP (JPEG): only the chunks the main packet names, main wins.
  if (info.xmpExt?.length) {
    const guid = info.xmpRaw ? xmpProp(info.xmpRaw.slice(0, XMP_LIMIT), 'xmpNote:HasExtendedXMP') : null;
    const j = joinXmpExtension(info.xmpExt, guid);
    const ext = j.text ? parseXmp(j.text, XMP_EXT_LIMIT) : null;
    if (ext && info.xmp) info.xmp = mergeXmp(info.xmp, ext);
    info.xmpExtended = {
      status: j.text && !ext ? 'unreadable' : j.status,
      chunks: j.status === 'none' ? info.xmpExt.length : j.chunks,
      bytes: j.bytes,
    };
  }
  // MotionPhoto="1" (older: MicroVideo), as attribute or element, under
  // whatever prefix binds Google's camera namespace; Pixel stills say "0".
  const cam = info.xmpRaw && xmpPrefix(info.xmpRaw, 'http://ns.google.com/photos/1.0/camera/', 'GCamera');
  const motion = !!cam && ['MotionPhoto', 'MicroVideo'].some((k) => xmpProp(info.xmpRaw, `${cam}:${k}`) === '1');
  delete info.xmpRaw;
  delete info.xmpExt;

  if (info.jumbf?.length) info.c2pa = c2paHints(joinJumbf(info.jumbf));
  delete info.jumbf;
  info.c2pa = info.c2pa || null;
  cleanStrings(info);
  // Credentials keep the file's bytes for their signature check
  // (verifyCredentials), unlisted so nothing walks or copies them.
  if (info.c2pa?.label === 'c2pa') Object.defineProperty(info.c2pa, 'source', { value: u8, writable: true, configurable: true }).still = motion && indexOf(u8, 'ftyp') < 0;
  // A text chunk's key is 1 to 79 characters by the PNG spec; files break it.
  info.text = info.text.filter((t) => t.value).map((t) => ({ key: clip(t.key || 'Text', 79), value: t.value, ...(t.exif && { exif: true }) }));

  // Collect named software, generators and editors, with where they were found.
  const generators = [];
  const editors = [];
  const addGen = (where, text, name = generatorIn(text)) => { if (name) generators.push({ where, name: clip(name, 60), text: clip(text) }); };
  const addEd = (where, text) => { const n = editorIn(text); if (n && !generatorIn(text)) editors.push({ where, name: n, text: clip(text) }); };
  const ex = info.exif;
  // Black Forest Labs' FLUX code writes Make "Black Forest Labs" and Software
  // "AI generated;txt2img;flux" or "AI generated;flux2" (no word break, so
  // GENERATOR_RE misses it).
  if (ex?.make && BFL_MAKE_RE.test(ex.make)) addGen('EXIF Make', ex.make, 'Black Forest Labs');
  if (ex?.software) {
    addGen('EXIF Software', ex.software, bflSoftware(ex.software) || generatorIn(ex.software));
    if (!bflSoftware(ex.software)) addEd('EXIF Software', ex.software);
  }
  // Fields read from extended XMP say so in where they were found.
  const xw = (k, name) => (info.xmp?.fromExtended?.includes(k) ? `Extended XMP ${name}` : `XMP ${name}`);
  if (info.xmp?.creatorTool) { addGen(xw('creatorTool', 'CreatorTool'), info.xmp.creatorTool); addEd(xw('creatorTool', 'CreatorTool'), info.xmp.creatorTool); }
  for (const h of info.xmp?.history || []) if (h.agent) { addGen(xw('history', 'history'), h.agent); addEd(xw('history', 'history'), h.agent); }
  if (info.xmp?.digitalSourceType && AI_SOURCE_RE.test(info.xmp.digitalSourceType.split('/').pop())) {
    addGen('XMP DigitalSourceType', info.xmp.digitalSourceType, info.xmp.digitalSourceType.split('/').pop());
  }
  // Google writes Credit "Made with Google AI" (IPTC Credit Line).
  if (info.xmp?.credit) addGen(xw('credit', 'Credit'), info.xmp.credit, generatorIn(info.xmp.credit, { prose: true }));
  const aigc = info.xmp?.aigc;
  if (aigc?.label) {
    const producer = aigc.producer ? clip(aigc.producer, 90) : null;
    generators.push({
      where: 'XMP AIGC label', name: `AIGC label ${aigc.label}`, aigc: aigc.label, producer,
      text: clip(`Label ${aigc.label}${producer ? `, ContentProducer ${producer}` : ''}`),
    });
  }
  for (const t of info.text) {
    const k = t.key.toLowerCase();
    // An own key only: "constructor" or "__proto__" would find Object's.
    const png = info.format === 'png' && !t.exif;
    if (Object.prototype.hasOwnProperty.call(PNG_GEN_KEYS, k) && png) addGen(`PNG text “${t.key}”`, t.value, PNG_GEN_KEYS[k]);
    else {
      // Captions and comments are prose; a PNG Software chunk names a tool.
      addGen(`${png ? 'PNG text' : ''} “${t.key}”`.trim(), t.value, generatorIn(t.value, { prose: k !== 'software' }));
      if (k === 'software') addEd(`PNG text “${t.key}”`, t.value);
    }
  }
  if (info.c2pa?.generator) addGen('C2PA claim generator', info.c2pa.generator);
  if (info.c2pa?.aiSource) addGen('C2PA digital source type', info.c2pa.aiSource, info.c2pa.aiSource);
  info.generators = dedupe(generators);
  info.editors = dedupe(editors);
  return info;
}

const clip = (s, n = 140) => clipText(String(s).replace(/\s+/g, ' ').trim(), n);

/**
 * Check the content credentials' signature with src/c2pa.js, loaded only
 * here. Resolves once info.c2pa.check is set; null when there is nothing to
 * check. If the module cannot load, the unverified reading stays.
 */
export function verifyCredentials(info) {
  const c = info?.c2pa;
  if (!c?.source || c.check || c.pending) return null;
  checking = c;
  c.pending = import('./c2pa.js').then((m) => {
    c2paMod = m;
    // A newer photo came while the module loaded: its check is not started.
    if (checking === c) return m.checkCredentials(c, info.format, { truncated: !!info.truncated });
  }).catch(() => {
    c.source = null;
    c.unloaded = true;
  }).finally(() => { c.pending = null; });
  return c.pending;
}

let checking = null;
let c2paMod = null;
/** Stops the credentials check under way (a new photo was opened); its bytes stay for a later try. */
export function stopCredentials() {
  checking = null;
  c2paMod?.cancelChecks();
}

/** Clean every file-supplied string in place (see cleanText); blank ones become null. */
function cleanStrings(o, depth = 0) {
  if (!o || typeof o !== 'object' || ArrayBuffer.isView(o) || depth > 6) return;
  for (const k of Object.keys(o)) {
    const v = o[k];
    if (typeof v === 'string') {
      const t = cleanText(v).trim();
      // A value of zero-width characters alone would show as an empty row.
      o[k] = !blankText(t) ? t : Array.isArray(o) ? '' : null;
    } else cleanStrings(v, depth + 1);
  }
}
function dedupe(list) {
  const seen = new Set();
  return list.filter((x) => {
    const k = `${x.where}|${x.name.toLowerCase()}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

// ---------- thumbnail comparison (pure, on grey pixel arrays) ----------

/** The picture inside a thumbnail that a camera padded to its fixed box with bars. */
export function trimBars(gray, w, h) {
  const rowStat = (y) => {
    let s = 0;
    let s2 = 0;
    for (let x = 0; x < w; x++) { const v = gray[y * w + x]; s += v; s2 += v * v; }
    const m = s / w;
    return { m, sd: Math.sqrt(Math.max(0, s2 / w - m * m)) };
  };
  const colStat = (x) => {
    let s = 0;
    let s2 = 0;
    for (let y = 0; y < h; y++) { const v = gray[y * w + x]; s += v; s2 += v * v; }
    const m = s / h;
    return { m, sd: Math.sqrt(Math.max(0, s2 / h - m * m)) };
  };
  // Bars: flat, the same level and about as thick on both sides, so a plain
  // sky at one edge is not mistaken for one.
  const flat = (st, level) => st.sd < 3 && Math.abs(st.m - level) < 8;
  const sides = (stat, n) => {
    const a = stat(0).m;
    const b = stat(n - 1).m;
    let lo = 0;
    let hi = n;
    while (lo < n * 0.3 && flat(stat(lo), a)) lo++;
    while (hi > n * 0.7 && flat(stat(hi - 1), b)) hi--;
    const even = lo >= 2 && n - hi >= 2 && Math.abs(lo - (n - hi)) <= Math.max(2, 0.25 * Math.max(lo, n - hi));
    return even && Math.abs(a - b) < 8 ? [lo, hi] : [0, n];
  };
  const [top, bottom] = sides(rowStat, h);
  const [left, right] = sides(colStat, w);
  return { x: left, y: top, w: right - left, h: bottom - top };
}

/** Area-average a rectangle of a grey image down to ow x oh. */
export function resampleArea(gray, w, h, rect, ow, oh) {
  const out = new Float32Array(ow * oh);
  const sx = rect.w / ow;
  const sy = rect.h / oh;
  for (let oy = 0; oy < oh; oy++) {
    const y0 = rect.y + oy * sy;
    const y1 = y0 + sy;
    for (let ox = 0; ox < ow; ox++) {
      const x0 = rect.x + ox * sx;
      const x1 = x0 + sx;
      let sum = 0;
      let wsum = 0;
      for (let y = Math.floor(y0); y < Math.ceil(y1) && y < h; y++) {
        const wy = Math.min(y + 1, y1) - Math.max(y, y0);
        if (wy <= 0) continue;
        for (let x = Math.floor(x0); x < Math.ceil(x1) && x < w; x++) {
          const wx = Math.min(x + 1, x1) - Math.max(x, x0);
          if (wx <= 0) continue;
          sum += gray[y * w + x] * wx * wy;
          wsum += wx * wy;
        }
      }
      out[oy * ow + ox] = wsum ? sum / wsum : 0;
    }
  }
  return out;
}

export function zNorm(a) {
  let s = 0;
  for (const v of a) s += v;
  const m = s / a.length;
  let s2 = 0;
  for (const v of a) s2 += (v - m) * (v - m);
  const sd = Math.sqrt(s2 / a.length) || 1;
  return Float32Array.from(a, (v) => (v - m) / sd);
}

export function blur3(a, w, h) {
  const out = new Float32Array(a.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let s = 0;
      let n = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          s += a[yy * w + xx];
          n++;
        }
      }
      out[y * w + x] = s / n;
    }
  }
  return out;
}

export const THUMB_GRID = 48; // long side of the comparison grid
export const THUMB_LIMITS = { aspect: 0.04, score: 0.35, cell: 0.7 };

/**
 * Compare an EXIF thumbnail with the main image, both grey (0..255).
 * Returns {aspectThumb, aspectMain, aspectDiff, score, cell, cellAt, differs}.
 * score is the mean absolute difference of the contrast-normalised images
 * (0 = same picture; unrelated pictures score about 1.1). cell is the worst
 * of a 4 x 4 grid of cells, which catches a local edit.
 */
export function compareThumb(thumb, main) {
  const aspectMain = main.w / main.h;
  const diffOf = (r) => Math.abs(Math.log(r.w / r.h / aspectMain));
  // Margins count as bars only if trimming them makes the shapes agree better.
  const whole = { x: 0, y: 0, w: thumb.w, h: thumb.h };
  const trimmed = trimBars(thumb.gray, thumb.w, thumb.h);
  const rect = diffOf(trimmed) < diffOf(whole) ? trimmed : whole;
  const aspectThumb = rect.w / rect.h;
  const aspectDiff = diffOf(rect);
  const out = { aspectThumb, aspectMain, aspectDiff, bars: rect.w !== thumb.w || rect.h !== thumb.h, rect, score: null, cell: null, cellAt: null };
  if (aspectDiff > THUMB_LIMITS.aspect || rect.w < 16 || rect.h < 16) {
    out.differs = aspectDiff > THUMB_LIMITS.aspect ? 'aspect' : null;
    return out;
  }
  const gw = aspectMain >= 1 ? THUMB_GRID : Math.max(8, Math.round(THUMB_GRID * aspectMain));
  const gh = aspectMain >= 1 ? Math.max(8, Math.round(THUMB_GRID / aspectMain)) : THUMB_GRID;
  const a = zNorm(blur3(resampleArea(thumb.gray, thumb.w, thumb.h, rect, gw, gh), gw, gh));
  const b = zNorm(blur3(resampleArea(main.gray, main.w, main.h, { x: 0, y: 0, w: main.w, h: main.h }, gw, gh), gw, gh));
  let total = 0;
  const cells = new Float32Array(16);
  const counts = new Float32Array(16);
  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw; x++) {
      const d = Math.abs(a[y * gw + x] - b[y * gw + x]);
      total += d;
      const c = Math.min(3, Math.floor((y / gh) * 4)) * 4 + Math.min(3, Math.floor((x / gw) * 4));
      cells[c] += d;
      counts[c]++;
    }
  }
  out.score = total / (gw * gh);
  let worst = 0;
  for (let c = 0; c < 16; c++) {
    const v = cells[c] / counts[c];
    if (v > (out.cell ?? -1)) { out.cell = v; worst = c; }
  }
  out.cellAt = { row: Math.floor(worst / 4), col: worst % 4 };
  out.differs = out.score > THUMB_LIMITS.score ? 'content' : out.cell > THUMB_LIMITS.cell ? 'local' : null;
  return out;
}

// ---------- findings ----------

const q = (s) => `“${isolate(clip(s, 90))}”`;

/** Days in month mo (1-12) of year y. */
const monthDays = (y, mo) => (mo === 2 ? (y % 4 || (!(y % 100) && y % 400) ? 28 : 29) : 30 + ((mo + (mo > 7)) % 2));

/** An EXIF offset ("+05:30") in minutes, or null outside -12:00 to +14:00. */
function offsetMinutes(o) {
  const m = /^([+-])(\d\d):([0-5]\d)$/.exec(typeof o === 'string' ? o.trim() : '');
  const v = m ? (m[1] === '-' ? -1 : 1) * (m[2] * 60 + +m[3]) : NaN;
  return v >= -720 && v <= 840 ? v : null;
}

// Seconds optional, as dateText shows such a date: it is checked as shown.
const DATE_RE = /^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/;
function exifDate(s) {
  const m = DATE_RE.exec(s || '');
  // "0000:00:00 00:00:00" (clock unset) and 31 February are no dates.
  if (!m || +m[1] < 1 || +m[2] < 1 || +m[2] > 12 || +m[3] < 1 || +m[3] > monthDays(+m[1], +m[2]) || +m[4] > 23 || +m[5] > 59 || +m[6] > 60) return null;
  // Date.UTC reads years 0-99 as 1900-1999: year 1 would be measured from 1901.
  const d = new Date(Date.UTC(2000, 0, 1));
  d.setUTCFullYear(+m[1], +m[2] - 1, +m[3]);
  d.setUTCHours(+m[4], +m[5], +m[6] || 0);
  return d.getTime();
}

const ratioName = (r) => {
  const known = [[1, '1:1'], [4 / 3, '4:3'], [3 / 2, '3:2'], [16 / 9, '16:9'], [5 / 4, '5:4'], [3 / 4, '3:4'], [2 / 3, '2:3'], [9 / 16, '9:16'], [4 / 5, '4:5']];
  // A shape that can't be measured is said so, never "NaN" or "Infinity".
  if (!Number.isFinite(r) || r <= 0) return 'unknown';
  for (const [v, n] of known) if (Math.abs(Math.log(r / v)) < 0.015) return n;
  return r.toFixed(2);
};

function cellName(at) {
  const rows = ['top', 'upper', 'lower', 'bottom'];
  const cols = ['left', 'centre-left', 'centre-right', 'right'];
  return `${rows[at.row]} ${cols[at.col]}`;
}

/** Plain summary of the quantization tables. */
export function qualityText(qi) {
  if (!qi) return null;
  if (qi.ambiguous) return `≈ ${qi.quality}, near-lossless`;
  return qi.standard ? `${qi.quality}, standard tables` : `≈ ${qi.quality}, custom tables`;
}

/**
 * Findings for the inspector's list. Statuses: 'lead' or 'info' only.
 * @param info result of readFileInfo
 * @param ctx {w, h, thumb: compareThumb result or null, thumbFailed: true when it could not be drawn}
 */
export function fileFindings(info, ctx = {}) {
  const items = [];
  if (!info) return items;
  const ex = info.exif;
  const fmt = formatName(info);

  // Generators. AIGC labels 2 and 3 are weakest, so other hints go first; a
  // checked manifest speaks for the C2PA hints itself.
  const gens = info.c2pa?.check?.covers ? info.generators.filter((x) => !x.where.startsWith('C2PA')) : info.generators;
  if (gens.length) {
    const g = gens.find((x) => !x.aigc || x.aigc === '1') || gens[0];
    // Count places, not mentions: one history can name many generators.
    const others = new Set(gens.map((x) => x.where));
    others.delete(g.where);
    const more = others.size ? ` (and ${others.size} more place${others.size > 1 ? 's' : ''})` : '';
    const what = g.text && g.text !== g.name ? `: ${q(g.text)}` : '';
    if (g.aigc) {
      const by = g.producer ? `, and it names ${q(g.producer)} as the producer` : '';
      const label = `Its XMP holds China's label for AI-generated content (GB 45438-2025), set to ${g.aigc}, ${AIGC_MEANING[g.aigc]}${by}${more}.`;
      items.push({
        status: 'lead',
        text: g.aigc === '1'
          ? `Lead: the file's metadata points to an image generator. ${label} Platforms that serve generated images in China must add this label. It is easy to add, copy or remove, so it is a strong hint but not proof, and its absence proves nothing.`
          : `Lead: the file's metadata may point to an image generator. ${label} That value means the platform that wrote it was not sure, so this is a weaker hint than a plain AI-generated label. It is easy to add, copy or remove, and its absence proves nothing.`,
      });
    } else {
      items.push({
        status: 'lead',
        text: `Lead: the file's metadata points to an image generator (${isolate(g.name)}), in ${isolate(g.where)}${what}${more}. Generators and the apps around them write this. It is easy to add, copy or remove, so it is a strong hint but not proof, and its absence proves nothing.`,
      });
    }
  }

  // Editors.
  if (info.editors.length) {
    const e = info.editors[0];
    const others = [...new Set(info.editors.slice(1).map((x) => x.where))].filter((w) => w !== e.where);
    const hist = info.xmp?.history?.length ? stepsText(info.xmp) : '';
    let t = `Lead: ${isolate(e.where)} names an editor, ${q(e.text)}`;
    if (others.length) t += `; so does ${others.map(isolate).join(' and ')}`;
    if (hist) t += `. The ${info.xmp.fromExtended?.includes('history') ? 'extended XMP' : 'XMP'} history records ${hist}`;
    t += '. The image was saved by it after capture. That is routine (raw development, cropping, resizing for the web) and says nothing about what changed, but the pixels are not straight from the camera.';
    items.push({ status: 'lead', text: t });
  }

  // Photoshop's edit log and ancestors: about the software, not the pixels.
  const log = info.xmp?.historyLog;
  const anc = info.xmp?.documentAncestors || 0;
  if (log || anc) {
    const what = [
      log && 'an edit log (photoshop:History)',
      anc && `${anc} document ID${anc === 1 ? '' : 's'} under photoshop:DocumentAncestors`,
    ].filter(Boolean).join(' and ');
    const ext = (log && info.xmp.fromExtended?.includes('historyLog')) || (anc && info.xmp.fromExtended?.includes('documentAncestors'));
    const why = [
      log && 'Photoshop writes the log when its history log setting is on',
      anc && 'it lists as ancestors the files placed or pasted into a document, and the list often comes along from templates and copied layers',
    ].filter(Boolean).join('; ');
    items.push({
      status: 'info',
      text: `File: the ${ext ? 'extended ' : ''}XMP carries ${what}. ${why[0].toUpperCase()}${why.slice(1)}. That points to the software used, not to what changed: it is not proof of manipulation, and metadata is easy to copy or remove.`,
    });
  }

  // Thumbnail.
  const tc = ctx.thumb;
  const turned = tc?.differs === 'aspect' && Math.abs(Math.log(tc.aspectThumb * tc.aspectMain)) <= THUMB_LIMITS.aspect;
  if (turned) {
    items.push({
      status: 'info',
      text: `File: the embedded EXIF thumbnail is turned on its side compared with the image (${ratioName(tc.aspectThumb)} versus ${ratioName(tc.aspectMain)}). Software that turns photos upright often keeps the old thumbnail, so the image was saved again after capture. That is routine; compare the two in the File section.`,
    });
  } else if (tc?.differs === 'aspect') {
    items.push({
      status: 'lead',
      text: `Lead: the embedded EXIF thumbnail has a different shape (${ratioName(tc.aspectThumb)}) from the image (${ratioName(tc.aspectMain)}). Cameras write the thumbnail at capture; when a photo is cropped later, some editors leave the old thumbnail in place. Compare the two in the File section.`,
    });
  } else if (tc?.differs) {
    const where = tc.differs === 'local' ? ` most in the ${cellName(tc.cellAt)} area` : '';
    items.push({
      status: 'lead',
      text: `Lead: the embedded EXIF thumbnail shows a different picture from the image (difference ${tc.score.toFixed(2)}${where}; a matching thumbnail scores under ${THUMB_LIMITS.score}). The image may have been edited after the thumbnail was made, or the thumbnail was replaced. Compare the two in the File section.`,
    });
  } else if (tc && tc.score != null) {
    items.push({ status: 'info', text: `File: the embedded EXIF thumbnail matches the image (difference ${tc.score.toFixed(2)}). Edits made before the thumbnail was written, or by software that renews it, do not show up here.` });
  } else if (ex?.thumb && ctx.thumbFailed) {
    items.push({ status: 'info', text: 'File: the embedded EXIF thumbnail couldn’t be compared with the image. The browser could not draw the two, which happens on phones that run short of memory with a very large photo.' });
  }

  // Missing metadata: a note only.
  const hasExif = ex && (ex.make || ex.model || ex.software || ex.dateTimeOriginal || ex.modifyDate);
  const unread = info.format === 'other' && !info.bare && UNREAD_KINDS[info.kind];
  // Damaged, not cut off (that has its own note): what is missing may not have been taken out.
  const damaged = !info.truncated && (info.damaged || ex?.damaged);
  if (damaged) {
    items.push({ status: 'info', text: `File: the ${fmt || 'image'} file's metadata is damaged (a length or position in it is wrong), so part of it could not be read. Camera data, dates or software may be missing for that reason rather than taken out. The picture itself may be fine.` });
  }
  if (info.format === 'other' && info.kind === 'jxl' && info.bare) {
    items.push({
      status: 'info',
      text: 'File: a bare JPEG XL codestream with no camera metadata. This form of JPEG XL has no place for camera data (EXIF) or XMP, so that says nothing on its own about where the picture came from.',
    });
  } else if (unread) {
    items.push({
      status: 'info',
      text: `File: the metadata in ${unread} files is not read here, so camera data, dates and editing software are not checked. A copy converted to JPEG keeps most of it and can be checked.`,
    });
  } else if (info.format === 'gif' && !info.xmp && !info.c2pa && !info.text.length) {
    // GIF has no place for EXIF: nothing was taken out.
    items.push({
      status: 'info',
      text: 'File: GIF with no camera metadata. The GIF format has no place for camera data (EXIF), and this file has no XMP, so that is normal for a GIF and says nothing about where the picture came from.',
    });
  } else if (damaged) {
    // Noted above.
  } else if (!hasExif && !info.xmp && !info.c2pa && !info.text.length) {
    const what = ex ? 'its EXIF has no camera, date or software fields, and there is no XMP or content credentials' : 'no EXIF, XMP or content credentials';
    items.push({
      status: 'info',
      text: `File: ${fmt ? `${fmt} with ` : ''}no camera metadata (${what}). That is common and says nothing on its own: most platforms and messaging apps strip metadata on upload, and so do many editors and converters.`,
    });
  } else if (!hasExif && info.format !== 'png' && info.format !== 'gif') {
    items.push({ status: 'info', text: 'File: no camera metadata (EXIF). Platforms and messaging apps usually strip it on upload, so this says nothing on its own.' });
  }

  // Dates.
  if (ex?.dateTimeOriginal && ex?.modifyDate) {
    let a = exifDate(ex.dateTimeOriginal);
    let b = exifDate(ex.modifyDate);
    // Each in its own zone when both offsets are known: a phone that crossed
    // zones between taking and editing would otherwise add hours.
    const zone = (o) => { const v = offsetMinutes(o); return v == null ? null : v * 60_000; };
    const za = zone(ex.offsetTimeOriginal);
    const zb = zone(ex.offsetTime);
    const zoned = a != null && b != null && za != null && zb != null;
    if (zoned) { a -= za; b -= zb; }
    // Hours and days from two up, so a count is never 1 ("1 hours"); from
    // two years on, years ("24 years", not "8766 days").
    const spanOf = (ms) => {
      const days = ms / 86_400_000;
      return Math.round(days) >= 730 ? `${Math.round(days / 365.25)} years` : days >= 2 ? `${Math.round(days)} days` : days >= 2 / 24 ? `${Math.round(days * 24)} hours` : `${Math.round(days * 1440)} minutes`;
    };
    // Read in their zones, the dates are quoted with their offsets, so the
    // clock times shown add up.
    const off = (o) => (zoned ? ` ${o.trim()}` : '');
    const apart = zoned && za !== zb ? '; each read in its own time zone' : '';
    const both = `EXIF DateTimeOriginal ${isolate(clip(ex.dateTimeOriginal, 40) + off(ex.offsetTimeOriginal))}, ModifyDate ${isolate(clip(ex.modifyDate, 40) + off(ex.offsetTime))}${apart}`;
    if (a != null && b != null && b - a > 120_000) {
      items.push({ status: 'info', text: `File: saved again ${spanOf(b - a)} after it was taken (${both}).` });
    } else if (a != null && b != null && a - b > 120_000) {
      // Saved before it was taken: one date is wrong. Worded so that fileKey
      // reads it as 'dates', not 'resaved'. A time zone is named as a cause
      // only when the file does not give both offsets.
      const causes = zoned ? 'a camera clock set wrong or a date changed by hand' : 'a camera clock set wrong, a date changed by hand, or software that wrote one date in another time zone';
      items.push({ status: 'info', text: `File: last saved ${spanOf(a - b)} before it was taken (${both}). A file can't be saved before it is taken, so one of the two dates is wrong. That happens with ${causes}, so it is not proof of an edit.` });
    }
  }

  // Pixel size versus EXIF.
  if (ex?.pixelX && ex?.pixelY && ctx.w && ctx.h) {
    const o = shownOrientation(info);
    const rot = o >= 5 && o <= 8;
    const ew = rot ? ex.pixelY : ex.pixelX;
    const eh = rot ? ex.pixelX : ex.pixelY;
    const same = (ew === ctx.w && eh === ctx.h) || (ex.pixelX === ctx.w && ex.pixelY === ctx.h);
    if (!same) {
      // Most cameras store the size as the pixels lie (sideways under
      // Orientation 5-8), some phones upright: either counts as a resize.
      const fits = (a, b) => Math.abs(Math.log((a / b) / (ctx.w / ctx.h))) <= 0.01;
      const asStored = rot && fits(ex.pixelX, ex.pixelY) && !fits(ew, eh);
      const says = `${ex.pixelX} × ${ex.pixelY} pixels${rot && !asStored ? ` (${ew} × ${eh} upright)` : ''}`;
      if (!rot && !fits(ew, eh) && fits(eh, ew)) {
        const resized = eh !== ctx.w || ew !== ctx.h ? ' and resized' : '';
        items.push({ status: 'info', text: `File: EXIF says ${says}; the image is ${ctx.w} × ${ctx.h}, the same picture turned on its side${resized}. Software that turns photos upright often leaves the EXIF size as it was.` });
      } else {
        const shape = fits(ew, eh) || asStored ? 'the same shape, so it was probably resized' : 'a different shape, so it was probably cropped';
        items.push({ status: 'info', text: `File: EXIF says ${says}; the image is ${ctx.w} × ${ctx.h}, ${shape}. Platforms resize photos routinely.` });
      }
    }
  }

  // CMYK is for print: no camera or phone saves a photo that way. Worded so
  // that fileKey reads it as 'resaved'.
  if (info.format === 'jpeg' && info.cmyk) {
    items.push({ status: 'info', text: 'File: the JPEG stores its colours as CMYK, the inks of print. Cameras and phones save their photos in RGB colours, so it was saved again by software such as a photo editor, as is usual for pictures prepared for print. That says nothing about what was changed.' });
  }

  // Re-saving signs in the tables.
  const mq = info.quality;
  const tq = ex?.thumb?.quality;
  const plainStd = (x) => x?.standard && !x.ambiguous;
  if (plainStd(mq) && tq && !tq.standard && !tq.ambiguous) {
    items.push({ status: 'info', text: `File: the image uses standard library tables (quality ${mq.quality}), but its EXIF thumbnail has different, non-standard tables, as cameras and some editors write. The image was probably re-saved by other software after the thumbnail was made.` });
  } else if (plainStd(mq) && (ex?.make || ex?.model) && !info.editors.length) {
    if (ijgPhone(ex)) {
      // Many Android phones write libjpeg's tables at capture. Worded so that
      // fileKey does not count it as 'resaved'.
      items.push({ status: 'info', text: `File: the image uses the common JPEG tables (quality ${mq.quality}). Many phones save their photos with these tables straight from the camera, so this says little on its own.` });
    } else {
      items.push({ status: 'info', text: `File: EXIF names a camera, but the image uses standard library tables (quality ${mq.quality}). Many cameras use their own tables, so it may have been re-saved by software or a platform.` });
    }
  }

  // More than one EXIF block: only the first counts (see parseJpeg).
  if (info.exifBlocks > 1) {
    items.push({ status: 'info', text: `File: the JPEG holds ${info.exifBlocks} EXIF blocks. Browsers and this check read the first, including its orientation; the others are not shown here.` });
  }

  // A drawing, not a photo: the photo checks have little to go on.
  if (info.kind === 'svg') {
    items.push({ status: 'info', text: 'File: an SVG drawing (vector graphics), not a photo. The checks look at it as the browser draws it; grain and camera data do not apply.' });
  }

  // Canvas drawing gives the checks only the first frame.
  if (info.frames > 1) {
    items.push({ status: 'info', text: `File: animated image (${info.frames} frames). The checks look at the first frame only.` });
  }

  // A phone photo without a location: often the browser took it out.
  if (!ex?.gps && phonePhoto(ex)) {
    items.push({ status: 'info', text: 'File: the camera data names a phone, but there is no location (GPS). Browsers on Android, and sometimes on iOS, remove the location when a photo is picked, so this says nothing on its own.' });
  } else if (ex?.gps?.blank && phonePhoto(ex)) {
    // Zeros are what a phone writes when it has no fix.
    items.push({ status: 'info', text: 'File: the camera data names a phone, but there is no location (GPS): its GPS fields hold only zeros, as phones write when they have no fix or the location is turned off. That says nothing on its own.' });
  }

  // A cut-off file: the browser shows what arrived and fills the rest.
  if (info.truncated) {
    items.push({ status: 'info', text: `File: the ${fmt || 'image'} file ends early, so part of the picture is missing; browsers fill it with grey or leave it blank. The checks only see what is there. The original file may be complete.` });
  }

  // Content credentials: the words for a signature check come from src/c2pa.js.
  const c = info.c2pa;
  if (c?.check) items.push({ ...c.check.finding });
  else if (c) {
    const gen = c.generator ? ` The claim names ${q(c.generator)}.` : '';
    const now = c.pending ? '; their signature is being checked on this device' : ', not verified';
    // src/c2pa.js did not load: browsers remember that until a reload.
    const why = c.unloaded ? ` ${MODULE_ERROR}` : '';
    items.push({ status: 'info', text: `File: content credentials (${c.label === 'c2pa' ? 'C2PA' : 'JUMBF'}) present${now}.${why} They can record who made or edited the image, but only a signature check shows they are intact.${gen}` });
  }
  return items;
}

/** Formats with metadata not read here: unread HEIC/AVIF brands, BigTIFF with offset size not 8, JPEG XL. */
const UNREAD_KINDS = { heic: 'HEIC', avif: 'AVIF', tiff: 'BigTIFF', jxl: 'JPEG XL' };

/** Names of the formats read here. */
const FORMAT_NAME = { jpeg: 'JPEG', png: 'PNG', webp: 'WebP', heic: 'HEIC', heif: 'HEIF', avif: 'AVIF', tiff: 'TIFF', gif: 'GIF' };
/** A read file's format name: a BigTIFF one is named BigTIFF. */
const formatName = (info) => (info.format === 'tiff' && info.big ? 'BigTIFF' : FORMAT_NAME[info.format] || null);

/** EXIF Make values (first word, any case) of makers that only make phones. */
const PHONE_ONLY_MAKES = 'xiaomi redmi poco oneplus oppo vivo realme motorola huawei honor nothing fairphone hmd'.split(' ');
/** EXIF Make first words of phone makers that often write IJG tables at capture. */
export const IJG_PHONE_MAKES = ['samsung', 'google', 'lg', 'lge', 'nokia', 'asus', ...PHONE_ONLY_MAKES];

/** True when EXIF names such a maker plus a model or capture date. */
export function ijgPhone(ex) {
  if (!ex || typeof ex.make !== 'string') return false;
  const first = ex.make.trim().split(/\s+/)[0].toLowerCase();
  return IJG_PHONE_MAKES.includes(first) && !!(ex.model || ex.dateTimeOriginal);
}

/** True when Make and Model clearly name a phone (iPhone, Pixel, Galaxy, or a phone-only maker). */
export function phonePhoto(ex) {
  if (!ex || typeof ex.make !== 'string' || typeof ex.model !== 'string' || !ex.model.trim()) return false;
  const first = ex.make.trim().split(/\s+/)[0].toLowerCase();
  const model = ex.model.trim();
  if (first === 'apple') return /^iPhone\b/i.test(model);
  if (first === 'google') return /\bPixel\b/i.test(model);
  if (first === 'samsung') return /^(SM-|GT-|Galaxy\b)/i.test(model);
  return PHONE_ONLY_MAKES.includes(first);
}

/** A GPS position as text: "52.5163° N, 13.3777° E", with the altitude
 * after it when the file has one ("· 34 m", "· 12 m below sea level", or for
 * EXIF 3.0's refs 2 and 3 "· 12 m below the GPS ellipsoid (not sea level)").
 * "zeros only, no position" when the position is blank, "present" when the
 * file has GPS data but no position that reads. */
export const GPS_BLANK = 'zeros only, no position';
export function gpsText(gps) {
  if (!gps) return null;
  if (gps.blank) return GPS_BLANK;
  if (!Number.isFinite(gps.lat) || !Number.isFinite(gps.lon)) return 'present';
  // The side of what is shown: -0.00001 is 0.0000° N, as +0.00001 is.
  const deg = (v, pos, neg, r = Math.abs(v).toFixed(4)) => `${r}° ${v < 0 && +r ? neg : pos}`;
  let t = `${deg(gps.lat, 'N', 'S')}, ${deg(gps.lon, 'E', 'W')}`;
  if (Number.isFinite(gps.alt)) {
    const m = Math.round(gps.alt);
    if (gps.altEllipsoid) t += ` · ${Math.abs(m)} m ${m < 0 ? 'below' : 'above'} the GPS ellipsoid (not sea level)`;
    else t += m < 0 ? ` · ${-m} m below sea level` : ` · ${m} m`;
  }
  return t;
}

/** An OpenStreetMap link to a GPS position, or null without one. Only for a
 * link the user taps: building it sends nothing anywhere. */
export function mapUrl(gps) {
  if (!gps || !Number.isFinite(gps.lat) || !Number.isFinite(gps.lon)) return null;
  const lat = gps.lat.toFixed(5);
  const lon = gps.lon.toFixed(5);
  return `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=16/${lat}/${lon}`;
}

const KIND_NAME = { gif: 'GIF', svg: 'SVG', bmp: 'BMP', tiff: 'TIFF', heic: 'HEIC', avif: 'AVIF', jxl: 'JPEG XL' };


/** An EXIF date ("2024:06:05 09:39:00") as "5 Jun 2024, 09:39", plus any
 * offset. Fixed English months, not the locale's; unparsed text as it is. */
export function dateText(raw, offset) {
  // Only what exifDate reads, so a row never shows a date the notes skip.
  const m = exifDate(raw) != null && DATE_RE.exec(raw);
  if (!m) return raw;
  const off = typeof offset === 'string' && /^[+-]\d{2}:\d{2}$/.test(offset.trim()) ? ` ${offset.trim()}` : '';
  return `${+m[3]} ${MONTHS[+m[2] - 1]} ${m[1]}, ${m[4]}:${m[5]}${off}`;
}

/** A PNG Creation Time, RFC 1123 by the spec or ISO 8601 as tools also
 * write, as dateText words it; other text as written. */
function createdText(s) {
  const r = /^(?:[a-z]{3}, *)?(\d\d?) ([a-z]{3}) (\d{4}) ([\d:]+)( .+)?$/i.exec(s);
  const mo = r ? MONTHS.findIndex((m) => m.toLowerCase() === r[2].toLowerCase()) + 1 : 0;
  const m = /^(\d{4})-(\d\d)-(\d\d)[T ](\d\d:\d\d(?::\d\d)?)(?:\.\d+)? *(Z|GMT|UTC?|[+-]\d\d:?\d\d)?$/i.exec(mo ? `${r[3]}-${p2(mo)}-${p2(r[1])} ${r[4]}${r[5] || ''}` : s);
  const d = m && `${m[1]}:${m[2]}:${m[3]} ${m[4]}`;
  if (!d || exifDate(d) == null) return s;
  const z = m[5]?.replace(/^(.\d\d)(\d\d)$/, '$1:$2');
  return z && /^([+-]00:00|\D+)$/.test(z) ? `${dateText(d)} UTC` : dateText(d, z);
}

/** EXIF Orientation in words: how a viewer turns or flips the stored pixels
 * to show the photo (6: turned 90° clockwise), with the number after it. */
const ORIENTATION = {
  1: 'Upright',
  2: 'Mirrored',
  3: 'Upside down',
  4: 'Upside down, mirrored',
  5: 'Mirrored, turned a quarter left',
  6: 'Turned a quarter right',
  7: 'Mirrored, turned a quarter right',
  8: 'Turned a quarter left',
};
export const orientationText = (n) => `${ORIENTATION[n] || 'Unknown'} (${n})`;

/** The orientation (EXIF 1-8) the image is shown in. HEIF files turn by
 * irot (counter-clockwise) and flip by imir (axis 1 left-right, 0 top-bottom,
 * as ISO/IEC 23008-12:2022 and sips write it), in ipma order; browsers
 * ignore EXIF orientation there. */
export const shownOrientation = (info) => {
  if (!/^(heic|heif|avif)$/.test(info.format)) return info.exif?.orientation;
  let q = (info.rotation || 0) / 90;
  if (!info.mirror) return [1, 8, 3, 6][q];
  if (info.mirrorFirst) q = -q & 3;
  return [2, 7, 4, 5][info.mirror === 'left-right' ? q : q + 2 & 3];
};

/** Make and Model as one name, without the maker twice: "NIKON CORPORATION"
 * + "NIKON D750" is "NIKON D750", "Canon" + "Canon EOS R5" is "Canon EOS R5". */
export function cameraName(make, model) {
  // Only text: a damaged file can type Make or Model as bytes.
  const mk = typeof make === 'string' ? make.trim() : '';
  const md = typeof model === 'string' ? model.trim() : '';
  const first = mk.split(/\s+/)[0].toLowerCase();
  if (!mk || (md && md.toLowerCase().startsWith(first))) return md;
  return `${mk} ${md}`.trim();
}

/** Longest value a File row shows, in characters. */
export const ROW_MAX = 120;
/** Most characters of a cut row's text kept for its tooltip. */
export const TITLE_MAX = 2000;

/** A byte count as text: bytes under 1 KB, so a tiny or empty file never reads as 1 KB. */
export const bytesText = (n) => (n < 1e3 ? `${n} byte${n === 1 ? '' : 's'}` : n < 999500 ? `${Math.round(n / 1e3)} KB` : `${(n / 1e6).toFixed(1)} MB`);

/** Rows for the inspector's File section: [label, value] pairs. */
export function fileRows(info, ctx = {}) {
  if (!info) return [];
  const rows = [];
  const ex = info.exif;
  const fmt = formatName(info) || KIND_NAME[info.kind] || 'Other';
  const kb = Number.isFinite(info.bytes) && info.bytes >= 0 ? bytesText(info.bytes) : 'size unknown';
  let f = `${fmt} · ${kb}`;
  if (info.format === 'jpeg') f = `${fmt}${info.progressive ? ' prog.' : ''}${info.cmyk ? ' · CMYK' : info.subsampling ? ` · ${info.subsampling}` : ''} · ${kb}`;
  if (info.truncated) f += ' · cut off';
  rows.push(['Format', f]);
  if (info.noEnd) rows.push(['File end', 'no PNG end chunk (IEND); the picture data is complete']);
  if (info.noTrailer) rows.push(['File end', 'no GIF trailer byte; every frame that arrived is complete']);
  if (info.quality) rows.push(['Quality', qualityText(info.quality)]);
  const cam = ex ? cameraName(ex.make, ex.model) : '';
  if (cam) rows.push(['Camera', cam]);
  // PNG Software and Creation Time chunks get rows of their own; Creation
  // Time is free text, often set by hand or with no zone, so no date check reads it.
  const chunks = info.format === 'png' ? info.text.filter((t) => !t.exif) : [];
  const pick = (k) => [...new Set(chunks.filter((t) => t.key.toLowerCase() === k).map((t) => t.value))];
  const sw = pick('software').filter((v) => v !== ex?.software);
  if (ex?.software) rows.push([sw[0] ? 'EXIF Software' : 'Software', ex.software]);
  if (sw[0]) rows.push([ex?.software ? 'PNG Software' : 'Software', sw.join('; ')]);
  // Only the rows are reworded; ex keeps the raw EXIF strings for comparing.
  if (ex?.dateTimeOriginal) rows.push(['Taken', dateText(ex.dateTimeOriginal, ex.offsetTimeOriginal)]);
  if (ex?.modifyDate) rows.push(['Modified', dateText(ex.modifyDate, ex.offsetTime)]);
  const ori = shownOrientation(info);
  if (ori > 1) rows.push(['Orientation', orientationText(ori)]);
  if (ex?.orientation > 1 && ex.orientation !== ori) rows.push(['EXIF orientation', `${orientationText(ex.orientation)}, not applied in ${fmt}`]);
  if (ex?.pixelX && ex?.pixelY) rows.push(['EXIF size', `${ex.pixelX} × ${ex.pixelY}`]);
  // The location is private: on screen and in Copy as text, never in the report image.
  if (ex?.gps) rows.push(['GPS', gpsText(ex.gps)]);
  if (ex?.gps?.time && Number.isFinite(ex.gps.lat)) rows.push(['GPS time', `${dateText(ex.gps.time)} UTC`]);
  if (info.format === 'png' && info.time) rows.push(['PNG modified', `${dateText(info.time)} UTC`]);
  for (const v of pick('creation time')) rows.push(['PNG created', createdText(v)]);
  if (ex?.thumb) {
    // No frame header read (a damaged thumbnail): no size to give.
    let t = ex.thumb.width && ex.thumb.height ? `${ex.thumb.width} × ${ex.thumb.height}` : 'present, size unread';
    if (Number.isFinite(ex.thumb.quality?.quality)) t += ` · q ${ex.thumb.quality.standard && !ex.thumb.quality.ambiguous ? '' : '≈ '}${ex.thumb.quality.quality}`;
    rows.push(['Thumbnail', t]);
    if (Number.isFinite(ctx.thumb?.score)) rows.push(['Thumb diff.', ctx.thumb.score.toFixed(2)]);
    else if (ctx.thumb?.differs === 'aspect') rows.push(['Thumb shape', `${ratioName(ctx.thumb.aspectThumb)} vs ${ratioName(ctx.thumb.aspectMain)}`]);
  }
  if (info.xmp?.creatorTool) rows.push(['Creator tool', info.xmp.creatorTool]);
  if (info.xmp?.history?.length) rows.push(['XMP history', stepsText(info.xmp)]);
  if (info.xmp?.historyLog) rows.push(['Edit log', info.xmp.historyLog]);
  if (info.xmp?.documentAncestors) rows.push(['Ancestors', `${info.xmp.documentAncestors} document${info.xmp.documentAncestors === 1 ? '' : 's'}`]);
  if (info.xmp?.digitalSourceType) rows.push(['Source type', info.xmp.digitalSourceType.split('/').pop()]);
  if (info.xmp?.credit) rows.push(['Credit', info.xmp.credit]);
  const emb = info.xmp?.embedded;
  if (emb) rows.push(['Embedded', `contains an embedded ${[emb.depth && 'depth map', emb.image && 'image'].filter(Boolean).join(' and ')} (not decoded)`]);
  const xe = info.xmpExtended;
  if (xe) {
    const kb = bytesText(xe.bytes);
    rows.push(['Extended XMP', {
      ok: `${xe.chunks} chunk${xe.chunks === 1 ? '' : 's'}, ${kb}, read`,
      capped: `${kb}, only the first ${XMP_EXT_LIMIT / 1024 / 1024} MB read`,
      missing: `${kb} with chunks missing, not read`,
      none: `${xe.chunks} chunk${xe.chunks === 1 ? '' : 's'} the main XMP does not name, ignored`,
      unreadable: `${kb}, not readable as XMP`,
    }[xe.status]]);
  }
  const aigc = info.xmp?.aigc;
  if (aigc) rows.push(['AIGC label', [aigc.label ? `${aigc.label} (${AIGC_MEANING[aigc.label]})` : 'no valid label', aigc.producer && `producer ${aigc.producer}`].filter(Boolean).join(' · ')]);
  const rest = chunks.filter((t) => !/^(software|creation time)$/i.test(t.key));
  if (rest.length) rows.push(['Text chunks', rest.map((t) => t.key).slice(0, 4).join(', ') + (rest.length > 4 ? ' …' : '')]);
  const c = info.c2pa;
  rows.push(['Credentials', !c ? 'none' : c.check ? c.check.row : `${c.label === 'c2pa' ? 'C2PA' : 'JUMBF'}, ${c.pending ? 'checking the signature' : 'not verified'}`]);
  // A GIF cannot hold EXIF, so "none" would read as taken out.
  if (ex?.damaged) rows.push(['EXIF', 'damaged, partly read']);
  else if (!ex && info.format !== 'other' && info.format !== 'gif') rows.push(['EXIF', info.damaged ? 'not read, file damaged' : 'none']);
  // Values come from the file: one line each, and never a wall of text. A
  // cut value brings its longer text (up to TITLE_MAX) as a third item.
  return rows.map(([k, v]) => {
    const t = clip(v, ROW_MAX);
    return t !== clip(v, TITLE_MAX) ? [k, t, clip(v, TITLE_MAX)] : [k, t];
  });
}
