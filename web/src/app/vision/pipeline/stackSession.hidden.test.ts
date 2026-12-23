import { describe, expect, it } from 'vitest';

import {
  pixelOf,
  paintRect,
  flatBanded,
  rectSpans,
  type Rgb,
} from '../stack/synthetic.test-support';
import type {
  AlignedFrame,
  CompositeParams,
  GrayImage,
  RgbaImage,
} from '../types';
import { emptySmearSum } from '../effects/smear';
import { createStackSession } from './stackSession';
import { GHOSTS_EVERYWHERE } from '../stack/ghostMask';

const SIZE = { width: 4, height: 4 };
const ALL_ROWS = { start: 0, end: 4 };
const SCENE: Rgb = [100, 100, 100];
const PERSON: Rgb = [240, 20, 20];
const MEDIAN: CompositeParams = {
  background: 'median',
  ghostStrength: 0,
  ghostBlur: 0,
  glow: 0,
  trails: false,
  trail: 1,
  ghostMask: GHOSTS_EVERYWHERE,
};

const reference = (): RgbaImage => ({
  ...SIZE,
  data: Uint8ClampedArray.from({ length: 64 }, (_, i) =>
    i % 4 === 3 ? 255 : 100,
  ),
});

function frame(color: Rgb): AlignedFrame {
  return {
    image: flatBanded(SIZE, color),
    spans: rectSpans(SIZE, { x: 0, y: 0, ...SIZE }),
  };
}

const everywhere: GrayImage = { ...SIZE, data: new Uint8Array(16).fill(255) };
const nowhere: GrayImage = { ...SIZE, data: new Uint8Array(16) };

// The reference shows the scene, two frames a person: the plain median is not the scene (exposure matching shifts it, so tests compare, not hard-code).
function burst() {
  const session = createStackSession();
  session.addReference(reference(), 4);
  session.addFrame(1, frame(PERSON));
  session.addFrame(2, frame(PERSON));
  return session;
}

function medianAt(session: ReturnType<typeof burst>): number[] {
  session.crop();
  session.stackRows(ALL_ROWS);
  const image = session.render(MEDIAN);
  return Array.from(image.data.subarray(0, 3));
}

