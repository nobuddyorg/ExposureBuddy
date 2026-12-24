# Design decisions

Why things are the way they are, where reading the code once would not tell you. For _what_ exists, see the [Architecture reference](../reference/architecture.md).

## Why there is no backend, and privacy is the product claim

A burst is thirty or fifty full-size phone photos, often of a place the photographer is standing in. Uploading them to a server would make the app slower (a hundred megabytes up a mobile link before anything happens), more expensive (compute and storage for every visitor) and, above all, something a visitor has to trust. Keeping every byte on the device removes all three: the app is a static export on GitHub Pages, the only network traffic is the app shell itself, and the footer's _Your photos never leave this device_ is a statement about the architecture, not a policy.

That claim is enforced, not hoped for. The document's CSP (`connect-src 'self'`, `img-src 'self' blob:`) leaves no origin to send pixels to; the workers, which a static host cannot hand a CSP of their own, are held to the same rule in code: before it serves a request, each one replaces its `fetch`, `XMLHttpRequest`, `WebSocket`, `importScripts` and `sendBeacon` with versions that refuse another origin (`exposure/ml/ownOriginOnly.ts`), and the architecture check keeps `vision/` from importing anything that reaches the network; there is no analytics, no third-party script and no font fetched at runtime; and CLAUDE.md rules out any feature that needs a server. The cost is that everything the app does has to fit in a browser tab on a phone, which is what most of the decisions below are about.

## Why diagnostics are copied, not reported

A failure on someone's phone is the one case where a developer would want data from the device, and the no-telemetry rule rules out the usual answer. The error screen therefore builds a plain-text report (`exposure/diagnostics.ts`: version, browser, memory budget, photo count, output size, the stage reached, how many frames ended in each status, the steps kept from an earlier run, the failure's kind) and offers to copy it. The visitor sees every line before it goes anywhere and decides where it goes. It leaves out what could identify the photos: no pixel, no file name, not even the name of a file that failed to decode. The version comes from the build (`next.config.ts`: the package version and, on CI, the commit), so a report can be matched to the code that produced it. The report is in English whatever the interface language, since its reader is whoever fixes the bug.

## Why the kernels are plain TypeScript, and where WASM and ML come in

OpenCV.js would have given ORB, `findHomography` and `warpPerspective` for free, at the price of an eight-megabyte WASM binary in a PWA that promises to work offline, a black box nobody here can step through, and a dependency whose build is its own project. WebGPU would make the warp and the stack fast, but Safari and Firefox support arrived late and unevenly, and a second code path for the browsers without it would double what has to be tested.

Plain TypeScript over typed arrays keeps the whole pipeline in one language, debuggable in the browser and in Node, and, decisively, **testable the way the rest of the project is tested**: every kernel runs under Vitest on a synthetic image with a known answer, carries property tests where a property is easy to state, and sits on the mutation-testing list, none of which is possible for code inside a WASM blob. The cost is speed. Measured on a laptop, a twelve-frame burst at a working long edge of 1600 px aligns and stacks in a few seconds with the worker pool; a fifty-frame burst on a phone is tens of seconds. That is acceptable for an MVP, and the hard rule that `vision/` is pure keeps the door open: a kernel can be swapped for a WASM or GPU implementation behind the same function signature and the same tests when a measurement says it is worth it.

