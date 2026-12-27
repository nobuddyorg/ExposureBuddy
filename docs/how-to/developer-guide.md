# Developer guide

Recipes for developing and operating ExposureBuddy. Local setup and the
pre-PR checklist are in [CONTRIBUTING.md](../../CONTRIBUTING.md); this guide
covers each check in depth, and everything past the checklist.

## Run the checks CI runs, locally

The checklist in [CONTRIBUTING.md](../../CONTRIBUTING.md#before-opening-a-pull-request)
is CI's `build_and_test` job step for step. `mutation.yml` runs
`mutation_test` on its own, so a slow run never holds up Deploy Pages. The
tool-dependent jobs — `opengrep`, `lighthouse`, `zap_baseline` — each have a
section below.

On a pull request, CI's `changes` job skips `build_and_test`, `opengrep`,
`lighthouse` and `zap_baseline` unless `web/**`, `.zap/rules.tsv`,
`.semgrepignore`, `ci.yml` or a composite action in `.github/actions/`
changed. Any other path — a workflow, the docs — runs only `prek` on a PR, so
run the matching checks locally for it. A push to `main` or a dispatch runs
everything, and the deploy waits for that run. A skipped job reports as
passed. Every job writes its report to its own Actions summary rather than a
PR comment ([Configuration](../reference/configuration.md#ci-job-summaries)).

## Run the end-to-end suite

```bash
cd web
npm run fixtures   # once: the synthetic bursts, into e2e/fixtures/generated
npm run build      # the suite drives the built export, not the dev server
npm run e2e
```

Playwright starts and stops the server itself, serving `out/` **under the base
path** (`/ExposureBuddy`) the way GitHub Pages does — `next build` bakes that
path into every asset URL, so an export served at `/` 404s on nearly
everything. `scripts/serve-export.mjs` builds the directory for that, reading
the path from `next.config.ts`. With `PAGES_BASE_URL` set to a URL without a
path, for both the build and the suite, the export is built for and served at
`/`, as on a [custom domain](#move-to-a-custom-domain).

```bash
npx playwright test --ui                        # pick tests, watch, step through
npx playwright test e2e/public/theme.spec.ts
npx playwright test --project=mobile            # the Pixel 7 viewport only
npx playwright install firefox webkit           # once, for the other engines
E2E_ALL_ENGINES=true npx playwright test --project=webkit-mobile
npx playwright show-report                      # after a failed run
```

Four engines, because the pipeline lives on browser APIs that differ between
them: `chromium`, `mobile` (Pixel 7), `firefox` and `webkit-mobile` (iPhone
14). CI runs all four. Locally, a plain run is the Chromium projects: the
other two exist only when `E2E_ALL_ENGINES` (or `CI`) is set, and need a
one-time `npx playwright install firefox webkit`, a download some networks
block. Without them, keep to the Chromium projects and let CI run the other two
([why](../explanation/design-decisions.md#why-firefox-and-webkit-run-in-ci-only)).

The same suite runs against the deployed site after every release, on
Chromium only:

```bash
E2E_BASE_URL="https://exposure.nobuddy.org/" npm run e2e -- --project=chromium
```

With `E2E_BASE_URL` set it starts no server. That run catches what only
production has: a wrong base path, an icon that 404s, a stale asset. Every
spec is read-only against any origin — nothing leaves the browser — so the
whole suite, the burst journey included, is safe against the live site.

### How a spec addresses the app

Every element a spec touches carries a `data-testid`
([Architecture](../reference/architecture.md#the-screen) lists them), and no
spec names a selector of its own. `e2e/pages/` holds one page object per
screen, `createPageTree(page)` collects them, and `e2e/fixture.ts` hands that
tree to every test as the `on` fixture, so a test starts `async ({ on, page })`
and reads as the journey it is. [TEST_STRATEGY.md](../../TEST_STRATEGY.md) §9
has the shape and the rules; `e2e/pages/index.ts` names the screens. A new
case that needs an element with no id adds the id to the component and a
locator to the page object. The grep that keeps this honest should return only `html`, `body`,
`meta` and `link` assertions:

```bash
grep -rn 'getByTestId\|getByRole\|locator(' web/e2e --include=*.spec.ts
```

The journey spec checks correctness, not only that a result appeared: it
renders the fixture's known background through the reference frame's transform
(`e2e/burst.ts`), finds that crop in the result canvas, and asserts the road
band with ghosts off is within a tolerance of the person-free scene, and
further from it with ghosts on. `e2e/fixture.ts` fails every test on an
uncaught error or a console error in its page; a test that provokes a console
error names it in `expectedConsoleErrors`. `e2e/helpers.ts` stands in for the
two device APIs a headless browser lacks: the screen wake lock and the share
sheet, each a recorder the spec reads back.

### The e2e coverage report

`npm run e2e` collects JS/CSS coverage through Playwright's own
`page.coverage` (Chromium CDP, no instrumentation step) when
`E2E_COVERAGE=true`, on the two Chromium projects; `firefox` and
`webkit-mobile` have no CDP and contribute nothing.
`e2e/global-teardown.ts` merges every worker's data into
`web/coverage-e2e/index.html` and applies the floor in `e2e/coverage.ts`. V8
discards a document's counts on a full navigation, whatever
`resetOnNavigation` says, so the fixture flushes them before every
`page.goto` and `page.reload`.

It only maps to `src/app/**` on a build made with
`E2E_COVERAGE_SOURCEMAPS=true`; a build without it (the deploy) has nothing to
map to, so its "lines" would be a few dozen minified ones. CI's
`build_and_test` sets both; the smoke test sets neither.

`page.coverage` sees the page, not its workers, yet the bundler ships a module
whole: a component that imports one function of a `vision/` module brings
every kernel in it into the page bundle, where the report counts them as
never run. So what the main thread runs from `vision/` lives in small modules
that hold nothing a worker alone runs (`effects/peopleEdit.ts` beside
`effects/editedMask.ts`, `effects/instanceMask.ts` beside
`effects/instances.ts`, `stack/ghostMask.ts` beside `stack/ghostMaskRows.ts`,
`image/fitWithin.ts` beside `image/resize.ts`, among others), and the kernels
import from them. dependency-cruiser's `components-take-no-worker-kernels`
lists the modules a component may take a value from (a type import goes
anywhere); the coordinator in `exposure/` runs on the page too, so the same
holds for what it imports. A new value the page needs goes into such a module,
or the functions figure drops.

```bash
E2E_COVERAGE_SOURCEMAPS=true npm run build
E2E_COVERAGE=true npm run e2e -- --project=chromium --project=mobile
```

## Run mutation testing

In CI this is `mutation.yml`, separate from `ci.yml`: pull requests and pushes
to `main` get the incremental run, and a weekly scheduled run (or a manual
dispatch) reruns everything. A change to only `package.json` or
`package-lock.json` (a Dependabot bump) skips it; the weekly run covers
dependencies. Deploy Pages does not wait for it; a failing run on `main` is
for a human to fix.

The target list is split round-robin across six parallel `mutation_test`
jobs: `MUTATION_SHARD=i/n` makes `stryker.config.mjs` mutate every n-th target
from the i-th on, and each shard has its own incremental cache but never
breaks on its own score. `mutation_report` merges the shards' JSON reports
(`npm run mutation:merge`), and `npm run mutation:summary` fails the run when
the merged score is under the break threshold in `stryker.config.mjs`. To
reproduce one shard locally:

```bash
MUTATION_SHARD=2/6 npm run test:mutation
```

```bash
cd web
npm run test:mutation
```

Stryker mutates exactly the files in [`mutation-targets.mjs`](../../web/mutation-targets.mjs),
which `vitest.config.mts` also reads for its per-file 100% coverage floors, so
the two cannot drift: the kernels under `vision/` and the orchestration under
`exposure/` (the coordinator, the hook, the worker port and server), never a
component or a worker entry point. A file goes on the list once its logic is
reachable from tests without faking the world: workers and canvases arrive
through injected factories and handlers. There is no `Stryker disable` or
`/* v8 ignore */` in `src/`; a survivor is a missing assertion or dead code to
delete ([why](../explanation/design-decisions.md#why-mutation-testing-is-scoped-to-the-pure-modules)).

Runs are incremental: Stryker keeps every mutant's result in
`web/reports/stryker-incremental.json` and reruns only mutants whose code or
covering tests changed since. It cannot see a change anywhere else — a module
a target imports, a test helper, a dependency — so after one of those, or to
reproduce `main`, rerun everything:

```bash
npm run test:mutation -- --force
```

CI runs this on every PR, restoring `main`'s incremental file; only the
weekly run uses `--force`. Only a run on `main` where every shard passed
publishes the merged report to the
[Stryker dashboard](https://dashboard.stryker-mutator.io/reports/github.com/nobuddyorg/ExposureBuddy/main);
locally, the report is `web/reports/mutation/index.html`.

## Replay a property-test failure

The kernels carry fast-check properties beside their example tests: a
homography round-trips a point through its inverse, an integral image's
rectangle sum equals the brute-force sum, a median is a member of its input and
sits between the extremes, a warp of the identity is the input. Every run uses
one fixed seed from `vitest.setup.ts`, so a failure reproduces as it stands. A
failure prints its seed and a shrunk counterexample; to replay a different
seed, or explore new inputs:

```bash
cd web
FC_SEED=12345 npx vitest run src/app/vision
```

## Run Opengrep

CI's `opengrep` job scans `web/src`, `web/scripts` and `web/e2e` with
[Opengrep](https://opengrep.dev/) and uploads SARIF to the Security tab. It is
a standalone binary, not an npm dependency; CI downloads the same release and
checks its hash ([Bump a pinned CI tool](#bump-a-pinned-ci-tool)):

```bash
curl -fsSL https://raw.githubusercontent.com/opengrep/opengrep/v1.30.0/install.sh | bash -s -- -v v1.30.0
"$HOME/.opengrep/cli/latest/opengrep" scan --config auto web/src web/scripts web/e2e
```

`--config auto` fetches Semgrep's public community rules anonymously. An
**ERROR** finding fails the job; WARNING and INFO are surfaced for triage. It
runs in CI rather than as a commit hook because of that network fetch.

A file Opengrep cannot parse is only partially analyzed, and no finding in its
unparsed lines is ever reported. CI's job summary names each one with its
first error line; locally, add `--verbose` to the scan to name them. None is
expected: keep the count at zero rather than adding the file to
`.semgrepignore`. Two TypeScript constructs are known to trip the parser, so
write the equivalent instead:

- an `import('module').Name` type: use `import type { Name } from 'module'`;
- an instantiation expression such as `ReturnType<typeof vi.fn<F>>`: use
  `Mock<F>` from `vitest`.

## Run Lighthouse

CI's `lighthouse` job runs [Lighthouse CI](https://github.com/GoogleChrome/lighthouse-ci)
against the production export, served under its base path as Pages serves it,
never against `next dev`:

```bash
cd web
npm run lighthouse   # builds the export, then lhci autorun
```

`scripts/lighthouse.mjs` points chrome-launcher at Playwright's Chromium
(`CHROME_PATH` overrides it). Thresholds are in `web/lighthouserc.json`:
performance, best-practices and SEO against a measured baseline with margin,
accessibility at exactly 1.0 as a second, weighted lens on the page
`@axe-core/playwright` already checks in the e2e suite. A finding fixed for
Lighthouse gets an axe or Playwright case too, so it cannot regress between
runs. The page it measures is the picker: the one screen a first visit shows,
with the workers not yet started, so the score is about the shell and not
about the kernels.

## Run the OWASP ZAP baseline scan

CI's `zap_baseline` job runs a passive scan against the built export. It
reports headers and passive-injection findings; with no server, no session and
no form that posts anywhere, that is all a scan can see
([TEST_STRATEGY.md](../../TEST_STRATEGY.md) §5). Locally:

```bash
cd web
npm run build
ln -s . out/ExposureBuddy   # zap-baseline.py always spiders from the host root
npx serve out -l 4173
```

In a second terminal, from the repository root (Docker Desktop: replace
`--network host` with `-t http://host.docker.internal:4173/`):

```bash
docker run --rm -v "$(pwd):/zap/wrk/:rw" --network host \
  ghcr.io/zaproxy/zaproxy:2.17.0 \
  zap-baseline.py -t http://127.0.0.1:4173/ -c /zap/wrk/.zap/rules.tsv -I \
  -r /zap/wrk/zap-report.html
```

Afterwards delete `zap-report.html` and `out/ExposureBuddy`; `npm run e2e`
serves the export differently and does not expect the symlink. The rules an
export on a static host can never satisfy (headers only a server sends) are
ignored in [`.zap/rules.tsv`](../../.zap/rules.tsv), each with its reason;
`Application Error Disclosure` is the one rule promoted to FAIL, since it
fires on rendered HTML.

## Review a dependency bump

Dependabot opens the bumps monthly, grouped, a week after a release at the
earliest; security updates follow neither the schedule nor the cooldown. CI
runs every check on them; `mutation.yml` skips a bump of only `package.json`
and the lockfile ([Run mutation testing](#run-mutation-testing)). A patch or
minor bump of devDependencies that changes only dev-only lockfile entries
merges itself (`auto-merge.yml`,
[why](../explanation/design-decisions.md#why-dependabot-auto-merges-only-dev-only-lockfile-changes));
every other bump waits for review: a major, a runtime dependency, a GitHub
Action, a pre-commit hook.

An auto-merged bump is merged with `GITHUB_TOKEN`, and a push made with it
starts no workflow. `auto-merge.yml`'s hourly `catch-up-ci` job
(`7 * * * *`) therefore dispatches CI on `main`'s tip when no push or
dispatch run exists for it, so the bump is tested on `main` by the next
hourly run, and Deploy Pages' hourly run deploys that tip once CI passed on
it ([Deploy to GitHub Pages](#deploy-to-github-pages)).

## Bump a pinned CI tool

Every third-party action is pinned by commit hash with its exact version in a
comment, in the workflows and in `.github/actions/*/action.yml` alike;
Dependabot's `github-actions` ecosystem scans both and moves those pins. It
does not see what a job downloads at run time, so these pins move only by
hand, in a reviewed PR:

| Tool                | Pinned in                   | Pin                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------------- | --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| gitleaks            | `ci.yml` (`prek`)           | `GITLEAKS_VERSION`, `GITLEAKS_SHA256`: the `linux_x64` line of the release's `gitleaks_<version>_checksums.txt`. Keep it equal to the hook's `rev` in `.pre-commit-config.yaml`.                                                                                                                                                                                                                                                        |
| Opengrep            | `ci.yml` (`opengrep`)       | `OPENGREP_VERSION`, `OPENGREP_SHA256`: `sha256sum` of the release's `opengrep_manylinux_x86` asset (the release publishes no checksum file), once `cosign verify-blob --cert <asset>.cert --signature <asset>.sig --certificate-identity-regexp 'https://github.com/opengrep/opengrep/.+' --certificate-oidc-issuer https://token.actions.githubusercontent.com <asset>` accepts it. Also the version in [Run Opengrep](#run-opengrep). |
| prek                | `ci.yml` (`prek`)           | `prek-version` on `j178/prek-action`.                                                                                                                                                                                                                                                                                                                                                                                                   |
| ZAP                 | `ci.yml` (`zap_baseline`)   | `ZAP_IMAGE`: a release tag plus its digest, from `docker buildx imagetools inspect ghcr.io/zaproxy/zaproxy:<tag>`. Also the tag in [Run the OWASP ZAP baseline scan](#run-the-owasp-zap-baseline-scan).                                                                                                                                                                                                                                 |
| Node.js             | `.github/actions/setup-web` | `node-version`; also the prerequisite in CONTRIBUTING.md.                                                                                                                                                                                                                                                                                                                                                                               |
| Playwright browsers | `web/package-lock.json`     | Move with `@playwright/test`; `npx playwright install` fetches the matching builds.                                                                                                                                                                                                                                                                                                                                                     |

The hook revisions in `.pre-commit-config.yaml` are commit SHAs with a
`# frozen:` tag, which Dependabot's `pre-commit` ecosystem bumps together.

Every job carries a `timeout-minutes` of roughly three times its observed
duration, and every `curl` a `--connect-timeout` and `--max-time`, so a hung
runner or endpoint fails the job instead of holding it for the six-hour
default. When a job grows past its limit legitimately, raise the limit from the
new measured duration.

## Regenerate the app icons

```bash
cd web
npm run icons
```

Renders every icon in `web/public/` from `web/public/logo.svg` with
Playwright's Chromium: the two Android sizes, the maskable one with its
artwork inside the safe circle, the Apple touch icon composited onto the dark
background, and the favicon. Needs a headless browser, so it is not part of
the build; commit what it writes. `src/app/manifest.test.ts` checks that every
icon `site.webmanifest` names exists at the size it claims, and
`e2e/public/pwa.spec.ts` that the deployed base path serves each one.

## The ML assets

`npm run dev` and `npm run build` first run `scripts/copy-ml-assets.mjs`, which
copies two builds of ONNX Runtime Web, each a `.mjs` loader and its `.wasm`, from
`node_modules/onnxruntime-web/dist/` into `public/ml/`: the plain one
(`ort-wasm-simd-threaded`, 14.8 MB), which a device without a WebGPU adapter downloads, and the WebGPU one
(`ort-wasm-simd-threaded.asyncify`, 28.7 MB). The copies are
gitignored; the people model beside them, `rfdetr-seg-small.q8.onnx` (54 MB), is committed, and so is `xfeat-core.bin`, the 2.6 MB weights of the learned alignment (a one-off conversion of the published `xfeat.pt`, batch norm folded in; `parseXFeatWeights` reads its layout and design-decisions.md records both SHA-256 values). To change
the model or the runtime: replace the file or bump the package, record the new
SHA-256, size and licence in the
[design decision](../explanation/design-decisions.md#the-people-model-rf-detr-seg-small-and-where-it-comes-from),
and bump `ML_CACHE_NAME` in `public/sw.js` so installed copies refresh. The people
model is reproduced with `python scripts/export-rfdetr-seg.py public/ml` in a Python
environment with `rfdetr[onnx]`, `onnxruntime` and `onnx_ir`; it prints the shapes,
the size and the SHA-256 to record. The learned fill's model, `lama-inpaint.q8.onnx`
(52.8 MB, [where it comes from](../explanation/design-decisions.md#the-inpainting-model-big-lama-8-bit-and-where-it-comes-from)),
is committed too and reproduced with `python -I scripts/quantize-lama-inpaint.py <lama_fp32.onnx> public/ml`
(Python with `onnx`, `onnxsim` and `numpy`, in the versions its header names) from Carve's ONNX port of big-lama, which it checks by its SHA-256;
the script prints the shapes, the size and the SHA-256. It writes the same bytes on every run in one environment;
another may differ in the last bit of a few folded sine tables, so record the SHA-256 of the file you commit.
To refresh it, replace the file, record the new numbers in that design decision,
rerun the e2e journey `e2e/journey/learned-fill.spec.ts`, and bump `ML_CACHE_NAME`
(`exposurebuddy-ml-3` now): every installed copy then drops its ML cache and fetches
each model again when it is next needed, the people model included. A new file
needs no bump: the cache-first route fetches it on first use. `src/app/sw.ml.test.ts`
holds the cache name to the pinned `onnxruntime-web` version and the SHA-256 of the
committed files, so a dependency pull request that bumps the runtime fails until
someone bumps the name and records both there. None of the ML
files is precached. `.pre-commit-config.yaml` exempts `public/ml/`
from the 1 MB limit on added files; GitHub still refuses a file over 100 MB. The
stacking benchmark is `npx vitest run src/app/vision/stackingQuality.test.ts`;
it prints its table with the run. The benchmark on real bursts is
`npm run benchmark:bursts` ([below](#the-burst-benchmark)).

## Regenerate the e2e fixtures

```bash
cd web
npm run fixtures
```

`scripts/make-fixtures.mjs` writes `e2e/fixtures/generated/` from a seeded
generator, so every run produces byte-identical files: a textured street with
a walker seen through small rotations, translations, scale jitter and gain
jitter, a tiny burst, two unrelated scenes for the error journey, a street with
two dark walking figures and the same street empty for the single-photo mode
(silhouettes in body proportions, which RF-DETR-Seg takes for people at above 0.8 on
the whole photo, where a flat cartoon with a face scored under 0.1), and a
text file that is not an image. Each burst's `meta.json` records every frame's
transform and gain and the reference index, which the journey spec uses to
compute the expected scene. The directory is gitignored: change the generator,
not the files ([why](../explanation/design-decisions.md#why-the-e2e-fixtures-are-generated-never-committed)).
CI runs it before every build that the e2e suite follows.

## Render timings

`scripts/benchmark-render.mjs` times how the single-photo result answers a change
(Strength, Effect → Smoke, Outline) in a served build, at the sizes given (Standard
and Original by default): when the canvas first showed it and when the full-size
picture was drawn. It drives headless Chromium in a phone-sized window and prints
the core count with every run.

```bash
cd web
npm run build && node scripts/serve-export.mjs 4173 /ExposureBuddy &
npm run benchmark:render -- http://localhost:4173/ExposureBuddy/ path/to/photo.jpg standard original
```

A build from before the preview reports the same time twice. The numbers it
measured are in [design-decisions.md](../explanation/design-decisions.md#why-a-slider-previews-small-and-the-full-size-waits-until-it-rests).

## Mover search timings

`scripts/benchmark-movers.mjs` times a burst run with **Moving things** in a
served build: it picks every photo in a folder (all but `background.png`), the Low
size, Classic or Blur with the detail named, and prints pick to result, the
seconds of every step the progress screen showed, and the search's seconds per
photo after the first (the first also waits for the model). Every Blur run is
followed by a second one through Change settings with another standing blur, which
takes the masks over. It prints the core count, the load average and whether the
browser had WebGPU, so state the contention with any number you quote.

```bash
cd web
npm run fixtures && npm run build && node scripts/serve-export.mjs 4173 /ExposureBuddy &
npm run benchmark:movers -- http://localhost:4173/ExposureBuddy/ e2e/fixtures/generated/burst-street classic fast thorough
```

The numbers it measured are in [design-decisions.md](../explanation/design-decisions.md#why-the-movers-of-a-burst-are-searched-on-two-workers-on-wasm-and-in-every-frame).

## Benchmark photos

The quality benchmarks use real photos and bursts, kept encrypted in
`web/benchmark/photos/` with their key in `web/benchmark/photos.key`
([why](../explanation/design-decisions.md#why-the-benchmark-photos-are-committed-sealed-with-the-key-beside-them)).

```bash
cd web
npm run benchmark:photos -- decrypt   # photos/ -> plain/ (gitignored)
npm run benchmark:photos -- encrypt   # plain/ -> photos/, after adding or changing a photo
```

`plain/detection/` holds single photos for people detection and
`plain/bursts/<name>/` one folder per burst. Add a photo to `plain/`, run
`encrypt`, and commit the `.enc` files only. An unchanged photo seals to the
same bytes, so `encrypt` is safe to run again.

Two benchmarks read them, each behind its own `npm run` script: the burst
benchmark and the people benchmark. Both end in
`vitest.benchmark.config.mts`, which `npm test` leaves out; each script names
its own `src/app/exposure/benchmark/*.benchmark.test.ts`, so one never runs the
other.

### The burst benchmark

```bash
cd web
npm run benchmark:photos -- decrypt   # once, and after a burst was added
npm run benchmark:bursts              # every burst as Classic and as Remove, one set of tables each
BENCHMARK_QUALITY=standard npm run benchmark:bursts   # another output size: low, standard, high (default: original)
BENCHMARK_LOOKS=remove,remove-unshadowed npm run benchmark:bursts   # other looks: classic, remove, remove-unshadowed, remove-thorough
```

`scripts/decode-bursts.mjs` first decodes every photo under `plain/bursts/`
in Chromium (`CHROMIUM_EXECUTABLE_PATH` picks the binary, as for the e2e
suite), with `createImageBitmap` and the EXIF orientation applied as the align
workers do, and writes raw RGBA to the gitignored `benchmark/decoded/`
(about 36 MB per 9 MP photo; a photo already decoded is skipped). Then
`bursts.benchmark.test.ts` runs: every burst goes through `runPipeline` with
the app's own align and stack services in one Node process, at the chosen output size
with a 2 GiB budget, once per look: Classic, and Remove, for which the app's
single-photo service runs in the same process with the model from
`public/ml/` on ONNX Runtime Web's Wasm build, which `npm run build` or `npm run dev` copies there first (one search worker, fast detail
unless the look says `thorough`; `remove-unshadowed` leaves the shadows out of
the masks). The run prints Markdown tables (time per step,
memory, alignment residual per photo, sharpness kept, ghost residue, and with
Remove the share no photo showed behind the movers) ready
for [design-decisions.md](../explanation/design-decisions.md#why-burst-quality-is-measured-in-node-on-the-apps-own-pipeline).
The full-size cathedral burst takes about four minutes and 0.8 GiB on four cores: 67 s of that is the pipeline, and most of the rest is the alignment residual's search.

A burst needs its regions marked before it can run:
`benchmark/regions/<burst>.json` names the reference photo, five static
patches (`centre`, `upper left`, `upper right`, `lower left`, `lower right`:
the static scene's centre and corners, wherever they are in the frame) and one
`ground` region people walk across, as rectangles in the reference photo's
pixels with a note on what each covers. Mark them on a downscaled copy of the
reference; keep every patch on textured, static structure and inside the area
every frame covers (the run says which region leaves the crop). The file holds
coordinates only, no image content, so it is committed as it is.

### The people benchmark

```bash
cd web
npm run build              # the runner drives the built export
npm run benchmark:people   # decrypt, segment every labelled photo (fast, thorough), print the table
```

`scripts/segment-people.mjs` serves `out/` under its base path (port 4175,
`BENCHMARK_PORT` overrides it; `CHROMIUM_EXECUTABLE_PATH` picks the browser, as
for the e2e suite) and runs the app's own single-photo mode in headless
Chromium on every photo in `plain/detection/` that has a labels file: the
picker at the Standard size, the detail chosen, **Turn people into ghosts**.
It watches the single-photo worker, times the request up to the end of the search (decode,
model, detection), asks the prepared worker for its mask with the same
`single-downscale` request the preview uses, and writes it raw to the
gitignored `benchmark/segmented/<detail>/`. Then
`people.benchmark.test.ts` stretches each mask onto the labels' size as the app
stretches it onto a larger output, scores it with `vision/quality/personScores.ts`
and prints one Markdown table, ready for
[design-decisions.md](../explanation/design-decisions.md#how-well-the-people-are-found-the-benchmark-and-the-deeplab-baseline).

A photo joins the set with its labels: `plain/detection/<name>.jpg` and
`<name>.labels.json` beside it, both sealed with `encrypt`, since a mask
outlines the people as much as the photo shows them. The labels file is JSON:

```json
{
  "photo": "01.jpg",
  "width": 2000,
  "height": 1126,
  "source": "who drew the labels and how",
  "people": [{ "shape": "traced", "runs": [40213, 12, 42213, 14] }],
  "mustNot": [{ "what": "statue", "runs": [10200, 30, 12200, 31] }]
}
```

`width` and `height` are the photo's own, EXIF orientation applied. Every area
is a list of runs over the photo's pixels in reading order: a pixel offset
(`y × width + x`), then how many pixels from there are inside. `people` has one
area per person, as much of them as shows, without their shadow or reflection;
`shape` says whether it follows the outline (`traced`) or was drawn as a
`polygon` or a `box` where a person is only a few pixels tall. `mustNot` holds
what looks like a person and must not be marked: statues, figurines,
mannequins, posters, and the shadows and reflections of people. A person's
size bucket is not labelled but measured: the longer side of their area's
bounding box against the photo's shorter side, near from a quarter, mid from a
sixteenth, far below.

The eleven labels committed (six of the owner's photos, five from Wikimedia
Commons, credited in
[design-decisions.md](../explanation/design-decisions.md#how-well-the-people-are-found-the-benchmark-and-the-deeplab-baseline))
were drafted with torchvision's Mask R-CNN (ResNet-50 FPN v2, COCO weights; a
general instance segmenter that is not a candidate for the app), run at the
photo's full size over the whole photo and over overlapping tiles of 800 and
400 px (on the courtyard 800 px and, over the band where people stand, 256 px;
on the garden from above 800, 400 and 256 px over its lower half), so that a
tile is enlarged and the far people are found; detections across tiles were
merged by mask overlap. Every photo was then reviewed on overlays and zoomed
crops, and corrected by hand: figurines, dolls, statues, a poster and a hanging
dress the draft took for people moved to `mustNot`; a flag's reflection, a
pelican, urns, a pushchair and other false finds dropped, and so was a second
mask of one person; split people merged; people the draft missed added as
boxes; statues the draft missed and the people's shadows and reflections added
to `mustNot` (shadows on the market square found by a darkness threshold on
the ground, reflections on the beach by a colour threshold under the walkers,
both checked by eye; the near person's shadow and a few statues drawn as
polygons or boxes). The draft scripts are not in the repository: Python would
need a CI step of its own for one-off work. Label a new photo the same way, or
by hand in any tool that exports a mask, and keep the model that drafts the
labels out of the candidates the benchmark judges. A photo from elsewhere
needs a licence that allows changing and sharing it (CC0, public domain, CC BY
or CC BY-SA) and its credit beside the others.

## Deploy to GitHub Pages

[`pages-deploy.yml`](../../.github/workflows/pages-deploy.yml) runs when CI
has passed on `main`, run by a push or a dispatch (`workflow_run`), and hourly
as a safety net, and deploys exactly that commit: `gate` checks it is still
`main`'s tip and reads the Pages site URL, whose path the build uses as
`basePath`; `build` exports the site with a `.nojekyll` marker; `deploy`
publishes it; `smoke_test` generates the fixtures and runs the Playwright
suite on Chromium against the live URL. Each job depends on the last. Nothing
deploys from a developer machine.

- **`main`'s CI run is the gate, not the PR's.** A PR merged while behind
  `main` ships only if the merged tree passes; a red `main` deploys nothing
  until a fix merges and passes.
- **Only the tip deploys.** A CI run that finishes late, or is re-run, for a
  commit `main` has moved past deploys nothing; the tip deploys once its own CI
  passes. Deploys queue and never cancel each other.
- **A CI run started with `GITHUB_TOKEN`** (`auto-merge.yml`'s `catch-up-ci`
  after an auto-merged Dependabot bump) starts no `workflow_run`; the
  deploy's own hourly run (`41 * * * *`) deploys
  `main`'s tip once CI passed on it and no run has tried it. To run it sooner:
  Actions → _CI_ → _Run workflow_ from `main`.
- **By hand:** Actions → _Deploy Pages_ → _Run workflow_ from `main`
  redeploys `main`'s tip, and only if CI passed on it. Nothing redeploys an
  older commit: going back is a new commit on `main`
  ([Roll back a bad deploy](#roll-back-a-bad-deploy)).
- The workflow runs from `main`'s copy of `pages-deploy.yml`, so a change to
  its trigger takes effect only once merged.

One-time setup for a fork:

1. Repo Settings → Pages → source **GitHub Actions**.
2. Settings → Environments → `github-pages`: deployment branches
   **Selected branches** → `main` only.
3. Secrets (optional): `CODECOV_TOKEN` as a repository secret and again as
   a **Dependabot** secret, since a Dependabot PR's run reads no other.
   Without the token the Codecov upload is best effort and never fails the
   job; with it, a refused upload does, so a pull request from another fork
   (which gets no secrets) uploads best effort too.
4. The base path: the deploy takes `basePath` from the Pages site URL, so a
   repository named `ExposureBuddy` needs nothing. A repository under another
   name serves at `/<name>/`, which the deploy handles the same way; only a
   local build assumes `/ExposureBuddy`, so set `PAGES_BASE_URL` to your site
   URL when you want a local export that matches
   ([Configuration](../reference/configuration.md#environment-variables)), or
   [use a custom domain](#move-to-a-custom-domain).
5. Optional: `STRYKER_DASHBOARD_API_KEY` to publish mutation reports.
6. The README's CodeQL badge relies on GitHub's default code-scanning setup
   (Settings → Code security), a per-repo setting that does not carry over.
7. Settings → Branches (or Rules → Rulesets) → `main`: **Require status checks
   to pass** with every CI job required (`prek`, `changes`, `build_and_test`,
   `opengrep`, `lighthouse`, `zap_baseline`), and **Require branches to be up
   to date before merging**. The deploy gate already keeps an untested merge
   off the live site; this keeps it off `main`, where a red run blocks every
   deploy until fixed. Settings → General: **Allow auto-merge**, which
   `auto-merge.yml` needs; it waits only for the required checks.
8. Settings → Code security: enable **Secret Protection** and its **Push
   protection** (free on a public repository), on top of gitleaks.
9. In a public repository, GitHub disables a workflow with a `schedule`
   trigger after 60 days without a commit; `pages-deploy.yml` and
   `auto-merge.yml` have one, and a disabled workflow also ignores its other
   triggers (CI's `workflow_run`, a Dependabot pull request). GitHub emails a
   warning; `gh workflow enable <file>` or Actions → the workflow → _Enable
   workflow_ puts it back.

## Roll back a bad deploy

There is no database and no schema, so a rollback is a plain revert: the
previous bundle is the previous commit's export, and nothing outside the
repository remembers the bad one.

```bash
git revert -m 1 <merge commit>   # drop -m 1 for a squash merge
```

Open a PR with it, merge, and the deploy publishes the reverted tree once CI
passes on `main`. Two things to know:

- **The service worker.** A visitor's open tab keeps the bad build until it
  reloads; on the next navigation the shell is fetched network-first, so the
  reverted build replaces it, and the new worker deletes the bad build's cache
  ([why](../explanation/design-decisions.md#why-the-service-worker-fetches-the-shell-network-first)).
- **Nothing redeploys an older commit** by hand: _Run workflow_ on Deploy
  Pages deploys `main`'s tip, which after the revert is what you want.

## Move to a custom domain

The code needs no change: `pages-deploy.yml` reads the site URL from the Pages
settings (`actions/configure-pages` in `gate`) and passes it to the build as
`PAGES_BASE_URL`, whose path, empty on a custom domain, becomes `basePath`,
and `site.webmanifest` names its URLs relative to itself. A workflow-deployed
site ignores a `CNAME` file, so there is none. Language and theme are stored
per origin, so visitors start on the defaults, and an installed app is
installed again from the new address.

1. **Rehearse locally.** From `web/`:
   `PAGES_BASE_URL=https://exposure.example/ npm run build`, then the
   same variable on `npx playwright test --project=chromium`, which serves
   and tests the export at `/`. Run `npm run build` again afterwards.
2. **Verify the domain for the account or org** (Settings → Pages → Add a
   domain, a `TXT` record GitHub names). Unverified, another GitHub account
   could claim the subdomain, now or after Pages is switched off with the DNS
   record left in place.
3. **Repo Settings → Pages → Custom domain:** `exposure.nobuddy.org`, save.
   This comes before the DNS record, so that the name never points to GitHub
   without an owner.
4. **DNS:** merge the name in [`dns/main.tf`](../../dns/main.tf), or run
   **Actions → DNS** if it is on `main` already. The run creates the `CNAME`
   record at Cloudflare with the organisation secret `CLOUDFLARE_DNS`; no
   wildcard. It stores no state but imports the record it finds, so it never
   deletes one: remove an old name in Cloudflare by hand.
5. Wait for the DNS check and the certificate, then tick **Enforce HTTPS**.
6. **Actions → Deploy Pages → Run workflow** from `main`. `gate` now reads
   the new URL, the build is served at `/`, and `smoke_test` runs against
   the new address. `curl -sI` on the old address should now answer with a
   redirect to the new host.
7. **Links:** the repository's website field and anything else pointing at
   the old address.

To undo: delete the DNS record, remove the custom domain and deploy again by
hand.
