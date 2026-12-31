// Plain-language copy for the findings; the expert wording stays under
// "Details". This decides what a normal person reads first. Leads are never
// verdicts.

export const MONTHS = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
export const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
/** SHA-256 as hex; null outside secure contexts (the sizes are still checked). */
export async function sha256Hex(bytes) {
  const subtle = globalThis.crypto?.subtle;
  return subtle ? hex(await subtle.digest('SHA-256', bytes)) : null;
}

export const CHECKS = {
  perspective: {
    title: 'Perspective',
    glyph: 'perspective',
    how: 'Lines that are parallel in the real world, like road edges, tile joints or the sides of a box, meet at one point in a photo. Level directions all meet on one horizon. The tool finds straight edges, groups them by where they meet, and checks that those points sit on one horizon.',
  },
  shadows: {
    title: 'Shadows',
    glyph: 'shadows',
    how: 'A point on a shadow, the point that casts it, and the light all lie on one line. With one light, every marked pair has to point at the same place. If no single light fits them all, they contradict each other.',
  },
  lines: {
    title: 'Your lines',
    // A report is read by someone else, who did not draw the lines.
    printTitle: 'Marked lines',
    glyph: 'lines',
    how: 'Edges marked as parallel must meet at one point. Groups marked On ground must meet on one horizon. Groups that point the same way can’t fix a horizon, so the test needs three that run in different directions.',
  },
  reflections: {
    title: 'Reflections',
    glyph: 'reflections',
    how: 'In a flat mirror, shop window or still water, every line from an object to its reflection meets at one point. When the camera looks level across still water, that point is infinitely far away and the lines run parallel. Every reflection also lies beyond its object, on the same side, so all those lines head the same way.',
  },
  grain: {
    title: 'Grain',
    glyph: 'grain',
    how: 'Camera sensors leave fine grain everywhere, easiest to see in smooth areas like sky and plain walls. The tool measures it in those areas and compares them with each other. An area much cleaner than its neighbours may be portrait-mode background blur, local denoising or smoothing by a phone or editor, or skin smoothing, or it may have been retouched, pasted or generated.',
  },
  file: {
    title: 'File',
    glyph: 'file',
    how: "The tool reads the file's own bytes: camera data, editing history, the small preview many cameras embed, and content credentials. Metadata is easy to edit or strip, so it gives leads, never proof.",
  },
  ai: {
    title: 'AI check',
    glyph: 'ai',
    how: "Two trained models (Community Forensics, CVPR 2025, and Google's SigLIP 2) look for traces that image generators leave. They download about 200 MB once, then run on this device. They still miss some generated images, so a clean result means little.",
  },
};

// Shown instead of "Check now" when the browser lacks WebAssembly SIMD,
// shared memory or OffscreenCanvas. Nothing is downloaded then.
export const AI_UNSUPPORTED = {
  summary: "This browser can't run the AI check.",
  body: 'The AI check needs a newer browser: iOS 16.4 or newer on iPhone and iPad, or a current Chrome, Edge, Firefox or Safari. Nothing was downloaded. The other checks work as usual.',
  short: "This browser can't run the AI check. It needs iOS 16.4 or newer, or a current Chrome, Edge, Firefox or Safari. Nothing was downloaded.",
};

// What the AI check is, and where it is weak, in one line each.
export const AI_ABOUT = 'Community Forensics (CVPR 2025) and SigLIP 2 (Google) features, each scored by a small classifier we trained on 2026 generators (GPT Image, Imagen 4, Nano Banana, Seedream, FLUX.2, Qwen-Image, HunyuanImage and others), and the two scores averaged';
export const AI_LIMITS = "It is weakest on Adobe Firefly and Google's Gemini: in our test it caught 2 of 13 Firefly images and 6 of 10 from Gemini. For Google's images, Check the watermark is the better test.";

// A count out of a total for any value ("none of the 239"): ACCURACY in
// src/support.js may change after each re-check.
export const ofN = (n, total) => (n === 0 ? `none of the ${total}` : `${n} of ${total}`);

/** The AI check's test result in one sentence, for any ACCURACY values. */
export function aiTestLine(a) {
  return `In our test it caught ${ofN(a.aiCaught, a.aiTotal)} AI images, including ${ofN(a.gptCaught, a.gptTotal)} ChatGPT images, and flagged ${ofN(a.realFlagged, a.realTotal)} genuine photos.`;
}

/** What a clean result leaves open, for any ACCURACY values. */
export function aiMissLine(a) {
  const miss = a.aiTotal - a.aiCaught;
  const gpt = a.gptTotal - a.gptCaught;
  if (miss === 0) return `This does not mean the image is genuine: it caught all ${a.aiTotal} AI images in our test, but no test covers every generator.`;
  return `This does not mean the image is genuine: it missed ${ofN(miss, a.aiTotal)} AI images in our test, including ${ofN(gpt, a.gptTotal)} ChatGPT images.`;
}

