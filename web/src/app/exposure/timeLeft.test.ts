import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  followPace,
  millisecondsLeft,
  MIN_ADVANCES,
  type PaceReport,
  type StepPace,
} from './timeLeft';

/** The pace after every report in turn, from nothing. */
function paceOf(reports: readonly PaceReport[]): StepPace {
  let pace: StepPace | undefined;
  for (const report of reports) pace = followPace(pace, report);
  if (!pace) throw new Error('no reports');
  return pace;
}

/** Reports of `step` at `done` = from, from + 1, … to, one every `every` ms from `startAt`. */
function steady(
  step: string,
  { from, to, total, every, startAt = 0 }: Record<string, number>,
): PaceReport[] {
  return Array.from({ length: to - from + 1 }, (_, offset) => ({
    step,
    done: from + offset,
    total,
    at: startAt + offset * every,
  }));
}

describe('followPace', () => {
  it('starts a pace at the first report', () => {
    expect(
      followPace(undefined, { step: 'a', done: 2, total: 9, at: 50 }),
    ).toEqual({
      step: 'a',
      total: 9,
      startDone: 2,
      startAt: 50,
      done: 2,
      at: 50,
      advances: 0,
    });
  });

  it('counts each report that moves the count on, and keeps where the step began', () => {
    const pace = paceOf(steady('a', { from: 0, to: 4, total: 10, every: 100 }));
    expect(pace).toEqual({
      step: 'a',
      total: 10,
      startDone: 0,
      startAt: 0,
      done: 4,
      at: 400,
      advances: 4,
    });
  });

  it('does not count a report that repeats the count, but keeps its time', () => {
    const pace = paceOf([
      { step: 'a', done: 0, total: 10, at: 0 },
      { step: 'a', done: 1, total: 10, at: 100 },
      { step: 'a', done: 1, total: 10, at: 250 },
    ]);
    expect(pace).toMatchObject({ startAt: 0, done: 1, at: 250, advances: 1 });
  });

  it.each([
    ['a new step', { step: 'b', done: 5, total: 10, at: 900 }],
    ['a new total', { step: 'a', done: 5, total: 12, at: 900 }],
    ['a count that went back', { step: 'a', done: 1, total: 10, at: 900 }],
  ])('starts afresh on %s', (_, report) => {
    const before = paceOf(steady('a', { from: 0, to: 4, total: 10, every: 1 }));
    expect(followPace(before, report)).toEqual({
      step: report.step,
      total: report.total,
      startDone: report.done,
      startAt: 900,
      done: report.done,
      at: 900,
      advances: 0,
    });
  });
});

describe('millisecondsLeft', () => {
  it('has no estimate until a few items are done', () => {
    const reports = steady('a', {
      from: 0,
      to: MIN_ADVANCES,
      total: 10,
      every: 100,
    });
    expect(millisecondsLeft(paceOf(reports.slice(0, -1)))).toBeUndefined();
    expect(millisecondsLeft(paceOf(reports))).toBe(700);
  });

  it('takes the pace from the first report of the step, not from zero', () => {
    // The step was first seen at 4 of 10 at 1 s; three more took 3 s, so the last three take 3 s more.
    const pace = paceOf(
      steady('a', { from: 4, to: 7, total: 10, every: 1000, startAt: 1000 }),
    );
    expect(millisecondsLeft(pace)).toBe(3000);
  });

  it('follows a pace that changes: the time so far over the items so far', () => {
    const pace = paceOf([
      { step: 'a', done: 0, total: 8, at: 0 },
      { step: 'a', done: 1, total: 8, at: 100 },
      { step: 'a', done: 2, total: 8, at: 200 },
      { step: 'a', done: 4, total: 8, at: 1000 },
    ]);
    expect(millisecondsLeft(pace)).toBe(1000);
  });

  it('has none once every item is done', () => {
    const pace = paceOf(steady('a', { from: 0, to: 5, total: 5, every: 100 }));
    expect(millisecondsLeft(pace)).toBeUndefined();
  });

  it('is the items left times the time per item at a steady pace', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 50 }),
        fc.integer({ min: MIN_ADVANCES, max: 50 }),
        fc.integer({ min: 1, max: 50 }),
        fc.integer({ min: 1, max: 5000 }),
        (from, steps, left, every) => {
          const to = from + steps;
          const pace = paceOf(
            steady('a', { from, to, total: to + left, every }),
          );
          expect(millisecondsLeft(pace)).toBeCloseTo(left * every, 6);
        },
      ),
    );
  });
});
