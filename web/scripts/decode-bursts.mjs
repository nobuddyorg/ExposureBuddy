// Decodes every burst under benchmark/plain/bursts/ in Chromium, as the app's align workers do, into raw RGBA for the burst benchmark.
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const benchmark = resolve(fileURLToPath(import.meta.url), '../../benchmark');
const burstsDirectory = join(benchmark, 'plain', 'bursts');
const decodedDirectory = join(benchmark, 'decoded');
// Never resolved: every request to it is answered by the routes below, inside this process.
const ORIGIN = 'https://decode.invalid';
const PHOTO = /\.(jpe?g|png)$/i;

/** The photos of every burst whose decoded copy is missing or older than the photo. */
function stalePhotos() {
  return readdirSync(burstsDirectory).flatMap((burst) =>
    readdirSync(join(burstsDirectory, burst))
      .filter((name) => PHOTO.test(name))
      .filter((name) => {
        const target = join(decodedDirectory, burst, `${name}.rgba`);
        return (
          !existsSync(target) ||
          statSync(target).mtimeMs <
            statSync(join(burstsDirectory, burst, name)).mtimeMs
        );
      })
      .map((name) => ({ burst, name })),
  );
}

/** Decodes the photo at /photo/<burst>/<name> with its EXIF orientation applied, at its own size, and posts width, height and RGBA back. */
async function decodeInPage({ burst, name }) {
  const blob = await (await fetch(`/photo/${burst}/${name}`)).blob();
  const bitmap = await createImageBitmap(blob, {
    imageOrientation: 'from-image',
  });
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(bitmap, 0, 0);
  const { data } = context.getImageData(0, 0, bitmap.width, bitmap.height);
  const header = new Uint32Array([bitmap.width, bitmap.height]);
  const response = await fetch(`/decoded/${burst}/${name}`, {
    method: 'POST',
    body: new Blob([header, data]),
  });
  if (!response.ok) throw new Error(`Could not keep ${name}.`);
}

if (!existsSync(burstsDirectory)) {
  console.error(
    'No bursts in benchmark/plain/: run `npm run benchmark:photos -- decrypt` first.',
  );
  process.exit(1);
}
const photos = stalePhotos();
if (photos.length > 0) {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_EXECUTABLE_PATH,
  });
  const page = await browser.newPage();
  await page.route(`${ORIGIN}/**`, async (route) => {
    const [, kind, burst, name] = new URL(route.request().url()).pathname.split(
      '/',
    );
    if (kind === 'photo')
      return route.fulfill({
        body: readFileSync(join(burstsDirectory, burst, name)),
      });
    if (kind === 'decoded') {
      mkdirSync(join(decodedDirectory, burst), { recursive: true });
      writeFileSync(
        join(decodedDirectory, burst, `${name}.rgba`),
        route.request().postDataBuffer(),
      );
      return route.fulfill({ status: 204 });
    }
    return route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><title>decode</title>',
    });
  });
  await page.goto(`${ORIGIN}/`);
  for (const photo of photos) {
    await page.evaluate(decodeInPage, photo);
    console.log(`decoded ${photo.burst}/${photo.name}`);
  }
  await browser.close();
}
console.log(
  `decode: ${photos.length} photos decoded, the rest were up to date`,
);