// Added to the AI result by src/detector.js.
export const AI_SMALL = 'This image is smaller than any the model was tested on (under 512 pixels on its short side), so the result is weaker.';

// Why the AI check stopped, by the code src/detector.js reports. Shown after
// "The check could not run." Each says what happened and what to do next.
export const AI_ERRORS = {
  network: 'The download stopped before it finished. Check the connection, then try again.',
  http: "The model couldn't be downloaded just now. Try again in a while.",
  incomplete: 'The download arrived incomplete and was thrown away. Try again.',
  memory: 'This device ran out of memory for the model. Close other tabs or apps, then try again.',
  runtime: "The model couldn't start in this browser. Try again, or reload the page.",
  image: "This photo couldn't be prepared for the model.",
  failed: 'Something went wrong. Try again.',
};

// Shown when an on-demand module did not arrive. Safari remembers a failed
// module until reload, so retrying without one fails the same way.
export const MODULE_ERROR = 'Part of Photo Physics could not be loaded. Once the connection is back, reload the page.';

// Why a picked file didn't open, by sniffFormat (src/metadata.js), for the hint pill.
export const OPEN_ERRORS = {
  empty: 'This file is empty. Nothing to check.',
  heic: "This browser can't open HEIC photos. Save it as JPEG first; Safari on iPhone and Mac opens it.",
  avif: "This browser can't open AVIF pictures. Export it as JPEG or PNG first.",
  tiff: "This browser can't open TIFF pictures. Export it as JPEG or PNG first.",
  jxl: "This browser can't open JPEG XL pictures. Export it as JPEG or PNG first; Safari opens it.",
  damaged: "This picture is damaged, so the browser can't open it. Try the original file.",
  lossless: "This is a lossless JPEG, a kind browsers can't open. Export it as an ordinary JPEG or PNG first.",
  deep: "This JPEG has more than 8 bits per colour, which most browsers can't open. Export it as PNG first.",
  notImage: "This file isn't a picture this browser can open.",
  tooBig: 'This picture is too large for this browser to open. Try a smaller copy.',
  unread: "This file couldn't be read. Pick it again; if it is very large, try a smaller copy.",
};

export const RAW_EXT = /\.(dng|n(ef|rw)|cr[23]|arw|[eo]rf|rw[2l]|pef|sr[2fw]|3fr|mef|raf|gpr|dcr|kdc|mos|fff)$/i;

/**
 * The line to show when a file fails to open.
 * @param {string|null} sniffed sniffFormat() of the bytes, 'unread', or null if unknown
 * @param {string} [name] file name, used when the bytes could not be read
 * @param {{w?:number, h?:number, form?:string|null}} [size] pixel size from the
 *   header, if read, and jpegForm() of the bytes
 */
export function openError(sniffed, name = '', size = {}) {
  if (sniffed === 'empty' || sniffed === 'unread') return OPEN_ERRORS[sniffed];
  if (sniffed === 'heic' || (!sniffed && /\.hei[cf]$/i.test(name))) return OPEN_ERRORS.heic;
  if (sniffed === 'avif') return OPEN_ERRORS.avif;
  // RAW built on TIFF sniffs as TIFF: named by extension. CR3, RAF by bytes.
  const raw = /^(cr3|raf)$/.exec(sniffed) || (sniffed === 'tiff' && RAW_EXT.exec(name));
  if (raw) return `This browser can't open camera RAW files like this ${raw[1].toUpperCase()}. Export it as JPEG or PNG first.`;
  if (sniffed === 'tiff') return OPEN_ERRORS.tiff;
  if (sniffed === 'jxl' || (!sniffed && /\.jxl$/i.test(name))) return OPEN_ERRORS.jxl;
  // Browsers give up on pictures of a few hundred megapixels.
  if (size.w * size.h > 2.5e8) return OPEN_ERRORS.tooBig;
  if (sniffed === 'jpeg' && (size.form === 'lossless' || size.form === 'deep')) return OPEN_ERRORS[size.form];
  if (sniffed) return OPEN_ERRORS.damaged;
  return OPEN_ERRORS.notImage;
}

export const ORDER = ['perspective', 'shadows', 'lines', 'reflections', 'grain', 'file', 'ai'];
export const RANK = { bad: 0, lead: 1, ok: 2, info: 3 };

