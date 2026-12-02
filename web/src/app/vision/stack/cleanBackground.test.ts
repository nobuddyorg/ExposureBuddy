import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { AGREEMENT_LEVELS, cleanPixel } from './cleanBackground';

type Rgb = readonly [number, number, number];

/** The colour cleanPixel finds over `colors`, a frame hidden where its flag is 1. */
function clean(colors: readonly Rgb[], hiddenFlags: readonly number[]): Rgb {
  const color = new Uint8Array(3);
  cleanPixel(
    {
      colors: Uint8Array.from(colors.flat()),
      hidden: Uint8Array.from(hiddenFlags),
      count: colors.length,
    },
    { scratch: new Uint8Array(colors.length), color },
  );
  return [color[0], color[1], color[2]];
}

const GROUND: Rgb = [100, 100, 100];
const PERSON: Rgb = [240, 20, 20];

const rgb = fc.tuple(
  fc.integer({ min: 0, max: 255 }),
  fc.integer({ min: 0, max: 255 }),
  fc.integer({ min: 0, max: 255 }),
);
/** At least one visible frame among one to twelve. */
const burst = fc
  .array(fc.record({ color: rgb, hidden: fc.integer({ min: 0, max: 1 }) }), {
    minLength: 1,
    maxLength: 12,
  })
  .filter((frames) => frames.some((frame) => frame.hidden === 0));

