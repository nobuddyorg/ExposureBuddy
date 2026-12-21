import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { isImageFile } from './exposure/pickedPhotos';

// The manifest is a static file nothing imports; a bad icon set or share target only shows on a phone.
const publicDir = new URL('../../public/', import.meta.url);

type ManifestIcon = {
  src: string;
  sizes: string;
  type: string;
  purpose?: string;
};

const manifest = JSON.parse(
  readFileSync(new URL('site.webmanifest', publicDir), 'utf8'),
) as {
  name: string;
  short_name: string;
  display: string;
  scope: string;
  start_url: string;
  icons: ManifestIcon[];
  background_color?: string;
  theme_color?: string;
  share_target: {
    action: string;
    method: string;
    enctype: string;
    params: { files: { name: string; accept: string[] }[] };
  };
};

// sw.js reads these from its own source; the manifest and the worker must agree on them.
const worker = readFileSync(new URL('sw.js', publicDir), 'utf8');

// A PNG's IHDR sits at a fixed offset, so the real dimensions need no decoder dependency.
function pngSize(file: string): { width: number; height: number } {
  const png = readFileSync(new URL(file, publicDir));
  expect(png.subarray(1, 4).toString('ascii')).toBe('PNG');
  return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
}

const edge = (icon: ManifestIcon) => Number(icon.sizes.split('x')[0]);

describe('site.webmanifest', () => {
  it('installs as a standalone app named ExposureBuddy', () => {
    expect(manifest.name).toBe('ExposureBuddy');
    expect(manifest.short_name).toBe('ExposureBuddy');
    expect(manifest.display).toBe('standalone');
  });

  // A static file cannot interpolate the base path; URLs relative to the manifest follow it to any origin.
  it('names every URL relative to the manifest, so it follows the base path', () => {
    const urls = [
      manifest.scope,
      manifest.start_url,
      ...manifest.icons.map((icon) => icon.src),
      manifest.share_target.action,
    ];
    for (const url of urls) {
      expect(url.startsWith('/') || url.includes(':')).toBe(false);
    }
    expect(manifest.scope).toBe('./');
    expect(manifest.start_url).toBe(manifest.scope);
  });

  it('points every icon at a PNG that is actually there', () => {
    for (const icon of manifest.icons) {
      expect(icon.type).toBe('image/png');
      expect(() => pngSize(icon.src)).not.toThrow();
    }
  });

  it('declares each icon at the size it really is', () => {
    for (const icon of manifest.icons) {
      const { width, height } = pngSize(icon.src);
      expect(`${width}x${height}`).toBe(icon.sizes);
    }
  });

  it('offers an icon large enough for a splash screen to use as-is', () => {
    const usable = manifest.icons.filter(
      (icon) => icon.purpose !== 'maskable' && edge(icon) >= 512,
    );
    expect(usable.length).toBeGreaterThan(0);
  });

  it('offers a maskable icon so a launcher crops the padding, not the artwork', () => {
    const maskable = manifest.icons.filter(
      (icon) => icon.purpose === 'maskable',
    );
    expect(maskable.length).toBeGreaterThan(0);
    for (const icon of maskable) expect(edge(icon)).toBeGreaterThanOrEqual(512);
  });

  // Without one the splash screen is drawn on white, not the darkroom the icon sits on.
  it('names the dark background the splash screen is drawn on', () => {
    expect(manifest.background_color).toBe('#0f0e0c');
    expect(manifest.theme_color).toBe('#0f0e0c');
  });
});

describe('the other icons layout.tsx links', () => {
  it('ships a 180px apple-touch-icon', () => {
    expect(pngSize('apple-touch-icon.png')).toEqual({
      width: 180,
      height: 180,
    });
  });

  it('ships a favicon.ico with a 16px and a 32px layer', () => {
    const ico = readFileSync(new URL('favicon.ico', publicDir));
    expect(ico.readUInt16LE(2)).toBe(1);
    const count = ico.readUInt16LE(4);
    const edges = Array.from({ length: count }, (_, index) =>
      ico.readUInt8(6 + 16 * index),
    );
    expect(edges).toEqual([16, 32]);
  });
});

describe('the share target', () => {
  const target = manifest.share_target;

  // Files only travel in a multipart POST; a GET share carries title, text and url alone.
  it('takes files as a multipart POST', () => {
    expect(target.method).toBe('POST');
    expect(target.enctype).toBe('multipart/form-data');
    expect(target.params.files).toHaveLength(1);
  });

  it('posts to the path, and under the field name, the service worker receives shares at', () => {
    expect(worker).toContain(`const SHARE_TARGET_PATH = '${target.action}';`);
    expect(worker).toContain(
      `const SHARE_FILES_FIELD = '${target.params.files[0].name}';`,
    );
  });

  // Operating systems differ in whether they match a type or an extension, so both are listed.
  it('accepts any image type, and by extension the images the picker takes', () => {
    const { accept } = target.params.files[0];
    expect(accept).toContain('image/*');
    const extensions = accept.filter((entry) => entry.startsWith('.'));
    expect(extensions).toEqual(
      expect.arrayContaining(['.jpg', '.jpeg', '.png', '.heic']),
    );
    for (const extension of extensions) {
      expect(isImageFile(new File([''], `photo${extension}`))).toBe(true);
    }
  });
});