/** Which kind of file finding a metadata.js line is, from its wording. */
export function fileKey(text) {
  if (/image generator/.test(text)) return 'generator';
  if (/names an editor/.test(text)) return 'editor';
  if (/^Lead: the embedded EXIF thumbnail/.test(text)) return 'thumb';
  if (/thumbnail matches/.test(text)) return 'thumb-ok';
  if (/no camera metadata/.test(text)) return 'nometa';
  if (/metadata in [\w ]+ (is|could) not/.test(text)) return 'unread';
  if (/content credentials/.test(text)) return 'c2pa';
  if (/last saved .* before it was taken/.test(text)) return 'dates';
  if (/saved again|re-saved|standard library tables/.test(text)) return 'resaved';
  if (/EXIF says/.test(text)) return 'resized';
  if (/file ends early/.test(text)) return 'truncated';
  if (/metadata is damaged/.test(text)) return 'damaged';
  if (/SVG drawing/.test(text)) return 'svg';
  return 'other';
}

/** The status of a check: its worst finding. */
export function statusOf(items) {
  let best = 'info';
  for (const it of items) if (RANK[it.status] < RANK[best]) best = it.status;
  return best;
}

// The note under a finding that doesn't add up: what else, besides an edit,
// makes that check fail. Each names the honest causes for its own check.
const CAVEATS = {
  shadows: 'a wrong pairing or a second light',
  reflections: 'a mismatched pair or a curved or rippled surface',
  lines: 'a group marked On ground that isn’t, or a curved edge',
  perspective: 'a group marked On ground that isn’t, or a curved edge',
};

/** The caveat shown under a card whose status is bad. */
export function badCaveat(check) {
  const why = CAVEATS[check];
  return why
    ? `Check each mark before concluding anything: ${why} causes this too.`
    : 'Check each mark before concluding anything.';
}

/** "A", "A and B", "A, B and C"; past `max` names, "A, B, … and 3 more"
 * (as joinList in src/app.js). */
export function joinNames(a, max = Infinity) {
  if (a.length > max) return `${a.slice(0, max).join(', ')} and ${a.length - max} more`;
  if (a.length <= 1) return a.join('');
  return `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`;
}

/**
 * The one answer at the top. manual: something was marked by hand.
 * failed: part of the automatic pass (lines or grain) could not run.
 */
export function overall(items, { manual = false, failed = false } = {}) {
  // Count one per check, as the cards do: thirty bad line groups are one.
  const count = (status) => new Set(items.filter((x) => x.status === status).map((x, i) => x.check ?? `#${i}`)).size;
  const nBad = count('bad');
  const nLead = count('lead');
  const things = (n) => `${n === 1 ? 'One thing' : `${n} things`}`;
  if (nBad) {
    // Say where the disagreeing marks are (the overview shows none). With more
    // than one check, names are left to the findings to keep it short.
    const bad = ORDER.filter((id) => items.some((x) => x.check === id && x.status === 'bad'));
    const names = nBad === 1 ? joinNames(bad.map((id) => CHECKS[id].title)) : '';
    const linesBad = items.filter((x) => x.check === 'lines' && x.status === 'bad');
    const why = badScene(bad, { horizon: linesBad.length > 0 && linesBad.every((x) => x.key === 'hz-bad') });
    return {
      status: 'bad',
      title: `${things(nBad)} ${nBad === 1 ? "doesn't" : "don't"} add up`,
      sub: `${why} ${names ? `Open ${names} below to see which marks disagree.` : `Open the ${nBad === 1 ? 'finding' : 'findings'} below to see which marks disagree.`}`,
      // The saved report is a picture: nothing to open there.
      print: `${why} The findings below show which marks disagree.`,
    };
  }
  if (nLead) {
    // Only the picture checks point at a place; a File or AI lead has none.
    const placed = items.every((x) => x.status !== 'lead' || x.check === 'perspective' || x.check === 'grain');
    const see = placed ? 'where' : 'what it is based on';
    // A finding may word the answer (a signed AI credential); still a lead.
    const lead = items.find((x) => x.status === 'lead' && x.headline) || items.find((x) => x.status === 'lead');
    const head = lead.headline;
    // One check, or a headline: name it, as "doesn't add up" does.
    const one = (nLead === 1 || head) && CHECKS[lead.check];
    const more = head && nLead > 1 ? ` ${nLead === 2 ? 'One more thing is' : `${nLead - 1} more things are`} worth a closer look below.` : '';
    const first = head ? head.sub : 'This is a lead, not proof.';
    const what = head ? 'what it is based on' : see;
    const many = `These are leads, not proof. Each finding below says ${see}.`;
    return {
      status: 'lead',
      title: head ? head.title : `${things(nLead)} worth a closer look`,
      sub: one ? `${first} Open ${one.title} below to see ${what}.${more}` : many,
      // The saved report is a picture: nothing to tap there.
      print: one ? `${first} The ${one.printTitle || one.title} finding below says ${what}.${more}` : many,
    };
  }
  if (manual && !items.some((x) => x.status === 'ok') && items.some((x) => /^(need|one|two|hz-need)$/.test(x.key || ''))) {
    // When the only gap is the horizon, say so: the groups themselves are fine.
    if (items.some((x) => x.data?.weak)) return { status: 'info', title: 'Marks too short to test', sub: `${shortText(items)} Or zoom in and place the points again.` };
    const hzNeed = items.find((x) => x.key === 'hz-need');
    const onlyHorizon = !!hzNeed && !items.some((x) => /^(need|one|two)$/.test(x.key || ''));
    // Same-direction On ground groups need one in another direction.
    const hzNext = hzNeed?.data?.close
      ? `Tick On ground for a group that runs in ${hzNeed.data.line ? 'a third' : 'another'} direction to test the horizon.`
      : 'Mark a third group On ground to test the horizon.';
    return { status: 'info', title: 'Not enough marks yet', sub: onlyHorizon ? hzNext : 'The checks you mark by hand need at least three marks each to mean anything.' };
  }
  // Nothing failed, but that means little when nothing was really tested:
  // no straight edges, too few smooth areas, no marks.
  if (!tested(items)) return tooLittle(items, { failed });
  const short = shortText(items);
  const skipped = uncheckedText(items);
  const base = "That doesn't prove the photo is genuine.";
  return {
    status: 'ok',
    title: 'Nothing stood out',
    sub: short
      ? `${short} ${base}${skipped ? ` ${skipped}` : ''}`
      : `${base}${skipped ? ` ${skipped}` : ''}`,
    // The report lists what was not checked on a line of its own (notChecked).
    print: short ? `${short} Nothing else stood out, which doesn't prove the photo is genuine.` : base,
  };
}

