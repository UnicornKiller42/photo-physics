# Photo Physics

**Can every shadow in this photo come from the same light?**

A free, open tool for fact-checkers, journalists and anyone handed a suspicious picture. You match a few shadows to the objects that cast them, and it tells you whether one light source can explain all of them. If not, it marks the shadows that cannot all be true and names the likeliest odd one out.

**Try it:** https://unicornkiller42.github.io/photo-physics/ · [open the demo scene](https://unicornkiller42.github.io/photo-physics/?demo)

Your photo never leaves your device. There is no upload, no account, no tracking, and nothing to install.

## Why

Composited images and many generated images get light wrong. An object pasted in from another photo keeps the shadow it had there, and image generators often draw shadows that look plausible one at a time but disagree with each other. Checking this by eye is unreliable. Checking it with geometry is not.

Professional forensic suites can run this test, but they are expensive desktop software sold to labs and police. Photo Physics puts the same published method in a browser tab.

## How to use it

1. Open a photo: drop it on the page, paste it, or use **Open photo**.
2. Click a sharp point on a **shadow**, such as the tip of a post's shadow or the shadow of a roof corner.
3. Click the point on the **object** that casts it.
4. Repeat for three or more objects, ideally spread across the picture.
5. If a shadow is soft or you are unsure of the match, widen its angle with the slider.

Drag any point to adjust it. Drag empty space to pan and scroll to zoom. `Esc` cancels a half-made match, `Delete` removes the selected one, and `0` fits the photo to the view.

## How it works

In the image, a point on a cast shadow, the point on the object that casts it, and the projected light source lie on one straight line. That holds for any camera position and any light, including the sun.

Because no one can click two points perfectly, each match becomes a **wedge**: the light must lie within a few degrees of the line from the shadow point through the object point. Every wedge is the intersection of two half-planes, so the question "is there one spot inside every wedge?" is a small linear feasibility problem. Photo Physics solves it exactly by clipping a very large square (about 10 million pixels across, so even the sun's distant projection fits) with every half-plane.

- **Light behind the camera.** Its projection lands on the opposite side, which flips every wedge. The photo is consistent if either the normal or the flipped wedges share a point.
- **Smallest conflict.** When there is no common point, a deletion filter removes matches one at a time while the rest still conflict. What remains is a set in which every match is needed for the contradiction. These are drawn in red.
- **Odd one out.** The tool also tries leaving out each match alone. If exactly one removal makes everything agree, that match is named as the likeliest culprit.

The solver is plain JavaScript with no dependencies ([`src/solver.js`](src/solver.js)) and has unit tests.

## What a result means

- **Inconsistent shadows** means the matches as drawn cannot all come from one point light. Either a match is wrong, the scene has more than one light, or something in the picture was added or altered.
- **No inconsistency found** means exactly that. It is **not** proof the photo is real. A careful forger, or a generator that happens to get it right, will pass.

## When the check can mislead

- **More than one light:** lamps plus daylight, or flash plus a window.
- **Soft or overcast light:** shadows have no clear tip. Use wide angles or skip them.
- **Wrong matches:** pairing a shadow point with the wrong object point will make a real photo look fake. Pick corners and tips you can identify with certainty.
- **Uneven surfaces:** shadows falling across steps, walls or curbs bend.
- **Strong lens distortion:** wide-angle and fisheye images bend straight lines. Prefer matches near the centre.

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

- Perspective: vanishing points and horizon consistency from lines that are parallel in the real world.
- Reflections: objects and their mirror images must line up on one vanishing point.
- A combined verdict across shadows, perspective and reflections.
- A shareable report: annotated image plus a file that reloads the exact analysis.
- Touch gestures and a guided tutorial.

## References

- E. Kee, J. F. O'Brien, H. Farid. [Exposing Photo Manipulation with Inconsistent Shadows](https://farid.berkeley.edu/downloads/publications/tog13/tog13.pdf). ACM Transactions on Graphics 32(3), 2013.
- A. Sarkar, H. Mai, A. Mahapatra, S. Lazebnik, D. A. Forsyth, A. Bhattad. [Shadows Don't Lie and Lines Can't Bend! Generative Models don't know Projective Geometry…for now](https://arxiv.org/abs/2311.17138). CVPR 2024.
- H. Farid. [Perspective (In)consistency of Paint by Text](https://arxiv.org/abs/2206.14617). 2022.

## License

MIT
