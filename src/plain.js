// Plain-language copy for the findings. The analysis modules word their
// findings for experts (vanishing points, sigma, k1); that wording stays
// available under "Details". This module only decides what a normal person
// reads first. Leads are never verdicts.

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
    how: 'A trained model (Community Forensics, CVPR 2025) looks for traces that image generators leave. It downloads about 100 MB once, then runs on this device. It misses many generated images, so a clean result means little.',
  },
};

// Shown instead of "Check now" when the browser lacks what the AI check
// needs (WebAssembly SIMD and shared memory, and OffscreenCanvas). Nothing is downloaded then.
export const AI_UNSUPPORTED = {
  summary: "This browser can't run the AI check.",
  body: 'The AI check needs a newer browser: iOS 16.4 or newer on iPhone and iPad, or a current Chrome, Edge, Firefox or Safari. Nothing was downloaded. The other checks work as usual.',
  short: "This browser can't run the AI check. It needs iOS 16.4 or newer, or a current Chrome, Edge, Firefox or Safari. Nothing was downloaded.",
};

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

// Shown when part of the app (a module loaded on demand) did not arrive.
// Safari remembers a failed module until the page reloads, so another try
// without a reload fails the same way.
export const MODULE_ERROR = 'Part of Photo Physics could not be loaded. Once the connection is back, reload the page.';

// Shown with a result when the model ran but could not be kept on this device.
export const AI_NOTES = {
  quota: "There wasn't room to keep the model on this device, so it downloads again on your next visit.",
  nocache: "This browser doesn't let the page keep the model (private browsing often does this), so it downloads again on your next visit.",
};

// Why a picked file didn't open, by what its first bytes say it is (see
// sniffFormat in src/metadata.js). One short line each, for the hint pill.
export const OPEN_ERRORS = {
  empty: 'This file is empty. Nothing to check.',
  heic: "This browser can't open HEIC photos. Export it as JPEG first, or open it in Safari.",
  avif: "This browser can't open AVIF pictures. Export it as JPEG or PNG first.",
  tiff: "This browser can't open TIFF pictures. Export it as JPEG or PNG first.",
  damaged: "This picture is damaged, so the browser can't open it. Try the original file.",
  notImage: "This file isn't a picture this browser can open.",
  tooBig: 'This picture is too large for this browser to open. Try a smaller copy.',
};

/**
 * The line to show when a file fails to open.
 * @param {string|null} sniffed sniffFormat() of the bytes, or null if unknown
 * @param {string} [name] file name, used when the bytes could not be read
 * @param {{w?:number, h?:number}} [size] pixel size from the header, if read
 */
export function openError(sniffed, name = '', size = {}) {
  if (sniffed === 'empty') return OPEN_ERRORS.empty;
  if (sniffed === 'heic' || (!sniffed && /\.hei[cf]$/i.test(name))) return OPEN_ERRORS.heic;
  if (sniffed === 'avif') return OPEN_ERRORS.avif;
  if (sniffed === 'tiff') return OPEN_ERRORS.tiff;
  // Browsers give up on pictures of a few hundred megapixels.
  if (size.w * size.h > 2.5e8) return OPEN_ERRORS.tooBig;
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
  if (/metadata in \w+ files is not read/.test(text)) return 'unread';
  if (/content credentials/.test(text)) return 'c2pa';
  if (/saved again|re-saved|standard library tables/.test(text)) return 'resaved';
  if (/EXIF says/.test(text)) return 'resized';
  if (/file ends early/.test(text)) return 'truncated';
  if (/SVG drawing/.test(text)) return 'svg';
  return 'other';
}

const has = (items, key) => items.find((x) => x.key === key);

/** The status of a check: its worst finding. */
export function statusOf(items) {
  let best = 'info';
  for (const it of items) if (RANK[it.status] < RANK[best]) best = it.status;
  return best;
}

/**
 * The plain card for one check.
 * @returns {{status:string, summary:string, body:string[]}}
 */
