import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  canZoomIn,
  canZoomOut,
  clampView,
  fitScale,
  fitView,
  FULL_SIZE,
  KEY_VIEWS,
  panBy,
  pinch,
  wheelFactor,
  zoomAt,
  zoomIn,
  zoomOut,
  zoomPercent,
  ZOOM_STEP,
  type Frame,
  type View,
} from './zoomView';

// A 2000 × 1000 picture on a 400 × 300 stage: width decides the fit, at 0.2.
const WIDE: Frame = {
  stage: { width: 400, height: 300 },
  image: { width: 2000, height: 1000 },
};
// The same picture stood up: height decides, at 0.15.
const TALL: Frame = {
  stage: { width: 400, height: 300 },
  image: { width: 1000, height: 2000 },
};
// Smaller than the stage: it never grows past 100 %.
const SMALL: Frame = {
  stage: { width: 400, height: 300 },
  image: { width: 200, height: 100 },
};

const view = (scale: number, x: number, y: number): View => ({ scale, x, y });

/** The image pixel under a stage point. */
const imagePoint = (current: View, x: number, y: number) => ({
  x: (x - current.x) / current.scale,
  y: (y - current.y) / current.scale,
});

describe('fitScale', () => {
  it('is the tighter of the two sides, and never above 100 %', () => {
    expect(fitScale(WIDE)).toBe(0.2);
    expect(fitScale(TALL)).toBe(0.15);
    expect(fitScale(SMALL)).toBe(FULL_SIZE);
  });
});

describe('fitView', () => {
  it('shows the whole picture centred', () => {
    expect(fitView(WIDE)).toEqual(view(0.2, 0, 50));
    expect(fitView(TALL)).toEqual(view(0.15, 125, 0));
    expect(fitView(SMALL)).toEqual(view(1, 100, 100));
  });
});

describe('clampView', () => {
  it('keeps the scale between the fit and 100 %', () => {
    expect(clampView(WIDE, view(0.05, 0, 50)).scale).toBe(0.2);
    expect(clampView(WIDE, view(3, -100, -100)).scale).toBe(1);
    expect(clampView(WIDE, view(0.5, -100, -100)).scale).toBe(0.5);
  });

  it('lets a picture larger than the stage move only until an edge meets the stage edge', () => {
    // At 0.5 the picture is 1000 × 500 on 400 × 300: x runs from −600 to 0, y from −200 to 0.
    expect(clampView(WIDE, view(0.5, 20, 30))).toEqual(view(0.5, 0, 0));
    expect(clampView(WIDE, view(0.5, -900, -900))).toEqual(
      view(0.5, -600, -200),
    );
    expect(clampView(WIDE, view(0.5, -321, -123))).toEqual(
      view(0.5, -321, -123),
    );
  });

  it('centres the side that fits and leaves the other where it was put', () => {
    // At 0.25 the picture is 500 × 250: wider than the stage, but not as tall.
    expect(clampView(WIDE, view(0.25, -40, -80))).toEqual(view(0.25, -40, 25));
  });

  it('centres a side exactly as long as the stage at offset zero', () => {
    expect(clampView(WIDE, view(0.2, -30, 77)).x).toBe(0);
  });
});

