// Times the search for movers in a burst (`npm run benchmark:movers -- <url> <folder of photos> [classic|fast|thorough …]`), against a served build.
// Per run it prints pick to result, each step's seconds and the search's seconds per photo, from the progress screen's own counts.
import { readdirSync } from 'node:fs';
import { cpus, loadavg } from 'node:os';
import { join } from 'node:path';

import { chromium } from '@playwright/test';

const [url, folder, ...asked] = process.argv.slice(2);
if (!url || !folder) {
  console.error(
    'usage: node scripts/benchmark-movers.mjs <url of the app> <folder of photos> [classic|fast|thorough …]',
  );
  process.exit(2);
}
const looks = asked.length > 0 ? asked : ['classic', 'fast'];
const photos = readdirSync(folder)
  .filter((name) => /\.(png|jpe?g)$/i.test(name) && name !== 'background.png')
  .sort()
  .map((name) => join(folder, name));
const RESULT_TIMEOUT = 1_800_000;
const SEARCHING = 'Finding people and vehicles';

// Runs in the page: notes every step and count the progress screen shows, with the time it first showed.
function watchProgress() {
  const log = [];
  let last = '';
  const note = () => {
    const stage =
      document.querySelector('[data-testid="progress-stage"]')?.textContent ??
      '';
    const count =
      document.querySelector('[data-testid="progress-count"]')?.textContent ??
      '';
    if (`${stage}|${count}` === last) return;
    last = `${stage}|${count}`;
    log.push({ at: performance.now(), stage, count });
  };
  window.progressWatch?.disconnect();
  window.progressWatch = new MutationObserver(note);
  window.progressWatch.observe(document.body, {
    subtree: true,
    childList: true,
    characterData: true,
  });
  window.progressLog = log;
  window.pickedAt = performance.now();
}

const seconds = (milliseconds) => `${(milliseconds / 1000).toFixed(1)} s`;
const countOf = (count) => /(\d+) of (\d+)/.exec(count)?.slice(1).map(Number);

/** Each step's seconds, in the order they showed, the last one up to `ended`. */
function steps(log, ended) {
  const starts = log.filter(
    (entry, index) => index === 0 || entry.stage !== log[index - 1].stage,
  );
  return starts
    .filter(({ stage }) => stage !== '')
    .map(({ stage, at }) => {
      const next = log.find((entry) => entry.at > at && entry.stage !== stage);
      return `${stage} ${seconds((next?.at ?? ended) - at)}`;
    })
    .join(', ');
}

/** Seconds per photo searched, after the first (which also waits for the model), or nothing when no search was counted. */
function searchPerPhoto(log) {
  const counted = log
    .filter((entry) => entry.stage === SEARCHING)
    .map((entry) => ({ at: entry.at, count: countOf(entry.count) }))
    .filter(({ count }) => count !== undefined);
  const first = counted.find(({ count: [done] }) => done === 1);
  const last = counted.find(({ count: [done, total] }) => done === total);
  if (!first || !last || last === first) return undefined;
  const [, total] = last.count;
  const perPhoto = (last.at - first.at) / 1000 / (total - 1);
  return `, ${perPhoto.toFixed(2)} s per photo searched (${total} photos)`;
}

/** Combines what the picker holds and reports the run, as `name`. */
async function timeRun(page, name) {
  await page.evaluate(watchProgress);
  await page.getByTestId('combine').click();
  await page
    .getByTestId('result-canvas')
    .or(page.getByTestId('pipeline-error'))
    .waitFor({ timeout: RESULT_TIMEOUT });
  const { log, picked, ended } = await page.evaluate(() => ({
    log: window.progressLog,
    picked: window.pickedAt,
    ended: performance.now(),
  }));
  const size = await page.getByTestId('result-stats').textContent();
  const perPhoto = searchPerPhoto(log);
  console.log(
    `${name} (${size}): pick to result ${seconds(ended - picked)}${perPhoto ?? ''}`,
  );
  console.log(`  ${steps(log, ended)}`);
}

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_EXECUTABLE_PATH,
});
const page = await browser.newPage();
await page.goto(url, { waitUntil: 'networkidle' });
await page.evaluate(() => localStorage.setItem('lang', 'en'));
// The second visit is the one the service worker isolates, so the runs show the threads a returning visitor gets.
await page.reload({ waitUntil: 'networkidle' });
const backend = await page.evaluate(async () => {
  if (await navigator.gpu?.requestAdapter()) return 'WebGPU';
  return `no WebGPU, so Wasm on ${crossOriginIsolated ? 'several threads' : 'one thread'}`;
});
console.log(
  `Headless Chromium, ${cpus().length} cores (load average ${loadavg()[0].toFixed(1)}), ${backend}, ${photos.length} photos from ${folder} at the Low size.`,
);
for (const look of looks) {
  await page.goto(url, { waitUntil: 'networkidle' });
  await page.getByTestId('photo-input').setInputFiles(photos);
  await page.getByTestId('quality-select').selectOption('low');
  const blur = look !== 'classic';
  await page
    .getByTestId('movers-select')
    .selectOption(blur ? 'blur' : 'classic');
  if (blur) await page.getByTestId('movers-detail-select').selectOption(look);
  await timeRun(page, blur ? `Blur, ${look}` : 'Classic');
  if (!blur) continue;
  // Change settings keeps the photos and what the run found: another choice for people who stand about only draws the trails again.
  await page.getByTestId('change-settings').click();
  await page.getByTestId('standing-select').selectOption('strong');
  await timeRun(page, `Blur, ${look}, again with another standing blur`);
}
await browser.close();
