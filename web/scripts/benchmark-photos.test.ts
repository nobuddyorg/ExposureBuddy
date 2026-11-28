import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  decryptDirectory,
  encryptDirectory,
  newKey,
  open,
  parseKey,
  seal,
} from './benchmark-photos.mjs';

const key = parseKey('00'.repeat(31) + '01');
const otherKey = parseKey('00'.repeat(31) + '02');

describe('seal and open', () => {
  it('gives back any bytes it sealed', () => {
    fc.assert(
      fc.property(fc.uint8Array({ maxLength: 512 }), (bytes) => {
        const plain = Buffer.from(bytes);
        expect(open(key, seal(key, plain)).equals(plain)).toBe(true);
      }),
    );
  });

  it('seals the same photo to the same bytes, so an unchanged photo is no change in git', () => {
    const plain = Buffer.from('a photo');
    expect(seal(key, plain).equals(seal(key, plain))).toBe(true);
  });

  it('does not contain the photo', () => {
    const plain = Buffer.from('a photo with people in it');
    expect(seal(key, plain).includes(plain)).toBe(false);
  });

  it('refuses another key', () => {
    expect(() => open(otherKey, seal(key, Buffer.from('a photo')))).toThrow();
  });

  it('refuses a sealed file whose tag was shortened', () => {
    const sealed = seal(key, Buffer.from('a photo'));
    const shortTag = Buffer.concat([
      sealed.subarray(0, 12 + 8),
      sealed.subarray(12 + 16),
    ]);
    expect(() => open(key, shortTag)).toThrow();
  });

  it('refuses a sealed file that was changed', () => {
    const sealed = seal(key, Buffer.from('a photo'));
    sealed[sealed.length - 1] ^= 1;
    expect(() => open(key, sealed)).toThrow();
  });
});

describe('the key file', () => {
  it('holds a key parseKey accepts, different every time', () => {
    expect(parseKey(newKey())).toHaveLength(32);
    expect(newKey()).not.toBe(newKey());
  });

  it('is refused when it is not 32 bytes of hex', () => {
    expect(() => parseKey('abcd')).toThrow(RangeError);
  });
});

describe('encryptDirectory and decryptDirectory', () => {
  it('carry a folder of photos through sealed files and back, folders kept', () => {
    const root = mkdtempSync(join(tmpdir(), 'photos-'));
    const plainDirectory = join(root, 'plain');
    const sealedDirectory = join(root, 'sealed');
    const restored = join(root, 'restored');
    mkdirSync(join(plainDirectory, 'burst'), { recursive: true });
    writeFileSync(join(plainDirectory, 'one.jpg'), 'first');
    writeFileSync(join(plainDirectory, 'burst', 'two.jpg'), 'second');

    const sealedNames = encryptDirectory(key, {
      plainDirectory,
      sealedDirectory,
    });
    const restoredNames = decryptDirectory(key, {
      plainDirectory: restored,
      sealedDirectory,
    });

    expect(sealedNames).toEqual([join('burst', 'two.jpg'), 'one.jpg']);
    expect(restoredNames).toEqual(sealedNames);
    expect(readdirSync(sealedDirectory).sort()).toEqual([
      'burst',
      'one.jpg.enc',
    ]);
    expect(readFileSync(join(restored, 'one.jpg'), 'utf8')).toBe('first');
    expect(readFileSync(join(restored, 'burst', 'two.jpg'), 'utf8')).toBe(
      'second',
    );
  });

  it('leave files that are not sealed photos alone, and an absent folder is no photos', () => {
    const root = mkdtempSync(join(tmpdir(), 'photos-'));
    const sealedDirectory = join(root, 'sealed');
    mkdirSync(sealedDirectory);
    writeFileSync(join(sealedDirectory, 'README.md'), 'not a photo');
    const folders = { plainDirectory: join(root, 'plain'), sealedDirectory };

    expect(decryptDirectory(key, folders)).toEqual([]);
    expect(encryptDirectory(key, folders)).toEqual([]);
  });
});