describe('zoomAt', () => {
  it('keeps the picture point under the anchor where it was', () => {
    const start = view(0.4, -200, -60);
    const anchor = { x: 120, y: 90 };
    const next = zoomAt(WIDE, { view: start, factor: 1.5, anchor });
    expect(next.scale).toBeCloseTo(0.6);
    const before = imagePoint(start, anchor.x, anchor.y);
    const after = imagePoint(next, anchor.x, anchor.y);
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
  });

  it('stops at 100 % and keeps the anchor point under the anchor there too', () => {
    const start = view(0.8, -500, -200);
    const anchor = { x: 200, y: 150 };
    const next = zoomAt(WIDE, { view: start, factor: 4, anchor });
    expect(next.scale).toBe(1);
    expect(imagePoint(next, 200, 150).x).toBeCloseTo(
      imagePoint(start, 200, 150).x,
    );
    expect(imagePoint(next, 200, 150).y).toBeCloseTo(
      imagePoint(start, 200, 150).y,
    );
  });

  it('zooming out past the fit lands on the whole picture, centred', () => {
    const next = zoomAt(WIDE, {
      view: view(0.5, -300, -100),
      factor: 0.01,
      anchor: { x: 10, y: 10 },
    });
    expect(next).toEqual(fitView(WIDE));
  });

  it('holds the anchored point for any zoom that stays inside the limits (property)', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0.2, max: 1, noNaN: true }),
        fc.double({ min: 0.5, max: 2, noNaN: true }),
        fc.double({ min: 0, max: 400, noNaN: true }),
        fc.double({ min: 0, max: 300, noNaN: true }),
        (scale, factor, x, y) => {
          const start = clampView(WIDE, view(scale, -x, -y));
          const next = zoomAt(WIDE, {
            view: start,
            factor,
            anchor: { x, y },
          });
          expect(next).toEqual(clampView(WIDE, next));
          const target = start.scale * factor;
          if (target < 0.2 || target > 1) return;
          const unclampedX = x - (x - start.x) * (next.scale / start.scale);
          const unclampedY = y - (y - start.y) * (next.scale / start.scale);
          // Only where no edge pulled the picture back does the anchor hold exactly.
          if (Math.abs(unclampedX - next.x) > 1e-9) return;
          if (Math.abs(unclampedY - next.y) > 1e-9) return;
          expect(imagePoint(next, x, y).x).toBeCloseTo(
            imagePoint(start, x, y).x,
          );
          expect(imagePoint(next, x, y).y).toBeCloseTo(
            imagePoint(start, x, y).y,
          );
        },
      ),
    );
  });
});

describe('panBy', () => {
  it('moves the picture by the drag, within the edges', () => {
    const start = view(0.5, -300, -100);
    expect(panBy(WIDE, { view: start, delta: { x: 40, y: -30 } })).toEqual(
      view(0.5, -260, -130),
    );
    expect(panBy(WIDE, { view: start, delta: { x: 999, y: -999 } })).toEqual(
      view(0.5, 0, -200),
    );
  });

  it('does not move a picture that fits', () => {
    const start = fitView(WIDE);
    expect(panBy(WIDE, { view: start, delta: { x: 50, y: 50 } })).toEqual(
      start,
    );
  });
});

describe('pinch', () => {
  it('scales with the spread of the fingers about their midpoint', () => {
    const start = view(0.4, -200, -50);
    const next = pinch(WIDE, {
      view: start,
      before: { first: { x: 150, y: 150 }, second: { x: 250, y: 150 } },
      after: { first: { x: 100, y: 150 }, second: { x: 300, y: 150 } },
    });
    expect(next.scale).toBeCloseTo(0.8);
    expect(imagePoint(next, 200, 150).x).toBeCloseTo(
      imagePoint(start, 200, 150).x,
    );
    expect(imagePoint(next, 200, 150).y).toBeCloseTo(
      imagePoint(start, 200, 150).y,
    );
  });

  it('follows the midpoint when the fingers move together', () => {
    const start = view(0.5, -300, -100);
    const next = pinch(WIDE, {
      view: start,
      before: { first: { x: 100, y: 100 }, second: { x: 200, y: 200 } },
      after: { first: { x: 130, y: 80 }, second: { x: 230, y: 180 } },
    });
    expect(next).toEqual(view(0.5, -270, -120));
  });

  it('measures the spread along both axes', () => {
    const start = view(0.4, -200, -50);
    const next = pinch(WIDE, {
      view: start,
      before: { first: { x: 200, y: 100 }, second: { x: 200, y: 200 } },
      after: { first: { x: 170, y: 110 }, second: { x: 230, y: 190 } },
    });
    // Spread 100 → 100: a quarter turn of the fingers is no zoom.
    expect(next.scale).toBeCloseTo(0.4);
  });

  it('treats two fingers starting on one spot as no zoom', () => {
    const start = view(0.5, -300, -100);
    const spot = { x: 200, y: 150 };
    const next = pinch(WIDE, {
      view: start,
      before: { first: spot, second: spot },
      after: { first: spot, second: spot },
    });
    expect(next).toEqual(start);
  });
});

