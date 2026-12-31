// The plain card for each check: what a normal person reads on it first.
// Split out of src/plain.js because cards only exist once a photo is open,
// so src/app.js loads this with the photo modules rather than at startup.
// Leads are never verdicts.
import { statusOf, fileKey, AI_UNSUPPORTED, AI_SMALL, AI_ERRORS } from './plain.js';

// Marks too short to test (widen in src/snap.js).
const SHORT = 'The marks are too short to test.';
const shortBody = (longer) => `The marks agree, but a point a pixel or two off on the screen turns a short mark so far that a mismatch could pass too. ${longer}, or zoom in and place the points again.`;

const has = (items, key) => items.find((x) => x.key === key);

/**
 * The plain card for one check.
 * @returns {{status:string, summary:string, body:string[]}}
 */
export function plainCard(check, items, ctx = {}) {
  const status = statusOf(items);
  const p = { status, summary: '', body: [] };
  const f = (key) => has(items, key);
  // Marks a pass says nothing about, named (shortNote in src/app.js).
  const short = items.map((x) => (x.status === 'ok' && x.data?.short) || '').join('').trim();

  if (check === 'perspective') {
    // The report is a picture: "Checking…" would never finish there.
    if (ctx.running) return { status: 'info', summary: 'Checking…', print: 'Still running.', body: [] };
    if (ctx.failed) return { status: 'info', summary: "Couldn't run on this photo.", body: ['The automatic analysis could not run on this photo.'] };
    const region = f('region');
    const flag = f('flag');
    // Each outlined area is its own item, as the grain areas are.
    const areas = items.filter((x) => x.key === 'region').length;
    // An unknown angle is left out rather than shown as 0° or NaN°.
    const err = Math.abs(flag?.data?.err);
    const off = Number.isFinite(err) && err >= 0.5 ? `about ${Math.round(err)}° away from` : 'away from';
    if (f('strict-bad')) {
      p.summary = "The groups marked On ground can't share one horizon.";
      p.body.push('Lines on the ground must all meet on one horizon, and these can’t. One of the groups may not really be level, or may come from another photo.');
    } else if (region) {
      if (areas > 1) {
        p.summary = `${areas} objects' edges don't line up with the rest of the scene.`;
        p.body.push(`In ${areas} places, the edges of an object meet at a different horizon from everything else in the photo. Often the cause is honest: their edges aren’t really straight or level, the lens bends them, an edge was picked up wrongly, or the surface curves or slopes. It also happens when something is pasted in from another photo or drawn for another camera angle.`);
        p.body.push('A box lying on a slope does this honestly. The areas are outlined on the photo.');
      } else {
        p.summary = "One object's edges don't line up with the rest of the scene.";
        p.body.push('The edges of one object meet at a different horizon from everything else in the photo. Often the cause is honest: its edges aren’t really straight or level, the lens bends them, an edge was picked up wrongly, or the surface curves or slopes. It also happens when something is pasted in from another photo or drawn for another camera angle.');
        p.body.push('A box lying on a slope does this honestly. The area is outlined on the photo.');
      }
      // The group off the horizon is a lead of its own, so it is still said.
      if (flag) p.body.push(`Separately, one group of lines points ${off} the horizon the others share. Roofs, ramps and awnings do this honestly.`);
    } else if (flag) {
      p.summary = "One group of lines doesn't point at the scene's horizon.";
      p.body.push(`Lines that are level in the real world should all point at one horizon. One group points ${off} it.`);
      p.body.push('Roofs, ramps, awnings and leaning things do this honestly. A box or building standing on level ground should not.');
      if (f('strict-ok')) p.body.push('The groups marked On ground do share one horizon. This group is not among them.');
    } else if (f('strict-ok')) {
      p.summary = 'The groups marked On ground share one horizon.';
      p.body.push('Every group marked On ground points at the same horizon, as it should in one photo.');
    } else if (f('ok')?.data?.excused > 0) {
      // A large group left out of the test: the pass doesn't claim more.
      const x = f('ok').data;
      const why = { 'same heading': 'it runs the same way as another group, so one of the two may simply lie on a slope', 'others miss too': 'other large groups miss that horizon too', 'weak horizon': 'the groups that set the horizon are too small to set it firmly' }[x.why];
      p.summary = 'No line group was counted as off the horizon.';
      p.body.push(`${why ? `A large group of lines points away from the horizon but was not counted, because ${why}.` : 'A large group of lines could not be checked, because the other groups don’t fix a horizon well enough.'} Details ${x.excused > 1 ? 'names it and the others left out' : 'names it'}.`);
      p.body.push('Small groups of a few edges are not judged, because they can meet by chance.');
    } else if (f('ok')) {
      p.summary = 'Straight edges agree on one horizon.';
      p.body.push('The straight edges in the photo meet where one camera would put them. Small groups of a few edges are not judged, because they can meet by chance.');
    } else if (f('nohz')) {
      p.summary = 'Not enough level lines to judge.';
      // The reason the measurement gave (autoItems in src/app.js).
      const why = f('nohz').data?.why;
      p.body.push(why === 'no-vertical'
        ? 'The photo has straight edges, but nothing upright (buildings, posts, frames) to show which of them are level, so a horizon can’t be tested.'
        : why === 'not-square'
          ? 'The photo has straight edges, but no horizon they suggest sits square to the upright edges, so some of them are probably not level (roofs, slopes, wires) and a horizon can’t be tested.'
          : 'The photo has straight edges, but not enough level ones in different directions to test a horizon.');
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
    // Only a real percentage is said: never "Infinity% size".
    const shrunk = Number.isFinite(lvl?.data?.shrunk) && lvl.data.shrunk > 0 ? lvl.data.shrunk : null;
    const SHRUNK = `This photo is large, so it was measured at ${shrunk}% size, and shrinking smooths some grain away.`;
    // Each odd area is its own item, and each is outlined on the photo.
    const patches = items.filter((x) => x.key === 'patch').length;
    if (patches) {
      const many = patches > 1;
      p.summary = `${many ? `${patches} smooth areas have` : 'One smooth area has'} much less grain than similar areas.`;
      p.body.push(`Most smooth areas show fine pixel-to-pixel variation, the grain a camera leaves, but ${many ? `${patches} have` : 'one has'} far less than other smooth areas of the same brightness. JPEG compression can do that, since it flattens plain areas such as clear sky first, and so can portrait-mode background blur, denoising or smoothing by a phone or editor, or skin smoothing. ${many ? 'They' : 'It'} may also have been retouched, pasted or generated. The ${many ? 'areas are' : 'area is'} outlined on the photo.`, SQUARES);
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
    } else if (lvl?.key === 'level-grainy' && lvl.data?.areas) {
      const n = lvl.data.areas;
      p.summary = `Grain like a camera's, but ${n > 1 ? `${n} areas have` : 'one area has'} far less.`;
      p.body.push(`Smooth areas show the fine grain a camera sensor would leave, apart from ${n > 1 ? `${n} solid areas` : 'one solid area'} with far less. A smooth subject such as sky or a wall can cause this, and so can blur, denoising or compression, or retouching, pasting or generating. That makes it worth a look, not proof.`, SQUARES);
    } else if (lvl?.key === 'level-grainy') {
      p.summary = "Grain like a camera's. Generators and editors can add it too.";
      p.body.push('Smooth areas show the fine grain a camera sensor would leave, and no large area stands out.');
      // drawGrain still marks the blocks below 1, so say what they are.
      if (lvl.data?.squares) p.body.push("Blue squares on the photo mark smooth areas with less grain than the rest. A few are normal in any photo, and no large solid area of them has far less.");
    } else if (lvl?.data?.why === 'palette') {
      p.summary = 'No grain to measure: the file holds at most 256 colours.';
      p.body.push("Grain is measured in smooth areas such as sky, walls and plain surfaces. This file holds at most 256 colours, as GIF files and palette PNGs do. Saving a photo that way replaces its grain with colour steps or dithering, which can read as more grain or less than the photo had, so it isn't measured. A copy in JPEG, PNG or WebP with full colour, if you can find one, can be measured.");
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
      p.summary = 'No grain to measure: the smooth areas are flat or smoothly shaded.';
      p.body.push('Grain is measured in smooth areas such as sky, walls and plain surfaces. Here they are flat or smoothly shaded, with no pixel-to-pixel grain. Camera photos are almost never like that; drawings, screenshots and graphics are.');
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
    const n = Number.isFinite(ctx.count) ? ctx.count : 0;
    if (f('bad')) {
      p.summary = "The shadows can't all come from one light.";
      p.body.push('No single light can cast every marked shadow. One of the objects may have been lit differently, which happens when something is pasted in. The shadows that disagree are drawn in red.');
    } else if (f('ok')) {
      p.summary = `The ${short ? 'shadows long enough to test' : 'marked shadows'} fit one light.`;
      // A pass needs three or more; without a real count, no number.
      const all = `${short ? 'The marked shadows long enough to test' : `All ${n >= 3 ? n : 'the'} marked shadows`} can come from one light.`;
      // With the light behind the camera the shadows point away from it, so
      // the green area is where they meet, opposite the light (Kee, O'Brien
      // and Farid): it must not be called the light.
      if (f('ok').data?.behind) {
        p.body.push(`${all} It is behind the photographer, so the shadows point away from it. The green area marks the point they all point towards, which lies opposite the light; when it is off screen, an arrow points to it, and the light is the other way.`);
      } else {
        const where = f('ok').data?.either ? 'It can be in front of the camera or behind it, as with near-parallel shadows from a distant sun. The green area shows where it can be if in front' : 'The green area shows where the light can be';
        p.body.push(`${all} ${where}; when it is off screen, an arrow points to it.`);
      }
      if (short) p.body.push(short);
    } else if (f('two')?.data?.weak) {
      p.summary = SHORT;
      p.body.push(shortBody('Mark longer shadows'));
    } else if (f('two')?.data?.same) {
      p.summary = f('two').data.more === 2 ? 'Mark two more pairs on different lines.' : 'Mark a pair away from the others.';
      p.body.push('Pairs along one line count as one, since they always agree, so this check needs three pairs on different lines.');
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
    const weak = needs.some((x) => x.data?.weak);
    if (hz) {
      const alsoBad = f('bad');
      p.summary = alsoBad
        ? "The groups marked On ground can't share one horizon, and some lines don't meet at one point."
        : "The groups marked On ground can't share one horizon.";
      p.body.push('Groups marked On ground point at different horizons. One of them may not really be level, or may come from another photo.');
      // The analysis names the odd group only when leaving it out settles it
      // (it then frames that group); otherwise no single group is to blame.
      p.body.push(hz.box
        ? 'The likeliest odd one out is named under Details, and a red ! marks its row in Your groups.'
        : 'The marks don’t show which group is off. Another group marked On ground can tell.');
      if (alsoBad) p.body.push('Separately, the edges in at least one group don’t meet at one point. Those lines are drawn in red.');
    } else if (f('bad') && items.filter((x) => x.key === 'bad').every((x) => x.data?.between)) {
      // The lines do meet, but inside their own drawn length.
      p.summary = 'Some marked lines cross inside their own drawn length.';
      p.body.push('Edges that are parallel in the real world meet beyond the ends of every line, or not at all. These cross partway along a line, so they can’t be parallel edges. Check that each line follows one straight edge.');
    } else if (f('bad')) {
      p.summary = "Some marked lines don't meet at one point.";
      p.body.push('Edges in one group should meet at one point, and some don’t. They may not be parallel in the real world, or one part of the photo may come from somewhere else.');
    } else if (f('ok') || f('hz-ok')) {
      const agree = `lines ${short && 'long enough to test '}agree.`;
      p.summary = `Your ${agree}`;
      // The report's reader did not draw them.
      p.print = `The marked ${agree}`;
      if (!f('need')) {
        p.body.push(`${short ? 'In each group the lines long enough to test meet' : 'Each group meets'} at one point, and the groups marked On ground share one horizon where enough of them are marked.`);
      } else if (f('ok')) {
        p.body.push(weak || (short && !together) ? 'The groups that can be tested meet at one point. In at least one group the lines are too few or too short to test. Draw longer lines there, or zoom in and place the points again.'
          : together
          ? 'The groups that can be tested meet at one point. A group with too few lines, or with lines too close together, still needs more.'
          : 'The groups with three or more lines meet at one point. A group with fewer still needs more lines to be tested.');
      } else {
        // Only the horizon passed: no group has enough lines of its own yet.
        p.body.push('The groups marked On ground share one horizon. To be tested on its own, each group still needs at least three lines that are long enough.');
      }
      if (short) p.body.push(short);
    } else if (weak && needs.every((x) => x.data?.weak)) {
      p.summary = SHORT;
      p.body.push(shortBody('Draw longer lines'));
    } else if (together && needs.every((x) => x.data?.together)) {
      p.summary = 'Spread the lines in a group farther apart.';
      p.body.push('Lines along one edge, or only a few pixels apart, fit any point along that edge, so they can’t show where they meet. Mark parallel edges spread across the scene.');
    } else if (needs.length && needs.every((x) => x.data?.same)) {
      // "Mark at least three" would puzzle someone who already drew three.
      p.summary = 'Draw lines along different edges.';
      p.body.push('Pieces of one edge count as one line, and two lines always meet somewhere, so each group needs three lines along different edges.');
    } else {
      p.summary = 'Mark at least three lines per group.';
      p.body.push('Two lines always meet somewhere, so each group needs at least three.');
    }
    return p;
  }

  // A pair that misses the meeting point is a second failure of its own.
  const missesBody = (misses) => {
    if (misses > 0) p.body.push(`Separately, ${misses === 1 ? 'one pair misses' : `${misses} pairs miss`} the point the others meet at. A misplaced point does this, and so does a reflection in a tilted or curved surface.`);
  };
  // Why a pair may not straddle the meeting point (see beyond in perspective.js).
  const BETWEEN_BODY = 'In a flat mirror or still water, the lines from objects to their reflections meet at a point beyond every reflection, or behind every object. Here that point lies between an object and its reflection, which one flat surface can’t do. A point may be misplaced, or the reflection may come from another surface.';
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
      missesBody(f('bad').data.misses);
      if (f('bad').data.between > 0) p.body.push(BETWEEN_BODY);
    } else if (f('bad')?.data?.between) {
      // The lines meet, but the point lies between a pair's two points.
      p.summary = f('bad').data.between === 1 ? 'One pair crosses the point where the lines meet.' : 'Some pairs cross the point where the lines meet.';
      p.body.push(BETWEEN_BODY);
      missesBody(f('bad').data.misses);
    } else if (f('bad')) {
      // Only name a single odd one out when the analysis found exactly one.
      p.summary = f('bad').data?.outliers === 1
        ? "One reflection doesn't match the others."
        : "The reflections don't meet at one point.";
      p.body.push('In a flat mirror or still water, every line from an object to its reflection meets at one point. These don’t. The surface may be curved or rippled, or a reflection may have been moved.');
    } else if (f('ok')) {
      p.summary = `The ${short ? 'reflections long enough to test' : 'marked reflections'} fit one flat surface.`;
      const every = `Every marked object-to-reflection line ${short && 'long enough to test '}`;
      p.body.push(f('ok').data?.parallel
        ? `${every}runs parallel to the others. One flat surface gives exactly this when the camera looks along it, as across still water.`
        : `${every}meets at one point, as one flat surface requires.`);
      if (short) p.body.push(short);
    } else if (f('need')?.data?.weak) {
      p.summary = SHORT;
      p.body.push(shortBody('Mark points farther from their reflections'));
    } else if (f('need')?.data?.together) {
      p.summary = 'Spread the pairs farther apart.';
      p.body.push('Lines from objects to their reflections that run along one line, or only a few pixels apart, fit any point along it, so they can’t show where they meet. Mark pairs spread across the surface.');
    } else if (f('need')?.data?.same) {
      p.summary = f('need').data.more === 2 ? 'Mark two more pairs on different lines.' : 'Mark a pair away from the others.';
      p.body.push('Pairs along one line count as one, and two lines always meet somewhere, so this check needs three pairs on different lines.');
    } else {
      p.summary = 'Mark at least three pairs.';
      p.body.push('Two lines always meet somewhere, so this check needs at least three pairs.');
    }
    return p;
  }

  if (check === 'file') {
    if (ctx.reading) return { status: 'info', summary: 'Reading the file…', print: 'Still being read.', body: [] };
    if (ctx.unreadable) return { status: 'info', summary: 'Couldn\u2019t read this file\u2019s details.', print: 'Could not be read.', body: ['The photo opened, but its file details could not be read, so this check has nothing to say about it.'] };
    const keys = items.map((x) => fileKey(x.text));
    const aigc = items.find((x) => fileKey(x.text) === 'generator' && /China's label for AI-generated content/.test(x.text));
    // Checked content credentials bring their own words (src/c2pa.js): a
    // lead heads the card, a note only when nothing else stands out; after
    // another lead it is still said in one line.
    const cred = items.find((x) => x.card);
    if (cred && (cred.status === 'lead' || !items.some((x) => x.status === 'lead'))) {
      p.summary = cred.card.summary;
      p.body.push(...cred.card.body);
      if (keys.includes('generator') && !/made by AI|AI made part/.test(cred.text)) p.body.push('The metadata also names an image generator; Details says where.');
    } else if (aigc && /may point/.test(aigc.text)) {
      // Label 2 or 3: the platform that wrote it was not sure.
      p.summary = 'The file carries a label saying it may be AI-generated.';
      p.body.push("The metadata holds China's label for AI-generated content, set to possibly or suspected AI-generated rather than a plain AI-generated. It is easy to add, copy or remove, so it is only a hint, not proof.");
    } else if (aigc) {
      p.summary = 'The file is labelled as AI-generated.';
      p.body.push("The metadata holds China's label for AI-generated content, which platforms there must add to generated images. It is easy to add, copy or remove, so it is a strong hint, not proof.");
    } else if (keys.includes('generator')) {
      p.summary = 'The file says an image generator made it.';
      p.body.push('The metadata names an image generator. Generators and the apps around them write this. It is easy to add, copy or remove, so it is a strong hint, not proof.');
    } else if (keys.includes('thumb')) {
      p.summary = "The built-in preview doesn't match the photo.";
      p.body.push('Many cameras store a small preview inside the file. Here it shows a different picture or shape, so the photo may have been edited or cropped after it was taken. Both are shown under Details.');
    } else if (keys.includes('editor')) {
      p.summary = 'The file names an editing app.';
      p.body.push('The metadata says the photo passed through editing software. That is normal for many photos and says nothing about what was changed.');
    } else if (keys.includes('truncated')) {
      p.summary = 'The file is cut off. Part of the picture is missing.';
      p.body.push('The file ends early, as when a download or copy stops halfway. The browser fills the missing part with grey or leaves it blank. The checks only see what is there; the original file may be complete.');
    } else if (keys.includes('svg')) {
      p.summary = 'A drawing, not a photo.';
      p.body.push('SVG files hold shapes and text, not camera pixels. The checks look at the picture as the browser draws it, but grain and camera data say nothing here.');
    } else if (keys.includes('unread')) {
      p.summary = "This file's metadata isn't read here.";
      p.body.push('The File check reads camera data from JPEG, PNG, WebP, HEIC, HEIF, AVIF, TIFF and GIF files. This file may hold camera data too, but the tool cannot read it, so the check has nothing to say either way.');
    } else if (keys.includes('damaged')) {
      p.summary = "Part of the file's metadata couldn't be read.";
      p.body.push('A length or position in the metadata is wrong, so camera data, dates or software may be missing for that reason rather than taken out. The picture itself may be fine.');
    } else if (keys.includes('nometa')) {
      p.summary = 'No camera data. Common, and harmless on its own.';
      // A GIF or a bare JPEG XL codestream has no place for camera data, so its absence says nothing.
      const none = (re) => items.some((x) => re.test(x.text || ''));
      p.body.push(none(/^File: GIF with no camera metadata/)
        ? 'GIF files have no place for camera data, so none is expected.'
        : none(/^File: a bare JPEG XL codestream/)
          ? 'A bare JPEG XL codestream has no place for camera data, so none is expected.'
          : 'Most platforms and messaging apps strip camera data on upload, and so do many editors.');
    } else if (keys.includes('dates')) {
      p.summary = "The file's dates are out of order.";
      p.body.push(`The file says it was last saved before the photo was taken, so one of the two dates is wrong. A camera clock set wrong${items.some((x) => /zone, so[^)]*$/.test(x.text)) ? ', a date changed by hand or one date written in another time zone' : ' or a date changed by hand'} does this too, so it is not proof of an edit. Both dates are under Details.`);
    } else if (keys.includes('resaved') || keys.includes('resized')) {
      p.summary = 'Saved again after it was taken. That is routine.';
      p.body.push('The file was resized or saved again by other software. Phones, editors and platforms do this all the time.');
    } else {
      p.summary = 'Nothing unusual in the file. Metadata is easy to fake.';
      // Not "the camera data fits": a PNG with only a text chunk, or content
      // credentials alone, lands here with no camera data at all.
      p.body.push('Nothing in the metadata stands out, but metadata is easy to fake or copy, so this proves nothing.');
    }
    if (cred && p.summary !== cred.card.summary) p.body.push(cred.card.also);
    // A lead comes first; a cut-off file or a drawing is still said.
    if (keys.includes('truncated') && !/cut off/.test(p.summary)) p.body.push('The file is also cut off, so part of the picture is missing and the checks only see what is there.');
    if (keys.includes('dates') && !/out of order/.test(p.summary)) p.body.push('The file’s dates are also out of order: it says it was last saved before the photo was taken.');
    if (keys.includes('damaged') && !/metadata couldn/.test(p.summary)) p.body.push('The file is also damaged: part of its metadata could not be read.');
    if (keys.includes('svg') && !/drawing/.test(p.summary)) p.body.push('It is also an SVG drawing, not a photo, so grain and camera data say nothing here.');
    return p;
  }

  if (check === 'ai') {
    // No signs, or not run: the watermark part of the card (Check the
    // watermark, in index.html) is the next place to look. Screen only.
    const mark = "Images from Google or OpenAI also carry a watermark this check can't see. Check the watermark, below, links to the sites that can read it.";
    // The report's reader may use another browser: name the one used, as
    // the report's not-checked line does.
    if (f('unsupported')) return { status: 'info', summary: AI_UNSUPPORTED.summary, print: "The browser used can't run it.", body: [AI_UNSUPPORTED.body, mark] };
    // The report is a picture: "Checking…" would never finish there.
    if (f('running')) return { status: 'info', summary: `Checking… ${ctx.stage || ''}`.trim(), print: 'Still running.', body: ['The model is running on this device.'] };
    // The test numbers and AI_LIMITS are said once, in the result under
    // this text (renderAiCard in src/app.js), and the technical line.
    if (f('hit')) {
      p.summary = 'A trained model thinks this may be generated.';
      p.body.push('The model scored this image at or above its threshold. Genuine photos score that high too, now and then: studio portraits and headshots are its most common false alarm, so weigh the result against what the photo shows.');
    } else if (f('clean')) {
      p.summary = "The model found no signs. That isn't proof.";
      p.body.push('The model scored this image below its threshold, but it misses some AI images, so this does not mean the photo is genuine.');
      p.body.push(mark);
    } else if (f('error')) {
      // A photo that couldn't be prepared fails the same way every time.
      p.summary = ctx.aiError === AI_ERRORS.image ? "Couldn't run on this photo." : "Couldn't run. Try again.";
      p.print = 'Could not run.';
      p.body.push(ctx.aiError || 'The check could not run in this browser.');
    } else if (f('wait')) {
      p.summary = 'Waiting for the other checks…';
      // Queued, not skipped: the report's not-checked line says still running too.
      p.print = 'Still running.';
    } else {
      p.summary = ctx.aiMore === 0 ? 'Not checked. Nothing more to download.' : Number.isFinite(ctx.aiMore) && ctx.aiMore > 0 ? `Not checked. Needs about ${ctx.aiMore} MB more to download.` : 'Not checked. Needs a one‑time 200 MB download.';
      p.print = 'Not run.';
      p.body.push('The models are downloaded once and then run on this device for every photo, in a few seconds each. Nothing is uploaded.');
      p.body.push(mark);
    }
    if (ctx.aiNote && (f('hit') || f('clean'))) {
      p.body.push(ctx.aiNote);
      // The report's reader should know too; the other notes are about this device.
      if (ctx.aiNote.includes(AI_SMALL)) p.print = `${p.summary} ${AI_SMALL}`;
    }
    return p;
  }
  return p;
}
