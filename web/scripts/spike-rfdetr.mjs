// Spike #62 (throwaway): runs /spike/rfdetr on every labelled photo in headless Chromium against the built export and keeps
// each mask in benchmark/segmented/<variant>/, where people.benchmark.test.ts scores it like the app's own masks.
// usage: [SPIKE_INT64=1] node scripts/spike-rfdetr.mjs SIZE FORMAT PROVIDERS(wasm | webgpu | "webgpu, wasm") single|tiled [verbose] [photo]
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { chromium } from '@playwright/test';

const web = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const photos = join(web, 'benchmark', 'plain', 'detection');
const segmented = join(web, 'benchmark', 'segmented');
const [size, format, providers, mode, verbose, only] = process.argv.slice(2);
const PORT = process.env.BENCHMARK_PORT ?? '4176';
const THRESHOLDS = [50, 30];

const basePath =
  /["']([^"']*)\/_next\/static\//.exec(
    readFileSync(join(web, 'out', 'index.html'), 'utf8'),
  )?.[1] ?? '';
const server = spawn(
  'node',
  ['scripts/serve-export.mjs', PORT, basePath || '/'],
  { cwd: web, stdio: 'ignore' },
);
const url = `http://127.0.0.1:${PORT}${basePath}/spike/rfdetr/`;
// SwiftShader's WebGPU: the only adapter a GPU-less container has, behind the unsafe flag.
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_EXECUTABLE_PATH,
  args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan'],
});
try {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    const ok = await fetch(url).then(
      (response) => response.ok,
      () => false,
    );
    if (ok) break;
    await new Promise((done) => setTimeout(done, 500));
  }
  const page = await browser.newPage();
  await page.goto(url, { waitUntil: 'networkidle' });
  await page.getByTestId('spike-size').selectOption(size);
  await page.getByTestId('spike-format').selectOption(format);
  await page.getByTestId('spike-providers').selectOption(providers);
  await page.getByTestId('spike-tiled').setChecked(mode === 'tiled');
  await page.getByTestId('spike-verbose').setChecked(verbose === 'verbose');
  await page
    .getByTestId('spike-int64')
    .setChecked(process.env.SPIKE_INT64 === '1');
  const tag =
    providers.replace(/, /g, '+') +
    (process.env.SPIKE_INT64 === '1' ? '-int64' : '');
  const labelled = readdirSync(photos)
    .filter((name) => name.endsWith('.labels.json'))
    .map((name) => name.replace('.labels.json', '.jpg'))
    .filter((photo) => !only || photo === only)
    .sort();
  console.log(
    `${size} ${format} ${mode} on ${tag}, ${labelled.length} photos, ${cpus().length} cores`,
  );
  for (const photo of labelled) {
    await page.evaluate(() => delete window.spikeLast);
    await page.getByTestId('spike-photo').setInputFiles(join(photos, photo));
    await page.getByTestId('spike-run').click();
    await page.waitForFunction(() => window.spikeLast, undefined, {
      timeout: 60 * 60 * 1000,
    });
    const result = await page.evaluate(() => {
      const { masks, ...rest } = window.spikeLast;
      const encode = (mask) => {
        let binary = '';
        for (let at = 0; at < mask.length; at += 0x8000)
          binary += String.fromCharCode(...mask.subarray(at, at + 0x8000));
        return btoa(binary);
      };
      return { ...rest, masks: (masks ?? []).map(encode) };
    });
    if (result.type !== 'done') {
      console.log(
        `${photo}: ${result.message}\n${result.logs.slice(-40).join('\n')}`,
      );
      process.exitCode = 1;
      break;
    }
    const name = photo.replace(/\.jpg$/, '');
    const { timings } = result;
    if (verbose === 'verbose')
      writeFileSync(
        join(segmented, `${size}-${format}-${tag}.log`),
        result.logs.join('\n'),
      );
    THRESHOLDS.forEach((threshold, index) => {
      const variant = `browser-${size}-${format}-${mode}-${tag}-t${threshold}`;
      mkdirSync(join(segmented, variant), { recursive: true });
      writeFileSync(
        join(segmented, variant, `${name}.mask`),
        Buffer.from(result.masks[index], 'base64'),
      );
      const record = {
        photo,
        detail: variant,
        width: result.width,
        height: result.height,
        found: result.people[index] > 0,
        detectionLongEdge: 1600,
        seconds: timings.searchSeconds,
        passes: result.passes,
        resolution: result.resolution,
        timings,
      };
      writeFileSync(
        join(segmented, variant, `${name}.json`),
        `${JSON.stringify(record, null, 2)}\n`,
      );
    });
    const perPass =
      timings.passSeconds.reduce((sum, each) => sum + each, 0) /
      timings.passSeconds.length;
    console.log(
      `${photo}: ${result.width} × ${result.height}, ${result.passes} passes at ${result.resolution}², ` +
        `search ${timings.searchSeconds.toFixed(1)} s (${perPass.toFixed(2)} s/pass, first ${timings.passSeconds[0].toFixed(2)} s), ` +
        `download ${timings.downloadSeconds.toFixed(1)} s, session ${timings.createSeconds.toFixed(1)} s, people ${result.people.join('/')}`,
    );
  }
} finally {
  await browser.close();
  server.kill('SIGTERM');
}
