# Architecture

What exists and where. Why it is built this way: [design-decisions.md](../explanation/design-decisions.md).
Which test layer proves what: [TEST_STRATEGY.md](../../TEST_STRATEGY.md).

## Shape

ExposureBuddy is a **Next.js App Router static export** served from GitHub
Pages under `/ExposureBuddy/`. There is no server, no backend, no account and
no upload: every photo is decoded, aligned, stacked and rendered inside the
visitor's browser, in Web Workers. The only network traffic after the first
visit is the app shell itself; a service worker stores the shell and the
bundle on that first visit, so the app opens and combines offline.

```text
web/src/app/
  layout.tsx, page.tsx, not-found.tsx, globals.css   app shell and the one screen
  privacy/page.tsx the privacy page, linked from the footer
  i18n/            dictionaries (de.json, en.json), I18nProvider, useI18n   -- leaf, no app deps
  useTheme.ts      light / dark / system, applied before first paint by an inline script
  useServiceWorker.ts, ServiceWorkerRegistration.tsx    registers public/sw.js
  useWakeLock.ts   keeps the screen on while the pipeline runs
  useLeaveWarning.ts   asks to confirm leaving while a run or an unsaved result would be lost
  components/      React only: AppShell (chrome around every page), Header, Help,
                   PhotoPicker, Progress, Result (with Paint/, the ghost brush; UnseenReport and InventedLayer, what the learned fill invented),
                   PipelineError, ui/ (class helpers, Dialog, Switch, useObjectUrl)
  exposure/        the pipeline as the UI sees it: runPipeline (coordinator) with burstAlignment, burstMovers, burstStack and burstFill (its steps),
                   keptWork (what a later run of the same photos takes over), runSingle + useSinglePhoto (one photo), decode, useExposure,
                   useInferenceBackend (WebGPU or Wasm, for how many workers search a burst's movers),
                   deviceProfile (pool size and memory budget), useReferenceSize (for the picker's size line),
                   sizePreference (the output size last chosen, kept in localStorage),
                   sharedPhotos + useSharedPhotos (the photos the share target received, taken from Cache Storage into the picker),
                   exifDate + useShotDate (the reference photo's shooting date, written into the export);
                   benchmark/ the quality benchmarks (`npm run benchmark:*`, never in `npm test`): bursts runs runPipeline over real bursts
                   with the app's services in one Node process (inProcessWorkers); people reads the labels and scores the masks the
                   app found; the measures' tables
  vision/          pure TypeScript over typed arrays -- no React, no Next, no DOM (enforced)
    image/         gray conversion, resize (and fitWithin, a size fitted within a long edge), box blur, integral image, RGB images in
                   row bands, sharpness, the round brush (brush.ts)
    features/      FAST corners, intensity-centroid orientation, rBRIEF descriptors, ORB front door
    matching/      Hamming distance, ratio + cross-check matching
    geometry/      homography algebra, normalised DLT, RANSAC
    warp/          inverse-mapped bicubic warp (sharp or soft kernel) into RGB bands, with the covered run of each row; the residual
                   mesh on top of the homography (reference squares, square shift, the mesh and its interpolation)
    stack/         exposure matching, crop, median / mean / robust backgrounds stack, composite, ghost mask (ghostMask: the grid the brush
                   paints; ghostMaskRows: feathered and stretched over the rows at a render), in-place blur; the background
                   that leaves a burst's movers out (cleanBackground: one frame's colour per pixel; hiddenFrames: which frames hide it);
                   the sort of a pixel's values and what is read off it (sortBytes)
    effects/       the single-photo mode's kernels: how hard to look (detectionDetail), the detection's regions (tiles), input tensor
                   (detectionInput) and instance masks (instanceMask: one instance cut to its bounds, and whether a pixel is on it;
                   findInstances: found in one pass, with their scores, over shared bilinear taps; instances: merged across passes, in
                   reading order), the user's
                   corrections to them (peopleEdit) and the mask they give (editedMask), person mask, grown (dilateMask) and added up
                   (maskUnion), premultiplied layers, hole fill, line blur, noise, displacement, render; the learned fill's crops
                   (fillTiles), model input (fillInput) and feathered blend into the hole (fillBlend)
    pipeline/      memory budget and output sizes (budget, outputSize), how many workers search for movers (moverFinders), which detections of a burst move (staticMovers, movingInstances) and the shadows they cast (moverShadows), worker message protocol (and unexpectedRequest, a handler's error for a message it does not know), pure request handlers (burst: protocol, alignService, stackService; one photo: singleProtocol, singleService; the learned fill: fillProtocol, fillService)
    quality/       the benchmarks' measures: Laplacian variance over a patch, patch shift (normalised cross-correlation and a
                   gradient step), region colour deviation, quantiles; labelled areas from pixel runs (pixelRuns), recall by size,
                   mask IoU and false-positive area (personScores); used by no shipped module
    indices.ts     the row and sample index lists kernels walk, so their loops carry no bound
    containsPoint.ts   whether a point lies on a rectangle, its left and top edges included
  workers/         exposure.worker.ts, the one entry point of the burst: `self.onmessage` glue over vision/pipeline handlers;
                   single.worker.ts, the single-photo mode's, and fill.worker.ts, the learned fill's: the two that carry the ML runtime
  exposure/ml/     the shared ML/WASM runtime layer: fetchBytes (progress), runtimeSupport (WebAssembly SIMD, the threads and the runtime
                   build), probeInferenceBackend (is there a GPU), gpuFallback (a model whose GPU fails goes on on Wasm), instanceSegmenter
                   (people and movers over an injected model), onnxModel (ONNX Runtime Web and the models from the app's own ml/ folder:
                   the people model and the inpainting model)
web/public/        sw.js (precaches out/precache.json at install; receives the share target), site.webmanifest, icons, logo.svg,
                   ml/ (rfdetr-seg-small.q8.onnx, lama-inpaint.q8.onnx and xfeat-core.bin committed; ONNX Runtime Web's plain and WebGPU builds copied in by scripts/copy-ml-assets.mjs)
web/e2e/           Playwright: page objects, public specs, synthetic burst fixtures
web/scripts/       Node tools: precache-manifest (runs in `npm run build`), copy-ml-assets, serve-export, make-fixtures, benchmark-photos, benchmark-render, benchmark-movers, decode-bursts, segment-people, make-icons, lighthouse, summaries;
                   export-rfdetr-seg.py, the Python that reproduces the people model
                   quantize-lama-inpaint.py, the Python that reproduces the learned fill's 8-bit inpainting model
web/benchmark/     real photos and bursts for the quality benchmarks, sealed (photos/, photos.key), the detection photos with their labels;
                   opened into the gitignored plain/; regions/ (per burst, the hand-marked static patches and ground, plain JSON);
                   decoded/ (gitignored raw RGBA); segmented/ (gitignored) the masks the people benchmark found
```

