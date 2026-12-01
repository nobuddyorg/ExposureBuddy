// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  SIZE_STORAGE_KEY,
  normalizeSizePreference,
  readSizePreference,
  resolveQuality,
  storeSizePreference,
} from './sizePreference';

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('normalizeSizePreference', () => {
  it('takes each of the four sizes as stored', () => {
    for (const quality of ['low', 'standard', 'high', 'original'])
      expect(normalizeSizePreference(quality)).toBe(quality);
  });

  it('leaves the choice to the device for nothing stored or anything else', () => {
    expect(normalizeSizePreference(null)).toBe('device');
    expect(normalizeSizePreference('')).toBe('device');
    expect(normalizeSizePreference('huge')).toBe('device');
    expect(normalizeSizePreference('device')).toBe('device');
  });
});

describe('resolveQuality', () => {
  it('takes the chosen size over the device default, and the default until one is chosen', () => {
    expect(resolveQuality('low', 'original')).toBe('low');
    expect(resolveQuality('device', 'high')).toBe('high');
  });
});

describe('reading and storing the choice', () => {
  it('stores the chosen size under its key and reads it back', () => {
    expect(readSizePreference()).toBe('device');
    storeSizePreference('high');
    expect(localStorage.getItem(SIZE_STORAGE_KEY)).toBe('high');
    expect(SIZE_STORAGE_KEY).toBe('output-size');
    expect(readSizePreference()).toBe('high');
  });

  it('leaves the choice to the device, and throws nothing, where site data is blocked', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError');
    });
    expect(() => storeSizePreference('low')).not.toThrow();
    expect(readSizePreference()).toBe('device');
  });
});
