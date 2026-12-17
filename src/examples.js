// Worked examples on freely licensed images (CC0 or public domain, one
// generated image under CC BY 4.0): real photographs, two generated images
// (automatic checks only, no manual marks), two doctored copies, and a
// cautionary case.
// Each case has an image and a saved analysis in examples/, in the normal
// photo-physics/1 format.

const COMMONS = 'https://commons.wikimedia.org/wiki/File:';

export const EXAMPLES = [
  {
    id: 'sample',
    title: 'Drawn sample scene',
    meta: 'Shadows · Lines · Reflections',
    verdict: 'bad',
    credit: { text: 'Drawn in your browser for this tool' },
  },
  {
    id: 'bollards',
    title: 'Stone bollards, Moscow',
    meta: 'Shadows · 4 marks',
    verdict: 'ok',
    credit: { text: 'Photo: Retired electrician, CC0', href: `${COMMONS}Moscow,_Bolshaya_Polyanka_9_bollards_June_2025_01.jpg` },
    note: {
      mode: 'shadow',
      // Larger than the 1920 × 1278 photo on purpose: the whole photo plus the
      // green area just below its bottom right corner (where the shadows
      // point; the sun is behind the camera), so the note shows both.
      box: [0, 0, 1960, 1480],
      title: 'One sun, behind the camera',
      text: "S1 and S2 pair two corners of the middle bollard's cap with the matching corners of its shadow on the road. S3 does the same for the nearest bollard, and S4 marks where light turns to shade on the middle bollard. All four agree on one light: the sun, behind the photographer. The green area just below the frame is not the sun but the point the shadows point towards, opposite it.",
    },
  },
  {
    id: 'beaune',
    title: 'Rue Monge, Beaune',
    meta: 'Lines · 7 marks',
    verdict: 'ok',
    credit: { text: 'Photo: Benoît Prieur, CC0', href: `${COMMONS}Rue_Monge_à_Beaune_(janvier_2021).jpg` },
    note: {
      mode: 'lines',
      title: 'Lines along and across a street',
      text: 'Group A follows the street: both edges of the cobbled gutter and two shopfront bases on the right. Group B follows the joints across the paving. Both are marked On ground, and all their lines agree. Try adding the base of the red shopfront on the left to group A: it is flagged, because that shopfront stands at an angle to the street.',
    },
  },
  {
    id: 'tsov-er',
    title: 'Tsov Er lake, Armenia',
    meta: 'Reflections · 4 marks',
    verdict: 'ok',
    credit: { text: 'Photo: Mar Mkrtchyan, CC0', href: `${COMMONS}Tsov_er_Lake_with_tree_reflections_near_Dsegh_Armenia.jpg` },
    note: {
      mode: 'reflect',
      title: 'Still water',
      text: 'The tips of two stumps, a small tree, and a treetop on the hill, each paired with its reflection. In a flat mirror every object-to-reflection line meets at one point. Here that point lies far beyond the edge of the photo, so the lines look almost parallel. All four agree.',
    },
  },
  {
    id: 'generated-tailor',
    title: "Generated tailor's shop (FLUX)",
    meta: 'Generated · automatic checks',
    verdict: 'auto',
    credit: { text: 'Generated with FLUX by MrAlanKoh, CC BY 4.0, converted to JPEG', href: `${COMMONS}FLUX_P2-2.png` },
    note: {
      mode: 'grain',
      title: 'Very clean, and nothing more',
      text: 'The Grain view finds the smooth areas, such as the wall and the blurred street, very clean (σ about 0.3). That is common in generated images but also in denoised or compressed photos, so it is only a hint, and the perspective check finds no lead in the window frame and the street. Neither check notices what a careful look does: the scissors have blades at both ends, and the shop signs carry no readable text.',
    },
  },
  {
    id: 'generated-lake',
    title: 'Generated lakeside city (Gemini)',
    meta: 'Generated · automatic checks',
    verdict: 'auto',
    credit: { text: 'Generated with Gemini, CC0', href: `${COMMONS}చెరువుకట్ట.png` },
    note: {
      mode: 'grain',
      title: 'Grain like a camera\'s, nothing more',
      text: 'The Grain view finds grain in the sky and water much like a camera\'s, and the perspective check cannot fix a horizon, so neither gives a lead. At the top right the sky is so deep a blue that its red channel sits at zero; a channel pinned there holds no grain, so the Grain view leaves those blocks out rather than calling them clean. Neither check sees the "ai" mark in the corner, and saved smaller or at lower JPEG quality the same sky reads as very clean, so this file is kept at full size.',
    },
  },
  {
    id: 'bollards-doctored',
    title: 'Stone bollards, doctored',
    // The untouched photo it was edited from: its notes offer to compare the two.
    compareWith: 'bollards',
    meta: 'Shadows · 6 marks',
    verdict: 'bad',
    credit: { text: 'Edited for this demo from a photo by Retired electrician, CC0', href: `${COMMONS}Moscow,_Bolshaya_Polyanka_9_bollards_June_2025_01.jpg` },
    note: {
      mode: 'shadow',
      sel: { kind: 'shadow', i: 4 },
      title: 'A pasted bollard',
      text: 'This copy was edited on purpose: the middle bollard was copied, mirrored, shrunk and pasted onto the road at the top right. At a glance it fits. But its shadow, marked S5 and S6, falls the wrong way: no single light can cast both S5 and S1, the shadow of a real bollard.',
    },
  },
  {
    id: 'beaune-crate',
    title: 'Rue Monge, with a crate',
    compareWith: 'beaune',
    meta: 'Lines · 13 marks',
    verdict: 'bad',
    credit: { text: 'Edited for this demo from a photo by Benoît Prieur, CC0', href: `${COMMONS}Rue_Monge_à_Beaune_(janvier_2021).jpg` },
    note: {
      mode: 'lines',
      box: [600, 500, 1440, 1139],
      sel: { kind: 'line', g: 2, i: 0 },
      title: 'A crate drawn for another camera',
      text: "This copy was edited on purpose: the wooden crate on the right was drawn by computer and pasted onto the paving. Groups A and B are the street's own lines, C and D the crate's edges. Each group is straight on its own, and the crate's edges across the street (D) meet on the street's horizon. But its edges along the street (C) meet far above it, so the four groups cannot all be on the same ground, and C is named as the likeliest odd one out. The automatic face check finds it too, as an area lead: the top and bottom edges of the crate's left face meet 8° off the horizon, while its other edges meet near it. Its margin is thin.",
    },
  },
  {
    id: 'bollards-pairing',
    image: 'bollards',
    title: 'Stone bollards, wrong pairing',
    meta: 'Shadows · 4 marks',
    verdict: 'bad',
    credit: { text: 'Photo: Retired electrician, CC0', href: `${COMMONS}Moscow,_Bolshaya_Polyanka_9_bollards_June_2025_01.jpg` },
    note: {
      mode: 'shadow',
      sel: { kind: 'shadow', i: 1 },
      title: 'A genuine photo, flagged',
      text: 'The same untouched photo, but S2 pairs a shadow corner with the wrong corner of the cap: the front one instead of the back one. That single mistake makes S1, S2 and S3 contradict each other. When a result surprises you, check every pairing before concluding anything.',
    },
  },
];

export const imageUrl = (c) => `examples/${c.image || c.id}.jpg`;
export const thumbUrl = (c) => `examples/thumbs/${c.image || c.id}.jpg`;
export const analysisUrl = (c) => `examples/${c.id}.json`;