/** The summary when nothing was really tested: why, and what can still be
 *  done, in two sentences. */
function tooLittle(items, { failed = false } = {}) {
  const ai = items.find((x) => x.check === 'ai');
  const key = ai?.key || '';
  // Only the File card has anything: it reads the file, not the picture.
  const fileOnly = items.some((x) => x.check === 'file') && !items.some((x) => x.check === 'perspective' || x.check === 'grain');
  if (key === 'running' || key === 'wait') {
    const rest = failed ? "Some automatic checks couldn't run, and the rest found too little to test."
      : fileOnly ? 'None of the other checks of the picture itself found enough to test.'
        : 'The other automatic checks found too little in this photo to test.';
    return {
      status: 'info',
      title: 'Still checking',
      sub: `The AI check is still running. ${rest}`,
      print: `The AI check was still running when this report was saved. ${rest}`,
    };
  }
  const runnable = key === 'off' || key === 'error';
  let first, printFirst;
  let aiSaid = false;
  if (failed) first = "Some automatic checks couldn't run, and the rest found too little to test.";
  else if (fileOnly) first = 'None of the checks of the picture itself found enough to test, and the file data alone proves nothing.';
  else {
    aiSaid = !!AI_STATE[key];
    const said = (t) => `The automatic checks found too little in this photo to test${aiSaid ? `, and ${t}` : ''}.`;
    first = said(AI_STATE[key]);
    // The report's reader may use another browser: name the one used.
    printFirst = said(key === 'unsupported' ? "the AI check can't run in the browser used" : AI_STATE[key]);
  }
  const hand = 'mark shadows and reflections under Mark it yourself.';
  const c = key === 'clean' ? ' The AI check ran and found no signs, but on its own that says nothing about whether the photo is genuine.' : '';
  const next = c ? `M${hand.slice(1)}`
    : !runnable ? 'Shadows and reflections can still be checked by hand under Mark it yourself.'
    : key === 'error' ? `Try ${aiSaid ? 'it' : 'the AI check'} again below, or ${hand}`
      : `Run ${aiSaid ? 'it' : 'the AI check'} below, or ${hand}`;
  return {
    status: 'info',
    title: 'Too little to check',
    sub: `${first}${c} ${next}`,
    // The report is read by someone who cannot mark the photo or run a check.
    print: `${printFirst || first}${c} Nothing was marked by hand.`,
  };
}

// The hand check to try first when the automatic checks said little.
export const NEXT_STEPS = {
  lines: {
    mode: 'lines',
    action: 'Check lines yourself',
    text: 'Next step: if the photo shows flat ground, such as paving or a floor, open Lines and tick On ground for three sets of lines that lie on it, and then the horizon can be tested.',
  },
  shadows: {
    mode: 'shadow',
    action: 'Mark shadows',
    text: 'Next step: if the photo has clear shadows, mark three pairs, each a sharp shadow tip and the exact point that casts it.',
  },
};

