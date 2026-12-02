// Runs the app's single-photo people search on every labelled benchmark photo, in headless Chromium against the built export,
// and keeps each mask in the gitignored benchmark/segmented/ for `people.benchmark.test.ts` to score.
import { spawn } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import { cpus } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { chromium } from '@playwright/test';

const web = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const photos = join(web, 'benchmark', 'plain', 'detection');
const segmented = join(web, 'benchmark', 'segmented');
const DETAILS = ['fast', 'thorough'];
// Standard is the detection size, so the mask comes back as the search left it, not stretched to another size.
const QUALITY = 'standard';
const PORT = process.env.BENCHMARK_PORT ?? '4175';
const RUN_TIMEOUT = 30 * 60 * 1000;
const LABELS_SUFFIX = '.labels.json';

// Runs in the page before the app: keeps every single-photo worker and times its search from the request to the `prepare` step.
function watchSingleWorkers() {
  const NativeWorker = window.Worker;
  window.benchmarkRuns = [];
  window.Worker = class extends NativeWorker {
    constructor(url, options) {
      super(url, options);
      const run = { worker: this };
      window.benchmarkRuns.push(run);
      const post = this.postMessage.bind(this);
      this.postMessage = (message, transfer) => {
        if (message?.type === 'single-prepare')
          run.request = {
            started: performance.now(),
            detectionLongEdge: message.detectionLongEdge,
          };
        post(message, transfer);
      };
      this.addEventListener('message', ({ data }) => {
        if (data?.type === 'single-progress' && data.stage === 'prepare')
          run.searched ??= performance.now();
        if (data?.type === 'single-prepared') run.prepared = data;
      });
    }
  };
}

// Runs in the page once the result or the error shows: the prepared worker's answer holds every instance it found, at the
// detection size; their union is the mask the effect covers before any correction.
function collectMask() {
  const run = window.benchmarkRuns.find((each) => each.prepared);
  if (!run) throw new Error('No single-photo worker answered its request.');
  const { found, people } = run.prepared;
  const { width, height } = people;
  const mask = new Uint8Array(width * height);
  if (found)
    for (const { bounds, data } of people.instances)
      for (let row = 0; row < bounds.height; row += 1)
        for (let column = 0; column < bounds.width; column += 1) {
          const at = (bounds.y + row) * width + bounds.x + column;
          mask[at] = Math.max(mask[at], data[row * bounds.width + column]);
        }
  let binary = '';
  for (let at = 0; at < mask.length; at += 0x8000)
    binary += String.fromCharCode(...mask.subarray(at, at + 0x8000));
  return {
    width,
    height,
    found,
    detectionLongEdge: run.request.detectionLongEdge,
    seconds: (run.searched - run.request.started) / 1000,
    mask: btoa(binary),
  };
}

/** The base path the export was built with, read from its own asset URLs. */
function exportBasePath() {
  const index = join(web, 'out', 'index.html');
  if (!existsSync(index))
    throw new Error('No built export in out/: run `npm run build` first.');
  const match = /["']([^"']*)\/_next\/static\//.exec(
    readFileSync(index, 'utf8'),
  );
  return match ? match[1] : '';
}

async function waitForServer(url) {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {
      // Not listening yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`The export did not come up at ${url}.`);
}

async function segment(page, { url, photo, detail }) {
  await page.goto(url, { waitUntil: 'networkidle' });
  await page.getByTestId('photo-input').setInputFiles([join(photos, photo)]);
  await page.getByTestId('quality-select').selectOption(QUALITY);
  await page.getByTestId('detail-select').selectOption(detail);
  await page.getByTestId('single-photo').click();
  await page
    .getByTestId('result-canvas')
    .or(page.getByTestId('pipeline-error'))
    .waitFor({ timeout: RUN_TIMEOUT });
  return page.evaluate(collectMask);
}

const labelled = readdirSync(photos)
  .filter((name) => name.endsWith(LABELS_SUFFIX))
  .map((name) => `${name.slice(0, -LABELS_SUFFIX.length)}.jpg`)
  .filter((photo) => existsSync(join(photos, photo)))
  .sort();
if (labelled.length === 0)
  throw new Error(`No labelled photo in ${photos}: decrypt the set first.`);

const basePath = exportBasePath();
const server = spawn(
  'node',
  ['scripts/serve-export.mjs', PORT, basePath || '/'],
  { cwd: web, stdio: 'ignore' },
);
const url = `http://127.0.0.1:${PORT}${basePath}/`;
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_EXECUTABLE_PATH,
});
try {
  await waitForServer(url);
  const page = await browser.newPage({
    viewport: { width: 1280, height: 800 },
  });
  await page.addInitScript(watchSingleWorkers);
  console.log(
    `Segmenting ${labelled.length} photos in headless Chromium, ${cpus().length} cores.`,
  );
  for (const detail of DETAILS) {
    mkdirSync(join(segmented, detail), { recursive: true });
    for (const photo of labelled) {
      const { mask, ...run } = await segment(page, { url, photo, detail });
      const name = photo.replace(/\.jpg$/, '');
      writeFileSync(
        join(segmented, detail, `${name}.mask`),
        Buffer.from(mask, 'base64'),
      );
      writeFileSync(
        join(segmented, detail, `${name}.json`),
        `${JSON.stringify({ photo, detail, ...run }, null, 2)}\n`,
      );
      console.log(
        `${photo} ${detail}: ${run.width} × ${run.height}, ${run.seconds.toFixed(1)} s`,
      );
    }
  }
} finally {
  await browser.close();
  server.kill('SIGTERM');
}