Layer rules, checked by `dependency-cruiser` and ESLint:

- `vision/` imports nothing from `react`, `next`, `components/` or `i18n/`. It
  runs in a worker, in Node under Vitest, and under Stryker.
- The worker entry point imports only `vision/` and the three browser-bound
  glue files it needs: `exposure/decode.ts`, `exposure/workerScope.ts` and
  `exposure/workerServe.ts`. No React, no UI, no coordinator.
- `components/` takes values from `vision/` only from the modules that hold
  what the main thread runs and nothing a worker alone runs (the list is in
  `.dependency-cruiser.mjs`); a type import goes anywhere. The bundler ships a
  module whole, so one value from a kernel module would bring every kernel in
  it to the page.
- `i18n/` imports nothing from `vision/` or `components/`.
- The single-photo and fill workers may also import `exposure/ml/`; `onnxruntime-web` is imported in `exposure/ml/onnxModel.ts` and nowhere else.
- `e2e/` and `scripts/` never import `src/app/`; `src/app/` never imports them.

## The pipeline

One burst goes through five stages. Each stage reports progress to the UI as
`{ stage, done, total, frames }`, in units the screen can name: photos while
aligning (the reference counts as the first one in place), while an earlier
run's alignment is applied again (`placing`) and while movers are
searched (`movers`) and smeared (`trails`), a percentage while stacking, none
for the one-item steps. Every report also names the steps the run took over
from an earlier one (`reused`), so the progress screen lists them as done. The hooks stamp every report with `performance.now()`
and fold it into the step's pace (`exposure/timeLeft.ts`, pure, the clock
passed in): once the count has moved on three times in a step, the time left is
the items left times the time per item since the step was first seen, shown as
"about 40 s left for this step". The progress card shows the reference photo
(or the single photo) dimmed above it, from the picked file's object URL.