describe('createStackSession, masks', () => {
  it('leaves the frames with a person out of the background once every frame has a mask', () => {
    const session = burst();
    session.addMask('reference', nowhere);
    session.addMask(1, everywhere);
    session.addMask(2, everywhere);
    expect(medianAt(session)).toEqual([...SCENE]);
  });

  it('ignores the masks while one frame has none', () => {
    const session = burst();
    session.addMask('reference', nowhere);
    session.addMask(1, everywhere);
    expect(medianAt(session)).toEqual(medianAt(burst()));
    expect(medianAt(burst())).not.toEqual([...SCENE]);
  });

  it('forgets the mask of a dropped frame, so the others count again', () => {
    const session = burst();
    session.addMask('reference', nowhere);
    session.addMask(1, everywhere);
    session.addMask(2, everywhere);
    session.dropFrame(2);
    // Reference (scene) and frame 1 (person, masked) remain: only the reference is visible.
    expect(medianAt(session)).toEqual([...SCENE]);
  });

  it("does not use a dropped frame's mask for the frames that are left", () => {
    const session = burst();
    session.addMask('reference', nowhere);
    session.addMask(2, everywhere);
    session.dropFrame(1);
    // Frame 1 is gone; the reference and frame 2 each have a mask, and frame 2 is hidden.
    expect(medianAt(session)).toEqual([...SCENE]);
    expect(pixelOf(frame(SCENE).image, 0, 0)).toEqual([...SCENE]);
  });

  it('forgets every mask on dispose', () => {
    const session = burst();
    session.addMask('reference', nowhere);
    session.dispose();
    const next = burst();
    expect(medianAt(next)).not.toEqual([...SCENE]);
  });

  it('fills a pixel every frame shows a mover on from the colours around it', () => {
    const session = createStackSession();
    session.addReference(reference(), 4);
    session.addFrame(1, frame(PERSON));
    // Every frame is hidden in the same pixel; the rest of the picture is clear.
    const oneSpot: GrayImage = { ...SIZE, data: new Uint8Array(16) };
    oneSpot.data[1 * 4 + 1] = 255;
    session.addMask('reference', oneSpot);
    session.addMask(1, oneSpot);
    session.crop();
    session.stackRows(ALL_ROWS);
    const image = session.render(MEDIAN);
    const at = (x: number, y: number) =>
      Array.from(image.data.subarray((y * 4 + x) * 4, (y * 4 + x) * 4 + 3));
    // The neighbours are the plain two-frame median; the hole takes their colour, not a mix of person and scene.
    expect(at(1, 1)).toEqual(at(2, 1));
  });

  it('replaces a mover every frame shows on the same pixel with the scene around it', () => {
    const session = createStackSession();
    const withPerson = reference();
    withPerson.data.set(PERSON, (1 * 4 + 1) * 4);
    session.addReference(withPerson, 4);
    const personToo = frame(SCENE);
    paintRect(personToo.image, { x: 1, y: 1, width: 1, height: 1 }, PERSON);
    session.addFrame(1, personToo);
    const oneSpot: GrayImage = { ...SIZE, data: new Uint8Array(16) };
    oneSpot.data[1 * 4 + 1] = 255;
    session.addMask('reference', oneSpot);
    session.addMask(1, oneSpot);
    session.crop();
    session.stackRows(ALL_ROWS);
    const image = session.render(MEDIAN);
    expect(Array.from(image.data.subarray(5 * 4, 5 * 4 + 3))).toEqual([
      ...SCENE,
    ]);
  });

  it('counts the pixels every frame hides as the rows are stacked, and keeps the count once they are filled', () => {
    const session = createStackSession();
    session.addReference(reference(), 4);
    session.addFrame(1, frame(PERSON));
    const oneSpot: GrayImage = { ...SIZE, data: new Uint8Array(16) };
    oneSpot.data[1 * 4 + 1] = 255;
    const twoSpots: GrayImage = { ...oneSpot, data: oneSpot.data.slice() };
    twoSpots.data[2 * 4 + 2] = 255;
    session.addMask('reference', oneSpot);
    session.addMask(1, twoSpots);
    session.crop();
    expect(session.unseenPixels()).toBe(0);
    session.stackRows({ start: 0, end: 1 });
    expect(session.unseenPixels()).toBe(0);
    session.stackRows({ start: 1, end: 4 });
    expect(session.unseenPixels()).toBe(1);
    session.render(MEDIAN);
    expect(session.unseenPixels()).toBe(1);
  });

  describe('the unseen area', () => {
    const oneSpot = (): GrayImage => {
      const spot: GrayImage = { ...SIZE, data: new Uint8Array(16) };
      spot.data[1 * 4 + 1] = 255;
      return spot;
    };
    function stackedWithHole() {
      const session = createStackSession();
      session.addReference(reference(), 4);
      session.addFrame(1, frame(PERSON));
      session.addMask('reference', oneSpot());
      session.addMask(1, oneSpot());
      session.crop();
      session.stackRows(ALL_ROWS);
      return session;
    }

    it('is handed over filled from its surroundings, with where it is, as the first render would fill it', () => {
      const session = stackedWithHole();
      const { image, holes } = session.takeUnseen();
      expect(holes).toEqual(oneSpot());
      const rendered = stackedWithHole().render(MEDIAN);
      expect(image).toEqual(rendered);
      expect(session.render(MEDIAN)).toEqual(rendered);
    });

    it('is handed over once, and not without masks', () => {
      const session = stackedWithHole();
      session.takeUnseen();
      expect(() => session.takeUnseen()).toThrow(
        'There is no unseen area left to take.',
      );
      const plain = burst();
      plain.crop();
      plain.stackRows(ALL_ROWS);
      expect(() => plain.takeUnseen()).toThrow(
        'There is no unseen area left to take.',
      );
    });

    it('takes a fill made elsewhere as its median background', () => {
      const session = stackedWithHole();
      const { image } = session.takeUnseen();
      // Flat, so the smoothing of a noisy stack at the first render leaves it as it is.
      const filled = {
        ...image,
        data: image.data.map((value, at) => (at % 4 === 3 ? value : 7)),
      };
      session.adoptFill(filled);
      expect(session.render(MEDIAN)).toEqual(filled);
    });

    it('takes a fill only after handing the area over, and only of the size of the crop', () => {
      const session = stackedWithHole();
      const image = session.render(MEDIAN);
      const early = stackedWithHole();
      expect(() => early.adoptFill(image)).toThrow(
        'The unseen area must be taken before a fill.',
      );
      expect(() =>
        session.adoptFill({ ...image, width: image.width - 1 }),
      ).toThrow('A fill must have the size of the crop.');
      expect(() =>
        session.adoptFill({ ...image, height: image.height - 1 }),
      ).toThrow('A fill must have the size of the crop.');
    });
  });

  it('gives the same picture whatever order the frames and their masks arrived in', () => {
    // Two frames as far from their median as each other, and too far apart to be averaged: the earlier photo has to win.
    const size = { width: 32, height: 32 };
    const spot = 5 * size.width + 5;
    const plain = new Uint8ClampedArray(32 * 32 * 4).fill(100);
    const spotted = (level: number): AlignedFrame => {
      const image = flatBanded(size, SCENE);
      paintRect(image, { x: 5, y: 5, width: 1, height: 1 }, [
        level,
        level,
        level,
      ]);
      return { image, spans: rectSpans(size, { x: 0, y: 0, ...size }) };
    };
    const onSpot: GrayImage = { ...size, data: new Uint8Array(32 * 32) };
    onSpot.data[spot] = 255;
    const clear: GrayImage = { ...size, data: new Uint8Array(32 * 32) };
    const levels = [80, 120, 240];
    const masks = [clear, clear, onSpot];
    const arriving = (order: readonly number[]) => {
      const session = createStackSession();
      session.addReference({ ...size, data: plain.slice() }, size.height);
      session.addMask('reference', onSpot);
      for (const index of order) {
        session.addFrame(index, spotted(levels[index]));
        session.addMask(index, masks[index]);
      }
      session.crop();
      session.stackRows({ start: 0, end: size.height });
      return session.render(MEDIAN).data[spot * 4];
    };
    expect(arriving([0, 1, 2])).toBe(80);
    expect(arriving([2, 1, 0])).toBe(80);
    expect(arriving([1, 2, 0])).toBe(80);
  });

  it('counts no unseen pixel without masks', () => {
    const session = burst();
    session.crop();
    session.stackRows(ALL_ROWS);
    expect(session.unseenPixels()).toBe(0);
  });

  it('leaves the median alone when no masks were given', () => {
    const session = burst();
    expect(medianAt(session)).toEqual(medianAt(burst()));
  });

  it('draws the trails over the long exposure, cropped to what every frame covers, as far as the trail slider says', () => {
    const session = burst();
    session.crop();
    session.stackRows(ALL_ROWS);
    const sum = emptySmearSum(SIZE);
    sum.coverage.fill(1);
    sum.colour.fill(77);
    session.setTrail(sum, 1);
    const everything: CompositeParams = {
      ...MEDIAN,
      ghostStrength: 1,
      trail: 1,
    };
    const first = (params: CompositeParams) =>
      Array.from(session.render(params).data.subarray(0, 3));
    expect(first(everything)).toEqual([77, 77, 77]);
    expect(first({ ...everything, trail: 0 })).not.toEqual([77, 77, 77]);
  });
});