export function plainCard(check, items, ctx = {}) {
  const status = statusOf(items);
  const p = { status, summary: '', body: [] };
  const f = (key) => has(items, key);

  if (check === 'perspective') {
    // The report is a picture: "Checking…" would never finish there.
    if (ctx.running) return { status: 'info', summary: 'Checking…', print: 'Still running.', body: [] };
    if (ctx.failed) return { status: 'info', summary: "Couldn't run on this photo.", body: ['The automatic analysis could not run on this photo.'] };
    const region = f('region');
    const flag = f('flag');
    if (f('strict-bad')) {
      p.summary = "The groups marked On ground can't share one horizon.";
      p.body.push('Lines on the ground must all meet on one horizon, and these can’t. One of the groups is tilted, or comes from another photo.');
    } else if (region) {
      p.summary = "One object's edges don't line up with the rest of the scene.";
      p.body.push('The edges of one object meet at a different horizon from everything else in the photo. Often the cause is honest: its edges aren’t really straight or level, the lens bends them, an edge was picked up wrongly, or the surface curves or slopes. It also happens when something is pasted in from another photo or drawn for another camera angle.');
      p.body.push('A box lying on a slope does this honestly. The area is outlined on the photo.');
    } else if (flag) {
      p.summary = "One group of lines doesn't point at the scene's horizon.";
      // An unknown angle is left out rather than shown as 0° or NaN°.
      const err = Math.abs(flag.data?.err);
      const off = Number.isFinite(err) && err >= 0.5 ? `about ${Math.round(err)}° away from it` : 'away from it';
      p.body.push(`Lines that are level in the real world should all point at one horizon. One group points ${off}.`);
      p.body.push('Roofs, ramps, awnings and leaning things do this honestly. A box or building standing on level ground should not.');
    } else if (f('strict-ok')) {
      p.summary = 'The groups marked On ground share one horizon.';
      p.body.push('Every group marked On ground points at the same horizon, as it should in one photo.');
    } else if (f('ok')) {
      p.summary = 'Straight edges agree on one horizon.';
      p.body.push('The straight edges in the photo meet where one camera would put them. Small groups of a few edges are not judged, because they can meet by chance.');
    } else if (f('nohz')) {
      p.summary = 'Not enough level lines to judge.';
      p.body.push('The photo has straight edges, but not enough level ones in different directions to test a horizon.');
    } else {
      p.summary = 'No straight edges to check.';
      p.body.push('This check needs buildings, roads, furniture or other straight edges.');
    }
    if (f('strict-close')) {
      p.body.push(f('strict-close').data?.line
        ? 'Some of the groups marked On ground point nearly the same way, so they give only two directions. Tick On ground for a group that runs in a third direction to test the horizon.'
        : 'The groups marked On ground point the same way, so they can’t fix a horizon. Tick On ground for a group that runs in another direction.');
    }
    const lens = f('lens');
    if (lens?.data?.corrected) p.body.push('The lens bends straight lines, as wide-angle and zoom lenses often do. The edges were straightened before checking, so this result is a little less exact.');
    else if (lens && !lens.data?.measured) p.body.push('The lens could not be measured. If this was taken with a wide-angle lens, bent edges near the frame can cause leads.');
    return p;
  }

  if (check === 'grain') {
    if (ctx.running) return { status: 'info', summary: 'Checking…', print: 'Still running.', body: [] };
    if (ctx.failed) return { status: 'info', summary: "Couldn't run on this photo.", body: [] };
    const lvl = items.find((x) => x.key?.startsWith('level-'));
    // What the overlay on the photo shows (drawGrain): smooth areas with
    // little grain in blue, brighter where there is hardly any.
    const SQUARES = 'Blue squares on the photo mark smooth areas with little grain; the brighter ones have hardly any.';
    // The grain pass shrinks photos over 16 MP, which lowers the grain it sees.
    const shrunk = lvl?.data?.shrunk;
    const SHRUNK = `This photo is large, so it was measured at ${shrunk}% size, and shrinking smooths some grain away.`;
    // Each odd area is its own item, and each is outlined on the photo.
    const patches = items.filter((x) => x.key === 'patch').length;
    if (patches > 1) {
      p.summary = `${patches} smooth areas have much less grain than similar areas.`;
      p.body.push(`Most of the smooth areas carry the fine grain a camera leaves, but ${patches} have far less. They may be portrait-mode background blur, local denoising or smoothing by a phone or editor, or skin smoothing, or they may have been retouched, pasted or generated. The areas are outlined on the photo.`, SQUARES);
    } else if (f('patch')) {
      p.summary = 'One smooth area has much less grain than similar areas.';
      p.body.push('Most of the smooth areas carry the fine grain a camera leaves, but one has far less. It may be portrait-mode background blur, local denoising or smoothing by a phone or editor, or skin smoothing, or it may have been retouched, pasted or generated. The area is outlined on the photo.', SQUARES);
    } else if (lvl?.key === 'level-clean') {
      p.summary = 'Very clean. Phones, editors and generators all do this.';
      p.body.push('Smooth areas show almost no camera grain. Phone processing, denoising, resizing and compression all remove it, and generated images often lack it too. On its own this says nothing either way.');
      if (shrunk) p.body.push(SHRUNK);
      p.body.push(SQUARES);
    } else if (lvl?.key === 'level-fairly') {
      p.summary = 'Fairly clean. Phones, editors and generators all do this.';
      p.body.push('Smooth areas show less camera grain than usual. Phone processing, denoising, resizing and compression all remove some of it, and generated images often lack it too. On its own this says nothing either way.');
      if (shrunk) p.body.push(SHRUNK);
      p.body.push(SQUARES);
    } else if (lvl?.key === 'level-grainy') {
      p.summary = "Grain like a camera's. Generators and editors can add it too.";
      p.body.push('Smooth areas show the fine grain a camera sensor would leave, and no area stands out.');
      // drawGrain still marks the blocks below 1, so say what they are.
      if (lvl.data?.squares) p.body.push("Blue squares on the photo mark smooth areas with less grain than the rest. A few are normal in any photo, and here they don't gather into an odd area.");
    } else if (lvl?.data?.why === 'small') {
      p.summary = 'Too small to measure.';
      p.body.push('Grain is measured in squares of 32 pixels in smooth areas. This photo is too small to hold enough of them.');
    } else if (lvl?.data?.why === 'clipped') {
      p.summary = 'Too dark or too bright to measure.';
      p.body.push("Grain is measured in smooth areas such as sky, walls and plain surfaces. It doesn't survive in black shadows or blown highlights, and most of this photo is like that.");
    } else if (lvl?.data?.why === 'colour') {
      p.summary = 'Colours too strong to measure.';
      p.body.push("Grain is measured in smooth areas such as sky, walls and plain surfaces. Most of this photo has colours too strong to keep grain: one colour is at its very limit, as on a bright red sign, and grain doesn't survive there.");
    } else if (lvl?.data?.why === 'flat') {
      p.summary = 'No grain to measure: the smooth areas are perfectly flat.';
      p.body.push('Grain is measured in smooth areas such as sky, walls and plain surfaces. Here they are perfectly flat, with no change at all from one pixel to the next. Camera photos are almost never like that; drawings, screenshots and graphics are.');
    } else if (lvl?.data?.why === 'pattern') {
      p.summary = 'No grain to measure: the smooth areas hold a pixel pattern.';
      p.body.push("Grain is measured in smooth areas such as sky, walls and plain surfaces. Here the areas that look plain hold a fine pixel pattern, such as dithering or a checkerboard, whose steps are far bigger than camera grain, so it isn't measured.");
    } else if (lvl?.data?.why === 'mixed') {
      p.summary = 'Too dark, too bright or too strongly coloured to measure.';
      p.body.push("Grain is measured in smooth areas such as sky, walls and plain surfaces. It doesn't survive in black shadows, blown highlights or colours at their very limit, as on a bright red sign, and most of this photo is like that.");
    } else {
      p.summary = 'Too few smooth areas to measure.';
      p.body.push('Grain is measured in smooth areas such as sky, walls and plain surfaces. This photo has too few of them.');
    }
    // No measurable grain, but drawGrain still paints the measured blocks
    // under σ 1 blue, the perfectly flat ones brightest.
    if (lvl?.key === 'level-none' && lvl.data?.squares) {
      p.body.push(lvl.data.why === 'flat'
        ? 'Blue squares on the photo mark the smooth areas with little or no grain; the bright ones have almost none.'
        : "Blue squares on the photo mark the few smooth areas that could be measured, where grain is low. There aren't enough of them to judge the photo by.");
    }
    return p;
  }

  if (check === 'shadows') {
    const n = ctx.count || 0;
    if (f('bad')) {
      p.summary = "The shadows can't all come from one light.";
      p.body.push('No single light can cast every marked shadow. One of the objects may have been lit differently, which happens when something is pasted in. The shadows that disagree are drawn in red.');
    } else if (f('ok')) {
      p.summary = 'All shadows fit one light.';
      // A pass needs three or more; without a real count, no number.
      const all = `All ${n >= 3 ? n : 'the'} marked shadows can come from one light.`;
      // With the light behind the camera the shadows point away from it, so
      // the green area is where they meet, opposite the light (Kee, O'Brien
      // and Farid): it must not be called the light.
      if (f('ok').data?.behind) {
        p.body.push(`${all} It is behind the photographer, so the shadows point away from it. The green area marks the point they all point towards, which lies opposite the light; when it is off screen, an arrow points to it, and the light is the other way.`);
      } else {
        p.body.push(`${all} The green area shows where the light can be; when it is off screen, an arrow points to it.`);
      }
    } else {
      p.summary = n < 3 ? `Mark ${3 - n} more to test.` : 'Not enough to test yet.';
      p.body.push('Two shadows seldom disagree, so this check needs at least three.');
    }
    return p;
  }

  if (check === 'lines') {
    const hz = f('hz-bad');
    // Groups whose lines lie along one edge, or a few pixels apart: enough
    // lines, but they cannot show where they meet.
    const needs = items.filter((x) => x.key === 'need');
    const together = needs.some((x) => x.data?.together);
    if (hz) {
      const alsoBad = f('bad');
      p.summary = alsoBad
        ? "The groups marked On ground can't share one horizon, and some lines don't meet at one point."
        : "The groups marked On ground can't share one horizon.";
      p.body.push('Groups marked On ground point at different horizons. One of them is tilted, or belongs to another photo.');
      // The analysis names the odd group only when leaving it out settles it
      // (it then frames that group); otherwise no single group is to blame.
      p.body.push(hz.box
        ? 'The likeliest odd one out is named under Details, and its name is red in Your groups.'
        : 'The marks don’t show which group is off. Another group marked On ground can tell.');
      if (alsoBad) p.body.push('Separately, the edges in at least one group don’t meet at one point. Those lines are drawn in red.');
    } else if (f('bad')) {
      p.summary = "Some marked lines don't meet at one point.";
      p.body.push('Edges in one group should meet at one point, and some don’t. They may not be parallel in the real world, or one part of the photo may come from somewhere else.');
    } else if (f('ok') || f('hz-ok')) {
      p.summary = 'Your lines agree.';
      // The report's reader did not draw them.
      p.print = 'The marked lines agree.';
      if (!f('need')) {
        p.body.push('Each group meets at one point, and the groups marked On ground share one horizon where enough of them are marked.');
      } else if (f('ok')) {
        p.body.push(together
          ? 'The groups that can be tested meet at one point. A group with too few lines, or with lines too close together, still needs more.'
          : 'The groups with three or more lines meet at one point. A group with fewer still needs more lines to be tested.');
      } else {
        // Only the horizon passed: no group has enough lines of its own yet.
        p.body.push('The groups marked On ground share one horizon. Each group still needs at least three lines to be tested on its own.');
      }
    } else if (together && needs.every((x) => x.data?.together)) {
      p.summary = 'Spread the lines in a group farther apart.';
      p.body.push('Lines along one edge, or only a few pixels apart, fit any point along that edge, so they can’t show where they meet. Mark parallel edges spread across the scene.');
    } else {
      p.summary = 'Mark at least three lines per group.';
      p.body.push('Two lines always meet somewhere, so each group needs at least three.');
    }
    return p;
  }

  if (check === 'reflections') {
    if (f('bad')?.data?.reversed) {
      // The lines meet, but some pairs head the other way round.
      // Half against half: neither half is the wrong one.
      p.summary = f('bad').data.tie
        ? 'The reflections run opposite ways.'
        : f('bad').data.reversed === 1
        ? 'One reflection lies on the wrong side of its object.'
        : 'Some reflections lie on the wrong side of their objects.';
      p.body.push('In a flat mirror or still water, every reflection lies beyond its object, on the same side, so every line from an object to its reflection heads the same way. Not all of these do. A pair may have been marked reflection first, or a reflection may come from another surface or another photo.');
    } else if (f('bad')) {
      // Only name a single odd one out when the analysis found exactly one.
      p.summary = f('bad').data?.outliers === 1
        ? "One reflection doesn't match the others."
        : "The reflections don't meet at one point.";
      p.body.push('In a flat mirror or still water, every line from an object to its reflection meets at one point. These don’t. A reflection may have been moved, or the surface is curved or rippled.');
    } else if (f('ok')) {
      p.summary = 'Reflections fit one flat surface.';
      p.body.push(f('ok').data?.parallel
        ? 'Every marked object-to-reflection line runs parallel to the others. One flat surface gives exactly this when the camera looks along it, as across still water.'
        : 'Every marked object-to-reflection line meets at one point, as one flat surface requires.');
    } else if (f('need')?.data?.together) {
      p.summary = 'Spread the pairs farther apart.';
      p.body.push('Lines from objects to their reflections that run along one line, or only a few pixels apart, fit any point along it, so they can’t show where they meet. Mark pairs spread across the surface.');
    } else {
      p.summary = 'Mark at least three pairs.';
      p.body.push('Two lines always meet somewhere, so this check needs at least three pairs.');
    }
    return p;
  }

  if (check === 'file') {
    if (ctx.reading) return { status: 'info', summary: 'Reading the file…', print: 'Still being read.', body: [] };
    const keys = items.map((x) => fileKey(x.text));
    if (keys.includes('generator')) {
      p.summary = 'The file says an image generator made it.';
      p.body.push('The metadata names an image generator. Generators and the apps around them write this. It is easy to add, copy or remove, so it is a strong hint, not proof.');
    } else if (keys.includes('truncated')) {
      p.summary = 'The file is cut off. Part of the picture is missing.';
      p.body.push('The file ends early, as when a download or copy stops halfway. The browser fills the missing part with grey or leaves it blank. The checks only see what is there; the original file may be complete.');
    } else if (keys.includes('thumb')) {
      p.summary = "The built-in preview doesn't match the photo.";
      p.body.push('Many cameras store a small preview inside the file. Here it shows a different picture or shape, so the photo may have been edited or cropped after it was taken. Both are shown under Details.');
    } else if (keys.includes('svg')) {
      p.summary = 'A drawing, not a photo.';
      p.body.push('SVG files hold shapes and text, not camera pixels. The checks look at the picture as the browser draws it, but grain and camera data say nothing here.');
    } else if (keys.includes('editor')) {
      p.summary = 'The file names an editing app.';
      p.body.push('The metadata says the photo passed through editing software. That is normal for many photos and says nothing about what was changed.');
    } else if (keys.includes('unread')) {
      p.summary = "This file type's metadata isn't read here.";
      p.body.push('The File check reads camera data from JPEG, PNG, WebP, HEIC, HEIF, AVIF, TIFF and GIF files. This file may hold camera data too, but the tool cannot read it, so the check has nothing to say either way.');
    } else if (keys.includes('nometa')) {
      p.summary = 'No camera data. Common, and harmless on its own.';
      // A GIF has no place for camera data, so its absence says nothing.
      p.body.push(items.some((x) => /^File: GIF with no camera metadata/.test(x.text || ''))
        ? 'GIF files have no place for camera data, so none is expected.'
        : 'Most platforms and messaging apps strip camera data on upload, and so do many editors.');
    } else if (keys.includes('resaved') || keys.includes('resized')) {
      p.summary = 'Saved again after it was taken. That is routine.';
      p.body.push('The file was resized or saved again by other software. Phones, editors and platforms do this all the time.');
    } else {
      p.summary = 'Nothing unusual in the file. Metadata is easy to fake.';
      p.body.push('The camera data fits a camera photo, but metadata is easy to fake or copy, so this proves nothing.');
    }
    return p;
  }

  if (check === 'ai') {
    // The report's reader may use another browser: name the one used, as
    // the report's not-checked line does.
    if (f('unsupported')) return { status: 'info', summary: AI_UNSUPPORTED.summary, print: "The browser used can't run it.", body: [AI_UNSUPPORTED.body] };
    // The report is a picture: "Checking…" would never finish there.
    if (f('running')) return { status: 'info', summary: `Checking… ${ctx.stage || ''}`.trim(), print: 'Still running.', body: ['The model is running on this device.'] };
    if (f('hit')) {
      p.summary = 'A trained model thinks this may be generated.';
      p.body.push('The model scored this image at or above its threshold. It has also flagged a heavily processed press photo, so this is a signal, not proof.');
    } else if (f('clean')) {
      p.summary = "The model found no signs. That isn't proof.";
      p.body.push('The model scored this image below its threshold. It misses many generated images, so this does not mean the photo is genuine.');
    } else if (f('error')) {
      p.summary = "Couldn't run. Try again.";
      p.print = 'Could not run.';
      p.body.push(ctx.aiError || 'The check could not run in this browser.');
    } else if (f('wait')) {
      p.summary = 'Waiting for the other checks…';
      // Queued, not skipped: the report's not-checked line says still running too.
      p.print = 'Still running.';
    } else {
      p.summary = 'Not checked. Needs a one‑time 100 MB download.';
      p.print = 'Not run.';
      p.body.push('The model is downloaded once and then runs on this device for every photo. Nothing is uploaded.');
    }
    if (ctx.aiNote && (f('hit') || f('clean'))) p.body.push(ctx.aiNote);
    return p;
  }
  return p;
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
function joinNames(a, max = Infinity) {
  if (a.length > max) return `${a.slice(0, max).join(', ')} and ${a.length - max} more`;
  if (a.length <= 1) return a.join('');
  return `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`;
}

/**
 * The one answer at the top. manual: something was marked by hand.
 * failed: part of the automatic pass (lines or grain) could not run.
 */
export function overall(items, { manual = false, failed = false } = {}) {
  // Count findings the way the cards show them: one per check, so thirty
  // marked line groups that disagree are one thing, not thirty.
  const count = (status) => new Set(items.filter((x) => x.status === status).map((x, i) => x.check ?? `#${i}`)).size;
  const nBad = count('bad');
  const nLead = count('lead');
  const things = (n) => `${n === 1 ? 'One thing' : `${n} things`}`;
  if (nBad) {
    // Say where the marks that disagree are: the overview shows none. With
    // more than one check, the list of names is left to the findings, as read
    // out it makes the answer long.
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
    return {
      status: 'lead',
      title: `${things(nLead)} worth a closer look`,
      // Say where the findings are, not "open one": on a phone the sheet may
      // sit at its peek height, where no finding card is in view yet.
      sub: 'These are leads, not proof. Each finding below says where.',
      // The saved report is a picture: nothing to tap there.
      print: 'These are leads, not proof. Each finding below says where.',
    };
  }
  if (manual && !items.some((x) => x.status === 'ok') && items.some((x) => /^(need|one|two|hz-need)$/.test(x.key || ''))) {
    // When the only gap is the horizon, say so: the groups themselves are fine.
    const hzNeed = items.find((x) => x.key === 'hz-need');
    const onlyHorizon = !!hzNeed && !items.some((x) => /^(need|one|two)$/.test(x.key || ''));
    // Groups On ground that point the same way need one in another direction, not just a third.
    const hzNext = hzNeed?.data?.close
      ? `Tick On ground for a group that runs in ${hzNeed.data.line ? 'a third' : 'another'} direction to test the horizon.`
      : 'Mark a third group On ground to test the horizon.';
    return { status: 'info', title: 'Not enough marks yet', sub: onlyHorizon ? hzNext : 'Each check needs at least three marks to mean anything.' };
  }
  // Nothing failed, but that means little when nothing was really tested:
  // no straight edges, too few smooth areas, no marks, no AI check.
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

/**
 * The summary when nothing was really tested. Says why (too little in the
 * photo, part of the automatic pass failed, or only the File card had
 * anything) and what can still be done, in two sentences.
 */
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
  else if (fileOnly) first = 'None of the checks of the picture itself found enough to test, and the File card only gives leads.';
  else {
    aiSaid = !!AI_STATE[key];
    const said = (t) => `The automatic checks found too little in this photo to test${aiSaid ? `, and ${t}` : ''}.`;
    first = said(AI_STATE[key]);
    // The report's reader may use another browser: name the one used, as
    // the AI card's print does.
    printFirst = said(key === 'unsupported' ? "the AI check can't run in the browser used" : AI_STATE[key]);
  }
  const hand = 'mark shadows and reflections under Mark it yourself.';
  const next = !runnable ? 'Shadows and reflections can still be checked by hand under Mark it yourself.'
    : key === 'error' ? `Try ${aiSaid ? 'it' : 'the AI check'} again below, or ${hand}`
      : `Run ${aiSaid ? 'it' : 'the AI check'} below, or ${hand}`;
  return {
    status: 'info',
    title: 'Too little to check',
    sub: `${first} ${next}`,
    // The report is read by someone who cannot mark the photo or run a check.
    print: `${printFirst || first} Nothing was marked by hand.`,
  };
}

// The hand check to try first when the automatic checks said little.
export const NEXT_STEPS = {
  lines: {
    mode: 'lines',
    action: 'Check lines yourself',
    text: 'Next step: under Lines, tick On ground for three detected groups that lie on level ground, such as paving or a floor, to test them strictly.',
  },
  shadows: {
    mode: 'shadow',
    action: 'Mark shadows',
    text: 'Next step: if the photo has clear shadows, mark three pairs, each a sharp shadow tip and the exact point that casts it.',
  },
};

/**
 * The next step under a summary that says little: "Too little to check", or
 * a clean answer with nothing marked by hand. Names the one hand check most
 * likely to work on this photo, from what the automatic pass found, or null.
 * Screen only: the report's reader cannot mark the photo.
 * level: detected line groups that are not upright. ground: detected groups
 * already ticked On ground. ran: the strict horizon test over those ticks
 * actually ran (state.autoStrict with a status other than 'need-more').
 * Until it ran, Lines stays the step, with how many more ticks it needs: one
 * or two ticks start no test. Reflections are never suggested: nothing the
 * automatic pass measures says whether a photo has a mirror or still water.
 */
export function nextStep(summary, { manual = false, level = 0, ground = 0, ran = false } = {}) {
  if (!summary || manual) return null;
  if (summary.title !== 'Too little to check' && summary.status !== 'ok') return null;
  // Three groups On ground in different directions test the horizon. Three
  // ticked that still fix none (they point almost the same way) need one more.
  const more = ground < 3 ? 3 - ground : 1;
  if (ran || level < ground + more) return NEXT_STEPS.shadows;
  if (!ground) return NEXT_STEPS.lines;
  const groups = more === 1 ? 'group that lies' : 'groups that lie';
  return {
    ...NEXT_STEPS.lines,
    text: `Next step: under Lines, tick On ground for ${COUNT_WORDS[more]} more detected ${groups} on level ground, such as paving or a floor, to test them strictly.`,
  };
}
const COUNT_WORDS = ['no', 'one', 'two', 'three'];

// What a summary that does not add up names as its likeliest causes, by
// check: the one scene the marks must all fit, and the ordinary reason they
// may not, before the rare one (something altered).
const SCENE = {
  shadows: { one: 'one light', cause: 'there is a second light' },
  lines: { one: 'one camera', cause: 'an edge isn’t really parallel to the others' },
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
  const cause = causes.length === 1 ? causes[0] : 'the scene breaks one of the checks’ assumptions';
  return `Your marks can't all be true with ${one}. Most often a point is misplaced or ${cause}. Less often, something was altered.`;
}

/**
 * Whether any check actually tested something. A passed check (status ok)
 * did; so did a grain measurement (ordinary, fairly clean or very clean
 * grain, which is only ever a note) and an AI check that ran and found
 * nothing. A check that found nothing to work on did not.
 */
export function tested(items) {
  return (items || []).some((x) => x.status === 'ok'
    || (x.check === 'grain' && /^level-(grainy|clean|fairly)$/.test(x.key || ''))
    || (x.check === 'ai' && x.key === 'clean'));
}

// The marks a hand check still lacks, in the unit its list counts.
const SHORT_UNIT = { shadows: 'mark', lines: 'line', reflections: 'pair' };
const plural = (n, unit) => `${n} more ${unit}${n === 1 ? '' : 's'}`;

/** One short check as a sentence of its own. */
function shortSentence(e) {
  const unit = SHORT_UNIT[e.check];
  if (e.check === 'lines' && e.group) {
    const who = `Group ${e.group}`;
    if (e.together) return `${who} needs ${unit}s farther apart before it can be tested.`;
    if (e.more > 0) return `${who} still needs ${plural(e.more, unit)} before it can be tested.`;
    return `${who} needs more ${unit}s before it can be tested.`;
  }
  // Plural subjects: "Shadows need", "Reflections need", "Your lines need".
  const who = e.check === 'lines' ? 'Your lines' : CHECKS[e.check].title;
  const what = e.check === 'lines' ? 'marks' : `${unit}s`;
  if (e.together) return `${who} need ${what} farther apart before they can be tested.`;
  if (e.more > 0 && e.check !== 'lines') return `${who} still need ${plural(e.more, unit)} before they can be tested.`;
  return `${who} need more ${what} before they can be tested.`;
}

/**
 * Marked checks still short of the marks they need, as one sentence, or ''.
 * Items carry data.more (how many more) or data.together (marks along one
 * line), and lines carry data.group, the group's letter. Two or more short
 * checks share one sentence, so the summary stays short on a phone.
 */
export function shortText(items) {
  const seen = new Map();
  for (const x of items || []) {
    if (!SHORT_UNIT[x.check] || !/^(need|one|two)$/.test(x.key || '')) continue;
    const group = x.check === 'lines' ? x.data?.group || '' : '';
    const id = `${x.check}:${group}`;
    if (!seen.has(id)) seen.set(id, { check: x.check, group, more: x.data?.more, together: !!x.data?.together });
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
  const need = !apart ? 'still need more marks'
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

/**
 * What a clean summary did not check, as one sentence, or '': the hand
 * checks nobody marked (shadows and reflections; lines have the automatic
 * perspective check) and the AI check when it has not run. Like notChecked
 * in src/report.js, but worded for the summary.
 */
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
// Metadata and file names are written by whoever made the file. Before any of
// it is shown, control characters become spaces and bidi controls go, so a
// right-to-left override (U+202E) cannot turn the app's own sentence around.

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

// Characters that draw nothing and do nothing for the text around them: the
// word joiner and invisible operators, the byte-order mark, the Mongolian
// vowel separator. The zero-width space stays (Thai and Khmer break lines
// at it), and so do the joiner and non-joiner (emoji and several scripts).
const INVISIBLE_RE = /[\u2060-\u2064\ufeff\u180e]/g;
// Combining marks beyond the fourth on one letter ("Zalgo" text): no script
// stacks more, and a few hundred would draw a smear over the rows around it.
const MARKS_RE = /(\p{M}{4})\p{M}+/gu;

/** Text from a file, safe to show: no control, bidi or invisible
 * characters (see INVISIBLE_RE), no broken surrogates, at most four marks on a letter. Keeps
 * tabs and line breaks. */
export function cleanText(s) {
  if (s == null) return '';
  return fixSurrogates(String(s)).replace(CONTROL_RE, ' ').replace(BIDI_RE, '').replace(INVISIBLE_RE, '').replace(MARKS_RE, '$1');
}

/** True when text shows nothing: only spaces, zero-width spaces and
 * joiners, so a row of it would look empty. */
export const blankText = (s) => !/[^\s\u200b-\u200d\u2060-\u2064\ufeff\u180e]/.test(String(s ?? ''));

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

/** Single letters the app uses for its own items: grain areas G1, perspective
 * areas P1, reflections R1, shadows S1 and automatic line groups V1. A user
 * group never takes one of these, so its line IDs (A1, B2) can never read
 * like an app item. */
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

// Placing marks without a pointer: arrow keys move a cursor over the photo
// and Enter or Space puts a point there, as a click at that spot would. The
// cursor lives in photo pixels, so zooming and panning keep it on the same
// detail; it moves in screen pixels, so a step looks the same at any zoom.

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
 * What a screen reader hears after a point is placed from the keyboard.
 * `first` is the first point of a mark; otherwise `id` names the mark just
 * added and `more` says whether the check still wants another one.
 */
/**
 * The tag on the arrow to the green shadow area when it lies off screen.
 * In front of the camera that area is the light; behind it, the area is
 * where the shadows point, and the light is the other way.
 */
export function shadowArrowText(behind = false) {
  return behind ? 'shadows point this way; light behind camera' : 'light is this way';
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

export function keyPointText({ mode, shadowKind = 'cast', first, id = '', more = false, snapped = false }) {
  const snap = snapped ? ' Snapped to an edge.' : '';
  if (first) {
    if (mode === 'lines') return `First end placed.${snap} Now the other end.`;
    if (mode === 'reflect') return `Object point placed.${snap} Now the same point in the reflection.`;
    if (shadowKind === 'attached') return `Shade point placed.${snap} Now a point a short way into the lit part.`;
    return `Shadow point placed.${snap} Now the point that casts it.`;
  }
  const next = !more ? ''
    : mode === 'lines' ? ' Next, another edge parallel to it.'
      : mode === 'reflect' ? ' Next, another object and its reflection.'
        : shadowKind === 'attached' ? ' Next, a shade point on another object.' : ' Next, a point on another shadow.';
  return `${id} added.${snap}${next}`;
}

// ---------- compare with another copy ----------

// The words for src/compare.js's result. Like the findings, these are leads:
// copies that match don't make either one genuine, and the one that looks
// earlier is a hint from its size and metadata, never a verdict.

/** The home row's subtitle before anything is compared. */
export const COMPARE_ROW = 'An earlier or original copy, for example from a reverse image search.';

/** Under every result. */
export const COMPARE_CAVEAT = 'Edits smaller than about 3% of the width, and edits made to both copies, don’t show here. Copies that match are not proof that either one is unedited.';

/** What the check can't do, for the view's Limits. */
export const COMPARE_LIMITS = [
  'Areas smaller than about 3% of the width are missed.',
  'An edit made to both copies is invisible here.',
  'A crop to less than half the picture, a turn, a change of perspective, or a photo of a screen can’t be lined up.',
  'Platforms strip metadata, so missing fields mean little.',
  'HEIC photos open only in Safari.',
  'On an iPhone, the photo picker may hand over a converted copy, not the file as it was saved.',
];

const pctText = (f) => `${Math.max(5, Math.min(95, Math.round(f * 20) * 5))}%`;
const sizeText = (s) => `${s.w} × ${s.h}`;

/** The sides of the picture a crop rect (shares of width and height) leaves out. */
function cutSides(r) {
  const sides = [];
  if (r.x > 0.03) sides.push('left');
  if (r.x + r.w < 0.97) sides.push('right');
  if (r.y > 0.03) sides.push('top');
  if (r.y + r.h < 0.97) sides.push('bottom');
  if (sides.length === 4) return 'without any of its edges';
  if (!sides.length) return 'with almost the same edges';
  return `without the ${joinNames(sides)} ${sides.length === 1 ? 'side' : 'sides'}`;
}

/** Which copy shows more, and how much of it the other shows. */
function cropText(frame) {
  if (frame.w > 1.001 || frame.h > 1.001) {
    // The other copy shows more: this photo is the crop.
    const inner = { x: -frame.x / frame.w, y: -frame.y / frame.h, w: 1 / frame.w, h: 1 / frame.h };
    return `The other copy shows the same scene, cut differently: this photo shows about ${pctText(inner.w * inner.h)} of it, ${cutSides(inner)}.`;
  }
  return `The other copy shows the same scene, cut differently: it shows about ${pctText(frame.w * frame.h)} of this photo, ${cutSides(frame)}.`;
}
const CROP_WHY = 'A crop can remove context that changes what a photo seems to show.';

/** C1, C1 and C2, C1, C2 and C3, C1 to C5. */
function areaIds(n) {
  const ids = Array.from({ length: n }, (_, i) => `C${i + 1}`);
  return n > 3 ? `C1 to C${n}` : joinNames(ids);
}

const EARLIER_WHY = {
  larger: 'is larger',
  more: 'shows more of the scene',
  camera: 'keeps more camera data',
  quality: 'was saved at higher quality',
  tables: 'keeps a camera’s own compression tables',
  noEditor: 'names no editing software',
};

/** Which copy looks earlier, from earlierCopy() in src/compare.js. */
export function earlierText(e) {
  if (!e?.which) return 'Neither copy stands out as the earlier one.';
  const who = e.which === 'other' ? 'The other copy' : 'This photo';
  const why = joinNames(e.reasons.map((k) => EARLIER_WHY[k]).filter(Boolean));
  return `${who} looks like the earlier one: it ${why}. That is a hint, not proof: metadata can be copied, and a copy can be enlarged.`;
}

const ROW_NAMES = ['Top', 'Middle', 'Bottom'];
const COL_NAMES = ['left', 'centre', 'right'];

/** A differing area's row: where it is, and how much of the picture it covers. */
export function compareAreaText(a) {
  const col = Math.min(2, Math.max(0, Math.floor(((a.x0 + a.x1) / 2) * 3)));
  const row = Math.min(2, Math.max(0, Math.floor(((a.y0 + a.y1) / 2) * 3)));
  const name = row === 1 && col === 1 ? 'Centre' : col === 1 ? ROW_NAMES[row] : `${ROW_NAMES[row]} ${COL_NAMES[col]}`;
  const share = a.share * 100;
  return { name, sub: share < 1 ? 'Under 1% of the picture' : `About ${Math.round(share)}% of the picture` };
}

/**
 * The comparison in words: {status, title, sub, notes, earlier, caveat}.
 * status as the findings use it: 'ok', 'lead' or 'info'.
 */
export function compareCard(r) {
  const aligned = ['same', 'scaled', 'mirror', 'crop'].includes(r.kind);
  const out = { status: 'info', title: '', sub: '', notes: [], earlier: earlierText(r.earlier), caveat: COMPARE_CAVEAT };
  if (r.kind === 'small') {
    const who = r.small === 'both' ? 'Both copies have' : r.small === 'other' ? 'The other copy has' : 'This photo has';
    out.title = 'Too small to compare.';
    out.sub = `${who} too few pixels to line the copies up or see what differs. A larger copy may work.`;
    return out;
  }
  if (r.flat) {
    const who = r.flat === 'both' ? 'Both copies are' : r.flat === 'other' ? 'The other copy is' : 'This photo is';
    out.title = 'Too plain to compare.';
    out.sub = `${who} almost one flat colour, with nothing to line the copies up by. This check can’t say whether they show the same picture.`;
    return out;
  }
  if (r.kind === 'none') {
    out.title = 'Probably not the same photo.';
    out.sub = 'These two pictures don’t line up. They may show the same place from another angle, or a different photo altogether. This check only compares copies of one photo.';
    return out;
  }
  if (!aligned) {
    out.title = 'These copies couldn’t be lined up.';
    out.sub = 'They may be the same photo turned, seen at another angle, cut to less than half, or photographed off a screen. This check only compares copies it can line up.';
    return out;
  }
  // What sets the copies apart besides edits.
  const shape = r.kind === 'crop' ? `${cropText(r.frame)} ${CROP_WHY}`
    : r.kind === 'mirror' ? 'The other copy is the same picture, mirrored.'
      : r.kind === 'scaled' ? `The same picture at a different size (${sizeText(r.sizeA)} versus ${sizeText(r.sizeB)}).` : '';
  const n = r.areas.length;
  if (n) {
    out.status = 'lead';
    out.title = n === 1 ? '1 area differs.' : `${n} areas differ.`;
    out.sub = `The copies show the same picture, but ${n === 1 ? 'one area differs' : `${n} areas differ`} by more than re-saving explains, outlined as ${areaIds(n)}. Something may have been added, removed or retouched in one of them.`;
    if (shape) out.notes.push(shape);
    return out;
  }
  if (r.global) {
    out.title = 'Too much differs to point at areas.';
    out.sub = 'The copies show the same picture, but most of it differs, as after a filter, a colour change or heavy compression.';
    if (shape) out.notes.push(shape);
    return out;
  }
  const rest = 'Apart from size and compression, nothing differs that this check can see.';
  if (r.kind === 'same') {
    out.status = 'ok';
    out.title = 'No edits found between the copies.';
    out.sub = `Both copies show the same picture. ${rest}`;
  } else if (r.kind === 'crop') {
    out.title = 'A different crop.';
    out.sub = `${cropText(r.frame)} ${CROP_WHY}`;
    out.notes.push('Where the copies overlap, nothing differs that this check can see.');
  } else {
    out.title = shape;
    out.sub = rest;
  }
  return out;
}

/** Under what the files say differently: how many other fields match, or why none are compared. */
export function compareMetaMore(meta) {
  const n = meta.same;
  if (meta.unread) return `${meta.unread === 'this' ? 'This photo’s' : 'The other copy’s'} file couldn’t be read, so only the pixel sizes are compared.`;
  if (!meta.rows.length) return n === 1 ? '1 field matches.' : n ? `All ${n} fields match.` : 'Neither file states anything to compare.';
  return n === 1 ? '1 other field matches.' : n ? `${n} other fields match.` : '';
}

/**
 * The photo's label on the compare page, after its name: what the
 * comparison draws on it. `cmp` is app.js's state.cmp.
 */
export function compareCanvasText(cmp) {
  const r = cmp?.result;
  if (cmp?.busy) return ', while it is compared with the other copy.';
  if (!r || !['same', 'scaled', 'mirror', 'crop'].includes(r.kind)) return '. Nothing from the comparison is drawn on it.';
  if (cmp.show === 'other') return ', showing the other copy in its place, lined up on it.';
  const n = r.areas.length;
  const crop = r.kind === 'crop' ? ' The dashed frame is where the other copy’s picture reaches.' : '';
  if (!n) return `. No area that differs from the other copy is outlined.${crop}`;
  return `, outlining ${areaIds(n)}, ${n === 1 ? 'the area that differs' : 'the areas that differ'} from the other copy. ${n === 1 ? 'It is' : 'They are'} listed under Areas that differ.${crop}`;
}