1. **Decode.** Every file is decoded in a worker with `createImageBitmap`
   (`imageOrientation: 'from-image'`, so EXIF rotation is applied) and drawn
   onto an `OffscreenCanvas` at the _working size_. The working size comes
   from the reference photo's dimensions, the frame count and the device's
   memory budget (`vision/pipeline/deviceBudget.ts`, `budget.ts`): the
   pipeline's peak,
   `max(frameCount × 3 + 5, 37) × width × height` bytes (every aligned
   frame as RGB, plus the reference copy and one band of output; or the
   stack and two float layers once the frames are gone), must fit the budget, and
   the long edge never exceeds the chosen output size (small 1024, standard
   1600, large 2400). The picker opens on the largest of those sizes that
   comes out whole in one pass for the photos picked (`defaultBurstQuality` in
   `vision/pipeline/outputSize.ts`; a 12 MP photo stands in until the
   reference's size is read), or on the size last chosen on the device
   (`exposure/sizePreference.ts`, `output-size` in `localStorage`), shared
   with the single-photo card.
2. **Reference features.** The middle frame of the burst is the reference
   unless the picker marked another (`usePickedPhotos`, `referencePosition`):
   it minimises the largest camera drift to any other frame. Its grayscale
   copy at the _alignment size_ (long edge ≤ 960) goes through ORB:
   FAST-9 corners with non-maximum suppression, bucketed on a grid so the
   corners spread over the whole frame, an intensity-centroid orientation,
   and 256-bit rotated BRIEF descriptors.
3. **Align.** A pool of one to four workers (`hardwareConcurrency - 1` within
   that range) takes one frame each: same ORB features, brute-force Hamming matching
   with Lowe's ratio test and cross-check, RANSAC over a normalised-DLT
   homography with a 3 px inlier threshold, least-squares refinement on the
   inliers, and a sanity check on the model (scale, skew and perspective
   bounds). The homography is scaled to working coordinates. What it leaves
   is then measured at the working size (`vision/warp/residualMesh.ts`): the
   reference's decode picks, in every tile of a grid of at most 48 × 36 tiles
   (none narrower than 64 px), its most textured 48 px square, and the align
   worker finds each square in the frame as the homography lays it over the
   reference, within ±8 px by normalised cross-correlation (0.9 or better)
   and to a fraction of a pixel by Lucas–Kanade steps. A tile that strays
   more than 2 px from its neighbours' median is dropped, the empty tiles
   (sky, movers) take their neighbours' mean, and the mesh of shifts is
   warped away with the homography: the frame is
   inverse-warped into the reference frame with bicubic sampling (Catmull-Rom for clean frames, Mitchell–Netravali for noisy ones), producing
   an RGB image in bands of 64 rows and, per row, the one run of columns the
   source covers (a warped rectangle is convex, so a row never covers two
   runs). A tone curve per channel (`vision/stack/exposure.ts`), estimated over the
   overlap, brings each frame to the reference's exposure. While stacking, a sample of pixels also records how noisy the burst is (`noise` histogram in `stackRows`); the first render smooths the median background and the mean with a guided filter when the stacked result keeps 1.5 levels of noise or more. A frame with too
   few inliers is **skipped**, not guessed at, and so is one that finds less
   than 0.7 of the burst's lower median share of the reference's squares
   (`misalignedFrames` in `vision/pipeline/blurred.ts`): it is dropped from
   the stack worker like a blurred frame and reported as skipped. Every aligned frame, and the
   reference, also reports its **sharpness** at the alignment size
   (`vision/image/sharpness.ts`: the variance of the 4-neighbour Laplacian
   over the variance of the pixels, so exposure does not count). Once all
   are aligned, a frame below 0.7 of the burst's lower median is
   **blurred** (`vision/pipeline/blurred.ts`) and dropped from the stack
   worker before the crop; the reference never is.
4. **Stack.** A dedicated worker keeps every aligned frame. The largest
   rectangle every aligned frame covers, found from the row runs alone,
   becomes the output crop, and only its pixels are stacked: per pixel over
   all frames, four estimates of the static scene
   (`StackResult.backgrounds`: the **median**, a **trimmed** mean of the
   middle half, a **clipped** mean of everything within three MAD-sigmas of
   the median, and the median of the densest 32-level window, the **mode**)
   the **mean** (the long exposure) and the **brightest** value (light
   trails). Stacking walks the crop band by
   band and frees each frame's band once its rows are done, so the frames
   shrink while the result grows.

   When the burst does not fit whole, the plan splits the rows into up to
   eight **strips** (`WorkingPlan.stripRows`, whole bands). Each frame then
   keeps only its first strip on arrival, after its tone curve is taken
   from the whole frame; the crop still follows from every frame's row runs.
   For every later strip each aligned frame is decoded and warped again,
   only those rows, with the homography and the mesh its alignment returned, gets the
   same tone curve, and is stacked before the next strip is fetched. The result is
   the same, bit for bit, as one pass (`runPipeline.strips.test.ts` runs the
   real services both ways); the price is one more decode of every photo
   per strip.

5. **Composite.** From those buffers the result is rendered for the current
   background choice and slider values: `background + mask × (ghostStrength ×
blur(moved − background) + glow × blur(max(moved − background, 0)))`, where
   `background` is the estimate picked in `CompositeParams.background`,
   `moved` is the mean, or the brightest value with `CompositeParams.trails`,
   and `mask` the painted ghost mask (below), 1 everywhere until the user paints. It
   works one colour channel at a time with the blur done in place, so only
   two single-channel float layers exist at once. It re-runs on every slider
   change in the stack worker, so the aligned frames are never touched again:
   at once, without a debounce, one render at a time, and of the changes made
   while one renders only the newest next (`components/Result/useLiveRender.ts`).
   The first render, at
   the look the result opens with, is part of the run: it reports the
   `compositing` stage ("Rendering the picture") and the run resolves with
   the picture (`ExposureResult.opening`). It is the slowest render (the noise
   smoothing and the hole fill happen there), and the result screen opens on a
   drawn canvas, never an empty one.

The result screen shows the picture in `ResultFigure`, shared by the burst and
the single-photo result: pinned under the header while the controls scroll on
a phone (from 30rem of window height up; in a shorter window it scrolls away and
leaves them the room), beside them over the window's whole width on a desktop. A tap on it
(a release before compare's 150 ms hold) or its full-screen button opens
`Viewer`, which draws the same `RgbaImage` the screen holds on a second canvas
(no new render; one more 4 bytes per working pixel while it is open) and places
it with a CSS transform. The zoom and pan arithmetic is pure
(`components/Result/Viewer/zoomView.ts`): the scale stays between fitting the
stage and 100 %, one image pixel per CSS pixel, the point under the wheel or
the pinch stays put, and the picture never leaves a gap at an edge it could
cover.

Until the picture of the latest change is drawn at its full size, the canvas
is `aria-busy`, Save, Share and the full-screen button are disabled and the
status line says the picture is being drawn (`LiveRenderController.final`;
`renderLanes.ts` decides, pure, which answer replaces the picture shown and
when it is final). The canvas keeps the result's full size throughout: a
smaller preview is stretched over it, so the layout never moves. A render that
fails shows its message and the status line falls silent; the message goes with
the next change or once the full-size picture of the same change arrives after
all. A saved or shared picture counts as such (`useExport`) only until another
one replaces it on the screen.

### The ghost mask

`CompositeParams.ghostMask` says where the ghosts stay: a grid of one byte per
cell, 255 keeping the composite as it was, 0 showing the background alone. A
result opens with `GHOSTS_EVERYWHERE`, one cell of 255 stretched over the whole
picture. The paint mode (`components/Result/Paint/`) paints a grid of one cell
per 4 × 4 working pixels (`maskGridSize`, `vision/stack/ghostMask.ts`), rounded
up at the far edges: 400 × 300 cells, 120 kB, for a 1600 × 1200 result. A
stroke paints a copy of the mask with a round brush (`vision/image/brush.ts`:
every cell whose centre lies within the radius of the dragged segment), and
when the finger lifts the new mask goes out with the other params in the next
`render` request, through `useLiveRender` like a slider change: the mask
travels whole with every render (copied, not moved, since the screen keeps it
for Undo), so the stack worker holds it only while it renders and a render can
never pair the look of one change with the mask of another. The worker feathers
it (`featherMask`, `vision/stack/ghostMaskRows.ts`: three passes of a one-cell box blur, clamped to 0–1) and
`composite` stretches it bilinearly between cell centres over each row
(`maskRows`); a mask of one value everywhere skips both and fills the rows. Between equal cells the weight is that cell's exactly, so where
the mask is 1 the output is the unmasked composite to the bit and where it is 0
the background to the bit. The presets (`presetMask`: everywhere, nowhere, the
top or the bottom half) are the keyboard's way to a mask. Undo keeps the
replaced masks on the main thread, at most `UNDO_STEPS` (20) of them.

Export draws the composite at working resolution to a canvas and hands the
JPEG to `navigator.share` when the browser can share files, else to a download
link.

### Memory

Everything at working resolution lives in one worker as RGB `Uint8ClampedArray`
bands of 64 rows; the main thread only forwards transferable buffers. Peak
memory is `max(frameCount × 3 + 5, 37)` bytes per working pixel
(`peakBytes`, `vision/pipeline/budget.ts`):

- while stacking, every aligned frame (3 bytes, no alpha and no coverage
  mask: a frame's coverage is two numbers per row), plus the copy of the
  reference that compare shows and one band of output in flight (5). The
  stack's own 18 bytes (four backgrounds, the mean and the brightest) never add to that
  peak: each output band is allocated as the frames' bands above it are
  freed.
- while rendering, the stack (18), the reference copy (3), two
  single-channel float layers (8), the RGBA output (4) and at most a layer's
  worth of rows the blur saves before overwriting them (4), by which time the
  frames have been released. A painted ghost mask adds a sixteenth of a byte
  (its cells) and a quarter (the feathered weights, as floats) per working
  pixel while it renders, 0.6 MB at 1600 × 1200. The blur's 4 bytes are a
  whole layer only for a picture at most 264 rows high (`savedRows` of the
  widest glow blur); from about 300 rows on they leave room for the mask's
  third of a byte, so the constant stays 37. Leaving a burst's movers out
  adds no byte per working pixel: the stack worker's one mask per frame is at
  the alignment size, a frame's shadows are part of that mask, and the colour
  chosen per pixel is written into the median's own output band from a
  workspace of 8 bytes per frame. The main
  thread keeps the mask and up to 20 earlier ones for Undo: 2.4 MB at
  1600 × 1200, 5.4 MB at 2400 × 1800.

While aligning, the align workers add their own share: each holds its photo
decoded at full size (6 bytes per photo pixel with the halved copies on the
way down) and 8 bytes per working pixel. The full-size decodes are paid
first; a pool whose decodes would take more than a quarter of the budget
runs fewer workers. The reference decode plans the pool
(`chooseWorkingSize` returns `alignWorkers`) and the coordinator starts the
remaining align workers only then.

The budget comes from the device (`exposure/deviceProfile.ts`): a quarter of
the memory Chromium reports, within 256 MiB and 2 GiB, or 768 MiB on a touch
device and 1.5 GiB on a desktop where the browser reports none. It is the
input to the working-size choice, so a fifty-photo burst simply comes out
smaller rather than crashing the tab, and the picker shows that size, from
the same plan, before the burst is combined.
`vision/golden.test.ts` holds the kernels to digests recorded before the
bands, row runs and in-place blur were introduced: the saving costs no bit of
the output.

### Another run of the same photos

The result offers two ways back to the picker: **Change settings** keeps the
photos, the reference and the settings (the page remembers the last ones
combined with, and the single-photo detail), **New photos** clears them. What a
run worked out about the photos stays in `useExposure` for the session as a
`KeptWork` (`exposure/keptWork.ts`), handed to the next `runPipeline` as `kept`
and refreshed through `onKeep`:

- the **alignment**: every photo's verdict (aligned, skipped, blurred,
  unreadable) and, per stacked frame, its homography, mesh and warp kernel. It holds
  while the files (the same `File` objects, in the same order), the reference
  and the inputs of the working size (`WorkingSizing`: frame count, budget,
  output size, pool) are the same. A run that takes it over decodes the
  reference as usual, then sends every stacked frame as one `warp-rows` of all
  its rows instead of `align` (the `placing` stage): no features, no matching,
  no learned second try, and the blurred frames are not decoded at all.
- the **movers**: the moving and the standing masks and the shadows of the reference and every
  stacked frame, at the alignment size, with the detail they were searched
  with. They hold beside that alignment while the detail is the same, so a new
  choice for people who stand about only draws the trails again
  (`movers-trail`), and `Remove` after either look starts no single-photo
  worker at all. They are kept only while they take at most a quarter of the
  memory budget (`KEPT_MOVERS_SHARE`).

`reusableFor(kept, run)` is the one place that decides what still holds: other
photos, another reference or another working size void everything, another
detail the movers; the look, Classic, Remove or Blur and the standing blur void
nothing. The page drops it all (`forget`) on New photos, on Clear and whenever
a photo is added or removed or the reference changes.

### Worker protocol

`vision/pipeline/protocol.ts` declares the discriminated unions both sides
speak. Every request carries an `id`; every response echoes it. Buffers move
as transferables. There is one worker script, a few lines of glue: every
worker the coordinator starts runs it, and `vision/pipeline/exposureService.ts`
routes each request by type to the align handlers or the stack session, so a
worker's role is only which requests it is sent. The logic lives in
`vision/pipeline/` as pure functions (`analyseReference`,
`alignToReference`) and a `createStackSession()` object, all tested in Node
without a browser. Decoding (`exposure/decode.ts`,
`createImageBitmap` plus `OffscreenCanvas`) is the one step only a browser can
run; the align workers do it so the main thread never touches pixels. The
coordinator (`exposure/runPipeline.ts`) takes a `WorkerFactory`, so its unit
tests drive it with in-process fakes that call those same handlers.

The reference frame is decoded first (its dimensions and the frame count fix
the working size, the align workers and the strips), its features and its
squares are computed once, and both go out: the features, the blur radius they
were found with and the squares (about 2 MB at 12 MP) to every align worker, the frame itself to the stack worker. Every other frame is decoded, aligned and warped
inside one align worker and then forwarded, still as a transferable, to the
stack worker (`add-frame`), which brings it to the reference's exposure
and keeps its first strip. The frames are stacked in burst order, whatever order
they arrived in. `drop-frame` forgets a frame again
that turned out blurred. `crop` then fixes the crop, and
`stack-rows` stacks one strip and answers `stacked` with how many pixels of
the crop so far every frame's mask hides (`unseen`); the coordinator reports
the last count as a share of the crop (`ExposureResult.unseenShare`), which the
result screen names (`result-unseen`) when it is above 0; between strips, `warp-rows` has every align
worker decode and warp its frames' rows again and `add-rows` hands them to
the stack worker. With one strip that is `crop` and one `stack-rows`, and the
align workers stop before it.

### The learned second try

`learned-reference` (the reference photo, the working size and the folder the
weights are served from) makes an align worker read `ml/xfeat-core.bin`, decode
the reference at the working size and keep its XFeat keypoints; `align-learned`
then answers like `align` for one frame, with `aligned` (kernel included),
`skipped` or `unreadable`. The coordinator (`retryWithLearning` in
`burstAlignment.ts`) sends them, to the first align worker only, for every frame the
corner-based pass skipped, before the blurred frames are dropped. The worker
script calls `allowOnlyOwnOrigin` because it now fetches. The network is
`vision/features/xfeat/` (`net.ts` the forward pass, `keypoints.ts` the
keypoints, descriptors and mutual matching, `detect.ts` the resize to a multiple
of 32), the second alignment `vision/pipeline/learnedAlignment.ts`; the
fit and the checks are shared with the corner-based alignment (`alignFromPairs`).

### Moving things in a burst

The picker's **Moving things** setting (`Classic`, `Remove`, `Blur`, and how hard to
search; with `Blur` also what becomes of people who stand about) starts the single-photo worker after the frames are
aligned, and as many more as search with it (`burstMovers.ts`). Each gets a
`movers-search` with a run of neighbouring photos (the reference and the
stacked frames, in the order they were picked, whatever order they finished aligning in): it decodes each at the alignment size and finds people, vehicles and
animals (the COCO classes `person`, `bicycle`, `car`, `motorcycle`, `airplane`,
`bus`, `train`, `boat`, `bird`, `cat`, `dog`, `horse`, `sheep`, `cow`; no truck)
with one model load and the same regions as the single-photo mode, keeping every
instance the model is more than 10 % sure of with its score, and answers
`movers-searched` with the decoded photos and those instances, moved out. How many search
at once is `moverFinders` (`vision/pipeline/moverFinders.ts`): one where the model
runs on WebGPU (`useInferenceBackend` asks the browser for an adapter when the
page opens, and assumes WebGPU until it has answered) or on several Wasm threads
(`inferenceThreads`, [below](#static-hosting)), else as many as the pool
has workers, at most two, while every model past the first fits in a quarter of
the memory budget at 256 MiB each (`FINDER_BYTES`); a phone that reports no memory
(768 MiB) searches on one. The others stop once their share is searched. The first
then gets `movers-masks` with every file and transform, which of them is the
reference (`reference`, a position) and what all the searches
answered, in the order of the photos; it lays every frame over the reference at the reference's
exposure (the stack's tone curve), moves
each instance there too (`effects/warpMask.ts`) and judges it
(`pipeline/movingInstances.ts`, over `pipeline/staticMovers.ts`):
a mover is an instance whose own frame lies at least 18 levels over its pixels from the scene
(`sceneMedian`: per pixel the median of the frames that reach it with no detection there, or of all frames where
fewer than a quarter are left), or one the model is more than 30 % sure of that is under 200 pixels
or whose pixels change by 18 levels or more on average over the burst. An instance the model is
unsure of that does not move is dropped, a sure one that does not move is still (a statue, or
someone standing about). The movers of each photo, added up, grow by 1.2 % of the long edge into
its mask. Each mask then gets the movers' **shadows** in that frame alone
(`pipeline/moverShadows.ts`): every pixel outside it whose luma lies at least 12
levels below the per-pixel median of the frames and at most 85 % of it, joined
to a mover through such pixels, four-connected, within 6 % of the long edge
(as steps along the shadow). Finding them takes 9 bytes per alignment pixel
of the one frame at hand (the steps, the queue and the answer); the answers
add 1 byte per alignment pixel per photo to what the single-photo worker
already holds. `movers-masked` answers the moving and the
standing masks and the shadows, one of each per photo. The coordinator hands one
mask per photo to the stack worker (`add-mask`, by burst index or `reference`):
with `Remove`, the movers and their shadows (`maskUnion`); with `Blur`, the
movers alone, since a trail is drawn over the shadow's ground anyway. Once every frame has one,
`stackRows` takes the median background at a pixel over the frames that show
no mover there, as one frame's colour (`stack/cleanBackground.ts`): the visible
frame nearest the per-channel median of the visible ones, averaged with every
visible frame within 30 levels of it over the three channels, so the channels
are never taken from different frames. Where every frame hides it, the pixel
keeps the plain median and is a hole that the session fills from the colours
around it (`effects/inpaint.ts`) at the first render. `Remove` stops there and
opens with the ghosts and the glow at 0 (`openingCompositeParams`), so the
render is that background. With `Blur` the same request
takes up to eight frames evenly spread over the
burst (`pipeline/blurFrames.ts`), in burst order, follows each mover from one sample to the next
by the centre of its mask area (`pipeline/trackAreas.ts`: nearest plausible
pair first, a step of at most 40 % of the long edge, an area that changes by
less than three times), decodes and aligns those frames at the working size, brings them to the
exposure of the reference (decoded first, once) and
smears every mover along its step (`effects/smear.ts`): each pixel under the
mover's soft mask is stamped at every position of the path, so the streak joins
one sample to the next as a long exposure would. The last sample's movers
streak back along the way they came. People who stand about (the still instances,
grown alike, whose pixels change by 14 to 18 levels over the burst, or movers that
move less than 0.6 % of the long edge)
are blurred sideways by the choice in the picker, or left alone. The answer is
the masks, the standing areas and the sums of premultiplied colour and coverage
(`pipeline/trail.ts`), moved to the coordinator, which sends them to the stack worker after the last strip as
`set-trail`. The session keeps them and, at every render, redraws the long
exposure as `background × (1 − coverage) + colour`, mixed with the plain mean by
the trail slider (`stack/trailMean.ts`), so the background mode and the sliders
keep working. `movers-trail` carries masks and standing areas an earlier
`movers-masked` answered, with the files, the transforms, the position of the reference and the trail settings,
and answers `movers-trailed` with the sums alone: the search is skipped and only
the sampled frames are decoded and smeared. The coordinator copies the masks to
the stack worker (`add-mask`) rather than moving them, so they can stay for the
next run. Progress goes out as `movers-progress` with a `phase`: `search`
(photos searched, of those that worker was given; the coordinator adds the
workers' counts up over every aligned photo), then `trail` (photos smeared, of the
sampled ones), which the coordinator reports as the `movers` and `trails` stages.
`npm run benchmark:movers` times the search in a served build
([developer guide](../how-to/developer-guide.md#mover-search-timings); the numbers
are in [design-decisions.md](../explanation/design-decisions.md#why-the-movers-of-a-burst-are-searched-on-two-workers-on-wasm-and-in-every-frame)).

### What no photo showed, invented

With `Remove`, the picker offers a switch, `learned-fill-toggle`, off by
default: invent what no photo showed with a learned model instead of filling it
from its surroundings (`MoversChoice.fill`, `learned` or `surround`). When it is
on and the stack reports an unseen area, the coordinator runs `fillLearned`
(`exposure/burstFill.ts`) after the trails and before the opening render:
`take-unseen` has the stack worker fill its holes from their surroundings and
move that background and the hole mask out (`unseen`); `fill.worker.ts`, started
for this alone and stopped after, answers `fill` (with the folder the model is
served from) by opening big-lama, 8-bit, on ONNX Runtime Web (WebGPU where the
device has it, Wasm elsewhere) and working through `fillTiles`'
512² crops one after another (`pipeline/fillService.ts`): each crop's input from
`fillInput`, the model's output blended into the hole by `fillBlend`, feathered
over three pixels. Progress goes out as `fill-progress` with a `phase`: `model`
(bytes fetched) and `fill` (crops done), which the coordinator reports as the
`fill-model` and `filling` stages. `filled` carries the picture and the mask back;
`adopt-fill` hands the picture to the stack worker, which takes it as its
background. The mask stays on the main thread (1 byte per working pixel) as
`ExposureResult.fill` (`learned`, with the invented area), which the result
names (`result-unseen`) and draws over the picture on request (`invented-toggle`,
`invented-overlay`). A model that fails leaves the surround fill and the run
ends with `fill` `failed` and the cause, shown as `result-fill-error`; Cancel
ends the run and stops the worker. The model is about 53 MB and is fetched only
then, cached by the service worker's `ml/` route.

## The single-photo mode

With exactly one photo picked, the picker offers this mode's action instead
of the burst's settings and Combine. `useSinglePhoto` → `runSinglePhoto` starts `single.worker.ts`, which
runs `createSingleService` over three requests: `single-prepare` (decode to
the detection long edge, 1600, or 1024 below the default memory budget and
never above the output; segment with RF-DETR-Seg Small on ONNX Runtime Web, WebGPU where the device has
it and Wasm elsewhere: `fast` reads the whole photo stretched to the model's 384²,
`thorough` adds squares of 384 px a quarter overlapping, 1:1 on the photo (`effects/tiles.ts`; 19 passes
for a 1600 × 901 photo); every instance the model is more than 30 % sure is a person, or 25 % when its mask covers
less than 512 of the 384² input pixels, or 40 % when it covers 4096 or more of them in a tile, is marked where its
mask logit, stretched bilinearly onto its region, is positive, and kept as a mask of its own, cut to its bounds
(`effects/findInstances.ts`); the whole photo's outline of a person goes where a tile shows the same one finer, an
instance two passes see (sharing at least half the smaller one's pixels, as the whole photo and a tile see the same
person) is merged into one, and the list goes in reading order (`effects/instances.ts`);
reject the photo when no instance is left; decode the photo again at the output
long edge, unless the two are the same, stretch the mask onto it bilinearly,
lift the people into a layer and fill the plate behind them),
`single-render` (one effect with strength, direction and outline width, and the
corrections below; a new outline width rebuilds the scene from the grown mask) and
`single-render-original` (the photo, for compare). The photo, the instances found, the
corrections the mask was built from, that mask and the
scenes it was rendered from are a `Stage` (`vision/pipeline/singleStage.ts`),
which keeps the scene of the last outline width asked for. `single-prepared` answers
with a copy of the instances (`people`), which the result screen draws and toggles. Progress goes out as
`single-progress` with the stage (`decode`, `model`, `detect`, `prepare`);
during `model`, `done` and `total` are bytes of the model and the runtime,
during `detect` the sections of the photo (the whole photo and its tiles) the
model has seen. The mask found so far is not shown while the search runs.
`runSinglePhoto` then reports `render` while the first effect renders at the
default params, and resolves with it (`SingleResult.opening`), so the result
screen opens on a drawn picture.
Unless the output is small, `runSinglePhoto` then starts a second worker from the
same script for the previews: `single-downscale` has the first hand out a copy of
the photo area-averaged to the preview's long edge (the window's
shorter side, between 480 and 960 px, `vision/pipeline/preview.ts`), and
`single-adopt` makes it and a copy of the instances the second worker's stage, which keeps the scenes of
three outline widths. While a slider moves, every change renders in the preview
worker at once; once the settings rest for 250 ms the first worker renders the
full size. The two never wait for each other, and each renders one request at a
time, the newest waiting one next. A preview is used only where its long edge is at
most 70 % of the output's, about half its pixels.
Nobody found ends on the error screen with the `no_people` failure, never on
an unchanged photo. The output long edge is the size chosen on the card, up to
the photo's own, as far as the budget holds it (`singleOutput` in
`vision/pipeline/outputSize.ts`): by arithmetic, 80 bytes per output pixel at
the peak (the photo, the mask, the plate and a 16-byte people layer kept, and
smoke's three more layers and the answer while it renders), so 4000 × 2252
peaks near 720 MB and a 2 GiB budget holds a 12 MP photo whole. The preview
worker's peak is set aside first: 121 bytes per pixel of the largest preview
(the photo, the mask, three scenes and a smoke render), 84 MB for a 4:3 photo. Measured in
headless Chromium on four shared cores, with DeepLab before #63, one 2000 px street photo upscaled to
4000 × 2252, fast detection: the result opened after 26.5 s (12.0 s at
1600 × 901), and a change of effect took 8.8 s for smear, 2.7 s for liquid,
20.8 s for smoke and 9.1 s for motion (1.6, 0.6, 3.5 and 1.7 s at 1600 px). Since
the preview, the first picture of a change follows in 0.2 to 0.6 s at either size
(`npm run benchmark:render`; the numbers are in design-decisions.md). One pass of RF-DETR-Seg at 384² takes 3.0 to 3.3 s on Wasm,
one thread, in headless Chromium on four shared cores, contended; a 640 × 480 photo searched `thorough` (5 passes) took about
18 s in the e2e suite, the 83 MB download (69 MB since the plain runtime build) from the local server and the session included. A phone has not been measured.

### Correcting who the effect covers

The model can miss someone or take a statue for a person, so the single-photo
result lets the user correct it (`components/Single/PeoplePanel.tsx`). **Show who
was found** lays `DetectionLayer` over the picture: every instance outlined
(`components/Single/peopleOverlay.ts`, an outline 1/320 of the long edge wide, at
least a pixel) and numbered, in the accent while the effect covers it, in grey
once left out. A tap on an instance (`instancesAt`, by its own pixels, not its
bounds) leaves it out of the effect, a second brings it back; the same instances
are buttons in the card, in reading order, named "Person 3, included" or "Person 3,
left out", which Space or Enter toggles. The ghost brush of the burst
(`components/Result/Paint/`: `usePaint`, `PaintSurface`, `BrushControls`) paints
what the model missed in (**Add to the effect**, the keep value 255) or what it took
wrongly out (**Keep as photographed**, the empty value 0), on a grid of one cell
per 4 × 4 pixels of the detection size; a cell nobody painted holds 128 and leaves
the pixel to the model. Undo goes back over the strokes, as for a burst.

The corrections are a `PeopleEdit` (`vision/effects/peopleEdit.ts`): the indices
left out and the painted grid. They are part of the render params
(`SingleParams.people`), so they travel with every `single-render`, as the ghost
mask does, and never pair with the look of another change. A worker whose stage
was built for another edit (`sameEdit`, `vision/effects/editedMask.ts`) rebuilds its mask: the instances left in,
added up at the detection size, the painted cells stretched over them by their
nearest cell (`editedMask`), then stretched bilinearly onto its own size, as the
first mask was; every scene it kept is dropped and the one asked for is built.
The model never runs again. With everyone left out or painted out, the render is
the photo as it is.

Memory: each instance is kept at the detection size, one byte per pixel of its
bounding box, never at the output size; a person 100 × 250 px in a 1600 × 901 photo
is 25 kB, and ten such are 250 kB. The prepared worker, the preview worker and the
screen each hold one copy. The painted grid is a sixteenth of a byte per detection
pixel, 90 kB at 1600 × 901 (400 × 226 cells); one copy goes with every render, and
the screen keeps up to 20 for Undo, 1.8 MB. A new edit costs the worker two
transient bytes per detection pixel (the union and the stretched grid, 2.9 MB at
1600 × 901) before the mask at its own size replaces the old one, which the
80 bytes per output pixel already count. While shown, the overlay is a canvas of
the detection size: 4 bytes per detection pixel for its pixels and as much for
its backing store, 11.5 MB at 1600 × 901.

## The screen

The app is one route: the states of one page, driven by `useExposure` for a burst and `useSinglePhoto` for one photo. A
second, static route, `/privacy/` (`privacy/page.tsx`, test ids `privacy`,
`privacy-photos`, `privacy-stored`, `privacy-saved`, `privacy-reports`,
`privacy-hosting`, `privacy-back`), says in both languages what stays on the
device and what the host sees.

| State          | Component                                                                           | Test ids                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| -------------- | ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Picking photos | `PhotoPicker`                                                                       | `photo-dropzone`, `photo-input`, `pick-photos`, `photo-tile` (with `data-reference`), `photo-thumb`, `choose-reference`, `remove-photo`, `reference-badge`, `reference-hint`, `photo-count`, `clear-photos`, `quality-select`, `result-size`, `movers-select`, `movers-detail-select`, `learned-fill-toggle`, `standing-select`, `combine`, `picker-notice`                                                                                                                        |
| Combining      | `Progress`                                                                          | `progress`, `progress-photo`, `progress-stage`, `progress-count`, `progress-bar`, `progress-time-left`, `progress-reused`, `progress-reused-step` (with `data-step`), `frame-status`, `cancel`                                                                                                                                                                                                                                                                                     |
| Result         | `Result`                                                                            | `result-canvas`, `result-stats`, `result-skipped`, `result-blurred`, `result-unreadable`, `adjust-toggle`, `background-select`, `trails-toggle`, `ghost-slider`, `blur-slider`, `glow-slider`, `people-slider`, `trail-slider`, `compare-toggle`, `open-viewer`, `result-unseen`, `result-fill-error`, `invented-toggle`, `invented-overlay`, `download`, `share`, `export-status`, `change-settings`, `new-photos`; each slider's `<slider>-info` button and `<slider>-help` text |
| Ghost brush    | `PaintPanel` among the burst result's controls, `PaintSurface` over its picture     | `paint-toggle`, `paint-surface`, `brush-empty`, `brush-keep`, `brush-size`, `paint-undo`, `preset-everywhere`, `preset-nowhere`, `preset-top`, `preset-bottom`                                                                                                                                                                                                                                                                                                                     |
| Full screen    | `ResultFigure` opens `Viewer` (both results)                                        | `viewer`, `viewer-stage`, `viewer-canvas`, `viewer-zoom`, `viewer-zoom-in`, `viewer-zoom-out`, `viewer-fit`, `viewer-compare`, `viewer-close`                                                                                                                                                                                                                                                                                                                                      |
| One photo      | `SinglePhotoCard` in the picker, then `SingleProgress` and `SingleResult`           | `single-photo-card`, `detail-select`, `quality-select`, `result-size`, `single-photo`; the progress and result ids above, plus `effect-select`, `strength-slider`, `angle-slider`, `grow-slider` (`single-result` is the result's root)                                                                                                                                                                                                                                            |
| Corrections    | `PeoplePanel` among the single result's controls, `DetectionLayer` over its picture | `people-toggle`, `people-surface`, `person-toggle` (one per instance, in reading order); the brush's `paint-toggle`, `paint-surface`, `brush-keep` (adds), `brush-empty` (leaves as photographed), `brush-size`, `paint-undo`                                                                                                                                                                                                                                                      |
| Failed         | `PipelineError`                                                                     | `pipeline-error`, `retry`, `copy-diagnostics`, `copy-status`, `diagnostics`, `diagnostics-toggle`, `diagnostics-text`                                                                                                                                                                                                                                                                                                                                                              |

Always present: `Header` (`theme-toggle`, `language-toggle`, `open-help`),
`Help` dialog (`help-dialog`, `help-close`, `app-version`), the footer privacy
line (`footer-privacy`) and its links to the privacy page (`privacy-link`) and to
nobuddy.org's legal notice (`legal-link`). The privacy link, the way back and the
404 page's are document navigations, not `next/link`: only leaving the document
raises the question `useLeaveWarning` asks.

## Static hosting

- `next.config.ts` sets `output: 'export'`, `trailingSlash: true`, and a
  `basePath` of `/ExposureBuddy` in production builds (the Pages project
  URL; `PAGES_BASE_URL` overrides it for a custom domain).
- `public/sw.js` precaches the shell (`./`, `privacy/`, `site.webmanifest`, `logo.svg`)
  and every file in `precache.json` at install, then serves `_next/static/**`
  cache-first, `ml/**` (the models and their runtime, none precached) cache-first in a separate cache that outlives builds, and the shell network-first, one cache per build
  (`NEXT_PUBLIC_BUILD_ID`); a new build's worker deletes the previous builds'
  caches and nothing else on the origin. `npm run build` runs
  `scripts/precache-manifest.mjs` after `next build`, which lists
  `out/_next/static/**` without source maps into `out/precache.json`; a
  build without the manifest (`next dev`) logs a warning and caches on
  demand instead. Every answer goes out as a fresh `Response`
  copy so the request's `#params=` fragment, which Turbopack's worker chunk
  boots from, survives. Offline, the shell is matched whatever the query. Two
  requests for the same `ml/` file at once take turns (`mlAsset`), so the second
  gets the first's copy instead of a download of its own; after 20 seconds it
  downloads for itself, in case the first is stalled or was cancelled.
- The worker adds `Cross-Origin-Opener-Policy: same-origin` and
  `Cross-Origin-Embedder-Policy: require-corp` to everything it serves
  (`isolated`), when serving, never to what it stores; a response of status 0
  and the share's redirect pass untouched. A page opened through it is
  cross-origin isolated, and there the model runs on
  `min(hardwareConcurrency - 1, 4)` Wasm threads (`inferenceThreads` in
  `exposure/ml/runtimeSupport.ts`, asked by the page and by the ML workers
  alike). It stays on one thread on the first visit and after a hard reload,
  which the worker does not serve, on WebKit, and where WebGPU does the work.
  Nothing ever reloads a page to gain isolation
  ([why](../explanation/design-decisions.md#why-the-service-worker-isolates-the-page-and-where-wasm-gets-threads)).
- The manifest's `share_target` POSTs the shared files as multipart field
  `photos` to `share-target/` under the scope; nothing is served there. The
  worker answers that one POST itself: it keeps every non-empty file in the
  Cache Storage cache `exposurebuddy-shared-photos` as
  `shared-photo/<position>/<encoded name>` (all or none, an earlier share
  replaced) and redirects with `303` to `./?shared=1`. On that marker the page
  (`exposure/useSharedPhotos.ts`) drops it from the address, takes the files
  in order and empties the cache (`exposure/sharedPhotos.ts`), and hands them
  to the picker as if chosen there (`usePickedPhotos.addShared`); a share that
  delivered nothing shows the `share-empty` notice. Any other launch deletes a
  share no page ever took. An installed app asks the browser not to evict its
  storage (`useServiceWorker.ts`), since without the worker the `POST` goes to
  the host ([why](../explanation/design-decisions.md#why-shared-photos-reach-the-picker-through-the-service-worker-and-cache-storage)).
- GitHub Pages sets no response headers, and the first page comes from it, not
  from the worker, so the CSP is a `<meta>` tag and a frame-busting script deters casual framing in place of
  `frame-ancestors` (a sandboxed frame that forbids top navigation defeats
  it; no header is available to close that gap).

## CI/CD

`ci.yml` runs on every pull request and push to `main`: `prek` (hygiene,
typos, gitleaks over the history, zizmor, actionlint, markdownlint), then
`build_and_test` (build, tsc, prettier, eslint, dependency-cruiser, knip,
vitest with coverage, Playwright on chromium / mobile / firefox / webkit-mobile
with e2e coverage),
`opengrep` (SAST, error severity blocks), `lighthouse` (against the export
served under its base path) and `zap_baseline` (a passive OWASP ZAP scan of
the export). `mutation.yml` runs Stryker over `mutation-targets.mjs` apart from
CI (incremental on a pull request, in full on `main` and weekly), so the
deploy never waits for it. A local checkout runs Playwright on Chromium only (desktop and
Pixel 7); Firefox and WebKit need the `CI` or `E2E_ALL_ENGINES` variable and
the browsers installed. `pages-deploy.yml` builds and publishes `main` once
CI has passed on it, then runs the Chromium suite against the live site.

`auto-merge.yml` has two jobs. `auto-merge` runs on a Dependabot pull request
and merges it once the required checks pass, only if it is a patch or minor
npm bump of direct devDependencies and every `web/package-lock.json` entry it
adds or changes is `dev: true`, which the deploy build never runs
([why](../explanation/design-decisions.md#why-dependabot-auto-merges-only-dev-only-lockfile-changes));
it does not approve, and everything else waits for review. `catch-up-ci` runs
hourly (`7 * * * *`): that merge starts no push run, so it dispatches `ci.yml`
on `main`'s tip when no push or dispatch run exists for it, and
`pages-deploy.yml`'s hourly run deploys the tip once that run passed.