**That door is now open for ML and WASM where they measurably help (the owner's decision, issues #31 and #32).** The first feature to need it is the single-photo mode, which has to find people in a photo; no hand-written kernel does that. The rule that came with it: everything still runs on the device, from files the app serves itself. The model (`public/ml/rfdetr-seg-small.q8.onnx`, RF-DETR-Seg Small, 54 MB, [where it comes from](#the-people-model-rf-detr-seg-small-and-where-it-comes-from)) is committed; the ONNX Runtime Web runtime (`onnxruntime-web`, MIT; a 14.8 MB `.wasm` for devices without a GPU to compute on and a 28.7 MB one for WebGPU, each with its `.mjs` loader) is copied from `node_modules` into `public/ml/` by `scripts/copy-ml-assets.mjs` before `dev` and `build`, so it always matches the locked package. Neither is in the precache manifest: the first visit stays at about 1.3 MiB (1286 KiB and the privacy page), and the 69 or 83 MB are fetched, with a progress bar, only when someone picks a single photo or turns on the movers; the inpainting model (`lama-inpaint.q8.onnx`, 52.8 MB, [below](#the-inpainting-model-big-lama-8-bit-and-where-it-comes-from)) only when someone opts in to the learned fill. The service worker keeps them cache-first in a cache of their own (`exposurebuddy-ml-3`; adding the inpainting model, #71, needed no new one) that survives deploys, so the mode works offline after its first use and a new build does not download them again. Bump that number when `public/ml/` ships a different model or runtime; the old cache is then deleted.

Why RF-DETR-Seg on ONNX Runtime Web (#62, #63): the first version ran DeepLab v3 on MediaPipe's image segmenter, a 2.7 MB semantic model that looks at a 257 px copy and needed hundreds of tiles and a vote between them to see a street crowd, and still found 18 of 102 far people with `thorough` and marked 38 % of a fountain statue (the [baseline below](#how-well-the-people-are-found-the-benchmark-and-the-deeplab-baseline)). RF-DETR-Seg is an instance segmenter: per query it gives a probability for every COCO class and a mask of that one object, so no vote between tiles is needed, and in the spike it marked 1.3 to 1.5 % of that statue. Small beat Medium and Large on the benchmark once tiled, because the tiles are 1:1 on the photo and a smaller input means more of them. ONNX Runtime Web runs it with WebGPU where the device has it and on Wasm elsewhere; its WebGPU build is aliased in `next.config.ts` to the non-bundled file, so the runtime loads from `ml/` (`env.wasm.wasmPaths`) and its binary never lands in `_next/static`, where the precache would take it. `ep.webgpuexecutionprovider.enableInt64` keeps the three int64 nodes after the query selection on the GPU; without it each pass copies to the CPU and back. Which build of the runtime a device gets, and on how many threads, is [below](#why-the-service-worker-isolates-the-page-and-where-wasm-gets-threads). A pass is the photo or one tile resampled to 384² (bilinear, without antialiasing, as the model was trained; `vision/effects/detectionInput.ts`). A query counts when its probability of a wanted class is above 0.3 (0.5 lost 14 mid and 36 far people tiled), or above 0.25 when its mask covers less than 512 of the model's 384² input pixels, a person the model sees small ([how that was measured](#why-any-person-the-search-keeps-counts-and-a-small-one-from-a-lower-score)), and its 96² mask is stretched onto the pass's region and marked where its logit is above 0 (`vision/effects/findInstances.ts`). Two settings, chosen on the picker: _fast_ reads the whole photo once; _thorough_, the default, adds overlapping squares (a quarter apart, `vision/effects/tiles.ts`) at the model's own 384 px, 1:1 on the 1600 px photo: 19 passes for a 1600 × 901 photo. The mask the effect covers is the union of every pass's instances: a person cut by a tile edge is the union of the halves, and the whole-frame pass covers whoever is larger than a tile. Since #73 the instances are also kept apart, so the result can leave one out; an instance two passes see is merged into one by the pixels they share ([below](#why-the-single-photo-keeps-a-mask-per-person-and-corrections-travel-with-the-render)), which leaves the union as it was. Tiles at 1200 px (13 passes) and 1000 px (9) were measured and lose far people (47 and 37 of 102 against 68). Phones are not measured. "Nobody found" means that no instance passed; there is no floor on how much of the photo the people cover. The browser needs WebAssembly with SIMD in a worker (`exposure/ml/runtimeSupport.ts` validates a one-instruction module); without it the mode says so before anything is downloaded. The model and the runtime are fetched by `exposure/ml/onnxModel.ts`, not by ORT, so one progress bar covers both files and the binary reaches ORT from memory; that file is the only one that imports ORT (`ml-runtime-in-one-place` in `.dependency-cruiser.mjs`). It lives in its own worker script (`single.worker.ts`) so the burst workers do not carry it, and `vision/` still imports nothing of it: the segmenter is injected into `vision/pipeline/singleService.ts`, which is tested in Node with a fake mask, and `exposure/ml/instanceSegmenter.ts` is tested with a fake model. The CSP stays as it is; a worker script served without headers, as GitHub Pages does, is not held to the page's `script-src`, and the e2e suite proves the Wasm runs, in all four engines.

The effects themselves (`vision/effects/`) are plain kernels and keep every guarantee above: the people are lifted off the photo as a premultiplied float layer, the empty scene behind them is filled in from the colours around the hole (a coarse grid, spread inwards a ring at a time), the layer is blurred, smeared, displaced or dissolved, and laid back over that plate. Using one layer model for all four effects is what lets a ghost reach past the person's outline, which blending the effect with the photo through the mask could not.

### The people model: RF-DETR-Seg Small, and where it comes from

- **What it is:** RF-DETR-Seg Small from Roboflow's `rfdetr` package (1.12.1), trained on COCO, with a DINOv2 backbone. Input `input` [1, 3, 384, 384], ImageNet-normalised RGB; outputs `dets` [1, 100, 4] (boxes, unused), `labels` [1, 100, 91] (class logits by COCO id, 1 is a person) and `masks` [1, 100, 96, 96] (mask logits).
- **Licences:** the `rfdetr` code and the RF-DETR-Seg weights, every size, are Apache-2.0 (the package's licence table and `model_config.license`; only the detection sizes Atto, Femto, Pico, XL and 2XL are under PML 1.0); DINOv2 is Apache-2.0; `onnxruntime-web` is MIT. All three allow shipping the files in the app.
- **The file:** `web/public/ml/rfdetr-seg-small.q8.onnx`, 53,814,833 bytes, SHA-256 `1e4c9a4fd69010ded17ad899eeb82e91ab77fd42935ecaf47d4aff681f82912c`. It is under GitHub's 100 MB limit, so it is committed whole, and `web/public/ml/` is excluded from the `check-added-large-files` hook for it (the owner's decision in #63).
- **The runtime:** `onnxruntime-web` 1.31.1, pinned exactly; its plain build's `ort-wasm-simd-threaded.wasm`, 14,848,852 bytes, SHA-256 `4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d`, and its WebGPU build's `ort-wasm-simd-threaded.asyncify.wasm`, 28,747,738 bytes, SHA-256 `ca319e9539cd0f1e291cf56074760121eaf39650f5dbf84b6e52c07f4b2944ec`, are copied from `node_modules` into `public/ml/` at build time by `copy-ml-assets`, not committed. A device downloads one of the two; with the model that is 69 MB without WebGPU and 83 MB with it, once, fetched only when a photo is first searched for people.
- **How it was made:** `python scripts/export-rfdetr-seg.py public/ml`, with `rfdetr[onnx]`, `onnxruntime` and `onnx_ir` installed: `RFDETRSegSmall().export(opset_version=17)` at the fixed 384² input, then `MatMulNBitsQuantizer(bits=8, block_size=32, is_symmetric=True)` from `onnxruntime.quantization`, which stores the MatMul weights in 8 bits and computes in float. The script prints the shapes, the size and the SHA-256. A re-export is not byte-identical: the check for this change wrote 53,897,453 bytes with the same shapes, so the file in the repository is the one the benchmark measured, and a new export is a new model that gets a new benchmark run.
- **Why q8:** in the spike (#62) it matched the 136 MB float file within a person on the benchmark, every node runs on WebGPU, and Wasm runs it as fast as float. Dynamic int8 (45 MB) leaves 271 nodes on the CPU under WebGPU; 4-bit (40 MB) lost 10 far people tiled; float16 weights (75 MB) are identical to float and the fallback if q8 misbehaves on a device.

### What measurably helped the burst pipeline

`vision/stackingQuality.test.ts` is the benchmark: a synthetic 320 × 240 burst of ten frames with known shakes, a square crossing the scene and sensor noise at three light levels, run through the real align and stack kernels. It prints the alignment error against the true transform and the PSNR of the recovered scene against the noise-free truth. The first thing it showed is that alignment fell apart in the dark: at a noise level of 28, two of nine frames aligned. The fix needed no model: the grey copy ORB looks at is box-blurred by 0, 1 or 2 pixels according to the reference's estimated noise (`image/noiseLevel.ts`, Immerkær's estimate). The reference decides for the whole burst: when every photo chose its own radius, a burst whose noise lay near a threshold had its frames blurred by another radius than the reference, and those frames kept about half the inliers (frame 1 of the facade burst, at 540 × 960: 85 of 119 matches, against 169 of 200 with the same radius). Same burst, before and after:

| Light (noise σ) | Frames aligned    | Alignment error    | Median PSNR        |
| --------------- | ----------------- | ------------------ | ------------------ |
| Daylight (2)    | 9 of 9, unchanged | 0.10 px, unchanged | 41.4 dB, unchanged |
| Dim (12)        | 9 of 9, unchanged | 0.67 → 0.34 px     | 35.7 → 36.1 dB     |
| Dark (28)       | 2 → 9 of 9        | 0.86 → 0.81 px     | 24.7 → 30.2 dB     |

These are synthetic numbers, 320 × 240, ten frames, one scene; they say the direction is right, not what a phone sees. What is still unmeasured, and so not adopted: learned keypoints and matchers, person masks to keep movers out of the alignment (the segmenter is there to reuse), a learned denoiser, WASM/SIMD for the hot loops, and multi-frame super-resolution. Each needs a row in that table before it ships.

## Why ORB-style features and a RANSAC homography, not phase correlation or dense flow

A hand-held burst drifts in translation, rotation and a little scale, and a phone rotated by a degree between frames is the normal case. Phase correlation recovers translation only; extending it to rotation and scale (a log-polar pass) costs more than it saves and still assumes the whole frame moves rigidly. Dense optical flow would handle everything, including the walker, but at a cost per pixel per frame that a phone cannot pay for fifty frames, and it would align the moving people too, which is exactly what the app must not do.

Sparse features are the middle: FAST corners are cheap, the intensity-centroid orientation and rotated BRIEF make them rotation-invariant, and Hamming matching over 256-bit descriptors is a handful of XOR-popcounts per pair. RANSAC over a homography then does two jobs at once: it fits the camera motion and it **rejects the correspondences on moving objects as outliers**, so the walker never pulls the alignment. A homography is the right model because the scene is far away relative to the camera's motion (a street from a fixed spot is close to a rotating camera), and the sanity check on scale, skew and perspective refuses the degenerate fits that a few clustered inliers can produce. Detection runs on a grayscale copy no larger than the alignment size, bucketed on a grid so corners spread over the whole frame rather than piling up on the one busy façade, which is what makes the homography hold across the frame.

## Why the middle frame is the reference

Every other frame is warped into the reference's coordinates, so the reference decides the crop and the amount of warping. Camera drift accumulates over a burst; the first frame can be a full drift away from the last, while the middle frame is at most half a drift from either end. Picking it minimises the largest transform any frame needs, which keeps more of every frame inside the crop and keeps the resampling gentle. It is also a decision the user does not have to make, so the middle frame stays the default. Tapping a thumbnail overrides it, because the reference also decides the framing of the result and the photographer sometimes knows better: the frame that is composed best, or the one without a passer-by in the foreground. The picker shows the reference as a badge on its tile rather than as a separate control, so the default costs nothing to ignore; with one photo there is nothing to align to it, so no tile is marked. Removing a photo is the same kind of override: alignment skips what it cannot line up, but a photo that aligns and is still unwanted (motion blur, someone right in front of the lens) needs a person to say so.

## Why an unalignable frame is skipped, not guessed

When RANSAC finds too few inliers (below a minimum count and a minimum share of the matches), the honest answer is that the frame's relation to the reference is unknown. Blending it in with the best-guess homography, or with the identity, would smear the static scene, which is the one thing the app promises to keep sharp, and it would do so silently. So the frame is dropped, its status line says _skipped_ with its match counts, and the result reports how many frames went in. A burst where too few frames align at all ends on the error screen with a hint about shooting from one spot, rather than a plausible-looking image made of two frames. This is the fail-fast rule in CLAUDE.md applied to the pipeline: a wrong image that looks right is the worst outcome this architecture can produce.

## Why a blurred frame is left out automatically

A frame taken while the phone moved still aligns: its features are soft but in the right place. Stacked, it softens the static scene in the mean and the ghosts, and a few of them take the crispness a burst is shot for. So every frame's sharpness is measured on the grayscale copy alignment already makes, and after alignment a frame far softer than the rest of the burst is dropped and reported as _blurred_, like a skipped one. The measure is the variance of the Laplacian divided by the variance of the pixels: the Laplacian alone would call a darker or flatter-lit frame blurred, and the ratio is unchanged by exposure. It is judged against the burst's own lower median rather than a fixed number, because how crisp a scene can be depends on the scene; below the lower median, at most half the frames can go, and none of a pair. The cut-off, 0.7 of that median, comes from the synthetic street burst: its steady frames lie within 5 % of each other, a 3 px smear at 640 px falls to 0.56 and still aligns, and from about 7 px alignment skips the frame anyway. Real bursts may call for a different value. The reference is never dropped; the picker lets the user choose a sharper one.

## Why the median is the scene, the mean is the ghosts, and how the composite is built

A moving person covers a given pixel in a few frames and leaves it in the rest. Over enough frames the per-pixel **median** therefore lands on the background: it is what a long exposure shows once the moving things have averaged out, minus the ghosts. The **mean** is the literal long exposure, background plus every passer-by at a fraction of their opacity. Keeping the background estimates and the mean lets the look be a function of a few buffers instead of the whole stack, so the sliders re-render in the stack worker without touching the aligned frames again.

The composite is `background + ghostStrength × blur(mean − background) + glow × blur(max(mean − background, 0))`, the background being the median unless another estimate is chosen. The difference `mean − median` is the ghosts alone, so `ghostStrength` scales them from none (the empty scene) to the plain mean. **Blur** is applied to that difference, not to the whole image, so the static scene stays as sharp as the median while the ghosts smear as a longer exposure would. **Glow** takes only the positive part of the difference, which is where something brighter than the background passed (headlights, a white shirt), blurs it and adds it on top: the bloom of a light trail. Both blurs are separable running-sum box blurs, three passes to approximate a Gaussian, so their cost does not grow with the radius.

**Light trails** swap the mean for the brightest value each pixel saw. The mean spreads a passing headlight over every frame and dims it by the frame count; a long exposure on film does not, because light only adds. The per-pixel maximum is what a lighten-stack does and costs one more layer in the stack, three bytes per pixel. It goes through the same formula, so at full strength, without blur or glow, the result is the maximum itself, and the sliders shape trails the way they shape ghosts.

The sliders open at values that depend on the burst, not at one constant. With ten or more frames a mover's copies overlap and the look is 60 % ghosts and a blur of 0.25 % of the long edge. With fewer, a mover shows as a few separate copies, so the ghosts start fainter (a twentieth of a percent per frame, never below 25 %) and the blur grows up to three times, which joins the copies into a streak. The blur is a share of the long edge because a fixed 4 px is a hairline on a 2,400 px result and a smear on a 600 px one; the blur slider's range follows the size the same way (2 % of the long edge, at least 32 px, at most 128). The result screen also names the photos that were left out, since "3 of 4 aligned" alone does not say what to change: a frame is skipped because the camera moved.

### Four backgrounds, to compare

The median fails where a mover covers half the frames or more, and over few frames it is noisy. The stack therefore also computes a trimmed mean (the middle half, so one outlier in four cannot pull it far), a clipped mean (everything within three MAD-sigmas of the median, at least eight levels, so a near-constant pixel is not clipped into noise) and the median of the densest 32-level window (the mode: the colour most frames agree on, even when the crowd's clothes all differ). The result screen switches between them because which one wins depends on the scene; this is an experiment, and the ones that never win can be dropped again. Each costs 4 bytes per working pixel, which `STACK_BYTES_PER_PIXEL` accounts for, and a sort of the samples per channel and pixel. The window's median rather than its mean, because a near outlier inside 32 levels would otherwise pull the mode off the scene.

The result screen keeps the controls small so the picture stays the subject. Each slider is one line (label, value, an info button) plus the track; its help text opens on demand, and stays the slider's accessible description either way. Compare is a button on the corner of the image, next to the press-and-hold gesture that does the same, and Change settings and New photos are quiet buttons beside Save. On a phone the sliders fold behind an "Adjust the look" bar, so the image and Save fit on one screen; on a desktop the bar is not shown and the sliders are always open beside the image.

## Why exposure is normalised per channel, with a tone curve

Phone cameras meter every frame anew, so consecutive frames of one scene differ in brightness, and white balance drifts with them. Left alone, that shows up as flicker in the ghosts, and the movers' search takes it for movement. After warping, each frame is therefore brought to the reference's exposure over the pixels both cover, before it enters the stack (`stack/exposure.ts`). Per channel rather than by luminance, because white-balance drift is exactly a different change per channel.

Until 2026-12 that was one factor per channel, the ratio of the channel's means. Two things were wrong with it. The mean counts whatever moved: a dark object over a quarter of an otherwise identical frame shifted the whole scene by 28 levels (540 × 960). And a phone changes its tone curve from photo to photo, not only the exposure, which no factor can follow. On the cathedral burst (11 frames at 540 × 960, warped onto the reference) the typical frame lay 10.5 levels from the reference without any matching and still 9.0 with the factor.

So each channel now gets a curve. Both images are reduced to means of 4 × 4 blocks; the median ratio between them gives a first factor; blocks more than 40 levels from the reference once it is applied show something that moved and are left out; and 16 matching quantiles of what is left give the gain at 16 levels, joined by straight lines and kept between a half and two. The same dark object now shifts the scene by 0.7 levels, a gamma of 1.3 leaves 0.5 levels instead of 9.6, and the cathedral's frames lie 3.6 levels from the reference (5.0 with the median ratio alone, so most of the gain is not counting movers and the rest is the curve). The burst's `stackedNoise` falls from 2.7 to 1.6 levels there: the difference in exposure was read as noise, and the picture smoothed more for it.

Blocks and not single pixels, because warping smooths a frame: a noisy frame's single pixels spread less than the reference's, and matching their quantiles stretches its contrast. In `stackingQuality.test.ts` a curve over single pixels loses 0.4 dB at medium and high noise; over blocks it loses nothing, and frames that each have a tone curve of their own stay within 0.1 dB of frames exposed alike:

| Median against the truth                | Daylight | Dim     | Dark    |
| --------------------------------------- | -------- | ------- | ------- |
| Exposed alike, mean gain (before)       | 43.1 dB  | 36.3 dB | 30.0 dB |
| Exposed alike, tone curve               | 43.1 dB  | 36.4 dB | 30.0 dB |
| Exposed alike, curve over single pixels | 43.1 dB  | 35.9 dB | 29.6 dB |
| A gamma per frame, no matching          | 40.7 dB  | 34.9 dB | 29.6 dB |
| A gamma per frame, mean gain (before)   | 42.4 dB  | 36.0 dB | 29.8 dB |
| A gamma per frame, tone curve           | 43.0 dB  | 36.3 dB | 30.0 dB |

**What reads worse.** Taken alone, the curve lowers the benchmark's "sharpness kept" on the cathedral burst, from 58–71 % to 49–60 % at the Original size and from 48–57 % to 40–51 % at Standard (median, five patches, 12 of 13 photos stacked). It is contrast, not detail: that number grows with the square of a frame's contrast, and the old factor multiplied most frames up. Compared pixel by pixel at 540 × 960, the fine detail of the median follows the reference's as closely as before (a correlation of the Laplacians of 0.87 to 0.91, before 0.87 to 0.92), at about an eighth less contrast; without any matching the share is nearly as low (36–41 % against 32–41 % now and 42–51 % before). The median's distance from the reference falls in four of the five patches (6.6–8.0 levels to 5.1–6.0) and stays at 7 in the centre. On the ground, the residue of the median rises a little (24.1 to 24.5 levels in luma, 3.4 to 3.8 in colour, Original), that of the clipped mean too (15.3 to 16.7), and that of the mode falls (45.2 to 41.1).

Limits: an object over 45 % of a frame that is also 1.9 times brighter than the reference still fools it, as it fooled the factor; both are then off by 80 levels and more. In a scene that is one flat level, a mover within about 25 levels of it that covers a few percent of the frame can be taken for part of the tone and lose some of its contrast. The curve costs about 0.2 s of processor time per frame of 2252 × 4000 (Node, busy shared cores), where the factor took 6 ms from every fourth pixel; applying it costs the same as before.

## Why the memory budget decides the working size

A fifty-frame burst at twelve megapixels is 2.4 GB of RGBA, more than a phone tab may hold, and a tab that runs out of memory is killed without a message. So the working size is not a fixed choice but the output of a budget: the frame count, the first frame's dimensions and the device's byte budget give the largest size at which the pipeline's peak fits, capped by the chosen output size and never upscaled. The peak is whichever is larger: aligning, when every aligned frame so far (three bytes per pixel each, plus five for the reference copy and the band in flight) sits beside the align workers, each holding its photo decoded at full size and a few working-size buffers; or rendering (37 bytes per pixel, once the frames and the workers are gone). The full-size decodes do not shrink with the working size, so they are paid first, and a device that cannot pay for them runs fewer align workers rather than a smaller picture.

The budget itself depends on the device. Chromium reports its memory, rounded and capped, and the pipeline takes a quarter of it, never less than the 256 MiB the app shipped with and never more than 2 GiB. Firefox and Safari report nothing, so the guess goes by input: 768 MiB on a touch device, an iPhone above all, and 1.5 GiB on a desktop. These numbers are a starting point, not a measurement; they are meant to be replaced by what real phones hold. A tab that runs out anyway is killed without a message on most phones; where the engine throws instead, the failure says the device ran out of memory and suggests a smaller size or fewer photos. The picker shows the size a burst will come out at from the same plan, before Combine is pressed, so the choice is made knowingly. A bigger burst comes out smaller, never crashes. The floor on the working long edge is where the result would stop being worth looking at; with at most a hundred photos the floor always fits the default budget, so the floor is used rather than a refusal. The budget is pure arithmetic in one function, tested as arithmetic, and the rest of the pipeline takes its answer as a size.

### Why a burst that does not fit is stacked in strips, not shrunk

The frames are the bulk of the peak, and nothing but the rows being stacked has to be in memory at once: the median of a pixel needs every frame's value at that pixel, not every frame's whole image. So when the frames do not fit whole, the rows are split into strips and each strip is stacked on its own. The alignment does not need doing again, only the decode and the warp: the homography, the tone curve and the row runs of every frame are kept from the first pass, and the first strip's rows too, so the crop and the exposure come out exactly as in one pass. The price is time, one more decode of every photo per strip, which is why the plan takes the fewest strips that fit, at most eight, and only shrinks the picture once eight do not fit either. At the smallest size the picture may be shrunk to, where not even eight strips fit, it takes the fewest whose peak is within 5 % of what eight would need: when the decode of one photo is over the budget by itself, strips save nothing and only decode every photo again (computed: ten 108 MP photos on 512 MiB peak at 631 MiB in one pass and at 629 MiB in eight). A strip is a whole number of bands so it frees whole buffers, and the picker says in how many passes a burst will run before Combine is pressed. The same room is what makes the Original size possible at all; it stops at 4096 × 4096 pixels, the largest canvas Safari draws.

### Why the output size opens on the largest the device holds, and one photo gets it too

A fixed Standard default threw away most of what a desktop could do, and the single-photo mode had no choice at all: a 12 MP photo came back at 1600 × 1200, 1.9 MP, the largest loss of quality in the mode. The picker now opens on the largest of the four sizes that comes out as large as chosen (`vision/pipeline/outputSize.ts`); for a burst it must also come out in one pass, since strips cost a decode of every photo per strip and a default should not be slow on every visit. Choosing them stays one tap away. For ten 12 MP photos that is Original on a 2 GiB desktop and on a 768 MiB phone, Large for twenty on that phone and Standard for twenty on the 256 MiB floor. Until the reference photo's size is read, a 12 MP 4:3 photo stands in, so the select rarely moves once the size is known.

For one photo only the effect and the export run at the output size. People are still looked for at 1600 px (1024 on a small budget): `thorough`'s tiles are 1:1 at the model's 384 px, so a larger copy means more passes, 19 at 1600 × 901 against 113 at 4000 × 2252, about six times the wait. The photo is decoded a second time at the output size, and the mask is stretched onto it bilinearly; the feather, 1/400 of the long edge, is wider than one step of the stretch. The budget decides what one photo may become with 80 bytes per output pixel, the arithmetic peak of the effects (the photo, the mask, the plate and a 16-byte float layer of the people kept; smoke holds three more layers and the answer while it renders, 77 in all). By that arithmetic 4000 × 2252 peaks near 720 MB, which a 768 MiB phone holds; a 12 MP 4:3 photo does not fit there whole, so the phone opens on Large, and Original comes out at 3468 × 2601 with a note saying so (3663 × 2747 before the preview's 84 MB were set aside, see below).

The price is time, and it grows with the pixels. Measured in headless Chromium on four shared cores with DeepLab, the people model before #63, a 2000 px street photo upscaled to 4000 × 2252, fast detection: the result opened after 26.5 s instead of 12.0 s at 1600 × 901, and a change of effect took 9.1 s for motion, 8.8 s for smear, 2.7 s for liquid and 20.8 s for smoke, against 1.7, 1.6, 0.6 and 3.5 s at 1600 px. The same kernels in Node took 8.7 s to prepare the scene at 4000 px and 12.2 s to rebuild it for a wider outline. The default still opens large because the single photo is meant to be kept; Standard is one choice away, and the option names say that a larger size is slower. A slider no longer waits for that: see the next section.

The size last chosen is remembered on the device (`output-size` in `localStorage`, `exposure/sizePreference.ts`), one value for a burst and one photo, written when it is chosen in the select. Until a size is chosen, nothing is stored and the device decides. Where site data is blocked, the page keeps the choice for the visit. The privacy page names the stored size in both languages.

### Why frames are RGB bands with row runs, and the blur works in place

Every byte per pixel of a frame is paid fifty times over in a fifty-photo burst, so the frame format is where memory is won. The alpha channel of a decoded photo is always 255, so frames are stored as RGB. A coverage mask spends a byte per pixel on a set that is always one run per row (the warp maps the source rectangle to a convex region), so coverage is two numbers per row instead; the crop every frame covers follows from those runs alone, and only the crop is stacked. The frames are cut into bands of 64 rows, each its own buffer, so stacking can free a band as soon as its rows are folded in: the stack's own buffers grow into the room the frames leave, and the peak is the frames or the stack, never both. The composite blurs one colour channel at a time and does the vertical pass in place, keeping only the rows that will leave the window later, so rendering holds two single-channel float layers instead of six three-channel ones. None of this changes a single output value: the kernels are held to digests recorded before the change, so the memory saving is not a quality trade.

### Why a slider previews small, and the full size waits until it rests

A profile of the single-photo result confirmed the three causes the performance review suspected. Every change rendered the effect at the output size: the line blur behind motion and smear takes 48 taps per pixel of the people's rectangle grown by twice the reach, and smoke runs two of them, a displacement and a noise pass. A new outline width rebuilt the whole scene first (grow the mask, feather it, fill the hole behind the people, lift them off: 8.8 s at 4000 px in Node) and then rendered. An 80 ms debounce came before every render, and the worker queued every request it was sent, so a dragged slider at 4000 px left a queue of nine-second renders behind it.

Now every change renders at once in a second worker, which holds a copy of the photo and its mask area-averaged to the window's shorter side (480 to 960 px; on a phone held upright about as wide as the picture shows), and the result screen stretches that preview over the canvas. Once the settings rest for 250 ms the first worker renders the full size. Each worker renders one request at a time and, of the changes made meanwhile, only the newest next; an answer older than the picture on screen is dropped. Save, Share and the full-screen view wait for the full size of the latest change: their buttons are disabled and the canvas is `aria-busy` until it is drawn, so nothing ever exports or zooms into a preview. All the effect's sizes are shares of the long edge, so the preview looks like the full size, only softer.

Measured with `npm run benchmark:render` (headless Chromium, four shared cores, a Pixel 7 sized 412 × 915 window, a 2000 px night street photo upscaled to 4000 × 2252, fast detection, one run each; the preview at 480 px):

| Change (in this order) | 1600 × 901 before | 1600 × 901 after: preview, full size | 4000 × 2252 before | 4000 × 2252 after: preview, full size |
| --- | --- | --- | --- | --- |
| Strength 50 → 80 % | 1.61 s | 0.16 s, 1.65 s | 9.17 s | 0.24 s, 9.40 s |
| Effect → Smoke | 3.72 s | 0.36 s, 3.87 s | 22.42 s | 0.38 s, 21.64 s |
| Outline 0 → 50 % (motion) | 2.96 s | 0.29 s, 3.17 s | 19.85 s | 0.63 s, 19.75 s |

The full size is no faster: it still renders every pixel of the people's rectangle, and comes 250 ms later at the least. What changed is that the picture answers the slider in a fraction of a second at any output size, and a full-size render in flight never holds a preview up.

What is cached is what a change does not touch and memory allows. The output-size stage keeps the scene of one outline width, as before: another costs 20 bytes per output pixel, 180 MB at 4000 px. The preview stage keeps three (the opening outline and the two asked for last), so dragging the outline back and forth builds nothing twice. Its peak, 121 bytes per preview pixel (the photo and the mask, three scenes, and smoke's three float layers and the answer), is set aside from the budget before the output size is chosen: 84 MB at a 4:3 photo's largest preview. That takes a 12 MP photo on a 768 MiB phone from 3663 to 3468 px; Standard and Large are unchanged there, and a 2 GiB desktop still holds the original. A grown mask per outline width at the output size was not cached: it saves only the dilation, a seventh of an outline change. Restricting the effect to one box per person was not tried: the effect already runs inside one rectangle around the people, and the wait it would shorten is now the full size alone.

The burst result has no preview. Its composite is one pass over the stack: on the same machine, five synthetic 3900 × 2180 frames, a change of Ghosts, Blur or Glow took 0.31 to 0.34 s before and 0.21 to 0.24 s after at 1592 × 888 (the debounce gone), and 1.38 to 1.52 s before and 1.33 to 1.42 s after at 3883 × 2166. It takes the same one-at-a-time, newest-next rendering and the same wait before export. A preview there would need a downscaled copy of all six stacked layers and of the trail sums in the stack worker, and the blur slider's pixels scaled to it; at under a second and a half for an 8 MP burst it was left for when someone asks.

## Why a worker pool aligns and one worker stacks

Aligning is per frame and embarrassingly parallel: decode, detect, match, fit, warp, none of which needs another frame. A pool of `hardwareConcurrency − 1` workers, capped at four, uses the phone's cores without starving the UI thread that draws the progress. Stacking is the opposite: the median at a pixel needs that pixel from every frame, so the aligned frames must live in one place. A single stack worker keeps them, computes the three stack buffers once, and answers every slider change from those.

Between the two, buffers **move**, they are not copied: every worker message lists its transferables, so an aligned frame goes from its align worker to the stack worker without passing through the main thread's memory, and the main thread only ever forwards handles. The one exception is the reference frame, which the stack worker needs as the first entry and every align worker needs as features; it is decoded once, its features computed once, and both are sent out. Decoding happens inside the align workers too, so the main thread never touches pixels; `createImageBitmap` and `OffscreenCanvas` exist in workers for exactly this.

Both roles ship as **one worker script**. Turbopack starts every worker from the same bootstrap file and tells them apart only by a `#params=` URL fragment naming the chunks to load, and WebKit did not keep that distinction: in the browser suite the worker started for stacking ran the align code and rejected the first `add-reference`, while Chromium and Firefox ran both roles as written. A role that lives in a URL fragment is one a browser is allowed to lose, so there is nothing left to lose: `workers/exposure.worker.ts` serves both request families, `vision/pipeline/exposureService.ts` routes each request by type to the align handlers or the stack session, and a worker's role is only which requests the coordinator sends it. The cost is a stack session in every align worker, which holds nothing until an `add-reference` arrives, and the align code in the stack worker, chunks the browser has already fetched for the pool.

## Why a second run of the same photos takes the alignment and the masks over

A burst's settings are chosen before anything is seen, and the result is where a wrong guess shows: the movers left as ghosts, or a standing crowd blurred too much. Going back used to empty the picker and repeat everything. Now the result has two ways back, **Change settings** (the photos, the reference and the settings stay) and **New photos** (they go), and what a run worked out per photo stays in memory for the session (`exposure/keptWork.ts`), so the next run does only what the changed setting touches.

What is kept is chosen by what it depends on. The **alignment** (every photo's verdict, and the homography and warp kernel of each stacked frame) depends on the photos, the reference and the working size; the working size is a pure function of the reference photo and `WorkingSizing` (frame count, budget, output size, pool), so those inputs are the key, not the size itself, and the decision needs no decode. It costs about a hundred bytes a frame. The **masks** (moving, standing and the movers' shadows, per frame) depend on the alignment, which moved them onto the reference, and on the search detail. They are 3 bytes per alignment-size pixel per stacked frame: 11 MB for twelve 640 × 480 frames, about 100 MB for fifty 4:3 frames at the 960 px alignment size. They sit on the main thread, outside the pipeline's peak, so they are kept only while they take at most a quarter of the memory budget (64 MiB of the 256 MiB floor); beyond that the next run searches again. The look (background, sliders) never needed a rerun, and Classic, Remove or Blur and the standing blur change nothing kept. Everything goes on New photos, on Clear, and when a photo is added or removed or another reference is chosen.

The cheapest correct reuse was chosen over keeping pixels. A run that takes the alignment over still decodes every stacked photo and warps it again with its kept transform (the same `warp-rows` the strips use, over all rows), because keeping the warped frames would cost three bytes per working pixel per frame, the very memory the budget exists to bound. It skips the features, the matching, RANSAC, the learned second try and the blurred photos. A run that takes the masks over sends them back to the single-photo worker (`movers-trail`), which only decodes the eight sampled frames and smears them; the model is not even loaded. Remove needs no trails, so a Remove that takes the masks over starts no single-photo worker at all. The progress screen lists the steps taken over as done from the first report, and the frame chips show their kept verdicts at once.

Measured in headless Chromium on 4 shared cores, the twelve-frame 640 × 480 street fixture at the small size, with DeepLab before #63: Classic, the aligning step took 1.1 to 1.3 s and the placing step that replaces it 0.4 to 0.6 s, the whole run 2.4 s against 1.8 s; Blur (fast), changing only the standing people's blur, 63.2 s against 2.9 s, the search alone 59.2 s. A new output size, a new reference or a new detail still pays in full; a cheaper path for those (rescaling the transforms, keeping masks per detail) was left out until someone needs it.

## Why the output is cropped to full coverage

Every warped frame covers the reference's rectangle only partly: the camera drifted, so a strip along one or two edges of each frame came from outside the source image. A pixel covered by fewer frames has a noisier median and a mean with a visible seam where the frame count changes. Rather than showing a border of degraded pixels, the stack finds the largest rectangle every aligned frame covers and crops to it. The cost is a few percent of the frame, which is what a hand-held burst costs anyway. A per-pixel coverage count would make the border usable at lower quality; nobody has asked for the border.

## Why the full-screen view stops at 100 % of a CSS pixel

The view exists to judge sharpness before saving, so it zooms only as far as
the picture has pixels: 100 % is one image pixel per CSS pixel. One per device
pixel would be the stricter "actual pixels", but on a phone with a 2.6× screen
a 2000 px result would then zoom to barely twice its fitted size, too small
for the eye to see a soft edge; per CSS pixel it is magnified as far as is
useful. A picture smaller than the screen opens at 100 % and does not zoom
further: enlarging it shows nothing the pixels do not hold. The view draws the
picture the screen already holds instead of asking the worker for another
render, so opening it costs one more canvas, not a second run of the
composite, and what it shows is exactly what would be saved.

## Why the ghost brush paints a coarse mask, only in paint mode, and travels with every render

A burst rarely wants the same thing everywhere: light trails on the road, but no people on the pavement. The result therefore lets the user paint, region by region, whether movers stay as ghosts or the empty scene shows. The composite becomes `background + mask × (ghostStrength × blur(moved − background) + glow × blur(max(moved − background, 0)))`: where the mask is 0 the pixel is the background, where it is 1 it is the composite the sliders made. The issue's open questions were settled as follows.

- **Input.** A round brush, painted with a finger or the mouse, in two modes (**Empty scene**, the default, since removing is the usual wish, and **Keep ghosts**), three sizes (a radius of 3, 6 and 12 % of the long edge, so a size covers the same part of any result) and **Undo** over the last 20 strokes and presets. Painting fights pinch-zoom and the tap that opens the full-screen view, so it happens only in an explicit **paint mode**: a switch lays a surface over the picture with `touch-action: none`, and only that surface stops the page scrolling and zooming under a finger. With it off, the picture is a viewer as before (#74); the full-screen view never paints. A second finger is ignored rather than turned into a second stroke. The tint over the painted cells shows what was painted, since an empty-scene stroke over a place nothing moved changes nothing visible.
- **Resolution against memory.** One byte per cell of 4 × 4 working pixels: a sixteenth of a byte per pixel, 120 kB at 1600 × 1200, against 1 byte per pixel at full resolution, which would have been 1.9 MB on top of the render's peak. A brush is tens of cells wide at every size, so the coarse grid loses nothing a finger can aim at; the cell edges never show because the mask is feathered (three passes of a one-cell box blur, about a 6 px Gaussian) and stretched bilinearly between cell centres. While it renders the worker holds the cells and the feathered weights as floats, a third of a byte per pixel; the screen keeps up to 20 masks for Undo, 2.4 MB at 1600 × 1200. A mask of one value everywhere, as every result opens, is neither feathered nor stretched: the composite fills its rows with that value. Measured in Node 22 on four shared cores with a synthetic five-frame stack (median of eight runs), one composite took 232 ms before and 228 ms after at 1600 × 1200 without painting, 285 ms with a painted mask; 505, 508 and 622 ms at 2400 × 1800. The painted render pays for stretching the mask once per row and colour channel (the rows are not kept: a full-size weight layer would cost 4 bytes per pixel); the cells are blended down first, then across, so a pixel costs one interpolation. A stroke step (a segment of the drag) costs 0.6 ms on the 400 × 300 grid and 1.1 ms on the 600 × 450 one: the brush visits every cell, which keeps it free of bounding-box arithmetic and costs nothing a pointer event notices. The tint is redrawn for the whole grid at every such step. It writes each cell as one 32-bit word from a table of the 256 colours (`components/Result/rgbaWords.ts`): 0.7 ms on the 400 × 300 grid, 0.8 ms at 600 × 450 and 1.9 ms at 1000 × 750 (Original size), against 3.4, 8.0 and 22 ms writing four bytes at a time (median of 21 runs in Node on random masks, on four cores busy with other work).
- **Background estimate per region.** No: the mask only switches the ghosts and glow on and off. Picking the background estimate per region would need a second mask, a choice per stroke and a composite that blends two backgrounds; nobody has asked for it, and the background select still applies to the whole picture.
- **Keyboard and screen reader.** The painting itself is pointer-only, and the paint surface is hidden from assistive technology (it only tints what the picture shows). The same masks a keyboard can reach are the four presets, plain buttons in the same card: **Ghosts everywhere**, **Empty scene everywhere**, **Ghosts only in the top half** and **Ghosts only in the bottom half** (a street's road is usually in one half, its pavement or sky in the other), with **Undo** after them. A grid of cells toggled by keyboard was considered and left out: hundreds of cells are not something a screen reader user can paint with, and four presets are honest about what is offered.
- **Tests.** The compositing is pure and tested on synthetic stacks with known answers (`vision/stack/composite.mask.test.ts`: mask 0 is the background exactly, mask 1 the unmasked composite exactly, a half preset keeps one half to the bit and empties the other, the seam in between lies between the two), the feathering and the stretching by property (`ghostMaskRows.test.ts`: weights stay in [0, 1] and between the cells around them), and the brush by known shapes and a property against an independent distance (`vision/image/brush.test.ts`). The kernels live in `vision/` because #73 will reuse the brush for the single-photo detection mask. `e2e/journey/paint.spec.ts` combines the street burst, paints a real mouse stroke along the road where the walker crossed, and checks that the band moved toward the empty scene while the rows far above did not change by a byte; Undo and the presets, by keyboard, bring back the opening picture exactly.

The mask is a composite parameter (`CompositeParams.ghostMask`), so it travels whole with every `render` request rather than living in the stack worker behind a `set-mask` message. A separate message would need its own ordering against renders that `useLiveRender` drops or replaces; in the params, the newest render always carries the look and the mask of the same change, and a copy of 120 kB per render is nothing beside the render. The painted mask is not kept across **Change settings**: a new run may have another crop, and keeping it would need resampling for a wish nobody has stated yet.

## Why the single photo keeps a mask per person, and corrections travel with the render

No model is right on every statue, mannequin, poster or reflection, so the single-photo result needs a way to see what was marked and to correct it (#73). The choices:

- **One mask per instance, at the detection size, cut to its bounds.** The model already answers per instance; until #73 the passes were painted into one union mask and the instances were lost. Each is now kept as the bytes of its bounding box at the size the people were looked for at (1600 px, or 1024 on a small budget), never at the output size: a person of 100 × 250 px costs 25 kB, where a full-size mask per person would cost the photo's pixel count each. The mask the effect covers is rebuilt from them at that size and stretched onto the output bilinearly, as the single mask was, so an uncorrected result renders to the byte as before.
- **The same person in two passes is one instance.** `thorough` sees a person in the whole photo and again, often cut, in one or more overlapping tiles. Two instances are one when the pixels they share are at least half of the smaller one's (`SAME_INSTANCE_SHARE`, `addInstance`): a tile's cut half lies almost wholly inside the whole-photo mask, while two people side by side share an edge at most. A found instance can bridge two kept ones (a group the whole-photo pass saw as one blob, tiles as two people); all three merge. IoU was rejected: a tile's half of a person has an IoU near 0.5 with the whole and would miss the threshold that keeps two neighbours apart. The share is measured on pixels, not bounding boxes, which overlap freely in a crowd. Merging keeps the union exactly as it was, a property test checks that. A step before it does use IoU, for another question: which of the whole photo's outlines a tile shows again, and finer ([below](#why-a-tiles-outline-of-a-person-replaces-the-whole-photos)).
- **Reading order.** The list and the numbers on the picture follow lines from the top, each from the left; a line takes every instance whose top lies no lower than the middle of its highest one, so people standing side by side with their heads at slightly different heights still read left to right.
- **Tap, list and brush.** A tap on a marked person (the overlay is on only while **Show who was found** is, as painting is a mode in the burst, so the picture stays a viewer otherwise) toggles them by their own pixels; the same instances are buttons in the card, which is the keyboard and screen reader path (the overlay is hidden from assistive technology, as the paint surface is). What the model missed or took wrongly is painted with the burst's brush (#8), the same hook, surface and controls: its keep value (255) adds to the effect, its empty value (0) leaves the photo, and a third value (128) marks a cell nobody painted, which leaves the pixel to the model. A painted cell wins over the instances, so a statue the user paints out stays out even if a toggle brings back an instance that covers it. The grid is a cell per 4 × 4 detection pixels, 90 kB at 1600 × 901; Undo keeps 20 grids, as for a burst. Toggles are not on the Undo list: a second tap is their undo. The brush has no keyboard alternative of its own; the instance list covers what a keyboard can do, as the presets do for the ghost brush.
- **The corrections are render params.** `SingleParams.people` (the indices left out and the painted grid) goes with every `single-render`, as the ghost mask does for a burst: a render never pairs one change's effect with another's corrections, and the preview worker, which renders the same params, needs no second message. Each worker compares the edit with the one its stage was built for (`sameEdit`), and only a different one rebuilds the mask and drops the kept scenes; a slider move with the same edit costs one comparison of 90 kB. The model never runs again. Leaving everyone out renders the photo unchanged rather than failing: the user asked for exactly that.
- **Tests.** The arithmetic is pure and tested in `vision/effects/`: `findInstances.test.ts` (which queries count, cutting; a property that merging keeps every marked pixel), `instances.test.ts` (merging at and below the share, bridging, a tile's outline for the whole photo's, reading order, the union), `peopleEdit.test.ts` (which instances lie under a tap, leaving one out and bringing it back) and `editedMask.test.ts` (an excluded instance is gone to the pixel, painted cells win, a brush stroke lands where it went). `singleStage.test.ts` renders a stage with an instance left out against the kernels' own answer, and `e2e/journey/people.spec.ts` runs the real model on the two walkers, taps the left one away and checks that the pixels around them equal the original photo to the byte, then brings them back with Space on their button and gets the opening picture back exactly; with everyone left out the whole picture equals the photo to the byte, and either brush changes it and Undo restores it without the model running again.

## Why export is a JPEG through a canvas and Web Share

The result lives as RGBA in the stack worker. Exporting draws it at working resolution onto a canvas and asks the browser for a JPEG: no encoder in the bundle, the browser's own hardware-backed one, and a format every phone gallery and chat accepts without conversion. On a phone the natural destination is the share sheet, so when `navigator.canShare({ files })` says the browser can share files, the JPEG goes to `navigator.share`; otherwise, and when sharing fails or is dismissed, it goes to a download link and the notice says so. PNG would be lossless and three times the size for a photograph; WebP would be smaller but still not universal in the places a long exposure gets sent to.

A canvas JPEG has no EXIF, so a gallery would file the result under the day it was saved. The export therefore writes one small EXIF segment by hand with `DateTime` and `DateTimeOriginal`, read from the reference photo's first 256 KiB (`exposure/exifDate.ts`). Only the time goes in: GPS, camera and serial number stay behind, because copying the originals' whole EXIF would move location data into an image that is made to be shared. A photo without a readable date gives an image without one; a malformed file never fails the export.

Saving goes through the browser's save dialog (`showSaveFilePicker`) where it exists, because a dialog can be cancelled and a cancel must not report "Saved as…"; the download link is the fallback, also when the browser refuses to open the dialog because the tap that asked for it is used up (by a share sheet that failed, say), and it cannot tell a cancel from a save. On a touch screen the result image compares by press and hold (after 150 ms, so a scroll never flashes the photo) and only the slider thumb takes the finger, so scrolling from a track scrolls the page and dragging a thumb never does; the compare button stays for keyboard and mouse.

## Why Firefox and WebKit run in CI only

The pipeline stands on browser APIs whose behaviour differs by engine: `createImageBitmap` in a worker, `OffscreenCanvas`, file inputs, and the way each engine reports a worker error. A suite that runs on Chromium alone would not have caught, say, WebKit's orientation handling on a decoded bitmap, so the e2e projects cover Chromium (desktop and Pixel 7), Firefox and WebKit (iPhone 14), and iPhones are where most bursts are shot. Locally, though, Playwright's Firefox and WebKit builds come from a download host that some networks block, and a contributor without them should still be able to run the suite. So a local run may be limited to the Chromium projects, the developer guide says how to add the other two, and CI installs all four engines and is the run that counts. The post-deploy smoke test uses Chromium alone, because the deployed origin is the thing under test there, not the engine.

## Why the service worker fetches the shell network-first

GitHub Pages sends no cache headers the app controls, so the worker makes the content-hashed `_next/static/**` files cache-first: they change name when they change. The HTML, the manifest and the logo are fetched network-first and fall back to the cache only when the network fails. A shell served from cache after a deploy would name chunks the server no longer has, and with a static host there is nobody to redirect the request; network-first costs one round trip per navigation, which is what having no worker costs, and keeps the app opening offline from the cached copy.

One cache per build: the registration URL carries the build id, so each deploy installs a worker with its own cache and deletes the previous builds' caches, and only those. The prefix filter matters because every project page of an account shares one `github.io` origin, and with it Cache Storage.

## Why the bundle is precached at install from a build-time manifest

A worker that only caches what a controlled page asks for keeps a promise the README does not make: the first visit registers the worker after the page has loaded, so nothing is cached until the second visit, and the worker chunks are fetched only when a burst is combined, so combining offline works only for a visitor who combined online first. Precaching at install closes both gaps after one visit. The worker cannot find the bundle on its own, though: Turbopack hashes every chunk name, and the worker chunks are referenced from code, not from the HTML, so nothing but a manifest knows them. `scripts/precache-manifest.mjs` writes `out/precache.json` after `next build` (every file under `_next/static/**`, source maps excluded, sorted so a build is reproducible), and the install handler fetches it, with the build id as a cache buster, and adds the shell and every entry to that build's cache. The cost is about 1 MB on the first visit, downloaded once in the background; the hashed names make every later visit free. A missing manifest (`next dev` serves none) is a warning, not a broken app: the runtime strategies still fill the cache on demand.

A chunk served from the cache is handed out as a fresh `Response` copy rather than the stored object. Turbopack's worker chunk reads its bootstrap config from `location.hash` (`#params=...`), and a browser sets a worker's location from the response's URL, which for a stored response is the cache key with the fragment gone; a copy has no URL of its own, so the browser attaches the request's, fragment included. Without the copy, any combine served from the cache (the second one online, every one offline) failed with "Missing worker bootstrap config".

## Why the service worker isolates the page, and where Wasm gets threads

ONNX Runtime can split a pass over several Wasm threads, but threads need shared
memory, and a browser hands that out only to a page that arrived with
`Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy:
require-corp`. GitHub Pages cannot send them. The app's own service worker can: it
already answers every page and every worker script, so `isolated` in `sw.js` adds
the two headers to each answer. Every file the app loads is its own, so
`require-corp` blocks nothing, and Safari has no `credentialless`. The headers are
added when serving, not when storing, so a page cached by an older worker is
isolated too.

**What it does not cover.** The model then runs on `min(cores - 1, 4)` threads,
except:

- **The first visit and a hard reload.** The worker does not serve those pages.
  They run on one thread, as before. Reloading the first page by itself would gain
  the threads and could drop photos already picked, so nothing reloads it; the
  next visit is isolated.
- **Safari and every browser on iOS.** WebKit bug
  [322883](https://bugs.webkit.org/show_bug.cgi?id=322883), open in December 2026,
  reports that module workers started at the same time through a service worker can
  fail to load on macOS Safari up to 27.2, and ONNX Runtime starts its threads that
  way. One comment there passes on that iOS 27.3 did not show it. Nobody here could
  try a real Safari, so `inferenceThreads` keeps WebKit on one thread. Lift that
  after a check on a device.
- **WebGPU.** The GPU does the work, so the runtime stays on one thread there.

Threads that never start would leave ONNX Runtime waiting without a limit, so with
threads `env.wasm.initTimeout` ends the run with an error after a minute. With several
threads the movers are searched by one worker instead of two: one pass over all
cores holds one model. `useExposure` and the ML workers ask the same function,
so an isolated page that is held to one thread keeps its second worker.

**A later worker must keep the headers.** A page that is open and isolated accepts
only worker scripts that carry them. In a trial with a worker that had dropped them,
Chromium and Firefox refused every new worker until the next navigation; WebKit did not.

**Two builds of the runtime.** The WebGPU build also computes on Wasm, but it is
28.7 MB against 14.8 MB for the plain one, which gives the same numbers. A
worker asks for a GPU adapter once: without one it fetches the plain build, with one
the WebGPU build. If the plain build cannot be fetched, it takes the other: a device
that cached the WebGPU build and later gets no adapter still works offline. A Safari
that offers WebGPU gets the WebGPU build. The upstream reports of memory
trouble with the larger build on iOS contradict each other, so this change claims
nothing about them. The app was run in headless Chromium for this, not on a phone.

**When the GPU fails after all.** ONNX Runtime moves to Wasm by itself only where
there is no adapter. A device that is refused or lost in the middle of a run (memory,
a driver reset) used to end on the error screen. `openWithFallback`
(`exposure/ml/gpuFallback.ts`) now frees the session, opens the model again on Wasm
and repeats that one pass; the rest of the run stays there. It keeps the WebGPU
build, since a worker can start only one runtime, and one thread. Tried in the app
with Chromium's software adapter, once with the device refused and once with it
destroyed after the third submit: both ended in a result, with the runtime fetched
once.

**Measured in the app.** One 2000 × 1126 street photo, searched at 1600 × 901, from
the click to the picture, in headless Chromium without WebGPU on four cores that
other test runs were using as well (load average 1.9 to 7.7). The picture was the same
to the last pixel in every run.

| Search | Before, any visit | First visit: plain build, one thread | Later visits: plain build, three threads |
| --- | --- | --- | --- |
| Fast, 1 pass, five rounds | 9.0 to 14.7 s | 8.5 to 10.1 s | 8.1 to 10.6 s |
| Thorough, 19 passes, two rounds | 68.5 to 84.2 s | 74.6 and 78.2 s | 58.6 and 59.2 s |

Threads only help where cores are free. At a load of 12 to 31 on the same four cores,
three threads took 14.8 to 41.5 s for the fast search and one thread 13.7 to 47.8 s, with
no clear order between them. For a burst, a twelve-frame Blur run (`burst-street`, Low,
fast) was timed during the review of the prototype: 25.4 to 28.9 s with two workers on one
thread each, 16.8 s with one worker on three threads, 22.4 s with two workers on three
threads each. That is why one worker searches once there are threads.

## Why shared photos reach the picker through the service worker and Cache Storage

A burst lives in the phone's gallery, and picking 30 photos again in a file chooser is the slowest step of using the app, so the manifest declares a `share_target` (Chrome and Edge on Android since 76, on some desktops since 89; not Safari, not Firefox) and the installed app appears in the share sheet. Files only travel in a multipart `POST`, and a static export on GitHub Pages has nothing that could answer one, nor may it: the promise is no upload. So the service worker answers the `POST` to `share-target/` itself, as MDN and Chrome's documentation describe. The page that opens next cannot read that request, and at the time of the request no page exists to `postMessage` to, so the worker keeps the files in a Cache Storage cache of their own, `exposurebuddy-shared-photos`, and redirects with `303` to `./?shared=1`; a `303` makes the browser follow with a `GET`, so a reload never posts the share again. The page drops the marker from the address before anything else, takes the files in order and deletes the cache, so a shared photo sits in browser storage only for the moment between the share and the page opening, which the privacy page says. A page that never opened (the phone locked, the tab was closed) would leave them there, so every other launch deletes what is left.

The files go to the picker exactly as chosen ones do (`addShared` is `add` plus one notice), so the image check, the deduplication and the 100-photo cap live in one place and the worker keeps every file, an image or not. It sets no byte limit of its own: a burst is large by nature, and the memory budget already decides what the pipeline can hold. If storing fails, a full disk say, it keeps nothing rather than part of a burst, and the picker says no photo arrived. Any website could post a form to the share target, but nothing runs until the user taps Combine and nothing outlives the tab, so unlike an import that writes to storage, the picker itself is the confirmation. The cache name carries the app's prefix and is spared when a new build deletes the old caches, so a deploy between share and page does not lose the share; the offline shell is matched ignoring the query, so a share opens with no network.

**The limit: without its service worker, a share is an upload.** If the site's data was cleared, or the browser evicted it, the installed app has no worker until it is opened again, and the browser sends the `POST` with the photos to the host. Reproduced in Chromium with the worker unregistered: a 500,000-byte file reached the local server whole. A static host cannot refuse the request before it is sent, and no CSP applies to a share the operating system starts. Two things narrow it: an installed app asks for persistent storage (`navigator.storage.persist()`), so the browser does not evict the worker when space runs low, and the privacy page and the user guide say to open the app once after clearing its data. Neither helps a visitor who clears the data and shares straight away.

## Why the base path follows the Pages settings

A project site lives at `https://<owner>.github.io/ExposureBuddy/`, so every asset URL and the service-worker scope carry `/ExposureBuddy` and `next build` has to bake it in. Hard-coding the path would break the first fork under another name and any custom domain. Instead the deploy reads the site URL from the Pages settings (`actions/configure-pages`) and passes it to the build as `PAGES_BASE_URL`; its path becomes `basePath`, empty on a custom domain. A local build without the variable assumes `/ExposureBuddy`, and the e2e suite and Lighthouse serve the export under that path, because an export served at `/` 404s on nearly everything and the base path is the deployment fault the suite exists to catch.

## Why the CSP is a meta tag

GitHub Pages sets no response headers on the app's behalf, so the Content Security Policy is a `<meta http-equiv>` tag in the document head. A meta CSP cannot carry `frame-ancestors`, so a small inline script breaks the page out of a foreign frame instead (which deters casual framing only: a sandboxed frame that forbids top navigation defeats it, and a static host has no header to close that gap); `script-src` and `style-src` need `'unsafe-inline'`, since there is no server to mint a nonce and React writes style attributes; everything else is `'self'`, with `blob:` admitted for images because the picked photos' thumbnails are object URLs. A meta CSP governs the document only: dedicated workers take the policy delivered with their own script, which on a static host is none. The ZAP baseline ignores the header-only rules a static host can never satisfy, each with its reason written down, and fails on the one content rule (error text in shipped HTML) an export can get wrong.

## Why the app is bilingual with English as the default

The app is for people who shoot bursts, in Germany and elsewhere, so both German and English ship in one bundle: two dictionaries, a parity test that fails on a key missing from either, and one toggle that shows the other language's code. English is the default when the browser speaks neither, because it is the language of the documentation, of the repository and of most of the web the app will be linked from. The choice is remembered per device and applied before first paint, so `<html lang>` and the screen agree from the first frame, which is also what a screen reader needs.

## Why help lives in the app, and opens with Ctrl+/

The header's **Help** opens a short dialog in the app's own language rather than linking here: the docs are English-only and partly written for developers, and leaving the app strands an installed PWA that is offline. The dialog says what the app does, how to shoot, what the sliders do and what the privacy claim means; the edge cases stay in the [user guide](../how-to/user-guide.md). The shortcut carries a modifier because a bare `?`, the web's usual help key, is a single-character shortcut, which WCAG 2.1.4 allows only when it can be turned off or remapped. Ctrl+/ types nothing, so it works from inside a field too, and Shift stays allowed because a German keyboard types `/` as Shift+7.

## Why the deploy waits for CI on `main`

`pages-deploy.yml` starts from `workflow_run` when CI succeeds on `main`, and deploys that commit, not whatever `main` holds by then. Only the tip deploys: CI runs finish out of order and can be re-run, and deploying every green commit would let an older one publish over a newer bundle. A superseded run queues in a group of its own, so it cannot displace the tip's queued deploy. `workflow_run` is safe here because it only acts on `push` and `workflow_dispatch` runs of this repository, which only a collaborator with write access can start: `branches: [main]` alone also matches a fork's pull request from a branch named `main`. The hourly schedule is a sweep for a green tip whose CI run was started with `GITHUB_TOKEN` (a dispatch from another workflow), which starts no `workflow_run` of its own.

## Why Dependabot auto-merges only dev-only lockfile changes

`auto-merge.yml` merges a Dependabot patch or minor bump without review, so whatever it merges must never reach the shipped bundle. `package.json`'s `devDependencies` does not guarantee that by itself; three things together do:

- **Everything `next build` runs or ships is in `dependencies`**: `next`, `typescript`, `tailwindcss` and `@tailwindcss/postcss`, beside `react`, `react-dom` and `onnxruntime-web`, so the lockfile marks neither them nor what they pull in `dev: true`. A package the build loads (a PostCSS or Next plugin) goes there too; the build's own scripts import Node built-ins only.
- **`setup-web` installs with `--ignore-scripts`**, in CI and in the deploy build alike, so no package's lifecycle script can rewrite `node_modules` before the build.
- **The gate reads the lockfile, not the manifest.** A dev bump can also move a transitive package the build shares, such as `postcss`, so the workflow merges only when every entry the pull request adds or changes in `web/package-lock.json` is `dev: true`; anything else waits for review.

A major, a runtime dependency, a GitHub Action and a pre-commit hook never merge this way. The groups in `.github/dependabot.yml` follow the rule: a grouped pull request reports its highest update type, and `direct:production` as soon as one member is a runtime dependency, so dev and runtime bumps are grouped apart, and packages that only work together (Stryker, `vitest`, `next`, `react`, `tailwindcss`, Playwright) each form a group. The seven-day cooldown and the required checks apply on top; neither would catch a release that only injects code into the bundle.

The merge runs with `GITHUB_TOKEN`, and a push made with it starts no workflow, so the hourly `catch-up-ci` job dispatches CI on `main`'s tip when no push or dispatch run exists for it. That run starts no `workflow_run` either; the deploy's hourly sweep publishes the tip once it is green, built from a tree in which the bump changed nothing the build runs. `mutation.yml` skips a change to only `package.json` and `package-lock.json`, so a Stryker or Vitest bump first meets the mutation suite in the weekly full run.

## Why mutation testing is scoped to the pure modules

Line coverage answers "did this run", not "would a real bug here have been caught", and for a kernel that is the whole question: a warp with the wrong sign on one term, a median that returns the mean, a budget that forgets the stack buffers all execute every line and produce a plausible image. So every module under `vision/` and the orchestration under `exposure/` (the coordinator, the hook, the worker port and server) is on the list in `mutation-targets.mjs`, which `vitest.config.mts` also reads for its per-file 100% coverage floors, so the two cannot drift. Workers and canvases reach those modules through injected factories and pure handlers, which is what makes them mutable without a browser.

The rendering layer stays off the list. JSX and Tailwind class strings produce thousands of near-equivalent mutants, a multi-minute run and a score that means nothing; a component's behaviour is proven by its component test and its journey's e2e case. A scoped run finishes in minutes and produces a number worth acting on, which is why CI runs it on every PR rather than only on `main`. Once the list grew past what one CI job could run in four hours, a forced full run on every push to `main` stopped finishing at all, and no PR got a cache to start from. So the run is split into six parallel shards, PRs and `main` both run incrementally, and a weekly scheduled run reruns everything: Stryker's incremental mode cannot see a change in a module a target imports or in a dependency, and a week is the longest that gap stays open. A lockfile-only change, such as a Dependabot bump, does not trigger a run at all, because no code or test under mutation changed. There is no `Stryker disable` or `/* v8 ignore */` in `src/`; a survivor is a missing assertion or dead code to delete, and what genuinely remains stays visible in the report.

The benchmarks stay out of the mutation run too (`vitest.mutation.config.mts` excludes `stackingQuality.test.ts`; `*.benchmark.test.ts` never runs under `npm test`). They assert quality floors over whole bursts, so under per-test coverage every mutant in an ORB, RANSAC or warp kernel would rerun them. Measured on 4 shared cores with one other job running, Stryker's dry run of the whole list: 5 min 35 s for 1 563 tests with the exclusion, 7 min 50 s with `stackingQuality.test.ts` back in, five tests that add 146 s of coverage overhead. With the run split into six shards, the weekly full runs finished with their slowest shard at 92, 40 and 52 minutes, against a 150-minute cap.

## Why the e2e fixtures are generated, never committed

The journey test needs a burst whose right answer is known: a background image, a walker, and every frame's transform and gain, so the spec can render the expected scene and compare. Real photos have no ground truth, and a directory of ONGs in git would be megabytes that change every time the scene changes. `npm run fixtures` writes the bursts from a seeded generator, byte-identical on every run, with a `meta.json` per burst; the directory is gitignored and CI regenerates it before every build the suite follows. Changing the scene is a change to one script, reviewed as code. The same generator writes a tiny burst for the fast path, two unrelated scenes for the error journey, and a file that is not an image. For the single-photo mode it draws a street with two walking figures and the same street empty, and the suite runs the real model on them: the figures are silhouettes in body proportions, found by searching the walk's parameters against the model itself, because a flat cartoon with a face scored 0.09 and was never found. Their scores are 0.92 and 0.87 on the whole photo, far above the 0.3 threshold, so a small change to the model or its preprocessing does not flip the journey.

## Why the benchmark photos are committed sealed, with the key beside them

The synthetic fixtures have a known answer, but they cannot show what a phone photo does to the pipeline: a crowd, a statue the model takes for a person, a wide-angle lens, a hand that drifts. Those need real photos, and real photos of a square show people who never agreed to be in a public repository. So `web/benchmark/photos/` holds them encrypted (AES-256-GCM, one file per photo) and `npm run benchmark:photos -- decrypt` opens them into the gitignored `web/benchmark/plain/`. The key, `web/benchmark/photos.key`, is committed too: the owner's decision. That keeps the photos out of image search, the repository browser and scrapers; it does not keep them from someone who reads the repository and runs the script, and it is not meant to. The initialisation vector follows from the photo's content, so sealing an unchanged photo writes the same bytes and git sees no change. The large-file hook leaves this folder out, because a full-size photo is about 3 MB and cannot be split. Rejected: plain photos (findable), base64 or a renamed extension (opened by any viewer that sniffs the content), a key outside the repository (the set would be lost with it, and nothing here is worth that risk). The people benchmark's labels are sealed the same way, beside their photos (`<photo>.labels.json.enc`): a mask outlines every person as clearly as the photo shows them. The key is a plain line of hex, which gitleaks' default rules do not take for a secret (they look for a key name or a known token format beside it), so it needs no allow-list entry; one would be added, commented, rather than the hook disabled, if a rule ever matched it.

## Why burst quality is measured in Node on the app's own pipeline

The synthetic stacking benchmark has a known answer, but it cannot show what softens or dirties a real result: parallax, lens distortion, rolling shutter, a crowd. `npm run benchmark:bursts` runs the real bursts in `web/benchmark/photos/bursts/` through today's pipeline and prints, per burst, measures that need no ground truth.

**How it runs.** Each burst goes through `runPipeline` itself, the coordinator the app runs, with the app's own align and stack services behind in-process worker ports (`exposure/benchmark/inProcessWorkers.test-support.ts`), as Classic and as Remove (`BENCHMARK_LOOKS`; for Remove the single-photo service runs in the same process with the app's own model loader on ONNX Runtime Web's Wasm build, since Node has no WebGPU) with a 2 GiB budget (what headless Chromium's 8 GiB earns) and the pool size this machine's cores give. The working-size plan, the order of the steps, the learned second try, the blurred-frame check, the strips, the crop, the denoising and the opening render are therefore exactly the app's, and a change to any of them shows in the next run without touching the benchmark. Only decoding happens beforehand: `scripts/decode-bursts.mjs` decodes every photo in Chromium with `createImageBitmap` and its EXIF orientation, as an align worker does, to raw RGBA at the photo's own size. At the Original size the working size is the photo's own, so the frames are what the app's canvas draws; at a smaller size `resizeRgba` stands in for the canvas. Rejected: driving the built app through Playwright. It would time the real workers in parallel, but the measures need what only the stack worker holds (every frame as warped, the crop, every background), which would take test hooks in the shipped app, and the browser's memory is not the pipeline's.

The price is in the two cost numbers. The seconds are one Node thread doing every worker's share in turn, so the aligning step is the sum over the frames, not the browser's wall time with three align workers. The memory is one process holding what the app spreads over a main thread and four workers, measured as the peak resident set, garbage not yet collected included: an upper bound, printed beside what the budget's arithmetic expects of the same plan.

**The measures** are kernels in `vision/quality/`, unit-tested on synthetic images with known answers. Where they look is marked by hand per burst in `web/benchmark/regions/<burst>.json`: five static patches on textured structure in the centre of the static scene and towards its four corners (in the cathedral burst the frame's own corners are sky and crowd, so the corners are the building's), and one region of ground people walk across. The marks were set on a downscaled copy of the reference and are approximate; they are coordinates only, so they are committed plain.

- **Sharpness kept:** the variance of the 4-neighbour Laplacian over each patch, of the opening render and of each background alone (Ghosts and Glow at 0), as a share of the same patch of the reference frame, cropped alike.
- **Alignment residual:** in the same patches, every frame as it reaches the stack worker against the reference, at the working size. Each 32 px square with texture in two directions (its gradient's weaker direction at least a quarter of the stronger) is found in the frame within ±8 px by normalised cross-correlation, needing 0.9, and refined by one Lucas–Kanade step; how far it moved is the residual. Squares rather than the alignment's ORB features, because FAST corners sit on whole pixels at the 960 px alignment size, more than 4 px apart at this burst's full size, too coarse for the sub-pixel errors that soften a stack; the squares recover a known shift to within 0.05 px. A mover in a square fails the correlation and is left out.
- **Ghost residue:** in the ground region, the mean distance of each pixel's luma from the region's median luma, and of its chroma (Cb, Cr) from the median chroma, in 8-bit levels. The paving's own pattern is part of both, so they compare backgrounds and versions, not an absolute; the reference frame's row, people included, gives the scale.
- **Seconds per step and peak memory**, with the working size and the frame count.

### The cathedral burst, today's pipeline

Measured 2026-12-01 at commit c6c5b37 with Node 22 on a 4-core cloud machine: 13 hand-held photos of 2252 × 4000, reference frame-07, Classic. At the Original size the working size is the photo's own and the plan is one pass with three align workers; all 13 photos are stacked and the result is 2127 × 3733. Standard (900 × 1600, result 857 × 1505) is given beside it as the cheaper point to compare against.

| Size                  | Reference | Aligning | Stacking | Opening render | Total  | Peak resident | Budget's arithmetic |
| --------------------- | --------- | -------- | -------- | -------------- | ------ | ------------- | ------------------- |
| Original, 2252 × 4000 | 0.9 s     | 34.1 s   | 21.1 s   | 11.0 s         | 67.1 s | 0.82 GiB      | 0.72 GiB of 2 GiB   |
| Standard, 900 × 1600  | 0.7 s     | 12.1 s   | 3.3 s    | 1.9 s          | 18.1 s | 0.29 GiB      | 0.24 GiB of 2 GiB   |

**Alignment residual** at the Original size, in working pixels: the median distance of each patch's matched 32 px squares, with matched of textured squares in brackets.

| Photo                         | Inliers | Centre       | Upper left   | Upper right    | Lower left    | Lower right    |
| ----------------------------- | ------- | ------------ | ------------ | -------------- | ------------- | -------------- |
| 01                            | 184/216 | 0.83 (90/90) | 0.70 (79/83) | 0.48 (118/119) | 0.50 (71/110) | 1.85 (109/114) |
| 02                            | 216/231 | 1.41 (89/90) | 1.30 (82/83) | 0.57 (118/119) | 1.91 (78/110) | 3.35 (105/114) |
| 03                            | 252/271 | 0.39 (87/90) | 0.50 (83/83) | 0.45 (119/119) | 0.50 (70/110) | 2.17 (104/114) |
| 04                            | 219/237 | 0.73 (83/90) | 2.15 (81/83) | 0.53 (117/119) | 1.36 (77/110) | 1.52 (100/114) |
| 05                            | 213/229 | 0.73 (87/90) | 1.05 (81/83) | 0.61 (114/119) | 0.61 (63/110) | 1.77 (103/114) |
| 06                            | 173/240 | 5.58 (85/90) | 7.17 (7/83)  | 2.49 (118/119) | – (0/110)     | 6.05 (95/114)  |
| 08                            | 231/263 | 0.52 (89/90) | 0.84 (81/83) | 0.85 (119/119) | 0.68 (68/110) | 0.97 (104/114) |
| 09                            | 209/234 | 0.82 (88/90) | 1.61 (81/83) | 1.06 (118/119) | 1.13 (76/110) | 1.45 (106/114) |
| 10                            | 233/253 | 1.22 (89/90) | 1.62 (80/83) | 0.49 (119/119) | 0.59 (66/110) | 1.25 (98/114)  |
| 11                            | 204/228 | 0.94 (85/90) | 1.19 (81/83) | 0.60 (119/119) | 0.98 (78/110) | 1.55 (103/114) |
| 12                            | 204/232 | 1.34 (90/90) | 1.27 (83/83) | 0.74 (119/119) | 1.63 (81/110) | 2.50 (101/114) |
| 13                            | 190/213 | 0.80 (88/90) | 1.20 (83/83) | 0.73 (119/119) | 0.86 (67/110) | 1.59 (105/114) |
| All, median · 90th percentile |         | 0.91 · 1.71  | 1.18 · 2.06  | 0.65 · 1.26    | 0.88 · 1.74   | 1.87 · 4.17    |
| Standard, all                 |         | 0.53 · 0.75  | 0.51 · 1.07  | 0.52 · 0.69    | 0.61 · 1.14   | 0.59 · 1.04    |

**Sharpness kept**, the variance of the Laplacian over each patch as a share of the reference frame's (Original, then Standard):

| Patch                      | Reference (levels²) | Opening | Median  | Trimmed | Clipped | Mode    |
| -------------------------- | ------------------- | ------- | ------- | ------- | ------- | ------- |
| Centre                     | 1402                | 57 %    | 57 %    | 53 %    | 51 %    | 117 %   |
| Upper left                 | 1313                | 57 %    | 57 %    | 55 %    | 56 %    | 80 %    |
| Upper right                | 1206                | 48 %    | 48 %    | 50 %    | 50 %    | 67 %    |
| Lower left                 | 868                 | 47 %    | 47 %    | 44 %    | 45 %    | 99 %    |
| Lower right                | 582                 | 46 %    | 46 %    | 43 %    | 45 %    | 94 %    |
| Standard, centre · corners | 4847 · 1914–4341    | 37–49 % | 37–49 % | 40–53 % | 39–52 % | 47–65 % |

**Ghost residue** on the ground, in 8-bit levels (Original; Standard is within 0.7 of every value):

| Picture                                  | Luma deviation | Colour error |
| ---------------------------------------- | -------------- | ------------ |
| Reference frame, people included         | 34.9           | 4.5          |
| Opening render (median, default sliders) | 18.5           | 3.3          |
| Median alone                             | 25.9           | 4.1          |
| Trimmed mean alone                       | 17.5           | 2.2          |
| Clipped mean alone                       | 16.7           | 3.7          |
| Mode alone                               | 45.8           | 15.5         |

What the numbers say, for the sub-issues that follow:

- **The stack keeps about half of the reference frame's detail** on the building at full size (46–57 % with the median), and less at Standard (37–49 %), where a pixel holds more detail to lose. This is the softness the owner saw.
- **The global homography leaves about a pixel almost everywhere at full size, and more towards the lower right** (median 1.87 px, a tenth of the squares beyond 4 px). That is the wide-angle lens's corner and the drift, which a single homography cannot follow, and it is enough on its own to explain most of the softening. At Standard the same error is about half a pixel.
- **Frame 06 is aligned badly and still stacked:** 5–7 px in three patches, and its lower-left squares match nowhere within 8 px. Its inlier count (173 of 240) looks normal, and it was not dropped as blurred, so neither existing check catches it.
- **The mode's sharpness above 100 % is not detail.** It takes one frame's value per pixel from a window, so it keeps that frame's noise and the edges where it switches frames. Its ghost residue is the worst of all (45.8, colour error 15.5), which is the coloured speckle the owner described.
- **On the ground, the trimmed and clipped means clean best** (16.7–17.5 in luma against 34.9 for the single frame) and the median does less well (25.9). None comes near an empty square: thirteen frames are too few for this crowd.

### The cathedral burst after the December 2026 review

Measured 2026-12-24 with the same command, burst and kind of machine (Node 22, 4 cores, one thread for every worker, no GPU), once per row and with other jobs partly running, so the seconds are approximate. It takes in the mesh and every change since the table above: the faster kernels, the noise estimate from the median, one smoothing radius for the burst, the tone curve, and the movers judged on exposure-matched frames. 12 of the 13 photos are stacked (frame 06 is left out). "Before" is commit b3abe91, measured on the same machine six hours earlier; only Standard was measured before.

| Look, size                 | Aligning | Movers | Total   | Peak resident | Sharpness kept (opening) | Ground residue, luma / colour | No photo showed it |
| -------------------------- | -------- | ------ | ------- | ------------- | ------------------------ | ----------------------------- | ------------------ |
| Classic, Standard, before  | 20.7 s   | –      | 26.1 s  | 0.29 GiB      | 48–57 %                  | 17.6 / 2.8                    | –                  |
| Classic, Standard          | 12.0 s   | –      | 15.3 s  | 0.27 GiB      | 53–65 %                  | 17.9 / 3.0                    | –                  |
| Remove, Standard, before   | 19.2 s   | 82.3 s | 108.7 s | 1.06 GiB      | 48–58 %                  | 11.2 / 1.2                    | 8.72 %             |
| Remove, Standard           | 11.2 s   | 48.9 s | 63.9 s  | 0.83 GiB      | 53–66 %                  | 9.4 / 1.3                     | 8.63 %             |
| Classic, Original          | 33.2 s   | –      | 49.5 s  | 0.69 GiB      | 60–73 %                  | 17.9 / 3.0                    | –                  |
| Remove, Original           | 31.4 s   | 54.9 s | 112.9 s | 1.10 GiB      | 60–74 %                  | 9.8 / 1.5                     | 8.62 %             |

The detail the noise estimate keeps outweighs the contrast the tone curve takes away ([that section](#why-exposure-is-normalised-per-channel-with-a-tone-curve) shows the curve alone). The colour residue is slightly higher than before in both looks. The sections below that date from the first measurement keep its numbers.

## How well the people are found: the benchmark and the DeepLab baseline

The only quality figure the people search had was the share of one photo it marked, which cannot tell a better mask from a different one. So the search is now scored against labels (`npm run benchmark:people`, [how to run it](../how-to/developer-guide.md#the-people-benchmark)): every person in a photo has a mask of their own, and so does whatever must not be marked (statues, figurines, dolls, a dress on a hanger, and people's shadows and reflections). The measures are pure kernels (`vision/quality/personScores.ts`, on the mutation list):

- **Recall by size.** A person is found when at least half of their pixels are marked. Their size bucket follows from their mask, not from a judgement: the longer side of its bounding box against the photo's shorter side, _near_ from a quarter (282 px of the 1126 px short side of a 16:9 photo), _mid_ from a sixteenth (70 px there), _far_ below. A person half hidden behind others counts by what shows, so many of the far people in a crowd are mid-distance heads.
- **Mask IoU** over all people together, **false positive** as the share of the photo marked outside every person, and **must-not marked** as the share of the must-not area outside every person that is marked, reported apart because it is the error a viewer notices first.

The runner drives the app's own code path: `scripts/segment-people.mjs` picks each photo in the single-photo mode of the built export in headless Chromium, at the Standard size, where the search and the output are both 1600 px, and keeps the mask the worker prepared. The benchmark stretches it onto the labels' 2000 px as the app stretches it onto a larger output. Unlike the burst benchmark it drives the built app through Playwright: the model runs on ONNX Runtime Web in the browser, and the one thing the measures need, the mask, is the union of the instances the worker's `single-prepared` answer already carries, so the shipped app needs no test hook. It is never part of `npm test` or `npm run e2e`.

**The set** is eleven photos, 2000 px on the long side, one for each hard case of #61. Six are the owner's: the market square with a fountain statue (01), the wide courtyard with people a few pixels tall (02), the shopping street with a near walker and a souvenir stall (03), the night street packed in front of the cathedral (04), one near standing person with a far cyclist (05), and the dense crowd in front of the cathedral at dusk (10), the reference frame of the owner's cathedral burst, prepared like the other five. The owner's photos of the other five cases were not at hand, so those come from Wikimedia Commons, each chosen for its case, under CC0, public domain, CC BY or CC BY-SA only (nothing non-commercial or no-derivatives), at least 2000 px, the licence read from the file's own page. Commons served only its standard thumbnails to the download, so each was taken at 3840 px wide, then turned upright, converted to sRGB, scaled to 2000 px with Lanczos and saved as a JPEG of quality 80 without metadata; the villa's original is 2048 × 1536, so its 3840 px thumbnail was an upscale and the photo holds no more detail than the original. They are sealed like the owner's, and so are their labels; the CC BY-SA ones are adaptations under the same licence:

- 06, a palace front with a bronze horse statue and people behind a fountain: [Amaliehaven - fountain.jpg](https://commons.wikimedia.org/wiki/File:Amaliehaven_-_fountain.jpg), Martin Nikolaj Christensen, CC BY 2.0.
- 07, a street with near walkers at the frame's edge, a far crowd and cars: [Officers Walking on Jinzhou Street, Taipei in Lunch Time 20150901.jpg](https://commons.wikimedia.org/wiki/File:Officers_Walking_on_Jinzhou_Street,_Taipei_in_Lunch_Time_20150901.jpg), 玄史生, CC0 1.0.
- 08, a garden seen from above with a crowd of tiny people and many statues: [Wien - Schloss Schönbrunn - from Gloriette - 2018-08-23.jpg](https://commons.wikimedia.org/wiki/File:Wien_-_Schloss_Sch%C3%B6nbrunn_-_from_Gloriette_-_2018-08-23.jpg), Rafa Esteve, CC BY-SA 4.0.
- 09, a beach with two walkers seen from behind and their reflections: [Joe and Anna (24569587791).jpg](https://commons.wikimedia.org/wiki/File:Joe_and_Anna_%2824569587791%29.jpg), Bob Henricks, CC BY-SA 2.0.
- 11, a villa with a fountain of white human statues and small people far behind: [Villa Litta Lainate Fontana Galatea.JPG](https://commons.wikimedia.org/wiki/File:Villa_Litta_Lainate_Fontana_Galatea.JPG), Laurom, CC BY-SA 2.5.

Three of them miss part of their case: the harbour behind the palace front is choppy and shows no reflection of anyone, the beach has nobody far away (the far figure in the surf is a pelican), and the villa has three people on a bench, not one. A photo and its labels file are all a run needs. The photos and the labels are sealed in the repository as described [above](#why-the-benchmark-photos-are-committed-sealed-with-the-key-beside-them): the owner's photos show people who never agreed to be published, and a mask outlines them as clearly.

**Where the labels come from:** drafted by Mask R-CNN (torchvision's ResNet-50 FPN v2 with COCO weights, a general segmenter that is no candidate for the app), run over the whole photo and over enlarged overlapping tiles so the far people are found, then reviewed photo by photo on zoomed overlays and corrected by hand. On 01–05: 16 figurines, dolls and the like on the shopping street and the fountain statue moved to must-not, a reflected flag and a few other false finds dropped, split people merged, four people the draft missed added as boxes, the statues of the cathedral portal and the shadows on the market square and under the near person added as must-not. On 06–11: the statues the draft took for people moved to must-not (the horse statue and the roof and church-front statues at the palace, 6 roof statues, 7 garden statues and the Neptune fountain at Schönbrunn, 6 fountain and balustrade statues at the villa), with the 5 garden statues at Schönbrunn and the statues on the cathedral wall and the villa's fountain rim it missed added as boxes or polygons; a person on a poster on a taxi moved to must-not; false finds dropped (among them urns and chimneys, a pushchair, a cart, a litter bin, a newspaper and the pelican) and 10 second masks of one person at Schönbrunn; split people merged; 11 people the draft missed added as boxes, all of them at Schönbrunn; the beach walkers' reflections in the wet sand added as must-not, found by a colour threshold under them and checked by eye. Owner review welcome. Their limits: an outline is Mask R-CNN's, a little loose on hair and bags; in the back rows of the two cathedral crowds a few heads that cannot be told apart remain unlabelled or share a mask, so marking them counts against the search; at Schönbrunn every person is 10 to 35 px tall, so some masks may hold two people walking close and some people hidden in groups or under the trees are missing, and the roof statues the draft did not take for people are not in must-not; the shadows on the market square were found by a darkness threshold on the ground and checked by eye, and the fainter ones are missing; the shadows of 06–11 are not labelled. 498 people are labelled: 20 near, 114 mid, 364 far; of them 01–05 hold 184 (7 near, 75 mid, 102 far) and 06–11 hold 314 (13 near, 39 mid, 262 far, 192 of the far ones at Schönbrunn). 06–11 add 38 must-not areas: 36 of statues (a few statues come in pieces), 1 poster and 1 of reflections.

**DeepLab's baseline** covers 01–05 only: it was measured before 06–11 joined the set, and the app no longer ships DeepLab to rerun it. Measured on 4 shared cores, possibly contended (a mutation run of another branch was using them), in headless Chromium; seconds from the request to the end of the search (decode, model, detection), the first `fast` run including the model's download from the local server:

| Photo | Detail | Searched at | Seconds | Near found | Mid found | Far found | Mask IoU | False positive | Must-not marked |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 01.jpg | fast | 1600 × 901 | 12.3 | – | 19 of 34 | 2 of 40 | 0.52 | 1.2 % | 12.0 % |
| 02.jpg | fast | 1600 × 901 | 10.3 | – | – | 0 of 11 | 0.00 | 0.0 % | – |
| 03.jpg | fast | 901 × 1600 | 10.3 | 1 of 1 | 6 of 10 | 0 of 13 | 0.54 | 0.8 % | 3.6 % |
| 04.jpg | fast | 901 × 1600 | 10.1 | 5 of 5 | 10 of 31 | 1 of 27 | 0.73 | 0.6 % | 0.0 % |
| 05.jpg | fast | 1600 × 901 | 10.3 | 1 of 1 | – | 1 of 11 | 0.80 | 0.2 % | 0.3 % |
| 01.jpg | thorough | 1600 × 901 | 52.1 | – | 28 of 34 | 11 of 40 | 0.61 | 1.8 % | 38.5 % |
| 02.jpg | thorough | 1600 × 901 | 51.6 | – | – | 0 of 11 | 0.00 | 0.0 % | – |
| 03.jpg | thorough | 901 × 1600 | 52.2 | 1 of 1 | 10 of 10 | 2 of 13 | 0.60 | 1.0 % | 3.8 % |
| 04.jpg | thorough | 901 × 1600 | 52.9 | 5 of 5 | 27 of 31 | 4 of 27 | 0.84 | 0.9 % | 0.0 % |
| 05.jpg | thorough | 1600 × 901 | 54.2 | 1 of 1 | – | 1 of 11 | 0.82 | 0.2 % | 0.2 % |
| All | fast | – | 53.3 | 7 of 7 | 35 of 75 | 4 of 102 | 0.65 | 0.6 % | 6.9 % |
| All | thorough | – | 262.9 | 7 of 7 | 65 of 75 | 18 of 102 | 0.74 | 0.8 % | 20.1 % |

What it says: DeepLab finds every near person and, with `thorough`, most of the mid ones, but almost nobody far: 4 and 18 of 102, and none of the eleven people in the courtyard at either detail (both runs end on "No people were found"). `thorough` buys its mid-distance recall with the fountain statue: 19 % of it marked with `fast`, 65 % with `thorough`, where 3 to 5 % of the market square's shadows are marked either way. The figurines on the stall are marked at 5 to 7 %. These are the numbers a replacement has to beat, per bucket, on the same set.

**RF-DETR-Seg Small, as the app runs it since #63**, on the same machine and the same conditions (4 shared cores, possibly contended, headless Chromium, which has no WebGPU, so ONNX Runtime ran on Wasm with one thread); seconds as above, every search opening the model (3 to 4 s on Wasm) and freeing it afterwards, the first `fast` run including the 83 MB download from the local server:

| Photo | Detail | Searched at | Seconds | Near found | Mid found | Far found | Mask IoU | False positive | Must-not marked |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 01.jpg | fast | 1600 × 901 | 8.1 | – | 14 of 34 | 2 of 40 | 0.50 | 0.7 % | 1.1 % |
| 02.jpg | fast | 1600 × 901 | 7.0 | – | – | 0 of 11 | 0.00 | 0.0 % | – |
| 03.jpg | fast | 901 × 1600 | 7.1 | 1 of 1 | 9 of 10 | 2 of 13 | 0.70 | 0.4 % | 0.0 % |
| 04.jpg | fast | 901 × 1600 | 7.3 | 5 of 5 | 11 of 31 | 1 of 27 | 0.77 | 0.5 % | 0.0 % |
| 05.jpg | fast | 1600 × 901 | 7.5 | 1 of 1 | – | 3 of 11 | 0.81 | 0.1 % | 0.1 % |
| 01.jpg | thorough | 1600 × 901 | 58.3 | – | 34 of 34 | 32 of 40 | 0.81 | 1.1 % | 1.3 % |
| 02.jpg | thorough | 1600 × 901 | 58.2 | – | – | 0 of 11 | 0.00 | 0.0 % | – |
| 03.jpg | thorough | 901 × 1600 | 55.1 | 1 of 1 | 10 of 10 | 11 of 13 | 0.77 | 0.5 % | 5.3 % |
| 04.jpg | thorough | 901 × 1600 | 56.8 | 5 of 5 | 25 of 31 | 8 of 27 | 0.89 | 0.8 % | 0.0 % |
| 05.jpg | thorough | 1600 × 901 | 58.9 | 1 of 1 | – | 10 of 11 | 0.87 | 0.2 % | 0.1 % |
| All | fast | – | 36.9 | 7 of 7 | 34 of 75 | 8 of 102 | 0.68 | 0.3 % | 0.6 % |
| All | thorough | – | 287.4 | 7 of 7 | 69 of 75 | 61 of 102 | 0.85 | 0.5 % | 2.0 % |

What it says: `thorough` (19 passes a photo) beats DeepLab's `thorough` on every measure: mid 69 against 65, far 61 against 18, IoU 0.85 against 0.74, and 2.0 % of the must-not area marked against 20.1 %; on the market square, whose must-not area is the fountain statue and the shadows, 1.3 % is marked against 38.5 %. `fast` (one pass) finds as many mid people as DeepLab's `fast` (34 against 35), twice the far ones, and marks a tenth of the must-not area, in 7 to 8 s a photo instead of 10 to 12. The courtyard still ends on "No people were found": all eleven of its labelled people together cover 0.13 % of the photo, under the 0.2 % below which a mask counts as noise, so even a perfect mask is discarded there. That rule was from DeepLab's time, and it was the whole gap to the 69 far people the spike counted from its raw masks, 8 of them in the courtyard; it is gone since ([below](#why-any-person-the-search-keeps-counts-and-a-small-one-from-a-lower-score)). Speed is the price on Wasm: about 58 s a photo `thorough`, against 52 s for DeepLab. With WebGPU a pass should take a fraction of the 3 s it takes here, which a laptop with a GPU has to measure: headless Chromium here has no GPU adapter.

**RF-DETR-Seg Small on all eleven photos**, as the app runs it today: no floor on the share of the photo the people cover, and a person the model sees small counted from 0.25 ([why](#why-any-person-the-search-keeps-counts-and-a-small-one-from-a-lower-score)). Same kind of machine (4 shared cores, headless Chromium without WebGPU, so ONNX Runtime on Wasm with one thread) with nothing else running; seconds as above, the first `fast` run including the download from the local server. The `01–05` rows total the first five photos alone, the like-for-like line against DeepLab:

| Photo  | Detail   | Searched at | Seconds | Near found | Mid found  | Far found  | Mask IoU | False positive | Must-not marked |
| ------ | -------- | ----------- | ------- | ---------- | ---------- | ---------- | -------- | -------------- | --------------- |
| 01.jpg | fast     | 1600 × 901  | 8.2     | –          | 17 of 34   | 2 of 40    | 0.53     | 0.7 %          | 1.1 %           |
| 02.jpg | fast     | 1600 × 901  | 6.2     | –          | –          | 1 of 11    | 0.17     | 0.0 %          | –               |
| 03.jpg | fast     | 901 × 1600  | 6.7     | 1 of 1     | 9 of 10    | 2 of 13    | 0.68     | 0.5 %          | 0.0 %           |
| 04.jpg | fast     | 901 × 1600  | 7.5     | 5 of 5     | 14 of 31   | 1 of 27    | 0.79     | 0.5 %          | 0.0 %           |
| 05.jpg | fast     | 1600 × 901  | 6.1     | 1 of 1     | –          | 3 of 11    | 0.81     | 0.1 %          | 0.1 %           |
| 06.jpg | fast     | 1600 × 1062 | 9.4     | –          | 1 of 1     | 10 of 28   | 0.43     | 0.1 %          | 0.0 %           |
| 07.jpg | fast     | 1600 × 1000 | 8.4     | 6 of 6     | 9 of 10    | 1 of 6     | 0.87     | 0.9 %          | 0.0 %           |
| 08.jpg | fast     | 1600 × 1066 | 5.5     | –          | –          | 0 of 192   | 0.00     | 0.0 %          | 0.0 %           |
| 09.jpg | fast     | 1600 × 1066 | 5.5     | –          | 2 of 2     | –          | 0.86     | 0.1 %          | 0.1 %           |
| 10.jpg | fast     | 901 × 1600  | 7.0     | 7 of 7     | 11 of 26   | 1 of 33    | 0.81     | 0.7 %          | 0.0 %           |
| 11.jpg | fast     | 1600 × 1200 | 5.7     | –          | –          | 3 of 3     | 0.49     | 0.0 %          | 0.0 %           |
| 01.jpg | thorough | 1600 × 901  | 57.3    | –          | 34 of 34   | 39 of 40   | 0.81     | 1.2 %          | 1.3 %           |
| 02.jpg | thorough | 1600 × 901  | 54.7    | –          | –          | 8 of 11    | 0.48     | 0.1 %          | –               |
| 03.jpg | thorough | 901 × 1600  | 55.1    | 1 of 1     | 10 of 10   | 12 of 13   | 0.75     | 0.6 %          | 5.3 %           |
| 04.jpg | thorough | 901 × 1600  | 58.9    | 5 of 5     | 25 of 31   | 9 of 27    | 0.89     | 0.8 %          | 0.0 %           |
| 05.jpg | thorough | 1600 × 901  | 56.8    | 1 of 1     | –          | 10 of 11   | 0.87     | 0.2 %          | 0.1 %           |
| 06.jpg | thorough | 1600 × 1062 | 78.2    | –          | 1 of 1     | 24 of 28   | 0.73     | 0.1 %          | 0.0 %           |
| 07.jpg | thorough | 1600 × 1000 | 80.6    | 6 of 6     | 10 of 10   | 4 of 6     | 0.90     | 1.2 %          | 96.8 %          |
| 08.jpg | thorough | 1600 × 1066 | 81.1    | –          | –          | 83 of 192  | 0.36     | 0.1 %          | 1.9 %           |
| 09.jpg | thorough | 1600 × 1066 | 74.4    | –          | 2 of 2     | –          | 0.89     | 0.1 %          | 0.2 %           |
| 10.jpg | thorough | 901 × 1600  | 57.3    | 7 of 7     | 23 of 26   | 16 of 33   | 0.91     | 0.9 %          | 0.0 %           |
| 11.jpg | thorough | 1600 × 1200 | 70.7    | –          | –          | 3 of 3     | 0.06     | 1.0 %          | 12.9 %          |
| 01–05  | fast     | –           | 34.7    | 7 of 7     | 40 of 75   | 9 of 102   | 0.71     | 0.4 %          | 0.6 %           |
| 01–05  | thorough | –           | 282.8   | 7 of 7     | 69 of 75   | 78 of 102  | 0.85     | 0.6 %          | 2.0 %           |
| All    | fast     | –           | 76.0    | 20 of 20   | 63 of 114  | 24 of 364  | 0.77     | 0.3 %          | 0.1 %           |
| All    | thorough | –           | 725.1   | 20 of 20   | 105 of 114 | 208 of 364 | 0.85     | 0.6 %          | 10.2 %          |

The `thorough` lines are from before [a tile's outline replaced the whole photo's](#why-a-tiles-outline-of-a-person-replaces-the-whole-photos), which gives 103 mid, 206 far, an IoU of 0.88, 0.3 % false positive and 2.5 % must-not marked over all photos; `fast` is unchanged.

What it says: against the rule before (0.3 for everyone and the 0.2 % floor, the first eleven-photo run), `fast` finds 63 mid and 24 far people instead of 55 and 19, and `thorough` 105 mid and 208 far instead of 104 and 167; the must-not area marked stays at 0.1 and 10.2 %, and the false positive share moves from 0.29 to 0.32 % (`fast`) and 0.53 to 0.57 % (`thorough`). No photo ends on "No people were found" with `thorough` any more; the courtyard (02) has 8 of its 11 people found. On 01–05, the like-for-like line, `thorough` finds 78 far people where DeepLab found 18, and `fast` 40 mid against DeepLab's 35. 06–11 are harder: `thorough` finds all 13 near people, 36 of the 39 mid ones and 120 of the 262 far ones, `fast` 23 mid and 15 far. Schönbrunn (08) carries most of that: `fast` still finds nobody, because a person 10 to 35 px tall in the labels is 8 to 28 px at 1600 px and a few px in the one 384² pass, too small for the model at any score; `thorough` finds 83 of them, at an IoU of 0.36, and marks 1.9 % of its statues, where one small instance covers a person and the statue beside them. Two must-not areas stay marked: the person on the poster on the taxi (07) at 96.8 % with `thorough`, a printed person the model is 44 % sure of, and the villa's fountain statues (11) at 12.9 %. With `thorough` they are the villa's whole result, hence an IoU of 0.06 though all three people on the bench are found; `fast` now finds those three without a statue, at an IoU of 0.49. The statues of the palace front and of the cathedral wall, and the reflections on the beach, stay at 0.0 to 0.2 %. The taller frames of 06–11 (1600 × 1000 to 1200) take 70 to 81 s a photo `thorough`, against 55 to 59 s at 1600 × 901.

## Why any person the search keeps counts, and a small one from a lower score

Until this change a photo ended on "No people were found" when all the people found together covered less than 0.2 % of it. The floor came from DeepLab, a semantic model without a score per person, whose stray pixels had to be told from people somehow. RF-DETR-Seg weighs every instance by its own probability, so the floor only threw real people away: the courtyard (02), whose eleven people cover 0.13 % together, always ended on nobody, and the villa's three people (11, 0.07 %) passed with `thorough` only because the fountain statues were marked too. The floor is gone (`vision/pipeline/singleService.ts`): the photo ends on nobody found when the search keeps no instance. And a person the model sees small counts from 0.25 instead of 0.3: under 512 of its 384² input pixels, about a 23 px square, in the pass that found them (`InstanceChoice.small`, `isSureEnough` in `vision/effects/findInstances.ts`).

**How it was measured.** A local measurement build, never shipped, kept every instance of every pass above 0.1 with its score and its pass, unmerged, and the eleven photos of the people benchmark ran through it once at each detail. Each candidate rule was then applied offline as the app applies it: the bar per pass, the passes merged in their order (`addInstance`), the floor if any, the union stretched onto the labels' size and scored with `vision/quality/personScores.ts`. A bar at or above 0.1 sees exactly the instances the app sees at that bar, merging included, and today's rule reproduces the table above to the person and the hundredth. The chosen rule was then confirmed by a run of `npm run benchmark:people` on the app as shipped, the table above. The synthetic street of the e2e suite without a figure (`single/empty.png`) gives no instance at all, even at 0.1, at either detail.

The totals over the eleven photos: mid and far people found (of 114 and 364; all 20 near people are found by every rule but 0.5 with `fast`, 18), mask IoU, false positive share, must-not area marked, and how many photos end on nobody found. _Input px_ is the instance's area in the model's 384² input: the whole photo shrunk to it with `fast`, a tile 1:1 with `thorough` (and its whole-photo pass shrunk like `fast`). _Px_ alone is pixels at the 1600 px search size.

| `fast`                                          | Mid | Far | Mask IoU | False positive | Must-not marked | Nobody found |
| ----------------------------------------------- | --- | --- | -------- | -------------- | --------------- | ------------ |
| Above 0.3, union at least 0.2 % (before)        | 55  | 19  | 0.754    | 0.29 %         | 0.1 %           | 3            |
| Above 0.3, no floor                             | 55  | 23  | 0.754    | 0.30 %         | 0.1 %           | 1            |
| Above 0.3, instances under 64 px dropped        | 55  | 23  | 0.754    | 0.30 %         | 0.1 %           | 1            |
| Above 0.3, instances under 256 px dropped       | 55  | 22  | 0.754    | 0.30 %         | 0.1 %           | 1            |
| Above 0.2                                       | 69  | 24  | 0.775    | 0.40 %         | 7.0 %           | 1            |
| Above 0.25                                      | 66  | 24  | 0.780    | 0.32 %         | 0.1 %           | 1            |
| Above 0.35                                      | 49  | 18  | 0.739    | 0.29 %         | 0.1 %           | 1            |
| Above 0.4                                       | 44  | 17  | 0.730    | 0.27 %         | 0.1 %           | 1            |
| Above 0.5                                       | 37  | 12  | 0.705    | 0.24 %         | 0.1 %           | 1            |
| **Above 0.3, or 0.25 under 512 input px (now)** | 63  | 24  | 0.767    | 0.32 %         | 0.1 %           | 1            |
| Above 0.3, or 0.25 under 1024 input px          | 66  | 24  | 0.780    | 0.32 %         | 0.1 %           | 1            |
| Above 0.3, or 0.2 under 512 input px            | 68  | 24  | 0.776    | 0.33 %         | 0.1 %           | 1            |

| `thorough`                                      | Mid | Far | Mask IoU | False positive | Must-not marked | Nobody found |
| ----------------------------------------------- | --- | --- | -------- | -------------- | --------------- | ------------ |
| Above 0.3, union at least 0.2 % (before)        | 104 | 167 | 0.852    | 0.53 %         | 10.2 %          | 1            |
| Above 0.3, no floor                             | 104 | 175 | 0.852    | 0.54 %         | 10.2 %          | 0            |
| Above 0.3, instances under 64 px dropped        | 104 | 127 | 0.851    | 0.53 %         | 10.2 %          | 0            |
| Above 0.3, instances under 256 px dropped       | 104 | 83  | 0.848    | 0.52 %         | 10.1 %          | 1            |
| Above 0.2                                       | 111 | 232 | 0.827    | 0.84 %         | 28.3 %          | 0            |
| Above 0.25                                      | 107 | 209 | 0.833    | 0.73 %         | 23.7 %          | 0            |
| Above 0.35                                      | 100 | 155 | 0.848    | 0.50 %         | 9.8 %           | 0            |
| Above 0.4                                       | 93  | 125 | 0.856    | 0.37 %         | 2.0 %           | 0            |
| Above 0.5                                       | 84  | 87  | 0.848    | 0.31 %         | 0.1 %           | 0            |
| **Above 0.3, or 0.25 under 512 input px (now)** | 105 | 208 | 0.855    | 0.57 %         | 10.2 %          | 0            |
| Above 0.3, or 0.25 under 1024 input px          | 107 | 209 | 0.855    | 0.57 %         | 10.3 %          | 0            |
| Above 0.3, or 0.2 under 512 input px            | 106 | 230 | 0.857    | 0.59 %         | 10.4 %          | 0            |

What it says:

- **The floor cost people and saved nothing.** Without it every score is the same but on the photos it emptied: `thorough` finds 8 of the courtyard's 11 people (IoU 0.52), `fast` the villa's three people without a statue (IoU 0.49) and one person in the courtyard. Schönbrunn (08) with `fast` still ends on nobody, and the floor had nothing to do with it: that one pass keeps no instance there even at 0.1.
- **A minimum size is no use.** Dropping specks, which the floor stood for, loses far people (`thorough` 175 to 127 with 64 px) and hardly any false positive: what is marked outside the labels is not specks.
- **One bar for every size trades far people for statues.** 0.25 adds 34 far people with `thorough` but marks 34 % of the villa's statues (12.9 % at 0.3), 7.9 % of the stall's figurines (5.3 %) and 1.9 % of Schönbrunn's statues (0.0 %); 0.4 marks almost no statue, the villa's statue instances scoring 0.25 to 0.40, but loses 50 far and 11 mid people. No bar under 0.45 leaves out the person on the poster on the taxi (07), whose instance scores 0.44.
- **Small is where the unsure people are.** The model is less sure of what it sees small, and below 0.3 the small instances are nearly all people: of the merged `thorough` instances scoring 0.25 to 0.3, 34 of those under 1024 px lie mostly on a labelled person, none mostly on a must-not area and 10 elsewhere (some on unlabelled heads in the crowds), while the instance over the villa's statues has 67,000 px. With the bar following the size the model saw, `thorough` keeps 0.3's must-not marks (10.2 %) and gains 33 far people (175 to 208: 17 at Schönbrunn, 7 on the market square, 6 in the cathedral crowd at dusk, one each on the shopping street, the night street and the palace front) and 1 mid person, at an IoU of 0.855 instead of 0.852; `fast` gains 8 mid people (55 to 63: 3 on the market square, 3 on the night street, one each in Taipei and at the cathedral at dusk), as its one pass shrinks the photo four times to 384² and a mid-distance walker is small there. The price is 1.9 % of Schönbrunn's statues with `thorough`, where one small instance covers a person and the statue beside them, and a little more marked outside the labels (0.54 to 0.57 % with `thorough`).
- **Why 512 and 0.25.** 1024 input px adds 3 mid people with `fast` and 2 mid and 1 far with `thorough`, for 2.6 points more of the stall's figurines (03: 5.3 to 7.9 %); 0.2 under 512 adds 22 far people with `thorough` and marks 8.2 % of Schönbrunn's statues. At 0.25, everything from 64 to 1024 input px gains far people step by step while the must-not marks stay at 10.2 to 10.3 %, so the choice does not sit on an edge. Eleven photos are still eleven photos: this bar is the first thing to measure again when the set grows.

What is not measured: the set holds no real photo without people. On one, a stray instance that passes its bar now opens the result instead of ending on nobody found, where it can be left out like any other person ([above](#why-the-single-photo-keeps-a-mask-per-person-and-corrections-travel-with-the-render)). The movers of a burst keep their single bar of 0.1 at every size: the motion decides about them ([below](#which-detections-of-a-burst-move-and-why-their-edges-are-not-refined)).

## Why a tile's outline of a person replaces the whole photo's

`thorough` reads the whole photo shrunk about four times to the model's 384², then its tiles 1:1. The first pass draws a person several pixels too wide, and merging kept both outlines, so the sharp one from the tile got a halo and close neighbours grew together. Now an outline of the whole-photo pass goes when a tile shows one with an intersection over union of at least 0.5 with it (`preferCloseUps` in `vision/effects/instances.ts`), and the rest merge as before. IoU fits here because the two have to show the same person as a whole: a tile with less than half of someone leaves the whole-photo outline in place, and it joins the parts.

With it comes a third bar, for the tiles alone: an instance over 4096 or more of a tile's 384² pixels, 64 px square, counts from 0.4 instead of 0.3 (`InstanceChoice.large`).

Measured offline as above, on the model's stored passes over the eleven photos (all 20 near people are found by every rule):

| `thorough`                                           | Mid | Far | Mask IoU | False positive | Must-not marked |
| ---------------------------------------------------- | --- | --- | -------- | -------------- | --------------- |
| Above 0.3, or 0.25 under 512 input px (before)       | 105 | 208 | 0.855    | 0.57 %         | 10.2 %          |
| The same, 0.4 from 4096 input px in a tile           | 105 | 208 | 0.871    | 0.46 %         | 2.6 %           |
| The same as before, the tile's outline first         | 103 | 206 | 0.866    | 0.40 %         | 10.1 %          |
| **Both (now)**                                       | 103 | 206 | 0.882    | 0.30 %         | 2.5 %           |

- **The outlines get better on most photos.** With both, the IoU rises on nine of the eleven, among them the market square (01: 0.810 to 0.858) and the beach (09: 0.894 to 0.933); it stays at Schönbrunn (08) and falls from 0.885 to 0.883 on the night street (04). The false positive share falls or stays everywhere.
- **Two mid and two far people are no longer counted as found**, one each on 04 and 10 and on 01 and 07. The two mid people had no outline of their own before either: a neighbour's wide one happened to cover more than half of them. The far ones were not looked at one by one.
- **One case gets worse.** When one tile holds more than half of someone its edge cuts, the whole-photo outline goes and the two parts stay two entries in the list; four mid people are split this way, while fewer people are split in total than before.
- **The third bar helps one photo.** Its whole gain is one group of fountain statues, the villa's (11: 12.9 to 0.8 % marked, IoU 0.055 to 0.401); on the other ten it changes next to nothing, and with tiles read from a 2000 px copy it did not help there either. It also costs: of 58 near and mid people cut out so that they fill 80 % of the model's input, single passes found 53 with the 0.3 bar and 50 with 0.4. So it applies only where a second look exists, and never to `fast` or to the whole-photo pass.

`fast` has no tiles and gives the same result to the byte, and so do the movers of a burst at either detail, whose later steps were tuned on the plain merge.

## Why the alignment is refined by a mesh, and a frame that stays off is skipped

The burst benchmark showed the global homography leaving about a pixel at full size and up to 4 px in the lower right corner (above), which a single homography cannot follow: the lens bends the corners, the hand moves the camera as well as turning it, and the stalls in front of the cathedral shift against the building. Two refinements were measured on the cathedral burst at Original (2252 × 4000, 13 photos), with the same alignment residual (32 px squares, median per patch, all frames):

| Alignment                                                         | Centre | Upper left | Upper right | Lower left | Lower right |
| ----------------------------------------------------------------- | ------ | ---------- | ----------- | ---------- | ----------- |
| Homography from the 960 px features, scaled up (before)           | 0.91   | 1.18       | 0.65        | 0.88       | 1.87        |
| 1. Homography refitted at the working size to the squares' shifts | 0.83   | 1.11       | 0.72        | 0.72       | 1.79        |
| 2. Mesh of 16 × 12 tiles, a tile 1 px off its neighbours dropped  | 0.19   | 0.19       | 0.16        | 0.15       | 1.22        |
| 2. Mesh of 32 × 24 tiles, 2 px                                    | 0.12   | 0.11       | 0.11        | 0.10       | 0.26        |
| 2. Mesh of 48 × 36 tiles, 2 px (shipped)                          | 0.09   | 0.09       | 0.09        | 0.08       | 0.13        |

**Candidate 1, refining the homography at the working size, is declined:** fitted by least squares to the sub-pixel shifts of the same squares (the best any Gauss–Newton refinement of one homography can reach on them), it moves the residual by less than 0.2 px in any patch and makes the upper right worse. The error is not in the fit; it is that one homography cannot describe the frame.

**Candidate 2, the residual mesh, ships.** The reference's decode picks, in every tile, its most textured 48 px square (texture in two directions, a spread of 4 levels or more), and sends their pixels to every align worker with the features (`vision/warp/meshSquares.ts`). After the homography, the align worker finds each square in the frame at the working size, as the homography lays it over the reference: the best normalised cross-correlation within ±8 px (at least 0.9, else a mover or a frame that is lost), then Lucas–Kanade steps to a fraction of a pixel, the gain taken up so exposure does not count (`squareShift.ts`). A tile that strays more than 2 px from its neighbours' median is dropped, the tiles with no square (sky, haze, a crowd) take their neighbours' mean, and the warp reads every pixel through the mesh, bilinear between tile centres, before the homography (`residualMesh.ts`, `mesh.ts`, `warpPlaced`). Finer tiles kept winning, because the misfit changes within a 190 px tile where the stalls stand in front of the spire: at 16 × 12 tiles a 1 px outlier rule dropped exactly those tiles. The grid stops at 48 × 36 and tiles never get narrower than 64 px, so a small working size gets a coarser mesh. A frame that matches its reference exactly gets a flat mesh (shifts are kept to 1/256 px), and a flat mesh warps bit for bit as the homography alone, so the golden digests in `vision/golden.test.ts` hold unchanged: they pin the warp of a given homography, which this does not alter. The mesh travels with the homography in the frame's placement, so a strip warped again (`warp-rows`) and a later run that takes the alignment over (`KeptAlignment`) warp exactly as the first pass did. The movers' masks and the trail samples still follow the homography alone: they are blurred or grown by more than the mesh moves anything.

**A frame that stays off is skipped.** Frame 06 found 122 of the reference's 363 squares at 16 × 12 tiles and 250 of 803 at 48 × 36 (0.31), every other frame 0.52 to 0.58; even with the mesh it stays 5–6 px off in two patches, because its squares there match nowhere within the search. The share of squares a frame finds is its **agreement**; a frame below 0.7 of the burst's lower median (the rule the blur check uses) is dropped from the stack worker and reported as skipped, before the blur check judges the frames that are left. The reference is not counted: it would agree perfectly with itself.

Measured 2026-12-01 with the app's pipeline (`npm run benchmark:bursts`), Node 22 on the 4-core cloud machine while another job shared it, so the seconds are upper bounds:

| Size                | Stacked | Residual, median · 90th pct per patch | Sharpness kept (median) | Ground residue, median / trimmed / clipped | Aligning |
| ------------------- | ------- | ------------------------------------- | ----------------------- | ------------------------------------------ | -------- |
| Original, before    | 13      | 0.65–1.87 · 1.26–4.17 px              | 46–57 %                 | 25.9 / 17.5 / 16.7                         | 32.1 s   |
| Original, with mesh | 12      | 0.08–0.13 · 0.18–0.26 px              | 58–71 %                 | 24.1 / 18.0 / 15.3                         | 48.0 s   |
| Standard, before    | 13      | 0.51–0.61 · 0.69–1.14 px              | 37–49 %                 | within 0.7 of Original                     | 12.1 s   |
| Standard, with mesh | 12      | 0.10–0.22 · 0.21–0.45 px              | 48–57 %                 | 23.7 / 17.8 / 15.2                         | 15.3 s   |

The stack now keeps 58–71 % of the reference's detail at full size where it kept 46–57 %, the corners gaining as much as the centre (lower right 46 → 58 %, centre 57 → 71 %). The result also grew from 2127 × 3733 to 2146 × 3820, since frame 06 no longer narrows the crop. The cost, timed on one frame at 2252 × 4000 under the same load: measuring the mesh 1.2 s (879 squares), the meshed warp 1.7 s against 1.6 s for the homography alone; the reference's squares 0.1 s once. That is about 1.3 s more per frame at full size and 0.3 s at Standard, in a step that took 2.7 and 1.0 s a frame. Memory does not change: the align worker's grey copy at the working size was already counted in its 8 bytes per working pixel, and the squares are about 2 MB. On the synthetic stacking benchmark (320 × 240, 10 frames) the median gains 0.18 dB by day and 0.16 dB indoors and is unchanged at night, where the noise leaves few squares to match.

## Why the stack stays 8-bit and gamma-encoded

Every layer of the stack is 8-bit sRGB: the frames, the gain table, the backgrounds, the mean and the brightest value. Two changes were measured against that: keeping the mean (with the gain and the smoothing) in floating point until the composite rounds once, and averaging in linear light. Both were run on the cathedral burst at Standard (900 × 1600 working, a 858 × 1526 crop, 12 frames stacked) by capturing the frames the stack worker receives and rendering the opening look three ways; today's path, rebuilt the same way, matches the app's opening render in all but 64 of 3.9 million values, by 1 level. The sky patch is the 200 × 200 px top-left corner of the crop, a smooth blue gradient; the ground is the benchmark's ground region.

| Opening look, Standard             | Sky: levels per channel (R / G / B), largest step | Ground residue, luma / colour | Composite |
| ---------------------------------- | ------------------------------------------------- | ----------------------------- | --------- |
| Today: 8-bit, gamma                | 15 / 17 / 16, 1                                   | 17.6 / 2.78                   | 1.4 s     |
| 1. Float mean, one rounding        | 16 / 17 / 16, 1                                   | 17.6 / 2.76                   | 1.2 s     |
| 1. Float mean, dithered            | 16 / 19 / 17, 1                                   | 17.6 / 2.76                   | –         |
| 2. Linear light, float mean        | 15 / 17 / 16, 1                                   | 14.9 / 2.37                   | 2.2 s     |
| Reference frame, people included   | 18 / 19 / 17, 1                                   | –                             | –         |

On the synthetic burst (`vision/stackingQuality.test.ts`, 320 × 240, 10 frames), the mean against the noise-free scene, and over the path of the 250-level square that crosses it (each of its pixels covered in one frame of ten, over a scene that averages 127.7 there):

| Light    | Mean PSNR, today | Float mean | Linear light | Linear, off the mover's path | Path level, today | Linear |
| -------- | ---------------- | ---------- | ------------ | ---------------------------- | ----------------- | ------ |
| Daylight | 33.95 dB         | 33.95 dB   | 29.95 dB     | 41.0 → 39.6 dB               | 138.9             | 145.4  |
| Dim      | 32.76 dB         | 32.76 dB   | 29.51 dB     | 36.3 → 35.8 dB               | 138.7             | 145.2  |
| Dark     | 29.64 dB         | 29.64 dB   | 27.54 dB     | 30.8 → 30.1 dB               | 138.2             | 145.3  |

**Candidate 1, more than 8 bits, is declined: there is no banding to remove.** The mean is already one rounding of an integer sum, so it earns nothing from more bits until something is done to it; the synthetic PSNR is identical to the hundredth. In the real sky every level between the darkest and the brightest occurs (largest step 1) with or without the extra bits, because a phone's sensor noise and the 12 frames' small misalignments dither the gradient before anything rounds it; the guided filter smooths only as far as that noise. Dithering adds two levels of spread and nothing else. The cost would have been 3 bytes per working pixel for each 16-bit layer (6 for the mean and the brightest, rendering 37 → 43 bytes), which shrinks the working size of a burst whose render is the peak by up to 7 % of the long edge on a small device. The brightest value needs neither more bits nor linear light: a maximum does not depend on a monotonic encoding.

**Candidate 2, linear light, is declined as a quality change; it is a different look.** Averaging in linear light does what the physics says: the mover's path comes out 6.5 levels brighter (17.7 above the scene instead of 11.2), and dark passers-by over light paving fade more, so the ground residue falls from 17.6 to 14.9. The gain estimated in linear light is larger too (1.22 against 1.14 in red for the first frame), since a ratio of gamma means understates a ratio of light. But the synthetic burst scores it 2.1–4.0 dB lower, and 0.5–1.4 dB lower even off the mover's path, where the scene, its warp and its noise are defined in gamma values; the composite took 0.8 s more in a float implementation, and a linear mean needs 16 bits (8-bit linear light keeps three levels for the darkest tenth of the sRGB scale), so the budget would pay at least 3 bytes per pixel. Fainter ghosts are what the ghost slider already gives, and a brighter light trail is what the trails mode (the per-pixel maximum) is for. Which look is wanted is a question for the design, not one a benchmark answers in favour of linear light, so the stack stays gamma-encoded.

Measured 2026-12-01 with the app's pipeline in Node 22 on the 4-core cloud machine while another job shared it, so the seconds are upper bounds; the experiment captured the stack worker's input inside the burst benchmark and is not part of the repository.

## npm audit: what's overridden and what's accepted risk

`web/package.json`'s `overrides` pin transitive dependencies that `npm audit` flagged and that have a same-major patched version:

- `qs` → `6.16.3` and `body-parser` → `1.20.9`, via `@lhci/cli`'s `express`. CI-only.
- `get-uri` → `8.0.2`, so `@lhci/cli`'s proxy chain gets `basic-ftp` 6.2.4+; only an `ftp:` proxy URL reaches it. CI-only.
- `cross-spawn` → `7.1.2` (ESLint, Stryker's `execa`), `fast-uri` → `3.1.9` (Stryker's `ajv`), `zod` → `4.6.7` (Stryker, Knip, `eslint-plugin-react-hooks`, Lighthouse) and `minimatch@^11` → `11.0.13` (ESLint and its plugins). Dev tooling only.
- `tmp` → `0.2.7` and `uuid` → `^14.0.2`, from `@lhci/cli`. Both reached only by `lhci open`, which this project never runs; the calls each package makes stayed source-compatible.
- `eslint` → `$eslint` (the direct ESLint 10) under `eslint-plugin-import`, `eslint-plugin-react`, `eslint-plugin-react-hooks` and `eslint-plugin-jsx-a11y`, whose installed releases declare peer ranges that stop at ESLint 9 and which `eslint-config-next` pulls in. Without the override, every `npm ci` prints `ERESOLVE overriding peer dependency`. The accepted risk: a rule that silently stops reporting under ESLint 10 would look like a clean lint run. Revisit when a plugin widens its `eslint` peer range, and drop that entry.

Accepted risk: `minimatch` 10 under `@stryker-mutator/core`, which pins that major and has no patched release in it, and `glob` 7 under `@lhci/cli`'s `chrome-launcher` → `rimraf`, fixed only by a major `@lhci/cli` change. Both are dev tooling that `next build` never loads.

Accepted risk: `extract-zip`, unresolved upstream, four levels under `@lhci/cli` (`@lhci/cli` → `lighthouse` → `puppeteer-core` → `extract-zip`). Only the Chrome-download path calls it, and `scripts/lighthouse.mjs` points Lighthouse at Playwright's existing Chromium, so that path never executes. It is CI-only tooling in `devDependencies` that `next build` never loads, so it cannot reach the bundle. Revisit if `@lhci/cli` moves past that chain.

Everything `next build` loads (`tailwindcss`, `@tailwindcss/postcss`, `typescript`) is in `dependencies`, and `setup-web` installs with `--ignore-scripts`, so a package that only reaches the CI runner stays a smaller risk than one that reaches every visitor's browser.

**Do not run `npm audit fix` here**, not even without `--force`: it reshuffles unrelated transitive versions. A from-scratch `rm -rf node_modules package-lock.json && npm install` re-resolves the whole tree against current advisories and can produce a worse baseline than the committed lockfile. Add a targeted `overrides` entry and run `npm install`.

## Why the movers of a burst are masked small, applied large, and never promised away

A burst's median shows a person wherever one stands in most frames, which on a
crowded square is most of the foreground. The segmenter finds the movers in
every frame (people, vehicles and animals: the 14 movers of DeepLab's classes, by
their COCO ids, so a truck stays out as before; a parked car is in all frames, so it
stays), and the median is taken over the frames that do not show one. Masks are
computed at the alignment size (960 px long edge): the model sees 384 px
regions anyway, and the search is the expensive part. They are moved onto the
reference, grown by 1.2 % of the long edge (the model's outline stops short of
hair, shoes and soft edges, which showed as silhouettes without the margin), and
used at any size by stretching, because the blur that follows hides the coarse
edge. Measured on a 14-frame series of a crowded square (862 × 1511,
headless Chromium on a cloud machine, with DeepLab before #63): the empty foreground comes out clean in
about 100 s with `fast`; where somebody stands in all 14 frames nothing of the
ground behind them was ever seen, so those pixels are filled from their
surroundings, which leaves smooth patches. No setting makes a standing crowd
disappear, and the picker says so. That is why `Blur` exists beside `Remove`
([below](#why-remove-takes-one-frames-colour-per-pixel-and-the-shadows-with-the-movers)): a trail
needs no ground behind anyone, and faces are smeared before frames are
combined. It replaced an earlier blur, which gave each frame the single-photo
motion effect at a fixed strength and direction: it cost about 40 s per frame at
2252 × 4000 in Node and drew no direction from the movement. `Blur` follows
each mover from one sampled frame to the next, in the order the photos were
picked, and streaks it along that step, so
the direction and the length come from where the person went, and the smear costs
a stamp per pixel under the mask and per pixel of the step, not an effect pass.
Standing people have no step; the picker offers a sideways blur of 1.5 % or 4 %
of the long edge for them. A segmenter can take statues for people (DeepLab did), and on the
14-frame facade series a first version blurred them: the facade's statues showed
a deviation from the per-pixel median of 5.9 to 12.1 levels, walking people 33
and up. So a still area is blurred as a standing person only from 14 levels
(`STATUE_LEVEL`) up to the 18 that call it still; below that it is a statue and
stays sharp. Since #64 every detection is judged on its own, and one whose own
frame differs from the median by 18 levels or more moves whatever the burst's
average says ([below](#which-detections-of-a-burst-move-and-why-their-edges-are-not-refined)).
Someone who stands perfectly still is not told from a statue and is
left alone; people who shift a little show up as movers with a very small step,
and are blurred as standing people. The result is not a reconstruction of
the scene during the exposure: the matching goes by mask areas, so a crowd that
merges into one area moves as one blob, and a mover seen in one sample only
stays a single copy. Rejected: a model-free motion mask (a crowd
that stands in most frames _is_ the median, so it finds nothing there), and
filling holes with texture from other frames (those pixels show people).

## Why the movers of a burst are searched on two workers on Wasm, and in every frame

Blur was about thirty times slower than Classic (#79): 59.4 s from pick to result against 2.0 s, on the twelve-frame 640 × 480 street fixture in headless Chromium on four shared cores, with DeepLab before #63, nearly all of it the search for movers on one worker while the align pool idled. `npm run benchmark:movers` ([how to run it](../how-to/developer-guide.md#mover-search-timings)) measures the search per photo. Every number below is from it: the same fixture at the Low size (603 × 440 px after the crop, searched at 640 × 480), headless Chromium without WebGPU, so the model ran on one Wasm thread per worker, on four cores shared with other jobs (load average 3.8 to 5.9); before is RF-DETR-Seg on one worker, after is this change.

| Run | Pick to result, before | Pick to result, after | Seconds per photo searched, before → after |
| --- | --- | --- | --- |
| Classic | 2.3 to 2.9 s | 2.9 s | none |
| Blur, fast | 46.4 to 47.0 s | 28.1 to 34.7 s | 2.86 to 2.87 → 1.40 to 1.67 |
| Blur, thorough | 159.8 to 173.4 s | 103.3 s | 12.8 to 13.7 → 7.2 |
| Blur again, another standing blur (kept) | 3.7 to 3.8 s | 3.5 to 4.3 s | nothing searched |

The four ways out the issue named, each measured before it was kept or left:

- **The new segmenter (#63)**, already in: fast reads every photo in one 384² pass, which takes 2.6 to 3.2 s on one Wasm thread here, where DeepLab needed many 257 px tiles; thorough adds four tiles on this fixture and nine on a 4:3 photo at the 960 px alignment size. It took Blur fast from 59.4 s to 41 to 47 s; the model's load and the first photo are 6 to 7 s of the search. With WebGPU the passes should be much faster; there is no GPU here to measure it.
- **Searching only the frames Blur smears: left out.** Every stacked frame is searched, not only the eight the trails sample, because the masks also take the movers out of the background: the stack session uses them only once every frame has one (a frame without might show a mover where the others do not), and the median over the frames that show no mover is what clears a crowd. Searching only the samples would save 4 of 12 searches here, about 11 s, and 42 of 50 on a long burst, and would put every mover of the other frames back into the background. Fewer samples would not save time either: drawing the trails took 0.5 to 1.1 s of a run.
- **Spreading the search over workers: kept, two on Wasm.** Each worker loads its own model, so a prototype split the twelve photos over one, two and three workers and read the renderer's memory while they searched: one took 36.4 to 38.4 s, at about 820 MB steady and 1.1 GB at the peak (the page alone held 275 MB); two took 21.7 to 25.4 s for about 200 MB more steady and 230 MB more at the peak; three took 21.2 to 37.9 s for 1.4 to 2.2 GB more. Two is where four shared cores stop paying, and the third model's memory was out of proportion, so `moverFinders` allows at most two. A worker past the first is started only on Wasm, only when the pool has a second worker, and only while its model, counted at 256 MiB (`FINDER_BYTES`), takes at most a quarter of the memory budget, the share the align decodes and the kept masks are held to: a device that reports less than 4 GiB, or a phone that reports nothing (768 MiB), searches on one. On WebGPU it stays one: the GPU runs one pass at a time however many workers ask, and each worker would upload its own copy of the model. The search became its own request (`movers-search`: decode and model, on every worker); `movers-masks` (moving the masks onto the reference, the statue test, the trails) runs on the first alone, since it needs every photo. Phones are not measured.
- **Since the page is isolated** ([above](#why-the-service-worker-isolates-the-page-and-where-wasm-gets-threads)), one worker searches where the model gets several threads. The numbers here are for one thread per worker, as the first visit and WebKit still have it.
- **Keeping the masks across runs**: already there since the start-over change ([above](#why-a-second-run-of-the-same-photos-takes-the-alignment-and-the-masks-over)); a second run with another standing blur takes 3.5 to 4.3 s, nothing searched.

The picker says what the table says: about 1.5 to 3 s per photo with fast on a laptop, five times that or more with thorough, longer on a phone.

## Which detections of a burst move, and why their edges are not refined

Two candidates of #64, each to ship only on a measured gain.

**Motion-confirmed movers: kept.** Until #64 a frame's mask was the union of
everything the model was more than 30 % sure of, grown by 1.2 %, and every
connected area of it was dropped as still when its pixels changed by less than
18 levels on average over the burst (`temporalDeviation`). That average divides a
mover by the frame count: a walker who crosses a pixel in one frame of twelve
changes it by a twelfth of their contrast. Measured on a synthetic burst made for
it: a street of 12 frames at 960 × 640, already aligned, noise σ 2, with
silhouettes the model takes for people (a stone statue on a pedestal, two people
standing who sway by up to 2 px, a near walker who passes the statue and one of
them, a faint far walker on the pavement), searched by RF-DETR-Seg Small in Node on
ONNX Runtime Web's Wasm build. The model scored the walker 0.27 to 0.89, the people
standing 0.07 to 0.76, the faint walker 0.05 to 0.37 and the statue 0.07 to 0.17.
Over their pixels the burst's change was 6.3 to 7.9 levels for the walker, 4.4 to
7.2 for the people standing and 1.5 to 5.1 for the statue, so the old test called
all of them still and the walker was in no mask. How far a detection's own frame
lies from the per-pixel median over its pixels (`frameDeviation`) tells them
apart: 23.5 to 66.9 for the walker, 11.6 to 16.2 for the faint walker, 1.7 to 10.8
for the people standing, 1.5 to 2.2 for the statue.

So the search now keeps every detection above 10 % with its score, and each is
judged on its own, ungrown, once moved onto the reference
(`vision/pipeline/movingInstances.ts`): it moves when its own frame lies 18 levels
or more from the median (the level that calls an area moving over the burst, so
people who stand about, 14 to 18 on the facade series, are not turned into movers
on average), or when the model is more than 30 % sure of it and it is under 200 px
or its pixels change by 18 levels or more over the burst (the old test, now per
detection: a crowd still moves, and a statue no longer rides along with the
walker whose grown area touches it). An unsure detection that does not move is
dropped; a sure one is still, and blurred as someone standing between 14 and 18
levels, as before. Per figure, the share of its pixels in the movers' masks over
the 12 frames, and in brackets the frames that mask at least half of it:

| Detail | Rule | Statue | Standing, left | Standing, right | Walker | Faint walker | Background |
| --- | --- | --- | --- | --- | --- | --- | --- |
| fast | before | 0 % | 0 % | 0 % | 0 % (0 of 12) | 0 % (0 of 12) | 0.0 % |
| fast | per detection, above 30 % only | 3.9 % | 7.6 % | 2.7 % | 82.7 % (10 of 12) | 4.0 % (1 of 12) | 1.5 % |
| fast | per detection, motion-confirmed from 10 % | 3.9 % | 7.9 % | 6.4 % | 100 % (12 of 12) | 4.0 % (1 of 12) | 1.8 % |
| thorough | before | 0 % | 0 % | 0 % | 0 % (0 of 12) | 0 % (0 of 12) | 0.0 % |
| thorough | per detection, either | 4.0 % | 6.0 % | 11.1 % | 91.3 % (11 of 12) | 7.7 % (1 of 12) | 1.9 % |

The statue and the people standing are marked only under the walker's 1.2 %
margin where it passes them; the statue's own detections are all dropped. The
faint walker stays missed: 11.6 to 16.2 levels is as much as someone standing may
sway, and a lower level would turn them into movers. Neither person standing is
blurred as standing, before or after: their change, 4.4 to 7.2, is below the
statue level, and a painted sway is not a person.

On a real crowd, the cathedral burst (13 photos at 540 × 960, aligned in Node with
the app's alignment, fast): the old rule kept 173 detections; the new one keeps
the same 173 and 72 more, scored 0.10 to 0.30, whose frames lie 18 levels or more
from the median. In frames 01 and 07 (6 and 3 added) every added outline is a
person half hidden in the crowd, checked by eye. No detection the old rule kept is
dropped. This burst has no statue low in the frame, and no real burst with one is
in the set. Cost: judging per detection added 0.1 to 0.3 s to the 2.6 to 3.1 s of
`movers-masks` on the synthetic burst (12 frames, 48 detections, Node, four shared
cores, load 1.2 to 1.9; at a load of 6.7 to 8.1 the median went from 3.0 to
3.2 s); the model's passes are unchanged. A photo's detections
travel cut to their bounds instead of as a mask the photo's size.

**Judged at one exposure, against the scene behind the detections.** Two
mistakes of the rule showed later. First, the frames were compared as the camera
had metered them (or, in the trails, with a mean gain): a photo a sixth darker
than the others made a bright statue move, and turned lit ground beside a walker
into their shadow. The frames are now brought to the reference's exposure first,
by the same tone curve as in the stack
([above](#why-exposure-is-normalised-per-channel-with-a-tone-curve)), and so are
the photos the trails are drawn from. In synthetic bursts with a level 220 statue
and every other photo at 0.7 to 1 times the exposure, the statue was marked as
moving from 0.83 down and as somebody standing at 0.85; now it is marked at none
of them. A bus over 10 to 41 % of some frames, which would fool a mean, moves no
statue and grows no shadow.

Second, a detection was measured against the median of all frames, which it is
part of: with two photos the median lies halfway between the walker and the
ground, so a walker needed twice the contrast. The median is now taken over the
frames that reach the pixel and whose detections leave it free (`sceneMedian`),
where at least a quarter of the frames do; elsewhere the plain median stays, so one odd frame of
twelve does not make a statue move that was found in the other eleven. Of the
walkers of 20 to 35 levels of contrast in a synthetic pair, neither was found
before and both are now. A quarter is one photo of four, so in
a burst of three or four photos a statue that somebody hides in one of them, with
the model missing it there, is still taken for a mover in the others, as before;
where only a shade falls on it in one of four photos it is now taken for a mover
too, where it was taken for somebody standing.

Past its own edges an aligned photo used to be black, and black counted: a still
object at the picture's edge that a quarter of the photos did not reach seemed to
change, and Remove could take it out. Those pixels now show what the reference
shows (`completedFrom`) and never count as the scene behind a detection.

On the cathedral burst (540 × 960, the same detections, random subsets around
the reference), the background over the frames without a mover, against one put
together from all photos where at least four agree:

| Photos (subsets) | Mean error in levels, before → now | Ghost pixels, before → now | Shadow pixels per photo, before → now |
| ---------------- | ---------------------------------- | -------------------------- | ------------------------------------- |
| 2 (8)            | 11.3 → 10.3                        | 6.7 % → 5.8 %              | 2 861 → 761                           |
| 3 (6)            | 11.4 → 11.1                        | 8.3 % → 7.8 %              | 2 073 → 512                           |
| 6 (2)            | 6.6 → 6.5                          | 3.8 % → 3.7 %              | 1 449 → 387                           |
| 12 (1)           | 0.9 → 0.5                          | 0.2 % → 0.1 %              | 2 518 → 958                           |

The scene behind the detections matters for two photos only (11.4 levels without
it, 10.3 with it; from three on the difference is below 0.1), the rest comes from
the exposure. The background was composed from frames matched by a separate
script, the same for both columns, so the table shows the masks alone.

**Edge refinement: declined.** The candidate refined each mask against the photo
with the guided filter of the denoising (`stack/denoise.ts`, the mask as the
input, the photo's luma as the guide), to follow hair, bags and legs and to replace
or shrink the 1.2 % growth. Measured on the people benchmark: the masks the app
kept at 1600 px, stretched to the labels' 2000 px and refined there against the
photo at its own size, then cut at a half. Scored over the people the model found
(half of them covered or more), within 3 % of the long edge around them, so the
people nobody found do not count against the edges; the boundary score is the
boundary IoU within 5 px (0.25 % of the long edge) inside the outlines of the
people and of the marks. Radii of 0.4, 0.8 and 1.6 % of the long edge and ε of
0.001, 0.01 and 0.05 (luma 0–1) were tried; the best, 8 px and 0.01, is shown.
Seconds per 2000 px photo in Node, on four shared cores at a load of 2 to 6:

| Detail | Mask | IoU | Boundary IoU | Found people's pixels missed | Marked beside them, of their area | Seconds |
| --- | --- | --- | --- | --- | --- | --- |
| fast | as found | 0.849 | 0.303 | 6.5 % | 10.1 % | – |
| fast | refined | 0.855 | 0.317 | 6.3 % | 9.6 % | 0.57 |
| fast | grown 1.2 % | 0.512 | 0.000 | 0.0 % | 95.4 % | 0.42 |
| fast | grown 0.4 % | 0.723 | 0.036 | 0.3 % | 37.8 % | 0.24 |
| fast | grown 0.4 %, refined | 0.725 | 0.041 | 0.4 % | 37.5 % | 0.84 |
| thorough | as found | 0.875 | 0.415 | 3.5 % | 10.3 % | – |
| thorough | refined | 0.867 | 0.360 | 4.1 % | 10.5 % | 0.57 |
| thorough | grown 1.2 % | 0.526 | 0.001 | 0.0 % | 90.1 % | 0.51 |
| thorough | grown 0.4 % | 0.698 | 0.004 | 0.4 % | 42.8 % | 0.26 |
| thorough | grown 0.4 %, refined | 0.695 | 0.004 | 0.4 % | 43.4 % | 0.84 |

What decided it: refined, the IoU moves by +0.006 with fast and −0.008 with
thorough, the default, and the boundary score by +0.014 and −0.055; alone it
leaves 4 to 6 % of the found people's pixels out where a growth leaves none,
which on a burst is a silhouette in the background; after a growth it changes
nothing (0.723 → 0.725, 0.698 → 0.695); a radius of 1.6 % loses 0.08 to 0.11 of
IoU. The labels' outlines are Mask R-CNN's, a little loose on hair and bags, so
this benchmark cannot reward an outline finer than theirs; a guide in colour or a
matting model would need hand-traced edges to show a gain. The table also says
that a growth of 0.4 % misses 0.3 to 0.4 % of the found people's pixels for less
than half the extra area of 1.2 %; the 1.2 % was set on a burst against the
silhouettes the median shows, which this benchmark cannot see, so it stays until a
burst measures a smaller one.

## Why Remove takes one frame's colour per pixel, and the shadows with the movers

`Remove` was replaced by `Blur` in #45, when the movers' masks were a union of
everything the model was sure of and the background over the frames without a
mover left silhouettes. Since the masks are judged per detection (#64) and the
frames meet within a fifth of a pixel at Standard (#68), it is back (#70), with
three changes to what the stack does with the masks.

**One frame's colour per pixel.** The background over the frames that show no
mover was a median per channel, so where those frames disagreed (the edge of a
coat the mask missed, a reflection) red could come from one frame and green from
another: a colour no photo showed, which reads as mottling. `cleanPixel`
(`stack/cleanBackground.ts`) takes the visible frame whose colour lies nearest
the per-channel median of the visible ones, and averages it with every visible
frame within 30 levels of it over the three channels (L1). Taken alone, the
chosen frame would keep its noise; averaging only what agrees keeps the median's
noise reduction where the frames show the same surface, and never mixes two
surfaces. Of two frames equally near, the earlier photo wins, so the frames are
kept in the order of the burst and not in the order the align workers finished:
the same photos give the same picture on every run. The unit tests hold it to what the issue asked: every channel stays
within what the visible frames showed, a frame that agrees with no other comes
out exactly, and three frames that are each bright in one channel give the first
of them, where the per-channel median gave a grey none showed.

**The shadows go with their movers.** A walker's shadow moves with them, so a
background taken over the frames without the walker still averages the shadow
in. Each frame's mask is extended into the region next to its movers whose luma
lies at least 12 levels below the per-pixel median of the frames and at most
85 % of it, joined to a mover through such pixels and at most 6 % of the long
edge from it, counted in steps along the shadow (`pipeline/moverShadows.ts`), in
that frame only. The levels are set on synthetic frames: a cloud that dims a
wall keeps more than 85 %, and a dark coat beside the walker is part of the mask
already. Blur leaves the shadows in its masks: a trail covers the ground anyway.

**What no frame showed is counted and named.** Where every frame hides a pixel
it keeps the plain median and is filled from its surroundings at the first
render, as before; the stack worker now counts those pixels, and the result
screen says what share of the picture they are, as it says how many photos were
skipped.

Measured on the cathedral burst (13 photos of 2252 × 4000, reference frame-07,
12 stacked; frame 06 is skipped as misaligned) with `npm run benchmark:bursts`,
Node 22 on one thread of four shared cores, at a load of 0.1 to 1.0 for Original
and 0.5 to 2.9 for Standard. Remove searched with fast detail on one finder, the
model on ONNX Runtime Web's Wasm build in the same process. The ground residue
is that of the opening render (the median for both looks) and, below it, of the
median background alone:

| Size, look        | Ground residue, luma / colour | Median alone | No photo showed it: result · ground | Movers  | Stacking | Total    | Peak resident |
| ----------------- | ----------------------------- | ------------ | ----------------------------------- | ------- | -------- | -------- | ------------- |
| Original, Classic | 17.8 / 2.7                    | 24.1 / 3.4   | –                                   | –       | 17.1 s   | 89.5 s   | 0.85 GiB      |
| Original, Remove  | 11.6 / 1.2                    | 11.6 / 1.2   | 8.87 % · 0.9 %                      | 80.8 s  | 28.7 s   | 185.6 s  | 1.39 GiB      |
| Standard, Classic | 17.6 / 2.8                    | 23.7 / 3.5   | –                                   | –       | 2.5 s    | 22.6 s   | 0.30 GiB      |
| Standard, Remove  | 11.2 / 1.2                    | 11.2 / 1.2   | 8.72 % · 1.3 %                      | 75–81 s | 4.3 s    | 99–106 s | 1.01–1.07 GiB |

The candidates for the background over the visible frames, Remove at Standard,
the rest unchanged (variants swapped in locally for the run, not shipped):

| Background over the visible frames                   | Ground residue, luma / colour | No photo showed it: result |
| ---------------------------------------------------- | ----------------------------- | -------------------------- |
| Median per channel (before)                          | 10.8 / 1.1                    | 8.72 %                     |
| Nearest frame alone                                  | 11.2 / 1.3                    | 8.72 %                     |
| Nearest frame, averaged with those that agree (kept) | 11.2 / 1.2                    | 8.72 %                     |
| Kept, without the shadows                            | 11.2 / 1.2                    | 8.59 %                     |

With the frames matched by a tone curve and the movers judged at one exposure
(2026-12, same burst, the tables above not rerun), Remove leaves 9.7 levels in
luma and 1.5 in colour on the ground at Original and 9.2 / 1.3 at Standard,
against 11.6 / 1.2 and 11.2 / 1.2 just before the change: less in luma, a little
more in colour. No photo showed 8.74 % and 8.65 % of the result.

What the numbers say:

- **Remove clears the ground** of a third of Classic's luma deviation and more
  than half of its colour error: 11.6 against 17.8 levels at full size, 1.2
  against 2.7. The building keeps as much of its detail as with Classic or more
  (61–73 % of the reference's Laplacian variance against 58–71 %), since the
  people passing in front of the lower patches no longer enter the median.
- **The per-channel median scores 0.4 levels better here** in luma and 0.1 in
  colour. The measure is a mean distance from the region's median, which a
  smoother estimate lowers, and it cannot see a single pixel whose colour no
  frame showed; the choice was kept for that, as the issue asked, at that price.
  The average over agreeing frames wins back 0.1 of colour error over the
  nearest frame alone.
- **No photo showed 8.9 % of the picture** at full size behind the movers, and
  0.9 % of the ground region. The
  fill there is smooth, so it can lower the ground residue a little; at 0.9 % of
  the region that is small.
- **The shadows change little on this burst**: it is dusk, with no hard
  shadows, so the extension adds 0.13 % of the picture and leaves the ground as
  it was. No real burst in the set has sun shadows; the levels are held by the
  synthetic tests only.
- **The cost** is the search, as for Blur (here one finder in one thread; the
  app runs two on a desktop), and the stack: 11.6 s more at full size and 1.8 s
  at Standard, since every masked pixel reads every frame's colour and takes three
  medians over the visible ones. Finding the shadows took 6.6 ms per 540 × 960
  frame of a synthetic crowd. The peak resident includes the model and the
  single-photo service, which in the app live in their own worker (counted at
  256 MiB, `FINDER_BYTES`); the stack worker's arithmetic is unchanged.

## Why what no photo showed can be invented by a learned model, as an opt-in

Where somebody stands in every frame, `Remove` fills the ground behind them from
the colours around it (`effects/inpaint.ts`), which leaves a smooth patch on
paving and facades. #71 asked whether a learned inpainting model, run on ONNX
Runtime Web like the people model, fills those areas measurably better, as an
opt-in whose invented areas the result names. Measured first (below), it did not
clear the bar on its own: on the crowd-sized holes that make up the unseen area
of a real burst its pixel error is the surround fill's, its weights have no
licence statement of their own, and it takes about 20 s per pass on Wasm. The
owner then decided the three open questions, and the app ships it as a switch:

- **The licence:** big-lama's weights are accepted as Apache-2.0 on the strength
  of the repository that publishes them. They were trained on Places, whose
  terms allow its images only for non-commercial research and education; the
  app is free and open source.
- **The gain:** a quarter less error and real texture on single people, at a tie
  on crowds, justifies the model as an opt-in the user chooses, because it
  invents content. The surround fill stays the default.
- **The cost:** 52.8 MB more, downloaded only when the user first opts in, and
  one to two and a half minutes per result on a desktop on Wasm, with WebGPU
  used where the device has it.

### The inpainting model: big-lama, 8-bit, and where it comes from

- **What it is:** big-lama (Samsung AI, WACV 2022) as Carve's ONNX port
  (`Carve/LaMa-ONNX`, `lama_fp32.onnx`), trained on Places. Inputs `image`
  [1, 3, 512, 512], RGB from 0 to 1, and `mask` [1, 1, 512, 512], 1 on the hole;
  output `output` [1, 3, 512, 512], RGB from 0 to 255, already the input outside
  the hole. What lies under the mask is not read.
- **Licences:** the code is Apache-2.0 (`advimman/lama`); the weights are
  Apache-2.0 by the repository that publishes them (the owner's decision above);
  Carve's port is Apache-2.0; `onnxruntime-web` is MIT.
- **The file:** `web/public/ml/lama-inpaint.q8.onnx`, 52,822,233 bytes, SHA-256
  `f5e5627346a1d800ef93700092d3c92b7d1b15ae2dba1cf84222b827f757a399`, committed
  whole under the same `check-added-large-files` exclude as the people model.
- **The runtime:** the same `onnxruntime-web` 1.31.1 build and binary as the
  people model, in a worker of its own (`fill.worker.ts`), so the binary
  is fetched once for both and the burst workers carry neither.
- **How it was made:** `python -I scripts/quantize-lama-inpaint.py
  lama_fp32.onnx public/ml`, which checks the port's SHA-256, quantizes it
  ([below](#the-candidates-and-their-licences) for what and why), fixes the batch
  size to 1 and folds the shape arithmetic with `onnxsim`. The folded sine tables
  depend on the machine: a run with the pinned versions wrote a file of the same
  size with SHA-256
  `d9b0469fea863a9067076766b0432fa69fb57981756ab7b3af80b2d9669abef1`, different
  from the committed one in five constant tables by at most 1.2 × 10⁻⁷.
- **Why the batch size is fixed:** the port leaves it open, so 17,703 nodes, 7,054
  constants and 1,188 `Shape` nodes among them, stay in the graph and ONNX Runtime
  works through them at every opening. Folded, 3,254 nodes are left. In Node, on
  ONNX Runtime Web's WebGPU build and one Wasm thread, on four shared cores under
  heavy load, the old file opened in 38.0 s and the new one in 1.5 s; the passes
  took 58.8 and 64.6 s, which is the load, not the model (an earlier, quieter run of
  a rebuilt file: 15.4 and 0.6 s to open). On a 512² crop of a real photo with an
  elliptical hole the two outputs differ by at most 0.0026 of 255 levels, and 5 of
  786,432 values differ once rounded. It has not been run on WebGPU.

### How the app runs it, and why a switch before combining

**Where it is offered.** The picker shows a switch, _Invent what no photo
showed_, under the movers choice only while it is `Remove`; it is off by
default and its help line names the download and the time. It is a setting of
the run rather than a button on the result, because the fill then belongs to
the run that needs it: the progress screen, its time left, Cancel, the wake
lock and the warning before leaving cover it without a second long job on the
result screen; the model is fetched only when the user opted in and the stack
found an area no photo showed (a burst without one never downloads it); and
_Change settings_ keeps the alignment and the movers, so turning the fill on or
off afterwards costs a stack and the fill, not a new search.

**What the run does.** After the stack, the stack worker fills the unseen area
from its surroundings as before and, when the learned fill was asked for, hands
that background and the hole mask over (`take-unseen`). A fill worker opens the
model, the progress screen showing the bytes, then works through 512² crops of
the area one after another, at about the Standard scale (a crop covers 512 px
of a picture up to 1600 px on its long edge and proportionally more above), so
each crop sees what the one before invented (`vision/effects/fillTiles.ts`,
cells three quarters of a crop wide, crops without a hole skipped). Each crop's
input is the background averaged onto the model's grid, with a sample masked
where any pixel under it is still unfilled (`fillInput.ts`); the output is
stretched back and blended only into the hole, feathered over three pixels from
its edge so the seam does not show (`fillBlend.ts`, orchestrated by
`pipeline/fillService.ts`). The stack worker takes the result as its background
(`adopt-fill`), and every later render, slider and effect uses it.

**What the result says.** The result names the invented share (_a learned model
invented that part_) and offers a switch, _Show what was invented_, that tints
the area in the accent colour with an outline over the picture. If the model
cannot be fetched or run, the surround fill stays, the run still ends in a
picture, and the result says why in an alert; only Cancel ends the run.

**Measured in the app.** The e2e fixture (`burst-crowd`, four 480 × 360 frames
at Low, 471 × 344 after the crop, 2.9 % unseen, one pass), headless Chromium
without WebGPU on four shared cores, before the batch size was fixed: 15.5 s to fetch the model from the local
server and open it, then 21.0 s for the pass and the render, about 50 s from
_Combine_ to the result. The cathedral at Standard (858 × 1526, 8.7 % unseen)
through `createFillService` in Node, on the same Wasm build and one thread:
six passes, 147 s with the 14.7 s the session took to open. WebGPU and a phone
are still unmeasured.

### What was measured before the decision

#### The candidates and their licences

From the primary sources:

- **MI-GAN** (Picsart AI Research, ICCV 2023), the 512 Places2 model: code MIT
  (the repository's `LICENSE`) and weights MIT (its `LICENSE-WEIGHTS`). The ONNX
  file is the first author's own export, `andraniksargsyan/migan` on Hugging Face
  (model card MIT), `migan.onnx`, 29,546,882 bytes, SHA-256
  `593eba0b7e04730f1b61c0a3cbca68d97d8d6a7ff5c6a44a7b9d7fcd880fc5ae`, uint8 in
  and out, any size. The repository also carries NVIDIA's StyleGAN2-ADA training
  utilities (`dnnlib/`, `torch_utils/`) under NVIDIA's own all-rights-reserved
  notice; the inference generator (`lib/model_zoo/migan_inference.py`) imports
  none of them and nothing of them is in the ONNX file.
- **LaMa**, big-lama (Samsung AI, WACV 2022): code Apache-2.0 (`advimman/lama`,
  `LICENSE`). The weights have no licence file or statement: the repository's
  README links them (Google Drive, and the Hugging Face mirror
  `smartywu/big-lama`, tagged Apache-2.0), so they are Apache-2.0 only by the
  repository that publishes them. The ONNX port is Carve's `Carve/LaMa-ONNX`
  (Apache-2.0), `lama_fp32.onnx`, 208,044,816 bytes, SHA-256
  `1faef5301d78db7dda502fe59966957ec4b79dd64e16f03ed96913c7a4eb68d6`, fixed
  512² input, opset 17, its Fourier units written as matrix products.
  OpenCV's zoo ships an 8-bit copy of the same port (Apache-2.0, 92.6 MB: a third of
  it is still float, block scales and weights left as they were).
- **LaMa, 8-bit**, made for this check: `scripts/quantize-lama-inpaint.py`
  stores every Conv and ConvTranspose weight of the port as int8 with one scale
  per output channel, dequantized in the graph, and leaves the first and last
  convolutions in float (quantized, they tinted the large holes: colour error
  9.0 instead of 3.8). 55,806,662 bytes, SHA-256
  `f729ac0d7f91ce04f05efc36f687966bb12c68469cb3ba37191edf66433228ce`, byte for
  byte on a second run; its errors below are the float model's within 0.1 level.
- **AOT-GAN** (`researchmm/AOT-GAN-for-Inpainting`), code Apache-2.0; its
  Places2 weights are on the authors' Google Drive, and the copy measured here
  is a third-party Hugging Face mirror without a licence (its `config.json`
  even names the CelebA-HQ model). Exported to ONNX at 512² for the
  measurement only: 61.0 MB in float.
- Rejected unmeasured: DeepFill v2 (`JiahuiYu/generative_inpainting`) and MAT
  (`fenglinglwb/MAT`) are CC BY-NC 4.0; FcF-Inpainting is Apache-2.0 except its
  StyleGAN2-ADA parts, which keep NVIDIA's non-commercial licence.

All four measured models were trained on Places, whose download terms allow its
images "only for non-commercial research and educational purposes"; the
licences above are what the weights are offered under, and they say nothing
about that.

**How it was measured.** The cathedral burst through the app's own pipeline in
Node (`runBurst` of the burst benchmark, Remove, fast detail) at Standard
(858 × 1526) and Original (2146 × 3820); the truth is the median background it
renders. Holes were hidden where the stack saw the scene, so the truth under
them is known (the same as hiding them in every frame: a fill sees only the
stacked result): the burst's three unseen areas larger than 400 px (crowds of
24,000 to 51,000 px at Standard), moved onto the facade and the paving, and 14
silhouettes of one standing person (18 to 30 px wide, about three times as
tall), 131,574 px in all, 10 % of the picture; at Original the same holes,
stretched. Every fill sees the real unseen areas as holes too. The surround fill
is the app's `fillHole`; each model gets one crop per hole, as MI-GAN's own
pipeline cuts it: the hole's bounds plus 128 px on every side, at least
512 px square, resized to the model's 512² (bilinear), its output stretched back
and written into the hole's pixels at full resolution. The quality runs used
Python's ONNX Runtime on the CPU; the same crop through ONNX Runtime Web 1.31.1
in headless Chromium gives the same fill within one level for every model, so
every operator runs on Wasm. WebGPU is untested: this machine has no adapter.
The error is measured inside the holes against the truth: luma (BT.601) and
colour (CbCr distance) as mean absolute errors in 8-bit levels, the gradient
error (the mean difference of the gradient magnitudes) and the texture kept (the
fill's mean gradient over the truth's).

Per cell: luma / colour / gradient error, and the texture kept.

| Size, holes         | Surround fill          | MI-GAN                  | AOT-GAN                 | LaMa                    | LaMa, 8-bit             |
| ------------------- | ---------------------- | ----------------------- | ----------------------- | ----------------------- | ----------------------- |
| Standard, 14 people | 12.9 / 4.7 / 6.0, 27 % | 11.7 / 4.6 / 5.6, 112 % | 9.8 / 3.8 / 4.7, 93 %   | 9.8 / 3.8 / 4.9, 102 %  | 9.8 / 3.9 / 4.8, 101 %  |
| Standard, 3 crowds  | 22.4 / 3.9 / 14.0, 8 % | 27.0 / 5.4 / 10.7, 76 % | 21.8 / 4.2 / 10.2, 51 % | 22.2 / 3.8 / 9.9, 60 %  | 22.2 / 3.8 / 10.0, 60 % |
| Standard, all       | 21.1 / 4.0 / 12.9, 9 % | 24.9 / 5.3 / 10.0, 79 % | 20.2 / 4.2 / 9.4, 54 %  | 20.5 / 3.8 / 9.2, 63 %  | 20.5 / 3.8 / 9.3, 63 %  |
| Original, 14 people | 13.4 / 4.2 / 5.3, 15 % | 12.8 / 4.3 / 5.1, 105 % | 10.2 / 3.6 / 4.1, 74 %  | 9.8 / 3.2 / 4.1, 91 %   | 9.8 / 3.3 / 4.1, 91 %   |
| Original, 3 crowds  | 27.7 / 3.8 / 13.7, 4 % | 32.9 / 5.4 / 10.5, 57 % | 27.2 / 4.5 / 10.6, 40 % | 26.9 / 3.7 / 10.3, 46 % | 26.8 / 3.7 / 10.3, 45 % |
| Original, all       | 25.7 / 3.8 / 12.5, 5 % | 30.1 / 5.2 / 9.7, 60 %  | 24.8 / 4.4 / 9.7, 42 %  | 24.5 / 3.7 / 9.4, 49 %  | 24.5 / 3.7 / 9.4, 48 %  |

The cost on ONNX Runtime Web's Wasm build, one thread, in a worker in headless
Chromium, on four shared cores at a load of 1.1 to 1.4, the 512² crop above
three or four times. The seconds per megapixel of hole are those of the 17
passes over the synthetic holes; the burst's own unseen area (0.114 MP at
Standard, 0.727 MP at Original, one band across the crowd) would take the
passes given, tiled at 512² at Standard and at 1024² shrunk to 512² at
Original. The surround fill took 0.25 s and 0.86 s for every hole at once, in
Node.

| Model       | File     | Session opens | One 512² pass | Synthetic holes, s per MP: Standard · Original | The burst's unseen area: Standard (4 passes) · Original (6) |
| ----------- | -------- | ------------- | ------------- | ---------------------------------------------- | ----------------------------------------------------------- |
| MI-GAN      | 29.5 MB  | 1.3 s         | 2.1–3.2 s     | 323 · 52                                       | 10 s · 15 s                                                 |
| AOT-GAN     | 61.0 MB  | 1.2 s         | 20.7–22.4 s   | 2,690 · 430                                    | 83 s · 125 s                                                |
| LaMa        | 208.0 MB | 17.5 s        | 21.6–23.5 s   | 2,800 · 448                                    | 87 s · 130 s                                                |
| LaMa, 8-bit | 55.8 MB  | 16.1 s        | 21.0–21.8 s   | 2,790 · 446                                    | 86 s · 130 s                                                |

What the numbers say:

- **On one standing person LaMa is clearly better**: a quarter less luma error
  (9.8 against 12.9 and 13.4), less colour error, a structural similarity of
  0.70 against 0.62 to 0.66, and the texture of the paving instead of a smooth
  patch. By eye it continues the paving joints, the windows and the tracery
  across the hole.
- **On a crowd-sized hole it ties**: 22.2 against 22.4 and 26.8 against 27.7 in
  luma, the same colour error, a structural similarity of 0.33 against 0.32 to
  0.34. Only the texture measures prefer it. A pixel error cannot reward a
  plausible window in the wrong place, and it rewards a smooth guess, so the tie
  is no verdict against the model; but it is no measured gain either, and these
  holes are what a crowd leaves: on this burst the whole unseen area is one band.
- **MI-GAN is small and fast and not better**: on the crowds its luma error is a
  fifth higher than the surround fill's and its colour error two fifths, with dark
  streaks by eye. **AOT-GAN** is LaMa's equal in luma and worse in colour than
  the surround fill on the crowds, as slow as LaMa, with weights of unclear
  provenance.
- **8 bits keep LaMa's quality** and bring it from 208 MB to 55.8 MB (52.8 MB
  since its shape arithmetic was folded), within
  the size the people model set; on top of the 83 MB the movers search already
  fetches.
- **It is slow on Wasm**: 16 s to open the session (since cut, see
  [above](#the-inpainting-model-big-lama-8-bit-and-where-it-comes-from)) and about 21.5 s per 512²
  pass on a desktop's core, so one to two and a half minutes for this burst, at
  either size. A phone was not measured, and neither was WebGPU, which would
  change this most.

## Why frames are resampled bicubically, sharp or soft by their noise

Bilinear resampling blurs every frame it moves by a fraction of a pixel, and
all frames but the reference are moved. Measured on a 14-photo series of a
Gothic facade (alignment size 540 × 960; sharpness as the variance of the
Laplacian over a facade patch): a frame warped bilinearly keeps 41 % of the
detail of its own original (3 317 of 8 127), the stack of six keeps 42 % of the
reference (3 948 of 9 302), which is why a combined burst looked softer than a
single photo. With Catmull-Rom the warped frame keeps 71 % and the stack 66 %
(6 115). Catmull-Rom also keeps the noise, and the stacking-quality benchmark
(synthetic texture with noise at three light levels) scores it 0.2 to 0.5 dB
lower than bilinear where the noise is high, since there blur is a denoiser. So
the kernel follows the frame's own noise estimate (`image/noiseLevel.ts`): up to
3 levels the sharp kernel (Catmull-Rom), above it Mitchell–Netravali (B = C = ⅓,
about as soft as bilinear without its steps).

The estimate is the median response of Immerkær's mask, not the mean he uses.
The mean takes texture for noise: on 13 photos of the facade (540 × 960) it read
2.8 to 3.4 levels, on both sides of the threshold, and 8 of the 12 frames got
the soft kernel; the median reads 1.0 on all of them. With every frame sampled
sharp, and before the tone curve joined it, the median stack of 12 photos at
900 × 1600 kept 69 to 82 % of the reference's Laplacian variance in five patches
instead of 53 to 65 % (a stack of its own, not the burst benchmark; what the app
keeps with both changes is [above](#the-cathedral-burst-after-the-december-2026-review)). The
synthetic benchmark does not change. Pixels clipped to 0 or 255 are left out,
because they have lost their noise: with 80 % of a photo crushed to black and
noise of 12 levels added, a plain median reads 0, and this one 8.4. Texture that
fills more than half of a picture still counts as noise.

The choice is made once per frame
when it is aligned and travels with the transform, so a strip warped again later
is sampled the same way. Cost, 3 MP in Node: about 0.7 s for either kernel. The
golden digests of the stack, gain and composite stages keep their recorded
inputs through a bilinear reference warp and recorded gains that live in the test
support; the production warp and the tone curve have a pin of their own. The residual the homography leaves is
warped away by a mesh since #68
([above](#why-the-alignment-is-refined-by-a-mesh-and-a-frame-that-stays-off-is-skipped)).

## Why the long exposure is smoothed only as far as the burst's own noise says

A burst averages noise down by the square root of its frame count, so a night
burst of nine frames still carries about a third of one frame's grain, and a
daylight burst carries almost none. While the frames are stacked, `stackRows`
samples the median absolute deviation across the frames at one pixel in 32
(green channel only); the typical value is the noise of one frame, and
`stackedNoise` turns it into the noise the stacked result keeps (divided by the
root of the frame count, times 1.25 for the median). It does not come from the
picture itself, because a Laplacian estimate can take texture for noise:
averaged over a textured facade it reported more noise than a night burst has. From 1.5 levels on,
the first render smooths the median background and the mean once with a guided
filter (flat areas become their local mean, edges and texture above
1.5 × the noise stay); below that the picture is left exactly as stacked, so a
clean burst loses nothing. The other three background modes are not smoothed:
each extra layer costs seconds at full size. On the synthetic burst (noise sigma
2, 12 and 28 per frame, ten frames): residual noise 0.6, 2.9 and 7.0 levels, and
the median against the truth goes from 43.1 dB (unchanged, skipped), 36.4 to
37.8 dB and 30.0 to 33.2 dB. Not measured on a real night burst yet.

## Why a learned alignment is the second try, and why it is XFeat in plain TypeScript

Corner features (ORB) line up the burst of a facade with 90 % inliers, so a
learned matcher gains nothing where they work, and it must not risk what works.
It therefore runs only for frames ORB skipped: after the alignment pass the
coordinator asks one align worker to find XFeat keypoints in the reference
(once) and in each skipped frame, matches them both ways, and fits the same
homography with the same checks. A frame that aligns this way is stacked like
any other; one that does not stays skipped, and a failure to load or run the
network leaves the frames skipped as they were. XFeat (CVPR 2024, Apache-2.0)
because it is small (about 650 000 weights, a 2.6 MB file with batch norm
folded in) and has no custom operators, so the forward pass is a few hundred
lines of typed-array code in `vision/features/xfeat/` with no runtime beyond what
the app had then (ONNX Runtime Web came later, for people detection in #63).
The weights are the published `xfeat.pt` (SHA-256
`0f5187fd7bedd26c7fe6acc9685444493a165a35ecc087b33c2db3627f3ea10b`), read as
plain tensors with `weights_only=True` into a network written from its
description, then folded (batch norm into the convolutions, in a one-off conversion whose
script is not kept; the file's layout is what `parseXFeatWeights` reads, and the
served file's SHA-256 is `1f724bd66b9881e7f6f519bbeb1cb53154c5cb1fe45aca4c6393fcf2daa9b636`). Checked
against PyTorch on a 64 × 64 crop of a real frame: descriptors, keypoint logits
and heatmap within 1e-3; on a 128 × 96 crop the same 40 keypoints in the same
order, descriptors within 5e-3. At a long edge of 640 px and 1 500 keypoints, in
Node on a shared cloud machine: about 1 to 1.5 s for the network and 0.1 s for
the keypoints, which the reference costs once and each skipped frame again, and
0.3 to 0.5 s to match a skipped frame with the reference; the phone is not
measured. The network sums the taps of a convolution pixel by pixel, which is why
it only accepts the two kinds its weights use, 3 × 3 and 1 × 1. On a synthetic textured scene shifted by (6.5, −4.25) px it recovers
the shift to under a pixel and skips an unrelated or a flat frame. Not measured
on a real burst ORB gave up on, because the owner's series never needed it.
