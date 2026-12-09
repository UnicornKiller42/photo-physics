// Worked examples on real, public-domain photographs. Each case has an image
// and a saved analysis in examples/, in the normal photo-physics/1 format.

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
      box: [0, 0, 1960, 1480],
      title: 'One sun, behind the camera',
      text: "S1 and S2 pair two corners of the middle bollard's cap with the matching corners of its shadow on the road. S3 does the same for the nearest bollard, and S4 marks where light turns to shade on the middle bollard. All four agree on one light. It lies below the frame: the sun was behind the photographer.",
    },
  },
  {
    id: 'bollards-doctored',
    title: 'Stone bollards, doctored',
    meta: 'Shadows · 6 marks',
    verdict: 'bad',
    credit: { text: 'Edited for this demo from a photo by Retired electrician, CC0', href: `${COMMONS}Moscow,_Bolshaya_Polyanka_9_bollards_June_2025_01.jpg` },
    note: {
      mode: 'shadow',
      sel: { kind: 'shadow', i: 4 },
      title: 'A pasted bollard',
      text: 'This copy was edited on purpose: the middle bollard was copied, mirrored, shrunk and pasted onto the road at the top right. At a glance it fits. But its shadow, marked S5 and S6, falls the wrong way, and no single light can satisfy S5, S6 and S3 together.',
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
  {
    id: 'beaune',
    title: 'Rue Monge, Beaune',
    meta: 'Lines · 7 marks',
    verdict: 'ok',
    credit: { text: 'Photo: Benoît Prieur, CC0', href: `${COMMONS}Rue_Monge_à_Beaune_(janvier_2021).jpg` },
    note: {
      mode: 'lines',
      title: 'Lines along and across a street',
      text: 'Group A follows the street: both edges of the cobbled gutter and two shopfront bases on the right. Group B follows the joints across the paving. Both lie flat, and all their lines agree. Try adding the base of the red shopfront on the left to group A: it is flagged, because that shopfront stands at an angle to the street.',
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
      text: 'The tips of two stumps, a small tree, and a treetop on the hill, each paired with its reflection. In a flat mirror every object-to-reflection line meets at one point. Here that point lies far below the image, so the lines look almost parallel. All four agree.',
    },
  },
];

export const imageUrl = (c) => `examples/${c.image || c.id}.jpg`;
export const thumbUrl = (c) => `examples/thumbs/${c.image || c.id}.jpg`;
export const analysisUrl = (c) => `examples/${c.id}.json`;
