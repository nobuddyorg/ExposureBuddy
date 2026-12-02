import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type { CompositeParams } from '../types';
import {
  DEFAULT_COMPOSITE_PARAMS,
  clampCompositeParams,
  defaultCompositeParams,
  MAX_GHOST_BLUR,
  openingCompositeParams,
  trailCompositeParams,
} from './compositeParams';
import { GHOSTS_EVERYWHERE, presetMask } from './ghostMask';

describe('clampCompositeParams', () => {
  it('keeps a known background and falls back to the default for an unknown one', () => {
    const params = { ...DEFAULT_COMPOSITE_PARAMS };
    expect(
      clampCompositeParams({ ...params, background: 'clipped' }).background,
    ).toBe('clipped');
    expect(
      clampCompositeParams({
        ...params,
        background: 'nonsense' as CompositeParams['background'],
      }).background,
    ).toBe(DEFAULT_COMPOSITE_PARAMS.background);
  });

  it('keeps values already in range', () => {
    expect(clampCompositeParams(DEFAULT_COMPOSITE_PARAMS)).toEqual(
      DEFAULT_COMPOSITE_PARAMS,
    );
    const edge = {
      background: 'median' as const,
      ghostStrength: 1,
      ghostBlur: MAX_GHOST_BLUR,
      glow: 0,
      trails: false,
      trail: 1,
      ghostMask: GHOSTS_EVERYWHERE,
    };
    expect(clampCompositeParams(edge)).toEqual(edge);
  });

  it('clamps strength and glow to [0, 1] and the blur to [0, 128]', () => {
    expect(
      clampCompositeParams({
        background: 'median' as const,
        ghostStrength: 1.5,
        ghostBlur: 200,
        glow: -1,
        trails: false,
        trail: 1,
        ghostMask: GHOSTS_EVERYWHERE,
      }),
    ).toEqual({
      background: 'median' as const,
      ghostStrength: 1,
      ghostBlur: 128,
      glow: 0,
      trails: false,
      trail: 1,
      ghostMask: GHOSTS_EVERYWHERE,
    });
    expect(
      clampCompositeParams({
        background: 'median' as const,
        ghostStrength: -0.2,
        ghostBlur: -3,
        glow: 7,
        trails: false,
        trail: 1,
        ghostMask: GHOSTS_EVERYWHERE,
      }),
    ).toEqual({
      background: 'median' as const,
      ghostStrength: 0,
      ghostBlur: 0,
      glow: 1,
      trails: false,
      trail: 1,
      ghostMask: GHOSTS_EVERYWHERE,
    });
  });

  it('rounds the blur radius to whole pixels', () => {
    expect(
      clampCompositeParams({
        background: 'median' as const,
        ghostStrength: 0.5,
        ghostBlur: 2.5,
        glow: 0,
        trails: false,
        trail: 1,
        ghostMask: GHOSTS_EVERYWHERE,
      }).ghostBlur,
    ).toBe(3);
    expect(
      clampCompositeParams({
        background: 'median' as const,
        ghostStrength: 0.5,
        ghostBlur: 2.4,
        glow: 0,
        trails: false,
        trail: 1,
        ghostMask: GHOSTS_EVERYWHERE,
      }).ghostBlur,
    ).toBe(2);
  });

  it('clamps the trail length to [0, 1] and replaces NaN with a full trail', () => {
    const base = { ...DEFAULT_COMPOSITE_PARAMS };
    expect(clampCompositeParams({ ...base, trail: 3 }).trail).toBe(1);
    expect(clampCompositeParams({ ...base, trail: -1 }).trail).toBe(0);
    expect(clampCompositeParams({ ...base, trail: 0.4 }).trail).toBe(0.4);
    expect(clampCompositeParams({ ...base, trail: NaN }).trail).toBe(1);
  });

  it('keeps light trails on only for a true switch', () => {
    const base = { ...DEFAULT_COMPOSITE_PARAMS };
    expect(clampCompositeParams({ ...base, trails: true }).trails).toBe(true);
    expect(clampCompositeParams({ ...base, trails: false }).trails).toBe(false);
    // A value from outside the type, as a stored or hand-made params object could carry.
    const odd = { ...base, trails: 'yes' } as unknown as typeof base;
    expect(clampCompositeParams(odd).trails).toBe(false);
  });

  it('replaces NaN with the default, field by field', () => {
    expect(
      clampCompositeParams({
        background: 'median' as const,
        ghostStrength: NaN,
        ghostBlur: NaN,
        glow: NaN,
        trails: false,
        trail: 1,
        ghostMask: GHOSTS_EVERYWHERE,
      }),
    ).toEqual(DEFAULT_COMPOSITE_PARAMS);
    expect(
      clampCompositeParams({
        background: 'median' as const,
        ghostStrength: NaN,
        ghostBlur: 2,
        glow: 0.1,
        trails: false,
        trail: 1,
        ghostMask: GHOSTS_EVERYWHERE,
      }),
    ).toEqual({
      background: 'median' as const,
      ghostStrength: DEFAULT_COMPOSITE_PARAMS.ghostStrength,
      ghostBlur: 2,
      glow: 0.1,
      trails: false,
      trail: 1,
      ghostMask: GHOSTS_EVERYWHERE,
    });
  });
});