/**
 * The next step under "Too little to check" or a clean answer with nothing
 * marked: the likeliest hand check, or null (screen only). level: non-upright
 * groups; ground: groups ticked On ground; ran: the horizon test ran (until
 * then Lines stays, with the ticks it needs). Never Reflections: nothing says
 * whether a photo has a mirror or still water.
 */
export function nextStep(summary, { manual = false, level = 0, ground = 0, ran = false } = {}) {
  if (!summary || manual) return null;
  if (summary.title !== 'Too little to check' && summary.status !== 'ok') return null;
  // Three On ground groups in different directions test the horizon; three
  // pointing almost the same way need one more.
  const more = ground < 3 ? 3 - ground : 1;
  if (ran || level < ground + more) return NEXT_STEPS.shadows;
  if (!ground) return NEXT_STEPS.lines;
  const groups = more === 1 ? 'set of lines that lies' : 'sets of lines that lie';
  return {
    ...NEXT_STEPS.lines,
    text: `Next step: open Lines and tick On ground for ${COUNT_WORDS[more]} more ${groups} on the flat ground, such as paving or a floor, and then the horizon can be tested.`,
  };
}
const COUNT_WORDS = ['no', 'one', 'two', 'three'];

// Likeliest causes per check for a summary that does not add up: the
// ordinary reason before the rare one (something altered).
const SCENE = {
  shadows: { one: 'one light', cause: 'there is a second light' },
  lines: { one: 'one camera', cause: "an edge isn't really parallel to the others" },
  perspective: { one: 'one camera', cause: "a group marked On ground isn't really level" },
  reflections: { one: 'one flat mirror surface', cause: 'the surface is curved or rippled' },
};

// Marked lines that fail only because the groups ticked On ground do not
// share a horizon: the edges may be fine, the ground is what's in doubt.
const HORIZON_CAUSE = SCENE.perspective.cause;

/**
 * The first sentences under "doesn't add up", for the checks that failed.
 * horizon: the only failing lines items are the horizon test (hz-bad).
 */
export function badScene(ids, { horizon = false } = {}) {
  const known = (ids || []).filter((id) => SCENE[id]);
  const ones = [...new Set(known.map((id) => SCENE[id].one))];
  const one = ones.length ? joinNames(ones) : 'one light and one camera';
  const causes = [...new Set(known.map((id) => (id === 'lines' && horizon ? HORIZON_CAUSE : SCENE[id].cause)))];
  // One cause only when every failing check points at it: a second light
  // says nothing about lines that also fail.
  const cause = causes.length === 1 ? causes[0] : "the scene breaks one of the checks' assumptions";
  return `Your marks can't all be true with ${one}. Most often a point is misplaced or ${cause}. Less often, something was altered.`;
}

/** Whether any check tested something: a passed check or a grain
 *  measurement did; nothing to work on, or a clean AI note, did not. */
export function tested(items) {
  return (items || []).some((x) => x.status === 'ok'
    || (x.check === 'grain' && /^level-(grainy|clean|fairly)$/.test(x.key || '')));
}

// The marks a hand check still lacks, in the unit its list counts.
const SHORT_UNIT = { shadows: 'mark', lines: 'line', reflections: 'pair' };
const plural = (n, unit) => `${n} more ${unit}${n === 1 ? '' : 's'}`;

/** One short check as a sentence of its own. */
function shortSentence(e) {
  const unit = SHORT_UNIT[e.check];
  if (e.check === 'lines' && e.group) {
    const who = `Group ${e.group}`;
    if (e.weak) return `${who} needs longer ${unit}s before it can be tested.`;
    if (e.together) return `${who} needs ${unit}s farther apart before it can be tested.`;
    if (e.more > 0) return `${who} still needs ${plural(e.more, unit)} before it can be tested.`;
    return `${who} needs more ${unit}s before it can be tested.`;
  }
  // Plural subjects: "Shadows need", "Reflections need", "Your lines need".
  const who = e.check === 'lines' ? 'Your lines' : CHECKS[e.check].title;
  const what = e.check === 'lines' ? 'marks' : `${unit}s`;
  if (e.weak) return `${who} need longer marks before they can be tested.`;
  if (e.together) return `${who} need ${what} farther apart before they can be tested.`;
  if (e.more > 0 && e.check !== 'lines') return `${who} still need ${plural(e.more, unit)} before they can be tested.`;
  return `${who} need more ${what} before they can be tested.`;
}

/**
 * Marked checks short of marks, as one sentence, or ''. Items carry data.more
 * or data.together (marks along one line) or data.weak (too short); lines carry data.group. Short
 * checks share one sentence to stay short on a phone.
 */
