import { describe, expect, it, vi } from 'vitest';

import { boxBlurInPlace } from './boxBlur';
import { GHOSTS_EVERYWHERE, presetMask } from './ghostMask';
import { maskRows } from './ghostMaskRows';

vi.mock('./boxBlur', async (importOriginal) => {
  const original = await importOriginal<typeof import('./boxBlur')>();
  return { ...original, boxBlurInPlace: vi.fn(original.boxBlurInPlace) };
});

const SIZE = { width: 12, height: 8 };
const GRID = { width: 3, height: 2 };

function firstRow(fill: ReturnType<typeof maskRows>): number[] {
  const row = new Float32Array(SIZE.width);
  fill(0, row);
  return Array.from(row);
}

// Every render of a result nobody painted goes through the mask: it must cost a fill, not a feathering.
describe('maskRows work', () => {
  it('feathers no mask that holds one value everywhere', () => {
    vi.mocked(boxBlurInPlace).mockClear();
    expect(firstRow(maskRows(GHOSTS_EVERYWHERE, SIZE))).toEqual(
      Array.from({ length: SIZE.width }, () => 1),
    );
    expect(firstRow(maskRows(presetMask(GRID, 'nowhere'), SIZE))).toEqual(
      Array.from({ length: SIZE.width }, () => 0),
    );
    expect(boxBlurInPlace).not.toHaveBeenCalled();
  });

  it('feathers a painted mask', () => {
    vi.mocked(boxBlurInPlace).mockClear();
    maskRows(presetMask(GRID, 'top'), SIZE);
    expect(boxBlurInPlace).toHaveBeenCalledTimes(1);
  });
});
