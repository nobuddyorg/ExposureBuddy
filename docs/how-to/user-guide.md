# User guide

Recipes for specific tasks. New to the app? Start with
[Getting started](../tutorials/getting-started.md).

## Shoot a burst

The app lines photos up on whatever stood still, so the scene has to be the
same in every photo and something in it has to move.

- **One spot, one framing.** Brace the phone against something or use a
  tripod, and keep the same framing for the whole series. Small shakes are
  fine; a step sideways is not, because the houses then no longer line up.
- **10 to 50 photos in a row.** Burst mode is ideal. More photos make
  smoother ghosts; the app accepts up to 100 and uses the first 100 if you
  hand it more.
- **Same exposure.** Lock focus and exposure if your camera app lets you.
  Small brightness differences between photos are evened out, large ones
  show up as flicker in the ghosts.
- **A still scene with moving things.** A street with people or traffic, a
  square with a fountain, a road at night with headlights. A scene where
  everything moves (water only, a crowd filling the frame) gives the app
  nothing to line up on.

## Deal with people and vehicles in a burst

Under the size choice, which appears once two or more photos are picked,
**Moving things** decides what happens to people,
vehicles and animals that pass between the shots. **Classic** (the default)
needs no model: what moves stays as a faint ghost. **Remove** looks for them in
every photo and leaves them out, with the shadows they cast: each spot of the
picture is taken from the photos in which nothing passes it, as the colour one
of those photos showed. Where something stood in the way in every photo, no
photo showed the ground behind it; that part is filled from its surroundings,
and the result screen says how much of the picture it is. A crowd that stands
still in every photo therefore stays. **Blur** looks for them in
every photo, follows each one from photo to photo and draws it as a streak along
the way it went, as a real long exposure would, from a few photos at full size.
Under Blur, **Standing people** decides what happens to people who stay put:
_Unchanged_, _Blur a little_ or _Blur a lot_. Statues and reliefs that the
model takes for people are never blurred; someone who stands perfectly
still is treated like one. **Search** is how hard they are looked for: _Fast_
misses small, far-away people, _Thorough_ takes several times longer. The first
use downloads the model and its runtime (up to about 83 MB) once; everything runs on your device.
Expect a minute or more for a dozen photos, longer on a phone.

With **Remove**, the switch **Invent what no photo showed** (off by default)
has a learned model paint the ground where someone stood in every photo,
instead of filling it from its surroundings. It continues paving and walls,
and it makes up what it paints: **Show what was invented** on the result
screen outlines that part. The model is downloaded once (about 53 MB) and
takes one to two and a half minutes per result on a laptop, longer on a phone.

## Turn the people in one photo into ghosts

No burst? Pick exactly one photo with the same **Choose photos** button and a
card appears in place of the burst settings: **Turn people into ghosts**. The app finds the people in the photo and turns them into
motion blur, a smear, liquid or smoke, while the rest of the scene stays
sharp.

- **First time:** a detection model and its runtime, up to about 83 MB, are downloaded
  once, with a progress bar, and kept on your device. After that the mode also
  works offline.
- **Detection** has two settings on the card: _thorough_ (the default) also
  searches the photo section by section for people far away and takes up to
  a minute on a laptop, longer on a phone; _fast_ looks at the whole photo
  once, takes a few seconds, and finds the nearer people.
- **Browsers:** any current Chrome, Edge, Firefox or Safari runs it. Where the
  browser offers WebGPU it uses the graphics card; elsewhere it runs on the
  processor, which is slower.
- **Output size** works as for a burst, up to the photo's own size: the card
  opens on the largest size your device's memory holds, or on the size you
  chose last, and the line under it says what the photo will come out at.
  The people are always looked for at the standard size; only the effect and
  the saved picture use the size you chose. A larger picture takes longer to
  open. While you move a slider, a smaller preview follows it at once; the
  full-size picture is drawn when you let go, which at about 9 megapixels
  takes a laptop several seconds, and about 20 seconds for smoke. Saving,
  sharing and the full-screen view wait for it.
- **While it works**, the photo is shown, dimmed, above the progress: the
  search counts the sections of the photo it has looked at and, once a few
  are done, says about how long it still needs.