export function shortText(items) {
  const seen = new Map();
  for (const x of items || []) {
    if (!SHORT_UNIT[x.check] || !/^(need|one|two)$/.test(x.key || '')) continue;
    const group = x.check === 'lines' ? x.data?.group || '' : '';
    const id = `${x.check}:${group}`;
    if (!seen.has(id)) seen.set(id, { check: x.check, group, more: x.data?.more, together: !!x.data?.together, weak: !!x.data?.weak });
  }
  const list = [...seen.values()];
  if (!list.length) return '';
  if (list.length === 1) return shortSentence(list[0]);
  // Lines first, then reflections and shadows, as the cards list them.
  const lines = list.filter((e) => e.check === 'lines');
  const groups = lines.filter((e) => e.group).map((e) => e.group);
  const names = [];
  // At most eight group names: 200 short groups would fill the summary.
  if (groups.length) names.push(`${groups.length === 1 ? 'Group' : 'Groups'} ${joinNames(groups, 8)}`);
  if (lines.some((e) => !e.group)) names.push('your lines');
  if (list.some((e) => e.check === 'reflections')) names.push('the reflections');
  if (list.some((e) => e.check === 'shadows')) names.push('the shadows');
  // "Groups A and B, and the reflections", not "A and B and the reflections".
  const who = names.length === 2 && groups.length > 1 ? `${names[0]}, and ${names[1]}` : joinNames(names);
  const apart = list.filter((e) => e.together).length;
  const need = list.some((e) => e.weak) ? 'need more or longer marks' : !apart ? 'still need more marks'
    : apart === list.length ? 'need marks farther apart' : 'still need more marks, or marks farther apart,';
  return `${who[0].toUpperCase()}${who.slice(1)} ${need} before they can be tested.`;
}

// What the summary says about an AI check that gave no answer, by its key.
const AI_STATE = {
  running: 'the AI check is still running',
  wait: 'the AI check is still running',
  error: "the AI check couldn't run",
  off: 'the AI check has not run',
  unsupported: "the AI check can't run in this browser",
};

/** What a clean summary did not check, as one sentence, or '': unmarked
 *  shadows and reflections, and an AI check not run (cf. notChecked in
 *  src/report.js). */
export function uncheckedText(items) {
  const list = items || [];
  const manual = ['shadows', 'reflections'].filter((id) => !list.some((x) => x.check === id));
  const ai = list.find((x) => x.check === 'ai');
  const aiText = !ai || ai.key === 'clean' || ai.key === 'hit' ? '' : AI_STATE[ai.key] || AI_STATE.off;
  const names = manual.map((id, i) => (i ? id : id[0].toUpperCase() + id.slice(1)));
  // Both names are plural: "Shadows were", "Reflections were".
  const said = names.length ? `${joinNames(names)} were not checked` : '';
  if (said && aiText) return `${said}, and ${aiText}.`;
  if (said) return `${said}.`;
  return aiText ? `${aiText[0].toUpperCase()}${aiText.slice(1)}.` : '';
}

/**
 * Split a file name for middle truncation: the head may be cut, the tail
 * (the last few characters and the extension) always shows. Never splits
 * an emoji or other multi-code-point character.
 * @returns {[string, string]}
 */
export function splitName(name, keep = 10) {
  const seg = typeof Intl !== 'undefined' && Intl.Segmenter
    ? [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(String(name))].map((x) => x.segment)
    : Array.from(String(name));
  const dot = seg.lastIndexOf('.');
  const ext = dot > 0 && seg.length - dot <= 6 ? seg.length - dot : 0;
  const cut = Math.max(0, seg.length - ext - keep);
  // Short names are not split at all.
  if (cut < 4) return [seg.join(''), ''];
  return [seg.slice(0, cut).join(''), seg.slice(cut).join('')];
}

// ---------- text from the file ----------
// Metadata and names come from whoever made the file: control characters
// become spaces and bidi controls go, so a U+202E override cannot reverse
// the app's own sentence.

// C0 and C1 controls except tab and line breaks, DEL, and the bidi controls
// (embeddings, overrides, isolates, marks).
const CONTROL_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g;
const BIDI_RE = /[؜‎‏‪-‮⁦-⁩]/g;
// Replace unpaired surrogate halves. A loop, not a lookbehind regex, which
// Safari before 16.4 cannot parse.
function fixSurrogates(t) {
  let out = '';
  for (let i = 0; i < t.length; i++) {
    const c = t.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {
      const d = t.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) { out += t[i] + t[i + 1]; i++; } else out += '\ufffd';
    } else if (c >= 0xdc00 && c <= 0xdfff) out += '\ufffd';
    else out += t[i];
  }
  return out;
}

