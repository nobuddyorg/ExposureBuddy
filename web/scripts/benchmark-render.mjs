// Times the single-photo result's answer to a change (`npm run benchmark:render -- <url> <photo> [quality …]`), against a served build.
// Per change it prints when the canvas first showed it (the preview, where there is one) and when the full-size picture was drawn.
import { cpus } from 'node:os';

import { chromium } from '@playwright/test';

const [url, photo, ...asked] = process.argv.slice(2);
if (!url || !photo) {
  console.error(
    'usage: node scripts/benchmark-render.mjs <url of the app> <photo> [quality …]',
  );
  process.exit(2);
}
const qualities = asked.length > 0 ? asked : ['standard', 'original'];
const RESULT_TIMEOUT = 600_000;

// Runs in the page: makes the change, then watches a small copy of the canvas and its aria-busy until the full size is drawn.
async function timeChange({ testId, value }) {
  const canvas = document.querySelector('[data-testid="result-canvas"]');
  const probe = document.createElement('canvas');
  probe.width = 96;
  probe.height = 54;
  const probeContext = probe.getContext('2d', { willReadFrequently: true });
  const digest = () => {
    probeContext.drawImage(canvas, 0, 0, probe.width, probe.height);
    return probeContext
      .getImageData(0, 0, probe.width, probe.height)
      .data.reduce(
        (hash, byte) => Math.imul(hash ^ byte, 16777619),
        2166136261,
      );
  };
  const before = digest();
  const control = document.querySelector(`[data-testid="${testId}"]`);
  const prototype =
    control instanceof HTMLSelectElement
      ? HTMLSelectElement.prototype
      : HTMLInputElement.prototype;
  const start = performance.now();
  Object.getOwnPropertyDescriptor(prototype, 'value').set.call(control, value);
  control.dispatchEvent(new Event('input', { bubbles: true }));
  control.dispatchEvent(new Event('change', { bubbles: true }));
  let first = 0;
  for (;;) {
    await new Promise((resolve) => setTimeout(resolve, 10));
    const now = performance.now() - start;
    if (first === 0 && digest() !== before) first = now;
    // A build without previews has no aria-busy: its first change is the full size.
    if (first > 0 && canvas.getAttribute('aria-busy') !== 'true')
      return { first, full: now };
  }
}

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_EXECUTABLE_PATH,
});
const page = await browser.newPage({ viewport: { width: 412, height: 915 } });
await page.goto(url, { waitUntil: 'networkidle' });
await page.evaluate(() => localStorage.setItem('lang', 'en'));
console.log(
  `Headless Chromium, ${cpus().length} cores, ${page.viewportSize().width} × ${page.viewportSize().height} viewport, fast detection.`,
);
for (const quality of qualities) {
  await page.goto(url, { waitUntil: 'networkidle' });
  await page.getByTestId('photo-input').setInputFiles([photo]);
  await page.getByTestId('quality-select').selectOption(quality);
  await page.getByTestId('detail-select').selectOption('fast');
  await page.getByTestId('single-photo').click();
  await page
    .getByTestId('result-canvas')
    .or(page.getByTestId('pipeline-error'))
    .waitFor({ timeout: RESULT_TIMEOUT });
  const size = await page.getByTestId('result-stats').textContent();
  const adjust = page.getByTestId('adjust-toggle');
  if (await adjust.isVisible()) await adjust.click();
  const changes = [
    ['Strength 50 → 80 %', { testId: 'strength-slider', value: '80' }],
    ['Effect → Smoke', { testId: 'effect-select', value: 'smoke' }],
    ['Effect → Motion', { testId: 'effect-select', value: 'motion' }],
    ['Outline 0 → 50 %', { testId: 'grow-slider', value: '50' }],
  ];
  const seconds = (milliseconds) => `${(milliseconds / 1000).toFixed(2)} s`;
  for (const [name, change] of changes) {
    const { first, full } = await page.evaluate(timeChange, change);
    console.log(
      `${quality} (${size}): ${name}: first picture ${seconds(first)}, full size ${seconds(full)}`,
    );
  }
}
await browser.close();