- **On the result screen**, pick the effect and set its strength. Motion blur
  and smear also take a direction in degrees (0 is to the right, 90 is
  down); a smear trails behind the movement. The outline slider widens the
  cut-out around the people: use it when the detection left out an edge or
  a hand; the picture behind them is filled in again each time.
- **If the detection got someone wrong**, open **Who the effect covers**
  under the sliders. **Show who was found** outlines and numbers every person
  it marked on the picture; tap one, a statue for instance, to leave them as
  photographed, and tap again to bring them back. The same people are listed
  as buttons ("Person 3, included"), in reading order, which a keyboard
  reaches with Tab and toggles with Space. For what it missed or took only in
  part, **Paint on the picture** with **Add to the effect**, or paint
  **Keep as photographed** over what it took wrongly; **Undo** takes strokes
  back. The picture is drawn again each time; the detection does not run
  again.
- **Compare** and the full-screen view work as for a burst: hold the picture
  or press the compare button to see the original, tap it to zoom in.
- **If nobody is found** you get a message that says so, never the photo
  unchanged. Small, distant people are easy to miss; a photo where the
  people are larger and clearer works better.
- **Nothing leaves your device.** The people are found by a model running in
  your browser, and the app refuses any network access except to itself.

## Pick the photos

**Choose photos** opens your photo library or file chooser; on a desktop you
can also drop files onto the dotted area. Thumbnails appear as the photos are
read, with a count. **Add more** appends to the selection, **Clear** starts
again. A file that is not an image is left out and named in a notice. How
many photos you pick decides what the app does: one photo goes to
[the single-photo mode](#turn-the-people-in-one-photo-into-ghosts), two or
more make a burst, and only then do the settings below and **Combine**
appear.

The **×** under a thumbnail leaves that photo out, for one that is blurred or
where someone walked right up to the camera. The photo marked **Reference**
is the one the others are lined up on, so the result has its framing; it
starts as the middle one of the burst. Tap another thumbnail to use that
photo instead, for example the one that is framed best or where the scene is
emptiest.

**Output size** sets how large the result is: **Small, fast** (1024 px on the
long side), **Standard** (1600 px), **Large, slow** (2400 px) or **Original
size, slowest** (the photos' own size, up to about 16 megapixels). It opens
on the largest size your device can combine in one go for the photos you
picked, and once you choose a size yourself, the app remembers it on this
device for the next visit (and for a single photo). The line under the
choice says what your burst will come out at. When a burst is too
large to combine in one go, the app combines it in strips instead of making
it smaller: the result is exactly the same, it just reads every photo again
for each strip, and the line says how many passes that takes. A large burst may
come out smaller than you chose: the app works within a memory budget that
depends on the device, so a phone does not run out of memory, and a bigger
burst means a smaller working size; the line says so when that happens, and
fewer photos give a larger result. The result never comes out larger than
the photos, and cropping to what every photo covers can take a little more
off. If a device runs out of memory anyway, the error says so: choose a
smaller size or fewer photos.

**Combine** starts the pipeline. It stays at the bottom of the screen while
you scroll through a long burst.

## While it combines

The progress screen shows the reference photo, dimmed, and names the stage: reading the photos, finding features in
the reference photo (the middle one of the burst, or the one you marked), aligning the others onto
it, finding people and vehicles (with **Moving things** on remove or blur) and drawing their trails (on blur), stacking, rendering. Each step
says how far it is in photos (or, while stacking, in percent) and, once a
few photos are done, about how long it still needs, from how fast this run
has gone so far on this device. Every photo has its own status line: waiting,
reference, aligned with how many matches held, blurred, skipped, or could
not be read.

A **skipped** photo did not line up well enough with the reference and is
left out rather than blended in blurry; a few skips in a hand-held burst are
normal. If no other photo lines up with the reference, the result screen is
replaced by an error saying so, or naming the first file when the browser
could read none of them; **Try again** goes back to the picker.

When something keeps failing, **Copy diagnostic info** on the error screen
copies a short report for a bug report: the app version, the browser, the
device's memory budget, how many photos, the output size, where the run
stopped and how each photo fared, and the error. It holds no photo and no
file name, and nothing is sent anywhere: you paste it where you choose.
Where the browser does not allow copying, **Diagnostic info** shows the same
text to copy by hand.

A **blurred** photo lined up, but is much softer than the rest of the burst,
usually because the phone moved while it was taken. It is left out so it
does not soften the result, and the result screen says how many were. The
reference photo is never left out, even when it is the soft one: tap a
sharper thumbnail in the picker to use that as the reference instead.

**Cancel** stops everything and returns to the picker.

The screen stays on while the photos are combined, so the phone does not
lock half way through. Keep the app in front: a phone may pause or close a
tab in the background. Where the browser allows it, closing or reloading the
tab, or following the **Privacy** link, asks for confirmation while a burst is
combining and while the picture as it is now has not been saved or shared yet;
phone browsers often skip that question.

## Adjust the result

**Background** picks how the still scene is worked out from the photos; all
four are computed, so you can switch between them and compare:

- **Median** is the middle value per pixel, the classic way to drop things
  that moved.
- **Trimmed mean** averages the middle half of the values: less noise.
- **Clipped mean** averages everything close to the median and discards
  outliers.
- **Most common value** is the value most photos agree on, which copes better
  with someone standing still.

Three sliders then re-render the result live (after **Blur**, see below):

- **Ghosts** sets how visible moving things stay. At zero they vanish and
  you get the empty scene; at full strength the result is the plain average
  of all photos.
- **Blur** smears the ghosts, as a longer exposure would.
- **Glow** adds a bloom to bright moving things, such as headlights, for
  light trails.

Choosing **Blur**, people, vehicles and animals are
followed from photo to photo and drawn as streaks along the way they went, as a
real long exposure would draw them. Choose what happens to people who stand
about: **Unchanged**, **Blur a little** or **Blur a lot**. The result then has
different sliders: **People** sets how visible they stay, **Trail length** runs
from separate copies to one continuous streak, and **Glow** works as before.
There is no blur slider and no light-trails switch there.

Choosing **Remove**, the result opens with **Ghosts** and **Glow** at zero, so
the picture shows the scene without them; the sliders bring the ghosts back if
you want some.

**Light trails** above the sliders keeps the brightest value every spot saw
instead of the average: headlights and stars stay at full strength as
lines, where the average would fade them. The sliders keep working on the
trails as they do on ghosts; switch it off to go back.

A line on the result screen says how many photos were aligned out of how
many, and the result's size in pixels. Others say how many were left out and
why: they did not line up, they were blurred, or this browser could not read
them (a HEIC photo, for instance, in many browsers). After **Remove** or **Blur**, another
says what share of the picture no photo showed free of people or vehicles, if
any: that part is filled from its surroundings.

## Paint where ghosts stay

Below the sliders, **Where ghosts stay** lets you keep the moving things as
ghosts in some places and show the empty scene in others: the light trails on
the road, say, but no people on the pavement.

1. Press **Paint on the picture**. While it is on, the picture takes your
   strokes: it neither scrolls nor zooms under your finger, and a tap does not
   open it full screen. Press it again to go back.
2. Choose the brush: **Empty scene** (the moving things vanish where you
   paint) or **Keep ghosts** (they come back), and a **Brush size**.
3. Paint over the picture with a finger or the mouse. The painted area is
   tinted, and every stroke redraws the picture once you lift your finger.
   The edges of a stroke fade, so they do not show.

**Undo** takes back the last stroke or preset, up to 20 of them. The buttons
under **For the whole picture** set the whole picture at once: **Ghosts
everywhere** (as the result opens), **Empty scene everywhere**, **Ghosts only in
the top half** and **Ghosts only in the bottom half**. They also work with a
keyboard, which cannot paint. **Change settings** starts from a new result, so
the painting is not kept.

## Compare with one photo

**Compare with one photo** swaps the result for the reference photo; press it
again to go back. Use it to check that the still scene is really sharp and to
see what the ghosts came from.

## Look closer

Tap the picture, or its full-screen button in the top corner, to see it full
screen. Pinch or scroll to zoom up to 100 % (one pixel of the picture per
pixel of the page), drag to move around, and use **Compare** there too, to
check that the still scene is really sharp before you save. With a keyboard,
**+** and **−** zoom, **0** shows the whole picture, the arrow keys move and
**Esc** (or the close button) goes back.

On a phone the picture stays at the top of the screen while you scroll
through **Adjust the look**, so you see what every slider does as you move it.
Held sideways, the screen is too short for both, and the picture scrolls away.

## Save or share

- **Save image** writes a JPEG at the result's size to your downloads (or, on
  a phone, wherever the browser saves files); the name is shown in a notice.
- **Share** hands the JPEG to your phone's share sheet, so it can go straight
  to a chat or the photo library. Where the browser cannot share files, or
  sharing fails, the image is saved instead and the notice says so.
- **Change settings** goes back to the picker with the same photos and
  settings; **New photos** goes back to an empty one. Both discard the result.

The saved JPEG carries one piece of metadata: the date and time the reference
photo was taken, so the gallery sorts it next to
the burst. No location, no camera model, nothing else from the originals.

Nothing of your photos is stored between visits (only your choice of output
size, language and theme): reloading the page forgets the burst and the
result, which is why leaving asks for confirmation until the result is
saved or shared.

## Install as an app

ExposureBuddy is an installable web app. Once installed it opens in its own
window, without browser chrome. On the first visit the app stores itself on
the device (about 1 MB, including the code that does the work), so from then
on it opens and combines without a network; only the photos you pick are
needed.

- **Android (Chrome, Edge):** the browser offers **Install app** in its menu
  or as a prompt below the address bar.
- **iPhone and iPad (Safari):** Share → **Add to Home Screen**.
- **Desktop (Chrome, Edge):** the install icon at the right end of the
  address bar, or **Install ExposureBuddy** in the menu.

Updates arrive on their own: the next time you open the app with a network,
it fetches the current version.

### Share photos from the gallery

Installed from Chrome or Edge on Android, ExposureBuddy appears in the
system share sheet. Select the burst in your gallery, tap **Share** and pick
**ExposureBuddy**: the app opens with those photos in the picker, exactly as
if you had chosen them with **Choose photos**, so the same rules apply (images
only, up to 100, one photo opens the single-photo card). It works offline
too. The photos are handed over on the device: the app keeps them in the
browser's cache only until it has opened, then deletes them there. If the
share delivered no photo, the picker says so; share again or choose them by
hand. If you cleared this site's data in the browser, open the app once before
you share to it again: until then the browser would send the photos to the web
host instead of the app. Some desktop browsers offer the same once the app is
installed; Safari on iPhone and iPad and Firefox do not support sharing to a web app.

## Language and theme

Two buttons in the header, both remembered on this device:

- **Language**: the button shows the code of the other language (`DE` or
  `EN`); pressing it switches. On first visit the app follows your browser's
  language, English if that is neither.
- **Theme**: one button cycles **System**, **Light** and **Dark**; its label
  says which is current. System follows your device setting live.

## Help

The **Help** button in the header opens a short guide: what the app does,
how to shoot, the sliders, privacy. **Ctrl+/** (**Cmd+/** on a Mac) opens it
from anywhere; **Escape** or **Close** closes it. Its last line names the
app's version, which a bug report should mention.

## Privacy

Everything runs in your browser. The photos are read into memory, combined,
and shown; nothing is uploaded, there is no account, and the only network
traffic is the app itself. The device keeps your choice of language, theme
and output size, a cached copy of the app for offline use, and the models you
have used (for finding people, for photos that are hard to line up, for
inventing what no photo showed; up to about 138 MB for all of them), nothing else.
Photos shared to the app wait there only until it has opened. The one case in
which photos could reach the web host is described under
[Share photos from the gallery](#share-photos-from-the-gallery). The **Privacy**
link in the footer opens a page that says this in full, including what the
saved image carries and what GitHub Pages, the host, sees when the app loads.

## Keyboard and screen reader

The app works with a keyboard and a screen reader. **Skip to content** is the
first thing a Tab reaches. **Choose photos** is a button that opens the file
chooser with Enter or Space. The sliders are range inputs: arrow keys move
them one step, Home and End jump to the ends, and each has a label and a
description. Every button has a name and the result image has a description.
Painting where ghosts stay needs a pointer; with a keyboard, the four buttons
under **For the whole picture** and **Undo** set where ghosts stay instead.
The help dialog traps focus, closes
on Escape and returns focus to the button that opened it. A clean run of the
automated accessibility checks means "no known regression", not a compliance
claim.

## Unsupported browser

The picker shows a notice instead of the file input when the browser lacks
what the pipeline needs: Web Workers, OffscreenCanvas and image decoding
inside a worker. A current Chrome, Edge, Firefox or Safari (17 or later) has
all three.