// Characters that draw and do nothing: word joiner, invisible operators, BOM,
// Mongolian vowel separator. Zero-width space stays (Thai and Khmer break at
// it), as do the joiner and non-joiner (emoji, several scripts).
const INVISIBLE_RE = /[\u2060-\u2064\ufeff\u180e]/g;
// Combining marks beyond the fourth on a letter ("Zalgo"): no script stacks
// more, and hundreds smear over nearby rows.
const MARKS_RE = /(\p{M}{4})\p{M}+/gu;
// Zero-width space, non-joiner and joiner, soft hyphen and the grapheme
// joiner right after plain ASCII: no script needs them there, and inside a
// word they hide ("Photo\u200bshop" reads as Photoshop but matches no editor).
// Before ASCII only the soft hyphen and zero-width space go: Malayalam,
// Devanagari and Urdu end words with a joiner.
const ZW_ASCII_RE = /([\x20-\x7e])[\u00ad\u034f\u200b-\u200d]+|[\u00ad\u200b]+(?=[\x20-\x7e])/g;
// Tag characters draw nothing and can carry hidden text; they stay only in
// a flag sequence (black flag, tags, cancel tag), as in the Scotland flag.
const TAGS_RE = /(\u{1f3f4}[\u{e0020}-\u{e007e}]+\u{e007f})|[\u{e0000}-\u{e007f}]/gu;

/** Text from a file, safe to show: no control, bidi or invisible
 * characters (see INVISIBLE_RE), no broken surrogates, at most four marks on a letter. Keeps
 * tabs and line breaks. */
export function cleanText(s) {
  if (s == null) return '';
  return fixSurrogates(String(s)).replace(CONTROL_RE, ' ').replace(BIDI_RE, '').replace(INVISIBLE_RE, '')
    .replace(TAGS_RE, '$1').replace(ZW_ASCII_RE, '$1').replace(MARKS_RE, '$1');
}

/** True when text shows nothing: only spaces, zero-width spaces and
 * joiners, or blank fillers (Hangul fillers, the blank braille cell), so a
 * row of it would look empty. */
export const blankText = (s) => !/[^\s\u200b-\u200d\u2060-\u2064\ufeff\u180e\u115f\u1160\u3164\uffa0\u2800]/.test(String(s ?? ''));

/** User-perceived characters of a string (emoji with modifiers stay whole). */
export const graphemes = (s) => (typeof Intl !== 'undefined' && Intl.Segmenter
  ? [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(s)].map((x) => x.segment)
  : Array.from(s));

/** Shorten to at most n characters with an ellipsis, never splitting an
 * emoji or other multi-code-point character. */
export function clipText(s, n) {
  const t = String(s);
  if (t.length <= n) return t;
  // Only the start can show, so a long text is cut before it is split.
  // Past the cut the last piece may be part of a character: it is dropped.
  const cut = t.length > n * 8;
  const seg = graphemes(cut ? t.slice(0, n * 8) : t);
  if (cut) return `${seg.slice(0, Math.min(n - 1, seg.length - 1)).join('')}…`;
  return seg.length > n ? `${seg.slice(0, n - 1).join('')}…` : t;
}

const RTL_RE = /[֐-ࣿיִ-﷿ﹰ-ﻼ]|\ud802[\udc00-\udfff]|\ud83a[\udc00-\udfff]/;

/** Wrap file text that contains right-to-left script in a bidi isolate
 * (FSI … PDI), so quoting it in an English sentence cannot reorder the
 * punctuation around it. */
export function isolate(s) {
  return RTL_RE.test(s) ? `⁨${s}⁩` : s;
}

/** Letters reserved for app items (G1, P1, R1, S1, V1), never given to a
 * user group, so its line IDs never read like an app item. */
export const RESERVED_LETTERS = 'GPRSV';
const SINGLE = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].filter((c) => !RESERVED_LETTERS.includes(c));

/** Name of the automatic (vanishing-point) line group i: V1, V2, … */
export const autoGroupName = (i) => `V${i + 1}`;

/** Name of the i-th marked line group: A to Z without the reserved letters
 * (G, P, R, S, V), then AA, AB, … like spreadsheet columns. A name never ends
 * in a digit, so line IDs (A1, AA1) stay unambiguous, and two-letter names
 * cannot meet the one-letter app IDs. */
