# Photo Physics

**Do the shadows, perspective and reflections in this photo add up?**

Photo Physics is a free, open tool for fact-checkers, journalists and anyone handed a suspicious picture. It tests whether a photo obeys the physics of a single scene, with one light source, one set of vanishing points, one horizon and one reflecting surface, and whether its grain and file metadata hold together. If they do not, it marks what cannot all be true and names the likeliest odd one out.

**Try it:** https://unicornkiller42.github.io/photo-physics/ · [open the sample case](https://unicornkiller42.github.io/photo-physics/?demo) · [browse the worked examples](https://unicornkiller42.github.io/photo-physics/?examples)

Your photo never leaves your device. There is no upload, no account, no tracking, and nothing you have to install. Nothing loads from other sites unless you follow a link. Besides the app itself and the example photos you open, the app downloads only two things, both from its own address: the AI check's two models and their runtime (about 200 MB, only after you press **Check now**), and the checker for content credentials (about 3.4 MB, only when you open a file that carries them).

So that a reload does not lose your work, the app keeps your marks for the last five photos in this browser's local storage, under `pp-marks:` and the photo's SHA-256 fingerprint. It keeps only the marks and the photo's size, never the photo itself or its file name, and Clear all marks removes that photo's kept marks.

<p>
  <img src="images/desktop.jpg" width="620" alt="The crate example with its Perspective finding open: the photo is zoomed to the crate, its outline is marked, and the panel explains in plain words that the crate's edges do not line up with the rest of the street.">
  <img src="images/phone.jpg" width="180" alt="The same example on a phone: the photo on top, and below it a sheet that leads with the answer, One thing doesn't add up, followed by the findings.">
</p>

## What it checks

Open a photo and the automatic checks run on their own:

