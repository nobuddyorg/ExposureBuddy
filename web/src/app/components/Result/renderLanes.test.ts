import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  IDLE_QUEUE,
  OPENING_DRAWN,
  finish,
  isFinal,
  offer,
  replaces,
  type Drawn,
  type RenderQueue,
} from './renderLanes';

const preview = (version: number): Drawn => ({ version, lane: 'preview' });
const full = (version: number): Drawn => ({ version, lane: 'full' });

describe('replaces', () => {
  it('lets a later change in, a preview or the full size alike', () => {
    expect(replaces(full(2), preview(3))).toBe(true);
    expect(replaces(preview(2), full(3))).toBe(true);
    expect(replaces(OPENING_DRAWN, preview(1))).toBe(true);
  });

  it('keeps an earlier change out, whatever its size', () => {
    expect(replaces(preview(3), full(2))).toBe(false);
    expect(replaces(preview(3), preview(2))).toBe(false);
  });

  it('lets the full size of the change shown replace its preview, but never the other way round', () => {
    expect(replaces(preview(4), full(4))).toBe(true);
    expect(replaces(full(4), preview(4))).toBe(false);
    expect(replaces(full(4), full(4))).toBe(false);
    expect(replaces(preview(4), preview(4))).toBe(false);
  });

  it('never lets two pictures replace each other', () => {
    const drawn = fc.record({
      version: fc.integer({ min: 0, max: 5 }),
      lane: fc.constantFrom('preview' as const, 'full' as const),
    });
    fc.assert(
      fc.property(drawn, drawn, (a, b) => {
        expect(replaces(a, b) && replaces(b, a)).toBe(false);
      }),
    );
  });
});

describe('isFinal', () => {
  it('is the full size of the latest change only', () => {
    expect(isFinal(OPENING_DRAWN, 0)).toBe(true);
    expect(isFinal(full(3), 3)).toBe(true);
    expect(isFinal(preview(3), 3)).toBe(false);
    expect(isFinal(full(2), 3)).toBe(false);
  });
});

describe('offer and finish', () => {
  it('starts a render at once on an idle queue', () => {
    expect(offer(IDLE_QUEUE, 'a')).toEqual({
      queue: { busy: true, waiting: [] },
      start: ['a'],
    });
  });

  it('keeps only the newest of the renders asked for while one is in flight', () => {
    const busy = offer(IDLE_QUEUE as RenderQueue<string>, 'a').queue;
    const once = offer(busy, 'b');
    expect(once).toEqual({ queue: { busy: true, waiting: ['b'] }, start: [] });
    expect(offer(once.queue, 'c')).toEqual({
      queue: { busy: true, waiting: ['c'] },
      start: [],
    });
  });

  it('starts what waited when the render in flight is done, else goes idle', () => {
    const busy = offer(IDLE_QUEUE as RenderQueue<string>, 'a').queue;
    const waiting = offer(busy, 'b').queue;
    const next = finish(waiting);
    expect(next).toEqual({ queue: { busy: true, waiting: [] }, start: ['b'] });
    expect(finish(next.queue)).toEqual({ queue: IDLE_QUEUE, start: [] });
  });
});