export function groupName(i) {
  if (i < SINGLE.length) return SINGLE[i];
  let n = i - SINGLE.length + 27; // 27 is AA in spreadsheet numbering
  let s = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

export const STATUS_WORD = { bad: "Doesn't add up", lead: 'Worth a closer look', ok: 'Looks consistent', info: 'Note' };

// ---------- marking from the keyboard ----------

// Arrow keys move a cursor and Enter or Space places a point, as a click.
// It lives in photo pixels (zoom and pan keep it on its detail) but moves in
// screen pixels (a step looks the same at any zoom).

/** Screen pixels per arrow press: Shift for long moves, Option for fine ones. */
export const CURSOR_STEP = 4;
export function cursorStep({ shiftKey = false, altKey = false } = {}) {
  if (shiftKey) return CURSOR_STEP * 10;
  if (altKey) return CURSOR_STEP / 4;
  return CURSOR_STEP;
}

export const CURSOR_KEYS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** A photo point kept inside the w x h photo. */
export function clampToImage(p, w, h) {
  return { x: clamp(p.x, 0, w), y: clamp(p.y, 0, h) };
}

/** Where the cursor starts: the middle of the visible area, on the photo. */
export function cursorStart(view, vr, w, h) {
  return clampToImage({
    x: (vr.x + vr.w / 2 - view.tx) / view.scale,
    y: (vr.y + vr.h / 2 - view.ty) / view.scale,
  }, w, h);
}

/**
 * Move photo point p by (dx, dy) screen pixels under view {scale, tx, ty}
 * (screen = photo * scale + t, the mapping a click uses) and keep it on the photo.
 */
export function moveCursor(p, dx, dy, view, w, h) {
  return clampToImage({ x: p.x + dx / view.scale, y: p.y + dy / view.scale }, w, h);
}

/**
 * How far to pan the view so screen point s sits inside the visible rect vr,
 * at least `margin` pixels from its edges. {dx: 0, dy: 0} when it already does.
 */
export function panToShow(s, vr, margin = 32) {
  const mx = Math.min(margin, vr.w / 2);
  const my = Math.min(margin, vr.h / 2);
  const along = (v, lo, hi) => (v < lo ? lo - v : v > hi ? hi - v : 0);
  return {
    dx: along(s.x, vr.x + mx, vr.x + vr.w - mx),
    dy: along(s.y, vr.y + my, vr.y + vr.h - my),
  };
}

/**
 * The tag on the arrow to the green shadow area when it lies off screen.
 * In front of the camera that area is the light; behind it, the area is
 * where the shadows point, and the light is the other way. `either`: the
 * light fits both sides (near-parallel shadows), so the tag names both.
 */
export function shadowArrowText(behind = false, either = false) {
  return behind ? 'shadows point this way; light behind camera' : either ? 'light is this way, or behind camera' : 'light is this way';
}

/**
 * What Clear all marks took away, for the Undo pill: "4 shadows, 6 lines
 * cleared". Marks are the snapshot's constraints, line segments and reflections.
 */
export function clearedText(m) {
  const n = (k, one, many) => (k ? [`${k} ${k === 1 ? one : many}`] : []);
  const parts = [
    ...n(m.constraints.length, 'shadow', 'shadows'),
    ...n(m.groups.reduce((s, g) => s + g.segments.length, 0), 'line', 'lines'),
    ...n(m.reflections.length, 'reflection', 'reflections'),
  ];
  return parts.length ? `${parts.join(', ')} cleared` : 'Marks cleared';
}

/**
 * What a screen reader hears after a point is placed from the keyboard.
 * `first` is the first point of a mark; otherwise `id` names the mark just
 * added and `more` says whether the check still wants another one.
 */
export function keyPointText({ mode, shadowKind = 'cast', first, id = '', more = false, snapped = false }) {
  const snap = snapped ? ' Snapped to an edge.' : '';
  if (first) {
    if (mode === 'lines') return `First end placed.${snap} Now the other end.`;
    if (mode === 'reflect') return `Object point placed.${snap} Now the same point in the reflection.`;
    if (shadowKind === 'attached') return `Shade point placed.${snap} Now a point well into the lit part.`;
    return `Shadow point placed.${snap} Now the point that casts it.`;
  }
  const next = !more ? ''
    : mode === 'lines' ? ' Next, another edge parallel to it.'
      : mode === 'reflect' ? ' Next, another object and its reflection.'
        : shadowKind === 'attached' ? ' Next, a shade point on another object.' : ' Next, a point on another shadow.';
  return `${id} added.${snap}${next}`;
}

// ---------- compare with another copy ----------

// Only the words before a comparison; result words live in src/compare.js.

/** The home row's subtitle before anything is compared. */
export const COMPARE_ROW = 'An earlier or original copy, for example from a reverse image search.';

/** What the check can't do, for the view's Limits. */
export const COMPARE_LIMITS = [
  'Areas smaller than about 3% of the width are missed.',
  'An edit made to both copies is invisible here.',
  'Crops down to a fifth of the picture are found when the copy is not also turned or mirrored; a tighter crop, a turn, a change of perspective, or a photo of a screen can’t be lined up.',
  'Platforms strip metadata, so missing fields mean little.',
  'HEIC photos open only in Safari.',
  'On an iPhone, the photo picker may hand over a converted copy, not the file as it was saved.',
];
