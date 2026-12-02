import { describe, expect, it } from 'vitest';

import type { FrameReport } from '../../vision/types';
import type { PipelineProgress } from '../../exposure/runPipeline';
import {
  frameDetail,
  frameLabel,
  percentDone,
  progressCount,
  reusedLabel,
  stageLabel,
  timeLeftLabel,
} from './labels';

// Echoes the key with its values, so each case asserts which literal it picked.
const t = (key: string, values: Record<string, string | number> = {}) =>
  `${key}${Object.keys(values).length > 0 ? JSON.stringify(values) : ''}`;

function frame(overrides: Partial<FrameReport>): FrameReport {
  return { index: 0, status: 'pending', matches: 0, inliers: 0, ...overrides };
}

describe('stageLabel', () => {
  it.each([
    ['reference', 'progress.reference'],
    ['aligning', 'progress.aligning'],
    ['placing', 'progress.placing'],
    ['movers', 'progress.movers'],
    ['trails', 'progress.trails'],
    ['stacking', 'progress.stacking'],
    ['fill-model', 'progress.fill_model'],
    ['filling', 'progress.filling'],
    ['compositing', 'progress.compositing'],
  ] as const)('names the %s stage', (stage, key) => {
    expect(stageLabel(t, stage)).toBe(key);
  });
});

describe('reusedLabel', () => {
  it.each([
    ['aligning', 'progress.reused_aligning'],
    ['movers', 'progress.reused_movers'],
  ] as const)('names the %s step an earlier run took', (step, key) => {
    expect(reusedLabel(t, step)).toBe(key);
  });
});

describe('frameLabel', () => {
  it.each([
    ['pending', 'progress.frame_pending'],
    ['reference', 'progress.frame_reference'],
    ['aligned', 'progress.frame_aligned'],
    ['blurred', 'progress.frame_blurred'],
    ['skipped', 'progress.frame_skipped'],
    ['unreadable', 'progress.frame_unreadable'],
  ] as const)('names a %s frame', (status, key) => {
    expect(frameLabel(t, status)).toBe(key);
  });
});

describe('frameDetail', () => {
  it('reports inliers of matches for an aligned frame', () => {
    expect(
      frameDetail(t, frame({ status: 'aligned', matches: 200, inliers: 120 })),
    ).toBe('progress.frame_detail{"inliers":120,"matches":200}');
  });

  it('reports them for a skipped frame too', () => {
    expect(
      frameDetail(t, frame({ status: 'skipped', matches: 30, inliers: 3 })),
    ).toBe('progress.frame_detail{"inliers":3,"matches":30}');
  });

  it.each(['pending', 'reference', 'blurred', 'unreadable'] as const)(
    'has nothing to say about a %s frame',
    (status) => {
      expect(frameDetail(t, frame({ status, matches: 5, inliers: 5 }))).toBe(
        '',
      );
    },
  );
});

describe('percentDone', () => {
  it('rounds the fraction to a whole percentage', () => {
    expect(percentDone(1, 3)).toBe(33);
    expect(percentDone(2, 3)).toBe(67);
    expect(percentDone(3, 3)).toBe(100);
  });

  it('is empty at the start and for a zero total', () => {
    expect(percentDone(0, 5)).toBe(0);
    expect(percentDone(0, 0)).toBe(0);
  });

  it('never leaves 0–100', () => {
    expect(percentDone(7, 5)).toBe(100);
    expect(percentDone(-1, 5)).toBe(0);
  });
});

describe('progressCount', () => {
  const at = (
    stage: PipelineProgress['stage'],
    done: number,
    total: number,
  ): PipelineProgress => ({ stage, done, total, frames: [], reused: [] });

  it.each(['aligning', 'placing', 'movers', 'trails'] as const)(
    'counts photos while %s',
    (stage) => {
      expect(progressCount(t, at(stage, 3, 12))).toBe(
        'progress.count_photos{"done":3,"total":12}',
      );
    },
  );

  it('gives the share stacked as a percentage', () => {
    expect(progressCount(t, at('stacking', 1, 3))).toBe(
      'progress.count_percent{"percent":33}',
    );
  });

  it('counts the fill model in whole megabytes, rounded, once the server says how large it is', () => {
    expect(progressCount(t, at('fill-model', 1572864, 58515620))).toBe(
      'progress.model_count{"done":2,"total":56}',
    );
    expect(progressCount(t, at('fill-model', 1048576, 1048576))).toBe(
      'progress.model_count{"done":1,"total":1}',
    );
    expect(progressCount(t, at('fill-model', 0, 0))).toBe('');
  });

  it('counts the sections the learned fill has painted', () => {
    expect(progressCount(t, at('filling', 2, 5))).toBe(
      'progress.count_sections{"done":2,"total":5}',
    );
  });

  it.each(['reference', 'compositing'] as const)(
    'has no count for the %s step, which is one item',
    (stage) => {
      expect(progressCount(t, at(stage, 0, 1))).toBe('');
    },
  );
});

describe('timeLeftLabel', () => {
  it.each([
    [0, 5],
    [1, 5],
    [5000, 5],
    [5001, 10],
    [12_000, 15],
    [54_999, 55],
    [55_000, 55],
  ])('rounds %i ms up to %i s, in steps of five', (milliseconds, seconds) => {
    expect(timeLeftLabel(t, milliseconds)).toBe(
      `progress.time_left_seconds{"seconds":${seconds}}`,
    );
  });

  it.each([
    [55_001, 1],
    [89_999, 1],
    [90_000, 2],
    [600_000, 10],
  ])(
    'speaks of whole minutes from a minute on: %i ms is %i min',
    (milliseconds, minutes) => {
      expect(timeLeftLabel(t, milliseconds)).toBe(
        `progress.time_left_minutes{"minutes":${minutes}}`,
      );
    },
  );
});