describe('wheelFactor', () => {
  it('zooms in on a scroll up and out on a scroll down, doubling per 300 px', () => {
    expect(wheelFactor({ deltaY: -300, deltaMode: 0 })).toBe(2);
    expect(wheelFactor({ deltaY: 300, deltaMode: 0 })).toBe(0.5);
    expect(wheelFactor({ deltaY: 0, deltaMode: 0 })).toBe(1);
  });

  it('counts a line as 16 px, and a page as its raw delta', () => {
    expect(wheelFactor({ deltaY: -75, deltaMode: 1 })).toBe(16);
    expect(wheelFactor({ deltaY: -300, deltaMode: 2 })).toBe(2);
  });
});

describe('the zoom buttons', () => {
  it('step by 1.25 on the centre of the stage', () => {
    const start = view(0.4, -200, -50);
    const larger = zoomIn(WIDE, start);
    expect(larger.scale).toBeCloseTo(0.4 * ZOOM_STEP);
    expect(imagePoint(larger, 200, 150).x).toBeCloseTo(
      imagePoint(start, 200, 150).x,
    );
    expect(imagePoint(larger, 200, 150).y).toBeCloseTo(
      imagePoint(start, 200, 150).y,
    );
    const smaller = zoomOut(WIDE, start);
    expect(smaller.scale).toBeCloseTo(0.4 / ZOOM_STEP);
    expect(imagePoint(smaller, 200, 150).x).toBeCloseTo(
      imagePoint(start, 200, 150).x,
    );
  });

  it('can zoom in below 100 % and out above the fit, only', () => {
    expect(canZoomIn(view(0.99, 0, 0))).toBe(true);
    expect(canZoomIn(view(1, 0, 0))).toBe(false);
    expect(canZoomOut(WIDE, view(0.21, 0, 0))).toBe(true);
    expect(canZoomOut(WIDE, view(0.2, 0, 0))).toBe(false);
    expect(canZoomIn(fitView(SMALL))).toBe(false);
    expect(canZoomOut(SMALL, fitView(SMALL))).toBe(false);
  });

  it('shows the scale as a whole percentage', () => {
    expect(zoomPercent(view(0.2, 0, 0))).toBe(20);
    expect(zoomPercent(view(0.4567, 0, 0))).toBe(46);
    expect(zoomPercent(view(1, 0, 0))).toBe(100);
  });
});

describe('KEY_VIEWS', () => {
  const start = view(0.5, -300, -100);
  const apply = (key: string) => {
    const change = KEY_VIEWS.get(key);
    if (!change) throw new Error(`no view for ${key}`);
    return change(WIDE, start);
  };

  it('zooms with + and = in, − out, and fits with 0', () => {
    expect(apply('+')).toEqual(zoomIn(WIDE, start));
    expect(apply('=')).toEqual(zoomIn(WIDE, start));
    expect(apply('-')).toEqual(zoomOut(WIDE, start));
    expect(apply('0')).toEqual(fitView(WIDE));
  });

  it('moves the view a tenth of the stage the way the arrow points', () => {
    expect(apply('ArrowLeft')).toEqual(view(0.5, -260, -100));
    expect(apply('ArrowRight')).toEqual(view(0.5, -340, -100));
    expect(apply('ArrowUp')).toEqual(view(0.5, -300, -70));
    expect(apply('ArrowDown')).toEqual(view(0.5, -300, -130));
  });

  it('has nothing for other keys', () => {
    expect(KEY_VIEWS.get('a')).toBeUndefined();
    expect(KEY_VIEWS.size).toBe(8);
  });
});
