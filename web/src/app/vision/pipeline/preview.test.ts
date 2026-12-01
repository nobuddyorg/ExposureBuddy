import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  MAX_PREVIEW_LONG_EDGE,
  MIN_PREVIEW_LONG_EDGE,
  PREVIEW_BYTES_PER_PIXEL,
  PREVIEW_SCENES,
  previewLongEdge,
  previewPeakBytes,
  wantsPreview,
} from './preview';

describe('previewLongEdge', () => {
  it("is the window's shorter side between 480 and 960, rounded", () => {
    expect(previewLongEdge(915)).toBe(915);
    expect(previewLongEdge(700.4)).toBe(700);
    expect(previewLongEdge(MIN_PREVIEW_LONG_EDGE)).toBe(480);
    expect(previewLongEdge(MAX_PREVIEW_LONG_EDGE)).toBe(960);
  });

  it('stays within the bounds for a tiny or a huge window', () => {
    expect(previewLongEdge(0)).toBe(480);
    expect(previewLongEdge(479)).toBe(480);
    expect(previewLongEdge(961)).toBe(960);
    expect(previewLongEdge(3840)).toBe(960);
  });
});

describe('wantsPreview', () => {
  it('takes a preview of at most 70 % of the long edge, about half the pixels, not one that saves less', () => {
    expect(wantsPreview(960, 4000)).toBe(true);
    expect(wantsPreview(960, 1600)).toBe(true);
    expect(wantsPreview(7, 10)).toBe(true);
    expect(wantsPreview(701, 1000)).toBe(false);
    expect(wantsPreview(1000, 1428)).toBe(false);
    expect(wantsPreview(1000, 1429)).toBe(true);
    expect(wantsPreview(960, 960)).toBe(false);
    expect(wantsPreview(960, 640)).toBe(false);
  });

  it('never wants a preview larger than the output', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 5000 }),
        fc.integer({ min: 1, max: 5000 }),
        (preview, output) => {
          if (wantsPreview(preview, output))
            expect(preview).toBeLessThan(output);
        },
      ),
    );
  });
});

describe('previewPeakBytes', () => {
  it('counts the photo, the mask, the kept scenes and a smoke render at the largest preview', () => {
    expect(PREVIEW_SCENES).toBe(3);
    expect(PREVIEW_BYTES_PER_PIXEL).toBe(121);
    expect(previewPeakBytes({ width: 4032, height: 3024 })).toBe(
      960 * 720 * 121,
    );
    expect(previewPeakBytes({ width: 2252, height: 4000 })).toBe(
      540 * 960 * 121,
    );
  });

  it('takes a photo smaller than the largest preview at its own size', () => {
    expect(previewPeakBytes({ width: 640, height: 480 })).toBe(640 * 480 * 121);
  });
});