- **[Perspective](#perspective):** straight edges are found and tested against one set of vanishing points and one horizon.
- **[Grain](#grain):** the grain in smooth areas such as sky is measured and mapped.
- **[File](#the-file-itself):** the file's own metadata is read, and [content credentials](#content-credentials-and-ai-provenance) (C2PA) are checked on your device.
- **[AI check](#ai-generation-optional-model):** an optional trained model, downloaded once and run on your device.

For the rest, you [mark the photo by hand](#mark-it-yourself): match a few shadows to the objects that cast them, trace a few edges that are parallel in the real world, or link objects to their reflections.

If you have another copy of the photo, for example one found with a reverse image search, you can [compare the two](#compare-with-another-copy): the areas that differ are outlined, and the files' metadata is set side by side.

**Contents:** [Why](#why) · [How to use it](#how-to-use-it) · [What a result means](#what-a-result-means) · [Worked examples](#sample-case-and-worked-examples) · [Automatic checks](#automatic-checks) · [Mark it yourself](#mark-it-yourself) · [Compare with another copy](#compare-with-another-copy) · [Keyboard shortcuts](#keyboard-shortcuts) · [Sharing a result](#sharing-a-result) · [Accessibility](#accessibility) · [Install and browsers](#install-offline-use-and-browsers) · [Large photos](#large-photos) · [When the check can mislead](#when-the-check-can-mislead) · [How it works](#how-it-works) · [Run it locally](#run-it-locally) · [References](#references)

## Why

Composited images and many generated images get light wrong. An object pasted in from another photo keeps the shadow it had there, and image generators often draw shadows that look plausible one at a time but disagree with each other. Checking this by eye is unreliable. Geometry gives a stricter test, as long as the marks are placed on points you can identify.

Professional forensic suites can run this test, but they are expensive desktop software sold to labs and police. Photo Physics puts the same published method in a browser tab.

## How to use it

Open a photo: drop it anywhere on the page, paste it, or use **Open** in the top bar (**Open a photo** on the start screen, where the top bar's Open and Examples are hidden). The same file can be picked again, for example to start over. The automatic checks run at once. Two photos dropped or pasted together open the first and compare it with the second (see [Compare with another copy](#compare-with-another-copy)). A photo and its saved analysis can be dropped together; an analysis dropped on its own, with no photo open, waits for the next photo of your own that you open. The sample case and the examples never take it, and opening one of them drops it.

Beside the photo, one summary card gives the answer first: **Nothing stood out**, **One thing worth a closer look**, or **One thing doesn't add up** (with a count when there is more than one). While you have marked too little for a check to mean anything, and no check has passed or raised a lead, it says **Not enough marks yet**. When none of the checks found enough in the photo to test, it says **Too little to check**, or **Still checking** while the AI check is still running, and says what can still be done. A clean answer is drawn in grey, not green, and the line right under it says what it can't see: "That doesn't make it real: careful edits and many AI images pass these checks." When the AI check ran and found no signs, it says "That doesn't make it real: careful edits and many AI images pass these checks, the AI check included." It then names any hand check that still needs marks, such as "Shadows still need 1 more mark before they can be tested.", and what was not checked: shadows and reflections nobody marked, and an AI check that has not run, is still running, couldn't run or can't run in this browser. Under **Too little to check**, or a clean answer with nothing marked by hand, a next step names the one hand check most likely to work on this photo, with a button that opens it: Lines, with **Check lines yourself**, when the automatic pass found at least three groups of level lines: if the photo shows flat ground, such as paving or a floor, open Lines and tick **On ground** for three sets of lines that lie on it, and then the horizon can be tested; and Shadows, with **Mark shadows**, otherwise. It is shown on screen only, not in the report. Below it is one card per check (Perspective, Grain, File, AI check, and Shadows, Your lines or Reflections once you mark any). When something doesn't add up, the summary gives the likeliest causes for the checks that failed and names the findings to open to see the marks that disagree.

Open a card and the photo zooms in to fill the screen around the area it is about, showing only that finding's marks and keeping them clear of the buttons. The plain explanation comes first, and the original technical wording sits under **Details**. **Findings** (or `Esc`) goes back.

**Photo Physics** in the top bar goes back to the start screen. If you have changed any marks since the photo or an analysis opened, or since you last used **Save analysis**, the first press only warns that starting over drops them (**Save analysis** keeps them); press it again within a few seconds to start over. An **On ground** tick on a detected group counts as a change too. Opening another photo by drop, paste, **Open**, an example or the sample case warns the same way: do the same again within a few seconds to go ahead. Closing or reloading the tab asks first.

Phones often reload a tab you left for another app, and iOS does so most. So once you change the marks, every further change and every switch away from the tab keeps them in this browser for that photo. Open the same file again and a pill offers "Restore your 12 marks from earlier?". **Restore** loads them the way **Open a saved analysis** does, as one step that Undo takes back. The pill stays until you press **Restore** or **Start fresh**, or change the marks yourself, and the kept marks are not overwritten while it is up. After **Start fresh** they stay until you mark again, and that mark replaces them, as the pill says. Only the last five photos are kept. When the browser's storage is full, the oldest kept photos make room, one at a time; if the marks still do not fit, or storage is blocked, nothing new is kept and the earlier photos stay as they were.

### On a phone

On a phone the findings sit in a sheet under the photo. Drag it, or tap its handle, between three heights: just the answer, half the screen, or the whole screen.

- At the lowest height, a tap on what shows, such as the answer, raises it to half.
- At half height the list scrolls; pull down from its top, or drag the handle, to lower the sheet.
- A quick flick carries the sheet on to the height it is heading for; a finger that holds still before letting go leaves it at the nearest height.
- A finding opens at half height, so a sheet raised to full comes down to show the photo.

## What a result means

- **Doesn't add up** means the marks as drawn cannot all belong to one scene with one point light, one camera and one flat reflecting surface. Most often a point is misplaced, or the scene breaks a check's assumption: there is a second light, the "parallel" or "flat" things are not, or a group ticked **On ground** isn't really level. Less often, something in the picture was added or altered. The summary names the causes that fit the checks that failed, for example "Your marks can't all be true with one light. Most often a point is misplaced or there is a second light. Less often, something was altered."
- **Worth a closer look** means a lead: an automatic check, the file or the AI check found something that edits and generators often cause, but genuine photos sometimes do too. A Perspective or Grain finding shows where to look; a File or AI finding says what it is based on. It is not proof. With one lead, the summary names the check it came from. When the file's content credentials carry a trusted signature that says it was made by AI, the summary says so first, **The file says it was made by AI**, naming the signer, and it is still a lead.
- **Nothing stood out** means exactly that. It is **not** proof the photo is real. A careful forger, or a generator that happens to get it right, will pass. Many AI images come back this way, so it is shown in grey with a level dash, not in green with a tick, and the line under it says so.
- **Looks consistent**, on a finding card, means this one check passed. It carries the same grey dash. Like **Nothing stood out**, it is not proof.
- **Note**, on a finding card, means it only reports something, such as missing metadata or a lens that bends lines. Notes never change the answer.

Red marks a check that doesn't add up and amber a lead. On screen, a pass is never green.

Only your own marks, or detected line groups you tick **On ground**, can lead to **Doesn't add up**. On their own, the automatic checks, the file and the AI check raise leads at most.

## Sample case and worked examples

The [sample case](https://unicornkiller42.github.io/photo-physics/?demo) has three things altered on purpose for the demo: a post lit from the wrong side, a crate drawn from another camera's point of view, and a reed whose reflection in the pond was shifted. It opens with a five-step walkthrough right under the answer. With focus in it, or nowhere in particular, the arrow keys step through it, and **Play the walkthrough** at the end of **How to mark** starts it again. In a real photo, a flag is a lead to look at, not proof. The walkthrough's last step ends with **Open a photo**, which opens the file picker for a photo of your own.

**Examples** in the top bar, or **Try an example** on the start screen ([direct link](https://unicornkiller42.github.io/photo-physics/?examples)), opens a gallery with the sample case, three real photographs, two doctored copies, one genuine photo with a deliberately wrong pairing, and two generated images, each with a saved analysis and short notes.

- An example opens on the photo alone; **Show on photo** in its notes draws the marks they name.
- Once you open one, `?examples` is dropped from the address, so a reload does not bring the gallery back.
- If you change an example's marks, its notes say so, since they describe the marks it came with.
- The two doctored copies' notes have **Compare with the untouched copy**, which runs [Compare with another copy](#compare-with-another-copy) against the original photo and outlines the edited area as C1.

What each one shows (the generated ones also show what the automatic checks miss):

| Example | Check | Result | What it shows |
| --- | --- | --- | --- |
| Stone bollards, Moscow | Shadows | Nothing stood out | Three cast shadows and one attached shadow agree on a sun behind the photographer. |
| Stone bollards, doctored | Shadows | Doesn't add up | A bollard was copied, mirrored and pasted for the demo. Its shadow falls the wrong way. |
| Stone bollards, wrong pairing | Shadows | Doesn't add up | The untouched photo, with one shadow corner paired to the wrong corner of the cap. One bad pairing is enough to flag a genuine photo. |
| Rue Monge, Beaune | Lines | Nothing stood out | Gutter edges and shopfronts along the street, and paving joints across it. |
| Rue Monge, with a crate | Lines | Doesn't add up | A computer-drawn wooden crate was pasted onto the paving for the demo. Its edges along the street meet far above the horizon that the street's lines and the crate's other edges share, so its group is named as the likeliest odd one out. The automatic face check (see [Area leads](#area-leads)) also outlines the crate's left face as an area lead, but its margin is thin: on a copy shrunk with the browser's own canvas filter it does not fire. |
| Tsov Er lake, Armenia | Reflections | Nothing stood out | Stumps and trees reflected in still water. |
| Generated tailor's shop (FLUX) | Automatic | Nothing stood out | Grain is very clean, a hint but no proof, and perspective gives no lead. The checks miss what the eye sees: scissors with blades at both ends, unreadable signs. |
| Generated lakeside city (Gemini) | Automatic | Nothing stood out | Grain looks ordinary and no horizon can be fixed. The deep blue sky at the top right has its red channel at zero, so the grain check leaves it out. Kept at full size, because saving it smaller or at lower JPEG quality makes the sky read as very clean. |

Every photo example is a normal analysis file in [`examples/`](examples/), so the files also document the format (the sample case is drawn in the browser instead). The tests re-run the marked ones and compare their verdicts with the gallery, and check that every analysis matches its image's fingerprint.

## Automatic checks

### Perspective

Straight edges are detected (a simplified version of the LSD line segment detector) and grouped by vanishing point with RANSAC, up to five groups. A group needs at least four edges that point within 1.5° of its vanishing point and a total length of at least 30% of the image diagonal.

A candidate point that fewer than four edges meet is passed over, so a few very long edges, such as three kerbs, cannot end the search before the later groups are found. An edge without length or direction is left out of every group. Automatic groups are named V1, V2, … (V for vanishing point).

Edges that are level in the real world, in any direction, have vanishing points on one horizon. A group far off the horizon that the others share is therefore reported as a **lead**.

#### When a group is reported

The tool cannot know which edges are level: roofs, ramps, awnings and leaning objects honestly point off the horizon. So it only tests when the photo has upright structure (a vertical group) and the other groups pin the horizon down well, and it only speaks up for misses of more than 6°, well beyond its own measured uncertainty. Genuine photos are full of lines that are not level, so a miss also has to survive these checks:

- **The horizon runs square to the upright edges.** Level lines meet on a horizon at right angles to the direction in which upright edges converge. A horizon fixed by roof pitches, vaulted ceilings, rolling streets, clothing stripes or a mesh fails this.
- **The odd group does not share its heading (seen from above) with a level group.** A heading seen both level and sloped is a ramp, a rising street or a roof, and the lines cannot say which one slopes.
- **Every other substantial level group sits on the horizon.** If two miss, the level structure is not reliable and nothing is reported.
- **Each horizon group is tested without itself.** Each group that helped fix the horizon is also tested against the horizon the remaining groups give without it, since a group always sits on a horizon it helped fit.
- **The horizon groups are substantial.** The two groups that fix the horizon must each be as substantial as a group has to be to raise a lead (20 edges and 30% of the strongest group's line length), so a strong group is never outvoted by a few short edges that happen to meet.

In **Mark it yourself**, under **Lines**, tick **On ground** for detected groups you know lie level to turn the lead into a strict test. When the ticked groups pass, a lead about a group you did not tick stays, on the card, in the summary and in the report.

#### Area leads

A pasted object is often too small for a group of its own, so compact areas are also checked on their own. Such an **area lead** is outlined on the photo when you open the Perspective finding. An area is outlined in two cases:

- Its edges run in two directions whose vanishing points both miss the horizon on the same side.
- One upright face does not fit: an upright edge whose top and bottom edges run off together to a point more than 6° (and three bootstrap sigmas) off the horizon, from at least five distinct edges, while the same object's other level direction sits on the horizon.

A real upright face has level top and bottom edges, so they meet on the horizon. Ramps and roofs do not match, because their sloped edges end on level ones. A face is not reported in three cases:

- One of the scene's strong line groups lies on the object's own horizon, since then the scene's horizon may be the wrong one. This keeps the genuine bollards photo, whose horizon is poorly fixed, free of leads.
- Its edges point, within 2°, at one of the scene's own vanishing points on the horizon, since then that scene direction most likely fitted badly from a few short edges.
- The upright edge runs on past the corner. Edges that stop at an object's outline, such as a background line passing behind a lectern, end there without making a corner.

An upright panel that really slopes, such as a stair railing, would still be reported.

The face check is new and its margins are thin: on the crate example it fires or not depending on how the image was shrunk before line detection. The app therefore does the shrinking itself, reproducing bit for bit the Pillow Lanczos filter used for the copies the checks were tuned on, rather than relying on the browser's canvas filter. That way it gives the same result in every browser and in the tests.

With the canvas filter the crate is missed: scene lines near the crate then outweigh its own edges in the other direction, and one of the street's line groups lies close to the crate's horizon.

#### How often it speaks up on genuine photos

On 239 CC0 and public-domain photos from Wikimedia Commons, none got a perspective lead, down from 25 (10.5%) before the checks above. The rules were first tuned on half of the set; on the other 120 photos, which were not used for that, 2 got a lead (1.7%, down from 10, 8.3%).

The last four false leads (all whole groups, none an area) were then removed by the last two rules above, which were worked out by looking at those four photos. Two of them came from the held-out half, so the set no longer has an untouched half and 0 is an optimistic figure. The rule that the horizon groups must be substantial removed two photos where a few short edges happened to meet, light flares in a night street and a handful of logs under leaning tree trunks. Testing each group against the horizon fitted without it removed a tilted-up city view with a painted mural and a hilly crossroads, where a leaning utility pole pulled one group's point.

Only 72 of the 239 photos got a horizon verdict at all; the rest had too few level directions or no reliable horizon. On 99 AI-generated images the rate was 2% (2 images, down from 3 with the rule on substantial groups), so a lead is a reason to look closer, not a sign of generation, and no lead proves nothing.

### Lens distortion

Wide-angle lenses bend straight lines, which moves vanishing points and can raise false perspective leads. Before grouping, detected edges that continue one another are linked into long chains, located to a fraction of a pixel, and a one-parameter lens model (the division model, k1, centred on the image) is fitted to make them straightest.

- **A clear bend is corrected.** When at least six long edges agree on a clear bend (|k1| ≥ 0.03 and more than three times its bootstrap uncertainty), the edges are straightened before grouping and a note says the perspective leads are less exact.
- **Edges that disagree.** A large bend that the edges do not agree on, as in a photo cropped off-centre, is not taken as straight but as edges that disagree. It is not corrected.
- **Too strong to measure.** A bend at the end of the model's range (|k1| of 0.6) is not corrected either.

These two cases, and too few long edges to measure, are only mentioned when the perspective check raised a lead. Distortion is reported as a note, never a lead: it says nothing about editing. Lines you draw yourself are not corrected.

We tested it on a street photo (Rue Monge, Beaune) warped with known barrel and pincushion distortion: k1 −0.25, −0.10, −0.05 and +0.10 were measured as −0.249, −0.105, −0.051 and +0.116. At −0.25 the uncorrected check raised a false area lead that the correction removes. The untouched photo measured k1 +0.001 ± 0.008 (straight). None of the other genuine photos we tried (bollards, a bench, Tsov Er lake, four aircraft photos) showed a bend; most have too few long straight edges to measure at all, and then nothing is corrected.

### Grain

Camera sensors leave fine grain everywhere, most visible in smooth areas. The tool finds smooth areas and measures their grain with Immerkær's noise estimator. Opening the **Grain** finding (key `G`) dims the photo and shows clean areas in blue. Areas with far less grain than similar areas in the same photo are outlined as leads. JPEG compression can cause this, since it flattens plain areas such as clear sky first, and so can portrait-mode background blur, local denoising or smoothing by a phone or editor, or skin smoothing. They may also have been retouched, pasted or generated.

Areas are compared only with others of similar brightness. A solid area with far less grain than the rest and a brightness of its own, such as sky or a wall, is therefore not a lead. When the photo has grain like a camera's and no area is a lead, the card says it is there and worth a look. An area counts as solid when it holds a full block of 3 by 3 measured squares, so squares scattered by chance and strips one or two squares wide are not mentioned.

Black shadows, blown highlights and colours so strong that one channel sits at 0 or 255 keep no grain, so they are left out. When too little is left to measure, the card says why: too few smooth areas, most of the photo too dark, too bright or too strongly coloured, or a photo too small. When the smooth areas are perfectly flat or smooth gradients, as in a drawing or screenshot, or hold a fine pixel pattern such as dithering, it says there is no grain to measure. A GIF, or a PNG with a colour palette, holds at most 256 colours, and saving a photo that way replaces its grain with colour steps or dithering that can read as more grain or less than the photo had, so its grain is not measured either. With no grain to measure, there is nothing to compare an area with, so no area is outlined as a lead. Blue squares still mark the smooth areas that were measured, and the card says what they are.

Very clean smooth areas alone prove nothing. We tested this on public-domain images: three AI-generated images measured σ ≈ 0.4 in smooth areas, but so did a genuine F-35 photo, and a genuine F-16 photo that had been processed measured almost zero. Phone processing, denoising, resizing and compression remove grain from real photos, and some generators add it.

### The file itself

Opening an image also reads the file's own bytes, with a small parser in [`src/metadata.js`](src/metadata.js) (no libraries, nothing uploaded). The **File** finding (key `F`) says in plain words what they mean, and its **Details** list the fields it found:

- **JPEG quality:** the quantization tables give an estimated quality, and whether they are the standard tables most software libraries write or custom ones, as cameras and some editors use. Standard tables in a photo that names a camera suggest a re-save, except from phone makers known to save with them straight from the camera, which get a neutral note instead. Standard tables in the image beside non-standard ones in its EXIF thumbnail get a note too: other software probably saved the image again after the thumbnail was made. **Details** also say whether the JPEG is progressive and give its chroma subsampling. A JPEG stored in CMYK, the inks of print, is named as such instead, with a note that software saved it again, since cameras and phones save in RGB colours.
- **EXIF:** camera make and model, Software, date taken and last saved, each with its time zone offset when the file records one, orientation, the pixel size the camera recorded, and the GPS position, with altitude and GPS time when the file has them. GPS fields that hold only zeros show as no position, as phones write them when they have no fix. A photo whose camera data names a phone but has no GPS fields gets a note that browsers often remove the location when a photo is picked, and one with zeros a note that phones write them with no fix; neither says anything on its own. Exposure, ISO, focal length, artist, copyright and lens are not shown; the lens model appears only when you [compare two copies](#compare-with-another-copy). When the image's own pixel size differs from the one the camera recorded, a note says whether it was probably resized or cropped. When the photo was saved again more than two minutes after it was taken, a note says how long after, in minutes up to two hours, then in hours up to two days, then in days up to two years, then in years; with both offsets known, each date is read in its own time zone, so a phone that crossed time zones does not read as saved hours later. The note then quotes each date with its offset, so the clock times it shows add up. When it says it was last saved more than two minutes before it was taken, one of the dates is wrong, and a note says so and names the usual causes: a camera clock set wrong, a date changed by hand, or, when the file does not record both offsets, one date written in another time zone. A date the calendar does not have, such as 31 February, and a time zone offset outside −12:00 to +14:00 are shown as the file writes them, the offset marked as not read, and left out of both notes, so they cannot roll into another day or add hours. A GPS date the calendar does not have leaves the GPS time out. A JPEG with more than one EXIF block is read from the first, as browsers take its orientation from it, and a note counts the others. In HEIC, HEIF and AVIF files browsers turn the image by its irot and imir boxes and ignore EXIF orientation, so the **Orientation** row, the thumbnail check and the size note follow those boxes, and an EXIF orientation that disagrees is shown as not applied. A position comes with an **Open in map** link to OpenStreetMap, which opens in a new tab and loads nothing until you tap it.
- **EXIF thumbnail:** the small preview a camera stores. Padding bars of one flat level (black, grey or white) are trimmed when that makes the preview's shape agree better with the image's, so a product shot on a plain backdrop keeps its margins. The preview is compared with the image by shape and by content (a difference score on a 48-pixel grid). A different shape suggests a crop after capture; a different picture suggests an edit. A preview turned on its side is only a note: software that turns photos upright often keeps the old preview. Both previews are shown side by side.
- **XMP** CreatorTool and edit history, **JPEG comments**, and **PNG text chunks**, where Stable Diffusion, ComfyUI and other generators write their settings. A generator name that is also an everyday word, such as Gemini, Runway or Flux, counts in a Software field but not in a caption or comment. Company and app names that news captions often mention, such as OpenAI, ChatGPT, Google AI or Stability AI, count in a caption or comment only after words like "made with" or "generated by". The IPTC Credit is shown as its own row and read the same way, so Google's "Made with Google AI" names Google AI as the generator, while an agency byline names none. Photoshop's edit log (photoshop:History) and its list of document ancestors are shown too, as a note: they name the software used, not what changed. A depth map or second image that a phone stored in the XMP is named but not decoded. JPEG comments and the EXIF description and user comment are searched for generator names, and a finding quotes what it matched, but **Details** do not list them; for a PNG they list the names of its text chunks, and the time in its tIME chunk as **PNG modified**, in UTC: when the software that wrote the PNG says it last changed the picture, which is as easy to change as any other metadata. A PNG's Software chunk is shown as a **Software** row instead, labelled **PNG Software** beside a different EXIF one, and its Creation Time as **PNG created**, as a date when it reads as one. No date check uses it, since it is free text often set by hand or without a time zone. A description or comment in a PNG's EXIF counts as EXIF, not as a text chunk.
- **Extended XMP:** XMP too large for one JPEG segment continues in extension segments. Those the main packet names are joined in order, up to 8 MB, and the main packet's value wins where both have one. **Details** says whether the extension was read, and a field taken from it says so.
- **AI labels:** China's mandatory label for AI-generated content (GB 45438-2025), which the TC260 guide puts in XMP, is read under whatever prefix the file uses. A Label of 1 (AI-generated) is a lead like a generator name; 2 (possibly) and 3 (suspected) are told as weaker hints, and a ContentProducer is shown as the producer. EXIF from Black Forest Labs' FLUX code (Make "Black Forest Labs", or Software such as "AI generated;flux2") counts as a generator, not an editor.
- **Content credentials (C2PA):** a file that carries them gets its signature checked on your device; see [Content credentials and AI provenance](#content-credentials-and-ai-provenance).

A Software or CreatorTool field naming an editor, a thumbnail that disagrees with the image, or generator text in the metadata is a **lead**. Missing metadata is only a note: platforms and messaging apps strip it routinely.

Whoever made the file also wrote this text, and the file name. Before any of it is shown, control characters become spaces, and the characters that change text direction and hidden characters, such as a zero-width space inside a word or invisible tag characters, are removed. So a right-to-left override cannot turn a sentence around or disguise a file's extension, and a software name with a hidden character in it still counts as that software. More than four accents stacked on one letter are cut back to four, and a value with nothing visible left in it counts as missing. Very long values are cut short, and resting the pointer on a cut value shows it in full.

We ran it over 440 test images (193 generated, 247 genuine). The metadata named a generator for 47 generated images and for no genuine photo. Five genuine photos were flagged for an editor (Lightroom, Photoshop, GIMP), which is true and harmless. Only 17 genuine photos still named a camera: most files in that set, like the photos in [`examples/`](examples/), are re-encoded copies whose metadata was stripped. Of 25 files with an EXIF thumbnail, every matching thumbnail scored 0.11 or less (lead above 0.35); two genuine phone photos were flagged by shape, which a crop after capture explains.

On iPhone, the photo picker in the browser usually hands the page a JPEG converted from the HEIC original, not the camera's own file. The **File** finding then describes that converted copy. The app's file pickers ask for HEIC and HEIF by name, which lets iOS pass the original more often, and on iPhone, picking from **Files** rather than **Photos** keeps the original file.

**Limits:** metadata is trivial to edit, copy from another file, or remove. Its absence proves nothing, and its presence proves little: a matching thumbnail only shows that nothing changed after the thumbnail was last written, and many editors rewrite it.

#### Content credentials and AI provenance

Content credentials (C2PA) are a signed record that a camera, an editing app or an image generator can put in a file: who made it, with what, and whether it was generated by AI. OpenAI, Google (its Gemini image models, Pixel Camera and Photos), Adobe, Samsung and others sign their images this way. Anyone can write such a record, so it only counts if its signature checks out.

When the File check finds a C2PA box, the app checks it on your device with the reference validator, [c2pa-rs](https://github.com/contentauth/c2pa-rs) compiled to WebAssembly (from Adobe's `@contentauth/c2pa-web`), which runs in a background worker so the page stays responsive. In a JPEG, credentials too large for one APP11 segment are split over several, which the File check joins in order, counting a repeated one once. It checks three things: the signature is intact, the signer chains to the C2PA trust list, and the file still matches the fingerprint the credentials recorded. The trust lists come with the app as a dated snapshot: the official C2PA Trust List and its list of time-stamp authorities, plus the older Interim Trust List, which C2PA froze on 1 January 2026 and which the app reports apart from the official one. Each finding about the signer names the snapshot's date.

- **Signed as AI-generated by a signer on the trust list**, such as OpenAI or Google's image service: a strong lead, worded "Signed by OpenAI as AI-generated; the signature checks out." Credentials that say AI made only part of the picture, as with a generative fill, are worded "partly AI-generated". It is the one sign of AI the file itself can give with practically no false alarms. Credentials are easy to strip, though, so their absence proves nothing.
- **Signed by a camera or app on the trust list:** a note. The credentials say where the file came from; they don't prove the scene in front of the camera was real.
- **Changed after signing**, when the file no longer matches its fingerprint, or a part it signed separately is gone: a lead. Editing, converting or only rewriting the metadata with an app that doesn't update its credentials does this, and so do credentials copied from another file. It doesn't say what changed, or that the picture did. Pixel and Samsung motion photos lose their video when shared, which also reads as changed unless the phone signed the photo and the video as separate parts (a multi-asset hash, which the validator checks part by part, so a missing optional video is no failure); when the XMP marks a motion photo and no video follows the picture, the finding adds that the picture itself may not have been edited. A file that is cut off can't match its fingerprint either, so its credentials then read as present, not verified, rather than changed.
- **Signature broken**, when the credentials no longer match their own signature: a lead. Whatever they say can't be relied on.
- **Signer not on the trust list, or only on the interim list:** a note. Signature and file are intact, but who signed can't be confirmed, so what the credentials say is a claim. A signer added to the official list after the snapshot also shows up this way.
- **Certificate expired, or its dates not confirmed:** a note. Without a trusted time stamp showing the certificate was valid when it signed, an expired one leaves the signer unconfirmed, and for a signer on the list the card says only that the dates can't be confirmed, which is common with short-lived certificates.
- **The check could not run**, as when the device is offline before the first download, or the validator answers with a status this app does not treat as clear: the plain "present, not verified" reading, with the reason, and in the second case up to four of the validator's codes. Only the hash-mismatch codes count as changed, and only a mismatch of the signature or of an assertion's link to it as broken, so a fault in the checker never reads as tampering.

The checker downloads once, and only when a file carries credentials: about 3.4 MB over the wire (a 9.3 MB WebAssembly file that compresses to 3.3 MB, 55 KB of JavaScript and a 112 KB trust snapshot), from the app's own address. Like the AI models, each file is checked against a size and SHA-256 pinned in the code and kept in the browser's Cache API, so later files are checked offline. Nothing is uploaded and nothing is fetched from anywhere else: fetching remote manifests and certificate revocation (OCSP) is turned off, and the worker's network access is blocked. Credentials kept in the cloud rather than in the file are therefore not followed. Once the checker is loaded, a typical photo takes well under a second. A download that brings nothing for 20 seconds is given up, and a check that runs longer than 30 seconds is stopped; either way the credentials read as present, not verified.

C2PA updates its official list about monthly. `scripts/trust-snapshot.js` rebuilds the snapshot, and `npm test` shows a reminder (a "todo", not a failure) once it is more than 120 days old.

#### File formats

- **Read in full:** JPEG, PNG, WebP, HEIC, HEIF, AVIF, TIFF (and DNG), BigTIFF and GIF files. A GIF has no place for camera data, but XMP and content credentials in it are read. A file whose header the reader does not take, such as a HEIC or AVIF file with ftyp brands it does not know, a BigTIFF header whose offset size is not 8, or an Olympus ORF or Panasonic RW2 file, which starts like a TIFF but with the maker's own header, gets a File note that the metadata in this file could not be read, rather than one saying it has none. The note names the format as the **Format** row does: BigTIFF for such a BigTIFF header, TIFF for ORF and RW2.
- **Recognised and named:** BMP, SVG and JPEG XL files are recognised from their first bytes and named, whatever the file name says, but whether they open at all depends on the browser. Metadata in a JPEG XL file is not read, and the File finding says so rather than reporting none; a bare JPEG XL codestream, which has no place for metadata, is named as such. A browser that cannot open JPEG XL says so and suggests exporting a JPEG or PNG, since Safari opens it.
- **TIFF, HEIC and AVIF:** most browsers cannot open TIFF, Safari can. HEIC photos open only where the browser can decode them, as Safari can; elsewhere the tool says so and suggests saving or exporting it as JPEG first, since Safari on iPhone and Mac opens it as is. A browser too old for AVIF gets the same kind of message.
- **Camera RAW:** most browsers cannot open camera RAW files, so one that fails to open is named as camera RAW rather than as a TIFF or as no picture at all: "This browser can't open camera RAW files like this NEF. Export it as JPEG or PNG first." DNG, NEF, CR2, ARW and the other RAW formats built on TIFF are named from the file extension, and Canon's CR3 and Fujifilm's RAF from their first bytes, whatever the file is called. A RAW file is taken whatever type the browser gives it, from **Open**, a drop or a paste, and as the other copy to compare.
- **Animations:** an animated GIF, WebP or PNG, or an AVIF or HEIF image sequence, gets a note with its number of frames, since the checks look at the first frame only.
- **SVG:** an SVG opens as a drawing, not a photo. The checks look at it as the browser draws it, but grain and camera data do not apply. An SVG without a width and height has no size in pixels and is refused.

When a file cannot be opened, the message says why in plain words: it is empty, it could not be read, it is not a picture, its format is one this browser cannot open, it is a lossless JPEG or one with more than 8 bits per colour (valid, but most browsers cannot open them), it is too large, or it is damaged.

A file that ends early, as when a download or copy stops halfway, gets a File finding: **The file is cut off**. This works for every format read in full: a JPEG without its end marker, a PNG without its end chunk, a GIF without its trailer, or a WebP, HEIF or TIFF file whose own structure points past its end. The end marker of an embedded thumbnail does not count as the photo's own. A PNG whose picture data is complete but lacks only the empty end chunk, or a single-frame GIF that lacks only its last byte, is not counted as cut off; **Details** says so. An animated WebP cut only inside the EXIF or XMP chunk after its last frame still has every frame, so it is not counted as cut off either. The browser fills the missing part with grey or leaves it blank, and the checks only see what is there. This is a note, not a lead: the original file may be complete.

A file that is complete but has a wrong length or position inside its metadata, such as a broken JPEG segment, EXIF offset or HEIC box, gets a note that its metadata is damaged and partly unread, rather than one saying it has no camera metadata, and the **EXIF** row says it is damaged. Camera data, dates or software may then be missing because of the damage rather than taken out.

### AI generation (optional model)

The findings always include an **AI check** card. The first time, it says the check has not run and offers **Check now**, with the size of the download: two trained models download once from the app's own site and then run on this device. The first is [Community Forensics](https://arxiv.org/abs/2411.04125) (ViT-S/384, Park and Owens, CVPR 2025, MIT licence); the second is the image encoder of Google's [SigLIP 2](https://arxiv.org/abs/2502.14786) (ViT-B/16 at 224 pixels, Apache 2.0 licence). Each model's features go to a small classifier we trained on 2026 generators (GPT Image, Imagen 4, Nano Banana, Seedream, FLUX.2, Qwen-Image, HunyuanImage and others), and the two scores are averaged.

**How it works.** The first model reads the photo five times: once as a centre view (the photo reduced to 1024 pixels on its long side with a Lanczos filter, then to 440 on its short side, cropped to the middle 384 × 384), and once for each 384 × 384 corner at full resolution, where the finest traces survive. From each look it takes the network's internal summary after its 6th, 9th and 12th layers and its own verdict, 1,153 numbers. The centre's numbers and the average over the four corners, 2,306 in all, go into a logistic regression, a weighted sum, that gives one score. SigLIP 2 then looks once, at the centre: the same 1024-pixel image reduced to 256 pixels on its short side and cropped to the middle 224 × 224. It gives 3,072 numbers (the average of its patch tokens after its 6th, 9th and 12th layers, and its pooled embedding), which go into a second logistic regression. Each of the two scores is put on a common scale, using its mean and spread on 1,570 genuine photos held back for tuning, and their average is the score the card uses. The resizing reproduces Pillow's filters bit for bit, so the app sees exactly what the classifiers were trained on; a plain browser downscale would not, and in testing it moved several images across the threshold. SigLIP 2 ships with 8-bit weights, which changed no count on the hardest test set below. Six looks take a few seconds longer than one, more on an older phone.

The download is about 200 MB: 87 MB for the first model, 96 MB for the second, 15 MB for the WebAssembly runtime that runs them, and 37 KB and 50 KB for the two classifiers' weights. After that they sit in the browser's Cache API, and the check runs by itself on every image you open, once the automatic checks are done. When the browser will not keep them, as in some private browsing modes or when storage is full, the check still runs and adds a note that the models will download again on your next visit. Files already on the device are reused once their size and hash check out, so if an earlier version of the app left the first model and the runtime, only the second comes down, about 96 MB more. While the models download, the card counts the megabytes that have arrived out of the total, and says so when it reads them from this device instead. On mobile data or with Data Saver on, in browsers that report this (such as Chrome and Edge on Android, not Safari), the first press only asks whether to download, and a second, separate press starts it, so a double tap does not; when nothing more needs downloading, it does not ask. A download that stops partway keeps the files that arrived, and one that goes quiet for two minutes is ended with a message to check the connection. When part of the download is already kept, the card and its button say how many megabytes are still missing, and after any run that ends early they count again, or say that nothing more is needed.

On a phone, memory is the tighter limit, as each model needs a few hundred megabytes while it runs. So on an iPhone or iPad, or where the browser reports 4 GB of memory or less, the two never run at the same time: the first model runs and is closed before the second starts, and each is read back from the Cache API for the next photo rather than kept in memory, which makes each photo take a little longer. Elsewhere both stay loaded between photos. If the second model still doesn't fit, or can't start in this browser, the card gives the first model's result alone, against that model's own threshold, and says that only one model ran; until the page is reloaded, later photos then use the first model only. On an iPhone, running out of memory can end the page without any error. If that happens while the second model runs, the check keeps the first model's result, and after the page reloads the AI check runs the first model alone.

The models, the classifiers' weights, the runtime's WebAssembly file and its JavaScript module are all checked against their known size and a SHA-256 hash pinned in the code; a damaged saved copy is thrown away and downloaded again, and a damaged download is refused. When only the second model arrives damaged, the card gives the first model's result alone and says the second will be downloaded again on the next check. If the check cannot finish, its card says why in plain words, such as a download that stopped, a device that ran out of memory, or a model that would not start in this browser.

- A score at or above its threshold is a **lead**: the card says "Signs of AI generation". The threshold, 1.97 on the averaged score, was set so that at most 1.5% of the genuine photos held back for tuning score above it (0.5% until 13 December 2026, when the first model ran alone), and it comes with the second classifier's weights. The first model's own threshold, 1.01, set the same way, is used only when the second model can't run.
- Below the threshold it is only a note, and it says nothing about authenticity. The tool never says "looks real".
- Its card says studio portraits and headshots are its most common false alarm. After no signs it says where it is weakest: Adobe Firefly and Google's Gemini, and for Google's images **Check the watermark** is the better test. On an image under 512 pixels on its short side, smaller than any it was tested on, the AI check's page, its **Details** line and the saved report say that the result is weaker.
- The score is not a probability, so the card shows no number. Its **Details** say how far above or below the threshold the score fell, such as "1.03 above its threshold".

The card ends with **Check the watermark**. Images from Google's generators (Imagen, Nano Banana and the other Gemini image models), and OpenAI's since May 2026, carry an invisible SynthID watermark. There is no open tool to read it, so this app can't: only Google's [SynthID Detector](https://synthid.com/) and [OpenAI's verify page](https://openai.com/verify) can. The card links to both, in a new tab. Unlike this app, both need you to upload the file to them, and finding no watermark proves nothing: many generators add none, and heavy cropping or compression can remove it. The links are plain links, so nothing is sent to or loaded from those sites unless you follow one.

**Training data.** About 13,600 images: 5,273 AI images and 8,316 genuine photos, each re-saved once at a random size (768–1600 pixels on the long side) and JPEG quality (65–95), so the classifier learns traces that survive that, not file formats.

- AI images: [Rapidata's text-to-image human-feedback benchmark](https://huggingface.co/datasets/Rapidata/text-to-image-human-feedback-benchmark) (CC BY 4.0 for prompts and annotations; its card says the images themselves fall under each model provider's terms), 4,803 photorealistic images from more than 50 models, among them GPT Image 1.5 and 2, Imagen 4, Nano Banana, Seedream, FLUX.2, Qwen-Image, HunyuanImage, FLUX 3 and Grok; [a3xrfgb/gpt-image-mega-4k](https://huggingface.co/datasets/a3xrfgb/gpt-image-mega-4k) (CC BY 4.0), 250 GPT Image 1 images; and [winrisef/gpt-generated-image-collection](https://huggingface.co/datasets/winrisef/gpt-generated-image-collection) (MIT, as tagged by its uploader; the exact GPT model is unverified), 220 images.
- Genuine photos: 6,817 from Wikimedia Commons (camera photos under CC0, public domain, CC BY or CC BY-SA, many from hard cases such as night scenes, concerts, sport, press conferences and phone photos, plus about 700 retouched official portraits, museum objects, speeches and product shots, and about 1,900 skylines, interiors, places of worship, food, beaches, HDR and long exposures), and 1,499 from the [Open Images](https://storage.googleapis.com/openimages/web/index.html) validation set (CC BY 2.0, Flickr).
- No Midjourney images: none are available under a licence that allows this.
- Both classifiers were trained on these images. They are not redistributed here: the app ships only the classifiers' weights (2,306 and 3,072) with their scaling, which contain no images.

**How well it works.** The hardest and newest test is 414 images from Flickr and Wikimedia Commons: 149 AI images from the apps people use today (ChatGPT 60, Midjourney 21, Grok 20, Firefly 13, Copilot and Bing 12, Gemini 10 and a few others), from 51 uploaders, and 265 genuine photos of 14 kinds of difficult scene (animals, night sky, long exposures, macro, food, book pages, studio portraits and more). None of them was used in training. With both models it caught **115 of 149** AI images (77%, 95% interval 70–83%), including **48 of 60** ChatGPT images, 19 of 21 Midjourney images and 18 of 20 from Grok, and flagged **12 of 265** genuine photos (4.5%, 2.6–7.7%). Headshots and studio portraits are now the most common false alarm. Plan for about one false alarm in twenty on hard scenes. Firefly is still caught least often (2 of 13), then Gemini (6 of 10). These are the numbers the app shows, measured with the 8-bit SigLIP 2 model it ships. The second model and the way the two scores are combined were chosen on the training sources alone, without looking at this set. The first model alone caught 99 of 149 and flagged 14 of 265; its threshold was loosened on 13 December 2026, from 0.5% to 1.5% of the genuine tuning photos, after seeing both settings' results on this set (86 of 149 and 9 of 265 at the stricter one), so that part is no longer strictly blind. On two older Commons sets, re-saved as JPEG at quality 90, both models together caught **117 of 130** AI images (90%) while flagging **8 of 288** genuine photos (2.8%), and **92 of 99** (93%) while flagging **4 of 239** (1.7%); the first model alone caught 102 of 130 and 82 of 99 there and flagged 10 of 288 and 9 of 239. On genuine test photos from its own sources the pair flags 1.1% (22 of 2,033). Re-saving and screenshots also lower the scores. The plain Community Forensics model, as shipped before, caught 57 of the 99 AI images in the older set and 2 of the 8 GPT Image files, and flagged 2 of its 239 genuine photos.

#### A pixel-level check we tried and did not ship

Generators that decode through a VAE or upsampler often leave a faint periodic grid in the finest detail, visible as peaks in the Fourier spectrum of the noise residual. We measured this on 338 Commons images and 9 original files.

On AI images kept at their original size it caught between a fifth and a third, but it also fired on genuine photos that had probably been resampled by the phone or an editor (a Samsung phone photo, a Panasonic photo edited in Shotwell, a Nikon press photo): 2–3 of the 21 genuine photos we had at their original resolution, far above the 2% we allow. Phone zoom and editors resample photos in the same way generators do. Resizing and recompression also wipe the grid out (one JPEG re-save at quality 90 cut detections from 29 to 10 of 74).

## Mark it yourself

Shadows, reflections and your own lines are marked by hand. Choose **Mark it yourself** under the findings, then **Shadows**, **Lines** or **Reflections** at the top (keys `S`, `L` and `R`). **How to mark**, below the list of marks, repeats the steps below. It opens by itself while the open check has no marks. Once you close it by hand, it stays closed on this device.

Once a check has enough marks to be tested, and again whenever its answer changes, the hint over the photo says how it came out, such as "All 3 shadows fit one light." When you go back, what you marked appears as a finding card of its own.

Shadows and reflections stay manual on purpose. Deciding which shadow belongs to which object needs an understanding of the scene, and one wrong pairing is enough to flag a genuine photo (see the [worked examples](#sample-case-and-worked-examples)).

### Shadows

1. Click the tip of a **shadow** first, such as the shadow of a post's top or of a roof corner.
2. Click the exact point on the **object** that made that shadow tip, such as the top of the post.
3. Repeat for three or more different objects, ideally spread across the picture. Pairs that lie along one line count as one.
4. If a shadow is soft or you are unsure of the match, widen its tolerance with its slider. A cast shadow starts at ±3° and an attached one at ±5°; the slider goes up to ±30° in half-degree steps.
5. No crisp cast shadow? Switch from **Cast** to **Attached** (key `A`) and mark where light turns to shade on an object itself, such as the side of a face, a ball or a building corner: click a point on that boundary, then click well away from it, into the lit part.

A match whose two points sit on one spot has no direction, so it does not count. When the shadows agree, the **Shadows** finding shows in green where the light can be. If that area lies far off the photo, the finding frames the shadows and an arrow points towards the light.

### Your lines

The automatic groups do not stop you from checking edges by hand:

1. Find edges that are parallel in the real world: the two sides of a road, rows of tiles, window ledges, the top and bottom edges of a box.
2. Click both ends of each edge. Edges that run the same way go in one **group** (**New group** starts another); use at least three per group, along different edges, since pieces of one edge count as one line.
3. Tick **On ground** for groups that lie on the floor or ground. Each group's edges run towards one point, its vanishing point; for groups on the ground, these points must all sit on one horizon.

Groups are lettered A, B, C, …, then AA, AB, and their lines A1, A2 and so on. The letters G, P, R, S and V are skipped, because grain areas (G1), perspective areas (P1), reflections (R1), shadows (S1) and automatic groups (V1) use them. Each group gets its own colour; past six groups the colours come round again with dotted lines.

### Reflections

1. Pick one flat reflecting surface: a mirror, a shop window, or still water.
2. Click a sharp point on an object, then the same point in its reflection.
3. Repeat for at least three objects reflected in that surface. Pairs that lie along one line count as one.
4. Each reflection starts with a tolerance of ±2°; where it is blurred, widen it with its slider, up to ±15° in half-degree steps.

### Adjusting and removing marks

- **Select or move a point:** a click or tap on a point selects it without moving it; the point only moves once you drag it a few pixels (about 10 for a finger, 4 for a mouse). A finger may land a little farther from a point than a mouse and still take it. On a touch screen, touch and hold empty space to aim a new point with a magnifier.
- **Cancel by letting go off the photo:** letting go over a bar, the sheet or a button cancels a held aim, so no point is placed, and puts a dragged point back where it was. A drag that is interrupted, for example by a context menu or the window losing focus, also puts the point back. A point dropped onto the other end of its own mark goes back where it was, since a mark needs two separate ends.
- **Snap to edges** (key `E`, on by default and remembered on this device) moves a placed or dragged point onto the centre of the strongest edge pixel within about 8 screen pixels, with nearer pixels favoured. Zoomed in far enough to see single pixels, it no longer snaps, and zoomed far out on a very large photo it looks at most 96 photo pixels away. Where there is no clear edge, the point stays where you put it.
- **Pan and zoom:** drag empty space or scroll with two fingers on a trackpad to pan; pinch, or ⌘/Ctrl + scroll, to zoom. A mouse wheel zooms. The browser does not say which device scrolls, so a wheel is told by its whole steps, at any browser zoom; if a wheel pans instead, hold ⌘ or Ctrl. Panning always leaves some of the photo in sight, and zooming out stops at half the fitted size.
- **Labels:** near the buttons or the edge of the screen, a mark's label moves to the other side of its point.

To remove one mark, select it by clicking or tapping one of its points, then press `Delete`, tap the bin button beside Undo and Redo, or use × in its row under **Your shadows** or **Your reflections**. Lines have no rows of their own, so a selected line gets a button such as **Remove A3** in its group's row; × beside a group removes the whole group. Each removal is one step that Undo brings back. A shadow or reflection pair marked the wrong way round can have its two ends swapped with `X` or the swap button (⇄) beside the bin; when the check thinks one pair was marked backwards, the hint suggests it and selects that pair.

Under **Detected lines**, × leaves a detected group out of the test (Undo brings it back with its **On ground** tick), and **Detect again** finds the groups afresh. Its **On ground** ticks go back on the new groups that point the same way, and a tick that matches no group is named in a message.

**Clear all marks** removes every mark at once; **On ground** ticks on detected groups stay. A pill then says what went, such as "4 shadows, 6 lines cleared", and offers **Undo** for a few seconds, staying while its button has keyboard focus or the mouse rests on it. That button, or `Cmd+Z` (`Ctrl+Z`) while the pill shows or while you are marking, brings the marks back with their groups, tolerances and **On ground** ticks.

## Compare with another copy

If a reverse image search turns up another copy of the photo, perhaps an earlier one, choose **Compare with another copy** under the findings and pick it (or drop or paste it while the compare page is open). Both copies are lined up on this device, nothing is uploaded, and the page says:

- **whether they line up**: the same picture, the same at another size, mirrored, a different crop (with the other copy's frame drawn as a dashed outline), or probably not the same photo;
- **which areas differ** by more than re-saving explains, outlined on the photo as C1, C2 and so on, up to C9; each row zooms to its area, and **Other copy** shows the other copy lined up in place, to flip between the two;
- **what the files say** differently: format, size, JPEG quality, camera and lens, software and creator tool, dates, GPS, thumbnail, editing history, credentials and any generator named;
- **which looks earlier**, from its size, how much of the scene it shows, its camera data and quality and whether it names an editor. One copy is named only when it leads clearly, and it is a hint, not proof: metadata can be copied, and a copy can be enlarged.

How: each copy is drawn upright at 512 pixels on its long side. Copies of the same shape are compared on a 48-pixel grid, as with the EXIF thumbnail; otherwise one copy is searched for inside the other at 17 sizes from half to full width, by normalised cross-correlation on a 64-cell grid, refined on finer grids. A copy that doesn't line up is tried again turned a quarter turn each way and upside down, and the page says when the other copy is turned. When nothing lines up, a tighter crop is looked for at 12 more sizes from a fifth to half of the width, with stricter tests, since a small patch fits in more places by chance; a match the usual search follows under half the width must pass them too, unless it ends just under half and passes the usual tests. A crop the usual search finds is also accepted only when the parts of it that have detail of their own match inside, or the parts that don't sit together as an edit does (which the difference map then shows), so two different objects with the same outline on a plain background don't count as a crop. The overlap is then compared on a 256-pixel grid (for a crop under half the width, fewer, down to 64, when the smaller copy's overlap has fewer pixels) in 8-pixel blocks, after matching brightness and contrast and allowing a one-pixel shift; a block counts as different when it stands well clear of the rest (six robust spreads above the median, and at least 4 levels), so a JPEG re-save or a levels change does not light up. When only one copy is black and white, the two are compared by brightness alone, so the missing colour does not light up, and the page says the colour was removed.

Cut values in the metadata list show their full text when the pointer rests on them. Once a comparison is ready, the row under the findings and the File finding's **Open the comparison** button open it again instead of asking for a file, and **Choose another copy** on the compare page picks a new one.

Limits: areas smaller than about 3% of the width are missed, and an edit made to both copies is invisible. Crops down to a fifth of the picture are found when the copy is not also turned or mirrored; a tighter crop, a tilt, a change of perspective or a photo of a screen can't be lined up. A copy left with under 16 pixels on its short side at 512 pixels long, such as a thin strip, or one that is almost a single flat colour, can't be compared at all, and the page says why. Platforms strip metadata, so missing fields mean little. HEIC photos open only where the browser can decode them, as Safari can, and an iPhone's photo picker may hand over a converted copy. The comparison is not part of the report, **Save analysis** or **Copy as text**, and opening another photo clears it.

## Keyboard shortcuts

- `P`, `G` and `F` open the Perspective, Grain and File findings.
- `S`, `L` and `R` open marking for shadows, lines or reflections.
- `A`, while marking shadows, switches between a cast and an attached shadow.
- `N`, while marking lines, starts a new group, and `[` and `]` select the previous or next group.
- `E` turns **Snap to edges** on or off.
- `Esc` cancels a half-made mark, or puts back a point being dragged or picked up from the keyboard. Otherwise it goes back, closes the examples or the walkthrough, or lowers a full-height sheet to half.
- `Delete` (or `Backspace`), while marking, removes the selected mark, or, on a tolerance slider, that slider's mark.
- `X`, while marking, swaps the two ends of the selected cast shadow or reflection pair, or, with nothing selected, of the pair the hint names.
- `Cmd+Z` (`Ctrl+Z`), while marking, undoes the last change to the marks: a placed, moved or removed mark, a new group, a removed detected group, an **On ground** tick, a tolerance, **Clear all marks** or a loaded analysis. With a match or line half made, it first drops that first point. A step that would change nothing now, such as a tick on a detected group that **Detect again** has since replaced, is skipped, so every press does something.
- `Shift+Cmd+Z` (`Shift+Ctrl+Z` or `Ctrl+Y`) redoes it. The Undo and Redo buttons by the zoom buttons do the same.
- `+` (or `=`), `-` and `0` zoom in, out and fit.
- `←` and `→` step through the sample case's walkthrough.
- In a window under 760 pixels wide, where the findings sit in a panel at the bottom, `↑` and `↓` (or `Page Up` and `Page Down`) on the panel's grip raise or lower it one step.
- On the photo while marking, the arrow keys move a crosshair (`Shift` further, `Option` or `Alt` finer), and `Enter` or `Space` places a point or picks up the point under it to move it.
- `?` lists every shortcut, and so do the **Keyboard shortcuts** buttons. The list has a **Use single-key shortcuts** switch, kept between visits and shared by open tabs, for people who use speech input. Turned off, letter and symbol keys, `?` included, do nothing, buttons stop naming their keys, and the list marks those keys as off; undo, redo, `Esc`, the arrow keys, `Delete` and, on the photo, `Enter` and `Space` keep working.

Marking with the keyboard alone is described under [Accessibility](#accessibility).

## Sharing a result

Under **Save** (**Share and save** where the browser can share files), below the findings, are the ways to keep a result. All are created in the browser. Nothing is sent anywhere.

### Save report

**Save report** saves a PNG: a one-page report that gives the answer first, then the photo with your own marks and the marks of any automatic finding worth a look, then every finding, worst first, in plain words with the technical wording under it. With very many findings, every finding is still listed, but each one's technical lines are cut short, ending with how many more were not shown.

Under the findings, a line says what was not checked: the hand checks nobody marked ("Not checked: Shadows, Reflections (nothing was marked).") and the AI check when it gave no answer ("AI check (not run)", "AI check (could not run)", "AI check (still running)" or "AI check (the browser used can't run it)"). When the report includes shadows, lines or reflections, a note under the photo names the ones marked by hand by whoever made the report and warns that a misplaced mark can make a genuine photo fail. The report calls the lines card **Marked lines**, since its reader did not draw them, and says "The marked lines agree." where the screen says "Your lines agree." The Shadows and Reflections cards say "The marked shadows fit one light." and "The marked reflections fit one flat surface." on screen and in the report alike, since a pass speaks only for the marks, not the whole photo.

At the foot are the file name, the image size, the image's full SHA-256 fingerprint ("SHA-256 of the file checked:", all 64 characters, in a monospaced font so it can be compared with `shasum -a 256`), when the report was made and with which version of Photo Physics, a link to the tool, and a last line: "Leads are not proof. A clean result does not prove a photo is genuine." It is made for attaching to a fact-check or filing with a story, so its wording stands on its own: an AI check that has not run reads "Not run.", one that failed reads "Could not run.", one still running or waiting to run reads "Still running.", and one the browser used can't run reads "The browser used can't run it."

The file is named after the photo, and letters from any script, such as Greek or Japanese, are kept; leading dots are dropped, so the file is not hidden. Where the browser can share files, as on most phones, **Share** sends the same PNG through the system share sheet. While the automatic checks are still running, neither one starts: the app says "Wait for the checks to finish, then save the report." (or share), since a half-finished report would read as a verdict.

### Copy as text

**Copy as text** puts the same report on the clipboard as plain text, to quote in a write-up, search or read with a screen reader: the answer, the note on hand marks, every finding with its technical lines, what was not checked, and the same footer, ending with a suggestion to look for earlier copies with a reverse image search. When the file has a GPS position, the footer adds a line such as "Location: 52.5200° N, 13.4050° E (from the file's GPS data)". Only the text has it: the report picture, which is the one usually shared, never shows where a photo was taken. Like the report, it waits until the automatic checks have finished. Where the browser cannot copy, the text is saved as a .txt file instead.

The report and the text name a likeliest odd mark only when there is exactly one candidate; when several marks could each be the odd one out, they do not pick one and usually list them. Any tolerance that differs from its default as the report shows it, to one decimal, is stated with the default beside it, such as "S3 was checked with a wider tolerance of ±20° (default ±3°)." Line groups the app found itself appear under Perspective as detected groups (V1, V2, …), apart from the lines a person drew, which appear under Marked lines.

### Save analysis

**Save analysis** saves every mark and tolerance in a small, versioned JSON file (`photo-physics/1`), with each group's name and colour, and which detected groups (V1, V2, …) you ticked **On ground**. It also holds the photo's file name, pixel size and SHA-256 fingerprint, and when it was saved, but not the photo itself, so whoever you send it to needs the photo too.

- The detected groups themselves are not saved, since detection runs again on the photo. Once it has finished, those ticks go back on the detected groups that point the same way, and one that matches no group is named in the message.
- Each point also keeps the zoom it was placed at, so [short marks](#short-marks) get the same allowance on any screen.
- Lines have no tolerance slider and the app always saves 1°, so a line tolerance read from a file is kept between 0.5° and 5°. Shadow and reflection tolerances are brought into their sliders' ranges and onto their half-degree steps.

**Open a saved analysis** loads it back onto the same photo so you or a colleague can check and continue the work. Loading is one step in the history, so Undo while marking brings back the marks that were there before.

The message says what was compared: the fingerprint, or the image size for a file that has no fingerprint, and whether it matches.

- On a resized copy of the same photo, with the same shape to within 1%, the marks are scaled to fit and the message says so.
- On an image of another shape the marks stay as saved, and the message asks you to check that they line up.
- A file that names neither says so, and asks you to check that the marks line up.
- A file saved by a newer version (`photo-physics/2` or later) is not read, and the message asks you to reload the page while online, which updates the app.
- A fingerprint that is not 64 hexadecimal digits, or a width or height that is not a positive number, counts as missing, so the message never claims a match or a mismatch from it.
- A file that is not an analysis, or a damaged one, gets a plain message instead. A point with a coordinate beyond 1,000,000 pixels counts as damage.
- So that checking stays quick, a file over 5 MB is not read, and one with more than 500 shadows, 40 reflections, 200 line groups, 30 lines in a group, 300 lines in all or 64 **On ground** ticks on detected groups is refused with a message. Marking by hand stops at the same limits, with a message, so a saved analysis always opens again.

## Accessibility

The photo and its marks are pixels on a canvas, so a screen reader gets them in words instead. The photo is named, along with the finding it is showing, and the marks are listed as text (S1, A2 and so on) under the finding's **Details** and under **Mark it yourself**. The answer, the AI check's progress and result, and short messages such as cleared or removed marks are read out as they change, without moving focus. Undo and Redo say what they changed, such as "Undone: S4 added." On a finding's page each technical line is read with its status, such as "Looks consistent" or "Worth a closer look". On the compare page the photo's description follows the area you pick, which the list marks as the current one with a tinted bar, so the choice does not rest on colour alone. The tolerance sliders read their value in degrees, and when the checks finish and redraw the findings, keyboard focus stays on the button or link it was on, or moves to the finding's title when that button is gone. A new version of the app is announced when it is ready to load.

Reading the findings, opening cards and saving a report or analysis work from the keyboard, and so does marking:

- In **Mark it yourself** the photo is in the tab order. With keyboard focus it shows a small crosshair in the middle of the visible part of the photo. The crosshair appears only with keyboard focus, so clicking and touch work as before.
- The arrow keys move it 4 screen pixels at a time, 40 with `Shift` and 1 with `Option` (`Alt`), and the photo pans when it nears the edge.
- `Enter` or `Space` places a point there exactly as a click would, edge snapping included.
- On an existing point, `Enter` or `Space` picks it up instead. The arrow keys then carry it with the crosshair (`Shift` for bigger steps), and `Enter` or `Space` puts it down, as one step for Undo. `Esc`, leaving the photo or a click puts it back where it was.
- Each point is read out briefly, such as "Shadow point placed. Now the point that casts it." or "S4 added.", followed by the check's result when it changes, or by "S4 disagrees with the others." when the new mark is flagged.
- `Esc` cancels a half-made mark and `Delete` removes the mark just placed.
- `S`, `L` and `R` switch checks without leaving the photo and say which one is open, and `E` and `A` say the new setting.

The walkthrough's steps are read out as the arrow keys move through them ("2 of 5. Shadows"), and when it closes with focus inside it, focus moves to the first finding rather than being lost. Pressing **Clear all marks** from the keyboard moves focus to the pill's **Undo**, and when the pill goes, back to the photo.

On touch screens, buttons, sliders and links are at least 44 pixels tall.

In a phone-sized window (narrower than 760 pixels) the findings sheet can sit at its lowest height, where only the top of the panel, such as the answer or a finding's title, is on screen. What lies below it is then out of reach for `Tab` and screen readers, so focus never lands on something hidden. The sheet's handle is the way in: it is a button, `Enter` or `Space` moves it to the next height, and the up and down arrow keys raise or lower it one step, with the new height read out. At half height, tabbing to something below the screen opens the sheet fully.

With reduced motion turned on, zooming to a finding fades instead of moving, the sheet settles without a spring, and buttons no longer move when pressed. With increased contrast, text, borders and focus rings are stronger and the bars and sheet are solid, as they are with reduced transparency.

## Install, offline use and browsers

After the first visit the app works offline, installed or not. To install it, use **Share → Add to Home Screen** on iPhone or **Install** in Chrome or Edge; it then opens like an app. The AI check's models and runtime are downloaded only when you press **Check now**, and the checker for content credentials the first time you open a file that has them; both work offline after that. The AI check's runtime code is stored by the service worker, so if you press **Check now** during the very first visit, before the app has stored itself, the AI check works offline only after one more visit with a network. Full-size example photos and their saved analyses stay available offline once you have opened them, also when you open one in a tab of its own.

Safari on iOS may clear a site's stored data, the saved AI models included, when the site has not been used for about a week; a copy added to the Home Screen is exempt. The models then download again the next time the AI check runs. If the browser clears the app's offline copy, the next visit with a network stores it again.

Online, the app asks the server for fresh files each time, so a new version is found on the next visit, and a page that loaded it simply runs it, with no prompt. A new version is kept for offline use only once all of its files have arrived. A page still running an older version, such as one left open in another tab, shows a small **Updated, reload** pill in the top bar instead. Until it reloads, it keeps using the version it started with, so old and new parts never mix; without a tap, the new version takes over the next time you open the app. A page you come back to with the browser's back or forward button checks that its version is still stored, and shows the same pill if it is not. A tap reloads the page, so with unsaved changes to the marks the first tap only warns, and a second tap within a few seconds reloads. Where the browser stores nothing for the site, as in some private windows or on a full disk, the app still runs online, just not offline.

On Android, the installed app appears in the share sheet: share a photo from the gallery to Photo Physics and it opens there, as if picked with **Open**. In Chrome or Edge on a computer, the installed app can also open photos with the system's **Open with** menu, which offers it for JPEG, PNG, WebP, HEIC and AVIF files, the types it registers; for a GIF, TIFF, camera RAW or other file, use **Open** or drop it on the page. Both open one photo: of several shared or opened together, only the first opens, so to compare two, drop both on the page or use **Compare with another copy**. iOS and iPadOS support neither, so on an iPhone use **Open**, or drop or paste the photo.

If the page does not start, as can happen while an update is still arriving, it fetches its scripts again and reloads once. If it still does not start, a short message with a **Reload** button appears instead of a blank page.

It runs in current Chrome, Edge, Firefox and Safari, and in Safari on iOS and iPadOS 16.0 or newer. The content-credentials check uses only WebAssembly features Safari has had since version 15; where it cannot run, the File finding says so. The AI check needs WebAssembly SIMD and shared memory, and OffscreenCanvas, which Safari has from 16.4; in an older browser its card says so, nothing is downloaded, and the other checks work as usual.

## Large photos

Photos larger than about 16 megapixels, such as the 24 MP photos recent iPhones take, are too big for one canvas in Safari, so some checks work on a reduced copy. So are very wide or tall photos, such as panoramas, with a side over 16,384 pixels, since Chrome and Firefox refuse a canvas side over 32,767 pixels:

- The AI check works on a copy reduced to 16 MP. Its centre view is shrunk much further anyway, but its four corner tiles, which it reads at full resolution, then come from the reduced copy and see a little less detail than they would in the original.
- Grain is measured on a reduced copy, which smooths some grain away. Its **Details** say at what size, and a Grain card that calls the photo clean says so too.
- Line detection reads the photo at full size in strips before shrinking it, and edge snapping reads small windows at full size, so neither is affected.

On screen, a photo of more than about 6 MP is drawn from smaller copies made once when it opens, because drawing the full photo again can take half a second each time. There is one of about 3 MP, roughly a phone screen, and for photos over 16 MP also one of at most 8 MP. Zoom in further than a copy has detail and the next larger one, or the full photo, is drawn instead; the checks, edge snapping and close zoom always use the full photo.

A phone can still run out of memory on a very large photo, and the browser then closes the tab without a word. The app notes each photo while it opens and clears the note once the automatic checks finish. If the note is still there the next time the app starts, it says so calmly, for example "The last photo (8064×6048) may have been too large for this device's memory. Try a smaller copy, or a computer."

Even very large photos, such as a 60 MP scan, leave the page usable while the checks run. Line detection and the grain check read the photo in short slices and let the page respond in between, and opening another photo stops the work on the old one.

## When the check can mislead

- **More than one light:** lamps plus daylight, or flash plus a window.
- **Soft or overcast light:** shadows have no clear tip. Use wide tolerances or skip them.
- **Wrong matches:** pairing a shadow point with the wrong object point will make a real photo look fake. Pick corners and tips you can identify with certainty.
- **Short marks:** a point is only exact to a pixel or two on the screen, which turns a short mark a lot. The checks allow for that ([Short marks](#short-marks)), so short marks say little. Mark longer shadows, edges or reflections, or zoom in before placing the points.
- **Uneven surfaces:** shadows falling across steps, walls or curbs bend.
- **Curved or rippled reflecting surfaces:** the reflection check assumes one flat mirror, window or still water.
- **Strong lens distortion:** wide-angle and fisheye images bend straight lines, which upsets the perspective check. The automatic check corrects a clear, simple bend when there are enough long edges; fisheye images, wavy (moustache) distortion, crops off-centre and lines you draw yourself are not corrected. Prefer edges near the centre.
- **Things that are not really parallel or flat:** old buildings, sagging roofs and sloping streets break the rules honestly.
- **The angles are approximate.** The horizon test assumes the image centre is the optical centre, which is untrue for cropped photos; give it some slack.

## How it works

This section covers the geometry behind the hand-marked checks. The app has a shorter illustrated version at [how-it-works.html](https://unicornkiller42.github.io/photo-physics/how-it-works.html).

### Shadow geometry

In the image, a point on a cast shadow, the point on the object that casts it, and the projected light source lie on one straight line. That holds for any camera position and any light, including the sun.

Because no one can click two points perfectly, each match becomes a **wedge**: the light must lie within the match's tolerance (±3° unless you widen it), or a little more for a [short mark](#short-marks), of the line from the shadow point through the object point. Every wedge is the intersection of two half-planes, so the question "is there one spot inside every wedge?" is a small linear feasibility problem. Photo Physics solves it exactly by clipping a very large square (20 million pixels across, so even the sun's distant projection fits) with every half-plane.

- **Light behind the camera.** Its projection lands on the opposite side, which flips every wedge. The photo is consistent if either the normal or the flipped wedges share a point. The green area then marks where the shadows point, which is opposite the light, and the arrow is labelled that way. Near-parallel shadows, as from a distant sun, often fit both; the result then says the light can be in front of the camera or behind it, the arrow names both, and the green area shows where it can be if in front.
- **Smallest conflict.** When there is no common point, a deletion filter removes matches one at a time while the rest still conflict. What remains is a set in which every match is needed for the contradiction. If it has more than two matches, and there are no more than 20 in all, every pair and then every triple is tried in case a smaller set also conflicts. These are drawn in red.
- **Attached shadows.** Where light turns to shade on an object's own surface, the surface faces at right angles to the light, so the light must lie on the lit side of that boundary: a half-plane. With a tolerance, the boundary may turn by a few degrees either way; the union of those half-planes is exactly the union of the two extreme ones, so each attached shadow splits the search in two and the solver checks every combination.
- **Odd one out.** With four or more matches on different lines, the tool also tries leaving out each match alone. If exactly one removal makes everything agree, that match is named as the likeliest culprit.

A match whose two points sit on one spot, or that has a coordinate that is not a finite number, constrains nothing and is left out, so it can neither pass nor fail the test. The solver is plain JavaScript with no dependencies ([`src/solver.js`](src/solver.js)) and has unit tests.

### Short marks

A point can only be placed to within a pixel or two on the screen, and a photo is usually shown smaller than it is, so the shorter a mark, the less its direction is known. For shadows, reflections and drawn lines, each point may be 1.5 screen pixels off at the zoom it was placed at. The angle this makes, atan(both allowances / length), is combined with the mark's tolerance as the root of the sum of squares. A shadow 1,000 photo pixels long, placed with 4 photo pixels to a screen pixel, is checked at ±3.1° instead of ±3°; one 120 pixels long at ±6.5°. Drawn lines start from a smaller tolerance, so they notice it more: at the same zoom, a line 1,000 photo pixels long is checked at ±1.2° instead of ±1°, and one of 400 at ±2.0°.

The zoom is kept with each point and saved with the analysis (`px`, photo pixels per screen pixel), so the answer does not depend on the screen that opens it. Marks without it, such as those in older files, count as placed with the photo's longer side shown 1,000 pixels long. An allowance is never below that of one photo pixel to a screen pixel, nor above that of the longer side shown 200 pixels long.

A real test needs three marks at least ten times as long as their allowance, which is about 30 pixels on the screen. Marks along one line count once, and lines that miss the point do not count. With fewer, agreement is not called a pass: the finding says the marks are too short to test, and a group of three or more such lines stays out of the horizon test. Two lines are never a test of their own, so a group of two still gives the horizon test its meeting point, however short they are. Marks that disagree are still reported.

When enough marks are long, the check passes on those alone. The finding and its card then count only the marks long enough to test, name each shorter one, and say that nothing is known about it until it is marked again zoomed in.

### Vanishing points and the horizon

Lines that are parallel in the world meet at a single **vanishing point** in the image. For each group, Photo Physics finds the point that best fits all the lines (a least-squares fit in homogeneous coordinates, computed on centred and scaled coordinates for numerical stability) and measures how many degrees each line misses it by.

A line that misses by more than its tolerance (1 degree for every line you draw; a saved analysis may carry another, kept between 0.5 and 5 degrees; a [short line](#short-marks) gets more) is marked. If that point leaves some lines beyond their tolerance, it then looks for any point that every line meets within its tolerance, since the best-fit point can sit slightly off in an honest group; the group only fails when no such point exists.

A group is tested once it has three lines; a line whose two ends are the same point has no direction, fits any point, and does not count, and neither does a line with a coordinate that is not a finite number. Lines that lie too close to one line, such as pieces of one edge or edges a few pixels apart, fit any point along it, so they cannot fix a vanishing point either: such a group is not tested, and is left out of the horizon test, until edges farther apart are added.

With four or more distinct edges, it refits without each line in turn; a line whose removal makes the rest agree is named as the likeliest odd one out, ranked by how badly it misses the others' vanishing point. When one line is named as the odd one out, every line is judged again against the point the others agree on, so a single bad line cannot make good ones look wrong. If the odd one out then fits that point too, the group passes.

Edges that are parallel in the world meet beyond both ends of every drawn line, or not at all. So a group of your own whose lines meet partway along one of them, more than 5% of its length (and at least 3 pixels) inside both ends, fails even though the lines meet, and the finding names the lines the point falls inside. Detected groups are not tested this way.

Directions that lie in one plane have vanishing points on one line. For the ground, that line is the **horizon**. With three or more groups marked **On ground**, the tool checks that their vanishing points are collinear, measured as an angle seen from the image centre: each may miss the horizon by up to 1.5°, whatever tolerance the lines themselves have.

Groups that point nearly the same way, such as two kerbs of one street marked as two groups, have vanishing points too close together to fix a horizon: any line through them fits. So two vanishing points must lie more than twice that 1.5°, so 3°, apart before a horizon is drawn, and the test needs three that are all that far apart; until then the finding says which groups point the same way and asks for one that runs in another direction. With four or more, it can again say which group is the odd one out, and draws the horizon the others agree on. That needs exactly one such group: when leaving out any one of several groups would let the rest agree, as happens when all of them sit a little off, the finding lists those groups, names none of them as the odd one out, and draws the horizon in red.

See [`src/perspective.js`](src/perspective.js).

### Reflection geometry

On a flat reflecting surface, each point and its reflection are joined by a line perpendicular to the surface. All those lines are parallel in the world, so in the image they meet at one point, exactly like a group of parallel edges (O'Brien and Farid, 2012).

Photo Physics fits that point and flags reflections that miss it by more than their tolerance (±2° unless you widen it), or a little more for a [short pair](#short-marks), using the same robust fit as the perspective check, so a pair with both points on one spot does not count, and pairs whose lines lie too close to one line wait for pairs farther apart. When the camera looks level across still water, the point is infinitely far away and the lines run parallel, which one flat surface also gives.

The lines also have a direction: every reflection lies beyond its object, on the same side of the surface, so every line from an object to its reflection heads the same way, all towards the meeting point or all away from it. A pair that heads the other way fails even when its line meets the point. It was marked reflection first, or the reflection belongs to another surface; one such pair among four or more is named as the likeliest odd one out. Because objects and reflections are both in front of the camera, the meeting point lies beyond every reflection or behind every object, so a pair whose line meets it between its two points is flagged as well.

## Run it locally

It is a static site. Serve the folder with any web server, for example:

```bash
npx serve .
```

Run the tests (Node 20 or newer):

```bash
npm test
```

There is no build step, so the browser runs the source as written. One test scans `src/` and `sw.js` for syntax and built-ins that Safari 16.0 lacks, such as regex lookbehind, and names the file and line of each.

Only the modules the first screen needs load with the page; the analysis, report, metadata, sample and AI modules are loaded with `import()` when first wanted. The service worker still caches all of them, so the installed app works offline, each page with the modules of its own version. That includes `src/c2pa.js`, the content-credentials check, which loads only for a file with credentials; its validator is downloaded and cached the first time it is needed.

The service worker names its cache after a hash of every file it caches, so a change to any of them needs a new stamp, or the tests fail and say so:

```bash
node scripts/shell-version.js --write
```

A page keeps the version it started with: modules it loads later come from that version's cache, never a newer copy, so old and new code never mix. A new version installs only once every file it fetched matches its stamp (and `src/version.js` names it), so a deploy that is only partly out is refused and tried again at the next update check; the **Updated, reload** pill offers it. The AI check's worker is pinned to its page's version in the same stored note as the pages, so a service worker restart does not lose it, and a page restored from the back/forward cache names its version to the service worker again. A test checks that the `modulepreload` links in `index.html` list exactly what `src/app.js` imports statically, so a module meant to load later cannot slip back into the first load.

The content-credentials checker in `vendor/c2pa-web/` is `@contentauth/c2pa-web` 0.17.5. `scripts/vendor-c2pa.js` builds it from the package fetched with `npm pack` into an empty scratch folder (never `npm install`, so no install script runs): it folds the library's two small dependencies into one module with no imports, since iOS 16.0 has no import maps, and pins the sizes and hashes in `src/c2pa.js`. `scripts/trust-snapshot.js` does the same for the trust lists. The steps are at the top of each script. `test/c2pa-real.test.js` runs the real validator in Node on a signed sample file.

Two tests in `test/metadata.test.js` run over local photo sets that are not in the repository. They are skipped unless `PHOTO_SETS` points at a folder that holds `photos-raw/` and `texture-raw/`, or `research/evalset2/raw/`:

```bash
PHOTO_SETS=/path/to/sets npm test
```

`test/e2e-real.test.js` runs the AI check's real worker code with the real runtime and both real models on four research photos, through a stand-in for the browser's fetch, Cache Storage and blob imports. It checks the scores against the research numbers and tries the fallback, low-memory and storage-full paths. It takes a few minutes and needs the research folder. It looks for it at `$AI_E2E_RESEARCH`, then at `$PHOTO_SETS/research`, then next to the repo's parent folder. It is skipped unless `AI_E2E=1` is set:

```bash
AI_E2E=1 node --test test/e2e-real.test.js
```

## Notes on the code

Longer notes moved out of the shipped modules, so the offline shell stays small.

**`src/lens.js`, `fitK1`.** Estimates k1 from chains of edge points, which lie along edges that are straight in the world. `cap` is the largest RMS misfit, in pixels, that a chain may contribute, and k1 is searched in [-`kMax`, `kMax`]. In the result, `flat` means that no k1 fits better than another, so there is no estimate (k1 is 0 and sigma Infinity). `atBound` means that the best k1 is the end of the range; the true value may lie beyond, so sigma is Infinity.

**`src/detector.js`, `jobRunner`.** The worker's job loop: returns the message handler. Jobs run in turn; a job's id, or a {type: 'cancel', before} message, makes every older job stale. A stale job still queued never starts; a running one stops at its next checkpoint: after the shared load, after decoding, between the preprocessed views, between model views, and before the second model and its run. It says only {id, type: 'cancelled'}. Loaded models stay loaded for the next job. `deps` swaps browser pieces for test stubs.

**`src/compare.js`, `metaDiff`.** The fields the two files state differently. Returns {rows, same, unread}: `rows` holds [label, this photo's value, other copy's value] ('none' when a file lacks it), `same` is the number of fields that match (both empty ones left out), and `unread` says which file could not be read ('this', 'other' or null). A row with a value cut for display carries a fourth item, `full`: the longer cleaned text of each side (up to TITLE_MAX) as {a, b}, for a tooltip.

**`src/vanish.js`, `autoHorizon`.** Tests whether the level groups share one horizon. Each group is judged against the others' horizon, with a bootstrap uncertainty. A miss is a lead only when the others' horizon is square to the upright edges, no other level group has the same heading (a ramp or roof), every other substantial group sits on the horizon, and the two groups that fix it are substantial. `groups` is the output of groupByVanishingPoint. The result's `status` is `need-more`, `ok`, `bad` or `no-test`, with `reason`, `detail`, `line` (or null), the index lists `flat` and `flagged`, `errors`, `sigmas` and `regions`.

**`src/vanish.js`, `regionSteps`.** A small object from another camera has its own vanishing points but too few edges for a global group. This looks in windows (radius 12% of the diagonal) for two unexplained edge sets meeting at two points off the horizon on the same side, whose own horizon is parallel to the scene's but shifted by more than minDeg and 3 sigmas. Shared corners rule out paving and foliage. `line` is the scene's horizon in normalized coordinates and `hboot` its bootstrap copies. In the regions returned, `shift` is the angle between the two horizon planes in degrees.

**`src/lens.js`, `measureDistortion`.** Measures lens distortion in an image from its detected segments, `segs`, which are in the grey image's pixels. `gray` is the luminance, used to locate edges precisely; without it, points on the segments are used. The result's `status` is `ok` or `info`, with `measured`, `significant`, `k1` and `sigma` (or null), the counts `lines` and `chains`, `bow` and `reason`. With the reason `too-strong` (`atBound`), k1 is the end of the range, a limit, and sigma is null.

**`src/perspective.js`, `analyzeGroup`.** Checks one group of segments that should be parallel in the world. With `oriented`, segments run from object (`a`) to reflection (`b`) and must all head the same way (`orient`). The result's `status` is `need-more`, `ok` or `bad`, with the meeting point (`vp` in the image, `vph` homogeneous) and each line's miss in `errors`. `why` is `same-line` for fewer than three distinct lines (`more` says how many lack), `weak` when too few are long enough to test ([Short marks](#short-marks)), and `between`, for plain groups, when the point lies inside the drawn length of the lines in `bad`.

**`src/perspective.js`, `missHeadings`.** Pairs missing as lines skip orient, but one may also be reversed, a clue to why: only if the fitting pairs clearly head one way, and the missing pair is within 45 degrees of the point. The verdict stays the lines'; names go in missReversed and missBetween, apart from orient's reversed and between (worded as pairs that meet as lines).

**`src/perspective.js`, `minimaxPoint`.** The minimax point every segment meets within tolerance, or null. Uses homogeneous directions, so infinity is ordinary. v is within angle a of a segment (midpoint m, direction d, normal nu) when |n . v| <= tan(a) * s * (e . v), n = (nu, -nu.m), e = (d, -d.m), s = +-1 the side. With sides fixed this is linear; v = v0 + x b1 + y b2 gives half-planes clipped from a large square, and bisection on the tolerance scale finds the point. Sides come from the least-squares, leave-one-out and pair points.

**`src/perspective.js`, `analyzeHorizon`.** Checks that the vanishing points of groups lying in one plane (usually the ground) fall on one line, the horizon. `vphs` are normalized homogeneous points, and `tolDeg` is the allowed angular miss as seen from the image centre. `outliers: false` skips the odd-one-out search, which grows factorially when nested in the leave-one-out fits. Points left out are listed in `skipped`.

**`src/perspective.js`, `orient`.** Reflections in one flat surface: object to reflection is always -n, so all pairs head towards the oriented vanishing point of -n (or all away). A pair the other way round was swapped or belongs elsewhere, though as a line it meets the point. r is an 'ok' result of analyzeLines.

**`src/solver.js`, `feasibleRegions`.** All convex pieces of the feasible light region: cast shadows intersect wedges; each attached shadow splits the search in two. Branches are kept disjoint (first half-plane, then second minus first), and a piece inside either is not split. Overlapping branches would give 2^k pieces; disjoint ones are arrangement cells, so growth is polynomial.

**`src/solver.js`, `attachedHalfPlanes`.** Attached shadows (Kee et al. 2013, section 4): at terminator point `p` the light is on the lit side, n . (L - p) >= 0, where `n` is a point towards the lit side. With the normal turning up to ±`deg`, the constraint is exactly the union of the two extreme half-planes, so the light must satisfy at least one.

**`src/solver.js`, `analyzeShadows`.** Checks a whole set of shadows. `front` and `behind` are the largest regions for a light in front of or behind the camera, `frontAll` and `behindAll` every piece. `conflict` is a smallest set that cannot all hold, `outliers` the marks whose removal alone makes the rest agree, and `dead` the marks with both points on one spot, left out. `distinct` counts live marks on different lines, up to 3; below 3 with three or more live marks, `why` is `same-line` and `more` says how many lack. `quick` skips the conflict search, too slow for a drag. `size` is the photo's longer side, to allow for short marks (`widen` in `src/snap.js`); `marks` holds them with their widened tolerances, and `why` is `weak` when too few are long enough to test ([Short marks](#short-marks)).

**`src/grain.js`, `readPixels`.** Grey levels (bit-identical to toGray in segments.js) and channel clipping for the first `m` RGBA pixels. clip[i] is 1 where any channel is 0 or 255: a blown red sign has an ordinary grey level, but its grain is diluted. It is 2 where the pixel is not fully opaque: a transparent pixel reads as black, and a semi-transparent one's colour is rounded by the browser, so neither holds the photo's grain.

**`src/grain.js`, `grainRow`.** Measures one row of blocks. `gray` may hold only the rows from `top` on (at least rowSpan(by)). Pushes smooth blocks to `out`; returns how many were not clipped. A pixel is clipped when its grey is below 1 or above 254, or `clip` marks a channel. Blocks skipped only for a channel (strong colour) count in `skips.colour`, fine pixel patterns (sigma above SIGMA_MAX) in `skips.pattern`, and blocks with a pixel that is not fully opaque in `skips.clear` (not part of the photo, so not in the returned count either), so the app can say why too little was measured. Without `clip` only the grey level is checked.

**`src/grain.js`, `grainResult`.** The verdict from the measured blocks. `colour` counts skipped blocks with only a channel clipped (the rest were too dark or too bright); `pattern` counts fine-pattern blocks; `clear` counts transparent blocks, which are neither measured nor in `total`. `why` explains level 'none' (else null): 'flat' when enough were measured but most are perfectly flat (and pattern blocks are no more than the measured ones), 'pattern' when pattern blocks alone cost enough, else 'few'. Level 'none' has no patches: an odd area needs measurable grain around it. (paletteGrain gives why 'palette' when the file holds at most 256 colours.)

**`src/grain.js`, `paletteGrain`.** The result for a file that holds at most 256 colours (a GIF, or a PNG with a colour palette). Saving a photo that way replaces its grain with colour steps or dithering, which read as more grain or less than the photo had and can outline areas that were never odd, so nothing is measured: level 'none', why 'palette', and no blocks or patches. The grid size and scale stay.

**`src/grain.js`, `analyzeGrain`.** Takes grey levels 0 to 255 at native resolution. Pass `clip` from `toGrayClip` when the image is in colour, or a blown single channel goes unnoticed. `level` is `none`, `grainy`, `low` or `clean`.

**`src/perspective.js`, `together`.** Do the (non-zero) segments fail to fix a vanishing point? Near-coincident lines fit every point on the circle spanned by the two best least-squares directions; if the fitting arc covers a quarter turn or more, they do not say where they meet (and the least-squares point may call good lines bad).

**`src/perspective.js`, `inside`.** Edges parallel in the scene meet beyond both ends of each drawn piece, or at infinity, never inside one. A point more than INSIDE of a line's length (and PLACE_PX) inside both its ends makes an 'ok' plain group bad, why 'between', naming those lines. Not for automatic edges, which angleToVP also serves.

**`src/perspective.js`, `beyond`.** Does v lie ahead of both ends of a directed pair, from object to reflection? The meeting point never falls between them: a straddling pair fits as a line but no flat surface made it. Each end may be PLACE_PX off. At infinity only the direction counts.

**`src/perspective.js`, `directed`.** Does a reflection pair show which way it runs? A pair no longer than 2 * PLACE_PX may flip from a slip (an object at the waterline), so it is checked only as a line: never reversed, no say in the heading.

**`src/history.js`.** Undo and redo for the marks, as in any editor: every change to the marks first saves a copy of how they were, with a short label ("S6 added") that is read out when the change is undone or redone. Copies are whole, small snapshots of the marks (a few hundred points at most), so restoring one is simple and cannot drift. The oldest steps are dropped past the limit. Each stack keeps its own copy, so editing the marks after handing them over never changes a saved step.

**`src/detector.js`, the first model.** Pixels follow `research/ship/PREPROCESS.md` bit for bit (Pillow 13 `Resample.c`):

- centre view: LANCZOS to a 1024 long side when larger, BILINEAR (`reducing_gap=None`) to a 440 short side, then a 384 crop with floor offsets;
- four 384 corner tiles of the native image, row-major; a short side under 384 is first scaled up BILINEAR to 384.

Each resize is two passes with 22-bit fixed-point weights and an 8-bit intermediate; new sizes use round-half-even. Views are normalised with ImageNet mean/std, NCHW, batch 1. Features: centre [cls6, cls9, cls12, logit] then the tile mean, 2,306 numbers. The threshold comes from the weights file only.

The runtime (onnxruntime-web, wasm only), models and probes are served from this site and kept in the Cache API. Each file is checked by size, and the models, probes and wasm by SHA-256, before use.

**`src/siglip.js`, the second model.** Pixels: the first model's 1024 Lanczos image, the bit-exact Pillow BILINEAR port to a 256 short side, a 224 centre crop with floor offsets, then (v/255 - 0.5) / 0.5 per channel, NCHW. A plain canvas downscale skips the antialiasing, which changed up to six results in the research test.

Scores: each probe score is standardised by its validation mean and SD and the fused score is their mean; all numbers come from `probe.json`. Memory: on a tight device the two models never hold memory at once.

**`src/c2pa.js`, the result.** The result is small: `{state, signer, generator, codes, ai, capture}`, where state is `'trusted'`, `'valid-untrusted'`, `'interim'`, `'changed'`, `'broken'`, `'cut-off'` or `'error'`. Only the hash-mismatch codes make `'changed'` (or `'cut-off'`, a note, when the file itself is cut short) and only a signature or assertion-link mismatch makes `'broken'`; any other failure, and any failure of the checker itself, is `'error'`, which the File card words as the plain unverified reading. A checker that breaks never reads as tampering.

**`src/pwa.js`, the Updated pill.** The app may hold the reload once while hand-made marks are unsaved (`src/app.js`, `'pwa-reload'`). A page already on the new worker's version wakes it quietly, with no pill. A page left on an older version (another tab woke a newer one) gets the pill; until it reloads, `sw.js` serves it its own version's modules. A page back from the back/forward cache names its version again, since a tidy-up may have dropped its pin or cache meanwhile; if that cache is gone, or the worker answers `'lost'`, it gets the pill.

**`src/metadata.js`, `joinJumbf`.** Reassembles the JUMBF boxes in JPEG APP11 segments (JPEG XT, ISO/IEC 18477-3, used by ISO/IEC 19566-5). `segments` are the payloads: 'JP', En (box instance, 2 bytes), Z (packet sequence, 4 bytes), then the superbox's LBox/TBox (and XLBox when LBox is 1), repeated in every packet. Packets are grouped by En in order of first appearance and sorted by Z (a repeated Z counts once); only the first keeps its box header, so a string split across two segments reads whole.

**`src/compare.js`, `compareCopies`.** Compares copy b with copy a (this photo): ImageData-like pixels, upright, at most `SIDE` on the long side. Options: `infoA`, `infoB` (`readFileInfo`, or null) and `sizeA`, `sizeB` (full pixel sizes). It is a generator of steps (see `runSliced`); the result is `{kind, turn, mirror, ncc, scale, frame, areas, global, T, sizeA, sizeB, meta, earlier, small, flat}`. `kind` is `'same'`, `'scaled'` (other pixel size), `'mirror'`, `'crop'`, `'unsure'`, `'none'` or `'small'` (a side under `MIN_SIDE`; `small` says which). A copy almost one flat colour is `'unsure'`, `flat` saying which. `turn` is quarter turns clockwise given the other copy before any mirror (0 to 3; tried only when it doesn't line up as it is). Areas and frame are shares of this photo's width and height.

**`src/compare.js`, `TIGHT`.** Tight crops, under `minScale`: a fallback band searched only when nothing else lines up (turn 0, both directions). `scales` log-spaced sizes from `minScale` up to (not including) `ALIGN.minScale`, on a `coarse` grid; the best `keep` peaks (one per few cells and scale steps) are scored again on a `base` grid. Small templates match by chance more often, so a band match is a crop only with:

- NCC at or over `crop`, and at least `cells` agreeing cells;
- beating the best match more than `apart` of the cut-out's width away (and at least `apartMin` base cells, past the peaks' spacing plus re-scoring, so a broad peak's shoulders are no rival), and any separate peak nearer than that (a repeat a period away), by `margin` on the base grid (repeating texture);
- a cut-out copy spread of at least `flat` times `FLAT`;
- the fine cells' detail test (`detailMatches`; a cell has detail at a softened spread of `detail` levels, `detailShare` of them must match, `editBox` bounds an edit's cluster).

Otherwise one object on a plain background matches another blob to blob. A match the usual search follows down under `ALIGN.minScale` must pass the same tests, unless it ends at `usual` or over and passes the usual ones.

**`src/vanish.js`, `faceSteps`.** The local check for one face, for a near face-on box `regionSteps` cannot use. An upright face's top and bottom edges meet on the horizon, so it looks for an upright edge whose ends both start edges leaving to one side and meeting far off it. A face is reported when at least 5 distinct edges meet there (over `minDeg` and 3 sigmas), they do not mostly point at a scene point, the object's other direction is seen and on the horizon, no strong scene group lies on the object's own horizon, and neither end of the upright edge runs on (a T-junction, not a corner). It returns regions as `regionSteps` does, kind `'face'`, with `sceneMiss` (median degrees to the nearest scene level point) and `otherMiss` (degrees of the object's other direction off the horizon).

## Roadmap

- More real examples.

## References

- E. Kee, J. F. O'Brien, H. Farid. [Exposing Photo Manipulation with Inconsistent Shadows](https://farid.berkeley.edu/downloads/publications/tog13/tog13.pdf). ACM Transactions on Graphics 32(3), 2013.
- A. Sarkar, H. Mai, A. Mahapatra, S. Lazebnik, D. A. Forsyth, A. Bhattad. [Shadows Don't Lie and Lines Can't Bend! Generative Models don't know Projective Geometry…for now](https://arxiv.org/abs/2311.17138). CVPR 2024.
- J. F. O'Brien, H. Farid. [Exposing Photo Manipulation with Inconsistent Reflections](https://doi.org/10.1145/2077341.2077345). ACM Transactions on Graphics 31(1), 2012.
- H. Farid. [Perspective (In)consistency of Paint by Text](https://arxiv.org/abs/2206.14617). 2022.
- R. Grompone von Gioi, J. Jakubowicz, J.-M. Morel, G. Randall. [LSD: a Fast Line Segment Detector with a False Detection Control](https://doi.org/10.1109/TPAMI.2008.300). IEEE TPAMI 32(4), 2010.
- A. W. Fitzgibbon. [Simultaneous linear estimation of multiple view geometry and lens distortion](https://doi.org/10.1109/CVPR.2001.990465). CVPR 2001.
- J. Immerkær. [Fast Noise Variance Estimation](https://doi.org/10.1006/cviu.1996.0060). Computer Vision and Image Understanding 64(2), 1996.

## License

The code is MIT licensed (see [`LICENSE`](LICENSE)). The example images in [`examples/`](examples/) are not covered by it; each keeps its own licence:

- Photos from Wikimedia Commons, all CC0 1.0: [stone bollards, Moscow](https://commons.wikimedia.org/wiki/File:Moscow,_Bolshaya_Polyanka_9_bollards_June_2025_01.jpg) by Retired electrician, [Rue Monge, Beaune](https://commons.wikimedia.org/wiki/File:Rue_Monge_%C3%A0_Beaune_(janvier_2021).jpg) by Benoît Prieur, and [Tsov Er lake](https://commons.wikimedia.org/wiki/File:Tsov_er_Lake_with_tree_reflections_near_Dsegh_Armenia.jpg) by Mar Mkrtchyan.
- The doctored bollard image and the crate image are copies of the first two photos, edited for these examples: a bollard copied, mirrored and pasted onto the road in one, a computer-drawn crate pasted onto the paving in the other. They are CC0 like their originals.
- The tailor's shop is a generated image, made with FLUX through ComfyUI and uploaded by MrAlanKoh ([File:FLUX P2-2.png](https://commons.wikimedia.org/wiki/File:FLUX_P2-2.png)). Commons tags it as public domain and the uploader also released it under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), so it is credited under that licence here. It was converted from PNG to JPEG at the same size.
- The lakeside city is a generated image, made with Gemini ([File:చెరువుకట్ట.png](https://commons.wikimedia.org/wiki/File:%E0%B0%9A%E0%B1%86%E0%B0%B0%E0%B1%81%E0%B0%B5%E0%B1%81%E0%B0%95%E0%B0%9F%E0%B1%8D%E0%B0%9F.png)), CC0 1.0. Neither generated image is a photo.

The AI check ships three third-party parts, each with its licence next to it. [ONNX Runtime Web](https://github.com/microsoft/onnxruntime) 1.31.1 in `vendor/onnxruntime-web/` is MIT licensed, copyright Microsoft Corporation ([`LICENSE`](vendor/onnxruntime-web/LICENSE)). The [Community Forensics](https://arxiv.org/abs/2411.04125) model in `models/commfor-384-probe/` is MIT licensed, copyright 2025 Jeongsoo Park ([`LICENSE`](models/commfor-384-probe/LICENSE)). It is the same network exported with three extra outputs (its internal summary after layers 6, 9 and 12), stored in two parts that the app joins (`scripts/split-model.js`). The classifier's weights next to it, `probe.json`, are our own, under this repository's MIT licence; `scripts/probe-weights.js` writes them from the research probe. The [SigLIP 2](https://arxiv.org/abs/2502.14786) image encoder in `models/siglip2-b16-probe/` (ViT-B/16 at 224 pixels, from `google/siglip2-base-patch16-224` through timm) is Apache 2.0 licensed by Google ([`LICENSE`](models/siglip2-b16-probe/LICENSE)). It was converted to ONNX with 8-bit weights and one extra output, its patch averages after layers 6, 9 and 12 joined with its pooled embedding, and is stored in two parts like the first model. Its classifier's weights, with the numbers that combine the two scores, are our own MIT-licensed `probe.json` next to it.

The content-credentials check ships two more. [`@contentauth/c2pa-web`](https://github.com/contentauth/c2pa-js) 0.17.5 in `vendor/c2pa-web/`, with the c2pa-rs validator compiled to WebAssembly, is MIT licensed, copyright Adobe; it includes highgain 0.1.0 (ISC, Eli Mensch) ([`LICENSE`](vendor/c2pa-web/LICENSE)). The trust snapshot in `vendor/c2pa-trust/` holds the C2PA Trust List and TSA Trust List by the Coalition for Content Provenance and Authenticity, under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), and the Interim Trust List anchors from Adobe's verify-site, under Apache 2.0 ([`LICENSE`](vendor/c2pa-trust/LICENSE)); the snapshot records each list's address and date. The signed test file `test/fixtures/c2pa/C.jpg` comes from the c2pa-rs test fixtures (MIT or Apache 2.0).

Both WebAssembly files contain code from other projects, listed in [CREDITS.md](CREDITS.md).