describe('cleanPixel', () => {
  it('leaves out the hidden passers-by, who are most of the frames here', () => {
    expect(
      clean(
        [PERSON, [100, 102, 98], PERSON, [104, 98, 102], PERSON],
        [1, 0, 1, 0, 1],
      ),
    ).toEqual([102, 100, 100]);
  });

  it('never mixes the channels of different frames into a colour none showed', () => {
    // The per-channel median of these three is (10, 10, 10); each frame shows one bright channel.
    const red: Rgb = [200, 10, 10];
    const green: Rgb = [10, 200, 10];
    const blue: Rgb = [10, 10, 200];
    expect(clean([red, green, blue], [0, 0, 0])).toEqual(red);
    expect(clean([green, red, blue], [0, 0, 0])).toEqual(green);
  });

  it('takes the frame nearest the median colour, not the earliest, when the frames disagree', () => {
    // Median (100, 100, 100): the person's leftover edge at the start is far from it, the ground is not.
    expect(clean([PERSON, GROUND, [104, 104, 104]], [0, 0, 0])).toEqual([
      102, 102, 102,
    ]);
  });

  it('averages the visible frames that agree with the chosen one, up to the agreement and not beyond', () => {
    const near: Rgb = [100 + AGREEMENT_LEVELS, 100, 100];
    const far: Rgb = [100 + AGREEMENT_LEVELS + 1, 100, 100];
    // Three ground frames keep the median at the ground; the fourth joins the average only within the agreement.
    expect(clean([GROUND, GROUND, GROUND, near], [0, 0, 0, 0])).toEqual([
      108, 100, 100,
    ]);
    expect(clean([GROUND, GROUND, GROUND, far], [0, 0, 0, 0])).toEqual(GROUND);
  });

  it('measures agreement over the three channels together', () => {
    const split: Rgb = [110, 110, 111];
    expect(clean([GROUND, GROUND, GROUND, split], [0, 0, 0, 0])).toEqual(
      GROUND,
    );
    const within: Rgb = [110, 110, 110];
    expect(clean([GROUND, GROUND, GROUND, within], [0, 0, 0, 0])).toEqual([
      103, 103, 103,
    ]);
  });

  it('keeps a hidden frame out of the average even when its colour agrees', () => {
    expect(clean([GROUND, [110, 100, 100], GROUND], [0, 1, 0])).toEqual(GROUND);
  });

  it('keeps a hidden frame out of the median even when it is nearest', () => {
    // Visible: 50 and 150 (median 100); the hidden frame shows exactly 100.
    const low: Rgb = [50, 50, 50];
    const high: Rgb = [150, 150, 150];
    expect(clean([high, GROUND, low], [0, 1, 0])).toEqual(high);
  });

  it('gives a tie to the earlier frame', () => {
    const low: Rgb = [50, 50, 50];
    const high: Rgb = [150, 150, 150];
    expect(clean([low, high], [0, 0])).toEqual(low);
    expect(clean([high, low], [0, 0])).toEqual(high);
  });

  it('takes the even median between the two middle values', () => {
    // Visible reds 0, 40, 100, 255: median 70, as near 40 as 100, so the earlier frame, 40, alone (60 levels from 100).
    expect(
      clean(
        [
          [0, 0, 0],
          [40, 0, 0],
          [100, 0, 0],
          [255, 0, 0],
        ],
        [0, 0, 0, 0],
      ),
    ).toEqual([40, 0, 0]);
  });

  it('reads only the first `count` frames, for the median, the nearest frame and the average', () => {
    const cleanOf = (colors: readonly Rgb[], count: number) => {
      const color = new Uint8Array(3);
      cleanPixel(
        {
          colors: Uint8Array.from(colors.flat()),
          hidden: new Uint8Array(colors.length),
          count,
        },
        { scratch: new Uint8Array(colors.length), color },
      );
      return [...color];
    };
    const low: Rgb = [50, 50, 50];
    const high: Rgb = [150, 150, 150];
    // Beyond `count`: a frame that would move the median to `high`, one nearer the median than either, one that agrees with GROUND.
    expect(cleanOf([low, high, [255, 255, 255]], 2)).toEqual([...low]);
    expect(cleanOf([low, high, GROUND], 2)).toEqual([...low]);
    expect(cleanOf([GROUND, [110, 100, 100]], 1)).toEqual([...GROUND]);
  });

  it('refuses a pixel every frame hides', () => {
    expect(() => clean([GROUND, PERSON], [1, 1])).toThrow(
      new RangeError('Every frame hides this pixel.'),
    );
  });

  it('is a visible frame’s colour when that frame agrees with no other', () => {
    fc.assert(
      fc.property(burst, (frames) => {
        const color = clean(
          frames.map((frame) => frame.color),
          frames.map((frame) => frame.hidden),
        );
        const visible = frames.filter((frame) => frame.hidden === 0);
        const lonely = visible.every((frame, index) =>
          visible.every(
            (other, otherIndex) =>
              otherIndex === index ||
              frame.color.reduce(
                (sum, value, channel) =>
                  sum + Math.abs(value - other.color[channel]),
                0,
              ) > AGREEMENT_LEVELS,
          ),
        );
        if (lonely)
          expect(visible.map((frame) => frame.color)).toContainEqual(color);
      }),
    );
  });

  it('stays, in every channel, within what the visible frames showed', () => {
    fc.assert(
      fc.property(burst, (frames) => {
        const color = clean(
          frames.map((frame) => frame.color),
          frames.map((frame) => frame.hidden),
        );
        const visible = frames.filter((frame) => frame.hidden === 0);
        for (const channel of [0, 1, 2]) {
          const values = visible.map((frame) => frame.color[channel]);
          expect(color[channel]).toBeGreaterThanOrEqual(Math.min(...values));
          expect(color[channel]).toBeLessThanOrEqual(Math.max(...values));
        }
      }),
    );
  });

  it('does not depend on what the hidden frames show', () => {
    fc.assert(
      fc.property(burst, rgb, (frames, replacement) => {
        const hiddenFlags = frames.map((frame) => frame.hidden);
        const original = clean(
          frames.map((frame) => frame.color),
          hiddenFlags,
        );
        const repainted = clean(
          frames.map((frame) =>
            frame.hidden === 1 ? replacement : frame.color,
          ),
          hiddenFlags,
        );
        expect(repainted).toEqual(original);
      }),
    );
  });

  it('is the colour itself when every visible frame shows the same', () => {
    fc.assert(
      fc.property(
        rgb,
        fc.array(fc.integer({ min: 0, max: 1 }), {
          minLength: 1,
          maxLength: 12,
        }),
        (color, flags) => {
          const hiddenFlags = [0, ...flags];
          expect(
            clean(
              hiddenFlags.map(() => color),
              hiddenFlags,
            ),
          ).toEqual(color);
        },
      ),
    );
  });
});
