# Photo Physics

**Do the shadows and the perspective in this photo add up?**

A free, open tool for fact-checkers, journalists and anyone handed a suspicious picture. Match a few shadows to the objects that cast them, or trace a few edges that are parallel in the real world, and it tells you whether the picture obeys the physics of a single scene: one light source, one set of vanishing points, one horizon. If not, it marks what cannot all be true and names the likeliest odd one out.

**Try it:** https://unicornkiller42.github.io/photo-physics/ · [open the demo scene](https://unicornkiller42.github.io/photo-physics/?demo)

Your photo never leaves your device. There is no upload, no account, no tracking, and nothing to install.

## Why

Composited images and many generated images get light wrong. An object pasted in from another photo keeps the shadow it had there, and image generators often draw shadows that look plausible one at a time but disagree with each other. Checking this by eye is unreliable. Checking it with geometry is not.

Professional forensic suites can run this test, but they are expensive desktop software sold to labs and police. Photo Physics puts the same published method in a browser tab.

## How to use it

Open a photo: drop it on the page, paste it, or use **Open photo**. Then pick a check.

**Shadows**

1. Click a sharp point on a **shadow**, such as the tip of a post's shadow or the shadow of a roof corner.
2. Click the point on the **object** that casts it.
3. Repeat for three or more objects, ideally spread across the picture.
4. If a shadow is soft or you are unsure of the match, widen its angle with the slider.

**Lines (perspective)**

1. Find edges that are parallel in the real world: the two sides of a road, rows of tiles, window ledges, the top and bottom edges of a box.
2. Click both ends of each edge. Edges that run the same way go in one **group**; use at least three per group.
3. Tick **flat on the ground** for groups that lie on the floor or ground. Their vanishing points must all sit on one horizon.

Drag any point to adjust it. Drag empty space to pan; scroll or pinch to zoom. `S` and `L` switch between the checks, `Esc` cancels a half-made match or line, `Delete` removes the selected one, and `0` fits the photo to the view.

The [demo scene](https://unicornkiller42.github.io/photo-physics/?demo) hides two fakes: a post lit from the wrong side, and a crate drawn from another camera's point of view.

## How it works

In the image, a point on a cast shadow, the point on the object that casts it, and the projected light source lie on one straight line. That holds for any camera position and any light, including the sun.

Because no one can click two points perfectly, each match becomes a **wedge**: the light must lie within a few degrees of the line from the shadow point through the object point. Every wedge is the intersection of two half-planes, so the question "is there one spot inside every wedge?" is a small linear feasibility problem. Photo Physics solves it exactly by clipping a very large square (about 10 million pixels across, so even the sun's distant projection fits) with every half-plane.

- **Light behind the camera.** Its projection lands on the opposite side, which flips every wedge. The photo is consistent if either the normal or the flipped wedges share a point.
- **Smallest conflict.** When there is no common point, a deletion filter removes matches one at a time while the rest still conflict. What remains is a set in which every match is needed for the contradiction. These are drawn in red.
- **Odd one out.** The tool also tries leaving out each match alone. If exactly one removal makes everything agree, that match is named as the likeliest culprit.

The solver is plain JavaScript with no dependencies ([`src/solver.js`](src/solver.js)) and has unit tests.

### Perspective

Lines that are parallel in the world meet at a single **vanishing point** in the image. For each group, Photo Physics finds the point that best fits all the lines (a least-squares fit in homogeneous coordinates, computed on centred and scaled coordinates for numerical stability) and measures how many degrees each line misses it by. A line that misses by more than its tolerance (1 degree by default) is marked. With four or more lines, it refits without each line in turn; a line whose removal makes the rest agree is named as the likeliest odd one out, ranked by how badly it misses the others' vanishing point.

Directions that lie in one plane have vanishing points on one line. For the ground, that line is the **horizon**. With three or more groups marked as flat, the tool checks that their vanishing points are collinear, measured as an angle seen from the image centre. With four or more, it can again say which group is the odd one out, and draws the horizon the others agree on.

See [`src/perspective.js`](src/perspective.js).

## What a result means

- **Inconsistent** means the matches and lines as drawn cannot all belong to one scene with one point light and one camera. Either a match or line is wrong, the scene has more than one light, the "parallel" or "flat" things are not, or something in the picture was added or altered.
- **No inconsistency found** means exactly that. It is **not** proof the photo is real. A careful forger, or a generator that happens to get it right, will pass.

## When the check can mislead

- **More than one light:** lamps plus daylight, or flash plus a window.
- **Soft or overcast light:** shadows have no clear tip. Use wide angles or skip them.
- **Wrong matches:** pairing a shadow point with the wrong object point will make a real photo look fake. Pick corners and tips you can identify with certainty.
- **Uneven surfaces:** shadows falling across steps, walls or curbs bend.
- **Strong lens distortion:** wide-angle and fisheye images bend straight lines, which upsets the perspective check. Prefer edges near the centre.
- **Things that are not really parallel or flat:** old buildings, sagging roofs and sloping streets break the rules honestly.
- **The angles are approximate.** The horizon test assumes the image centre is the optical centre, which is untrue for cropped photos; give it some slack.

## Run it locally

It is a static site. Serve the folder with any web server, for example:

```bash
npx serve .
```

Run the tests (Node 20 or newer):

```bash
npm test
```

## Roadmap

- Reflections: objects and their mirror images must line up on one vanishing point.
- A shareable report: annotated image plus a file that reloads the exact analysis.
- A guided tutorial and an example gallery.

## References

- E. Kee, J. F. O'Brien, H. Farid. [Exposing Photo Manipulation with Inconsistent Shadows](https://farid.berkeley.edu/downloads/publications/tog13/tog13.pdf). ACM Transactions on Graphics 32(3), 2013.
- A. Sarkar, H. Mai, A. Mahapatra, S. Lazebnik, D. A. Forsyth, A. Bhattad. [Shadows Don't Lie and Lines Can't Bend! Generative Models don't know Projective Geometry…for now](https://arxiv.org/abs/2311.17138). CVPR 2024.
- H. Farid. [Perspective (In)consistency of Paint by Text](https://arxiv.org/abs/2206.14617). 2022.

## License

MIT