describe('clampCompositeParams, ghost mask', () => {
  it('passes the painted mask through as it is', () => {
    const painted = presetMask({ width: 3, height: 2 }, 'top');
    expect(
      clampCompositeParams({ ...DEFAULT_COMPOSITE_PARAMS, ghostMask: painted })
        .ghostMask,
    ).toBe(painted);
  });
});

describe('defaultCompositeParams', () => {
  it('opens a settled burst with the classic look: 60 % ghosts, 4 px of blur per 1600 px, 25 % glow', () => {
    expect(defaultCompositeParams({ frameCount: 10, longEdge: 1600 })).toEqual({
      background: 'median' as const,
      ghostStrength: 0.6,
      ghostBlur: 4,
      glow: 0.25,
      trails: false,
      trail: 1,
      ghostMask: GHOSTS_EVERYWHERE,
    });
    expect(defaultCompositeParams({ frameCount: 40, longEdge: 1600 })).toEqual({
      background: 'median' as const,
      ghostStrength: 0.6,
      ghostBlur: 4,
      glow: 0.25,
      trails: false,
      trail: 1,
      ghostMask: GHOSTS_EVERYWHERE,
    });
  });

  it('makes the ghosts fainter and softer the fewer frames there are', () => {
    expect(defaultCompositeParams({ frameCount: 8, longEdge: 1600 })).toEqual({
      background: 'median' as const,
      ghostStrength: 0.48,
      ghostBlur: 5,
      glow: 0.25,
      trails: false,
      trail: 1,
      ghostMask: GHOSTS_EVERYWHERE,
    });
    expect(defaultCompositeParams({ frameCount: 4, longEdge: 1600 })).toEqual({
      background: 'median' as const,
      ghostStrength: 0.25,
      ghostBlur: 10,
      glow: 0.25,
      trails: false,
      trail: 1,
      ghostMask: GHOSTS_EVERYWHERE,
    });
  });

  it('stops at 25 % ghosts and three times the blur, however few the frames', () => {
    expect(defaultCompositeParams({ frameCount: 2, longEdge: 1600 })).toEqual({
      background: 'median' as const,
      ghostStrength: 0.25,
      ghostBlur: 12,
      glow: 0.25,
      trails: false,
      trail: 1,
      ghostMask: GHOSTS_EVERYWHERE,
    });
  });

  it('scales the blur with the image, up to the compositor limit', () => {
    expect(
      defaultCompositeParams({ frameCount: 10, longEdge: 800 }).ghostBlur,
    ).toBe(2);
    expect(
      defaultCompositeParams({ frameCount: 2, longEdge: 100_000 }).ghostBlur,
    ).toBe(MAX_GHOST_BLUR);
  });

  it('never gets stronger or sharper as frames are taken away', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 2, max: 100 }),
        fc.integer({ min: 100, max: 8000 }),
        (frameCount, longEdge) => {
          const fewer = defaultCompositeParams({ frameCount, longEdge });
          const more = defaultCompositeParams({
            frameCount: frameCount + 1,
            longEdge,
          });
          expect(fewer.ghostStrength).toBeLessThanOrEqual(more.ghostStrength);
          expect(fewer.ghostBlur).toBeGreaterThanOrEqual(more.ghostBlur);
        },
      ),
    );
  });
});

describe('trailCompositeParams', () => {
  it('shows the trails whole and smears nothing over them, keeping the background and the look', () => {
    const defaults = defaultCompositeParams({ frameCount: 4, longEdge: 1600 });
    expect(
      trailCompositeParams({
        ...defaults,
        background: 'mode',
        trails: true,
        trail: 0.3,
      }),
    ).toEqual({
      background: 'mode',
      ghostStrength: 1,
      ghostBlur: 0,
      glow: 0,
      trails: true,
      trail: 1,
      ghostMask: GHOSTS_EVERYWHERE,
    });
  });
});

describe('openingCompositeParams', () => {
  const defaults = defaultCompositeParams({ frameCount: 12, longEdge: 1600 });

  it('opens the trails as they are', () => {
    expect(
      openingCompositeParams(defaults, { removed: true, trailed: true }),
    ).toEqual(trailCompositeParams(defaults));
  });

  it('opens on the background alone once the movers are removed, keeping the rest of the look', () => {
    expect(
      openingCompositeParams(defaults, { removed: true, trailed: false }),
    ).toEqual({ ...defaults, ghostStrength: 0, glow: 0 });
  });

  it('opens the classic look on the defaults', () => {
    expect(
      openingCompositeParams(defaults, { removed: false, trailed: false }),
    ).toBe(defaults);
  });
});
