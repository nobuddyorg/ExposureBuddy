import {
  type PeopleScores,
  SIZE_BUCKETS,
  falsePositiveShare,
  maskIoU,
} from '../../vision/quality/personScores';
import type { Size } from '../../vision/types';

/** One photo searched at one detail, as `scripts/segment-people.mjs` kept it, with its scores. */
export interface ScoredRun {
  readonly photo: string;
  readonly detail: string;
  /** The size of the mask the app kept: its search size at the standard output. */
  readonly searched: Size;
  readonly seconds: number;
  readonly scores: PeopleScores;
}

const HEADER = [
  'Photo',
  'Detail',
  'Searched at',
  'Seconds',
  ...SIZE_BUCKETS.map(
    (bucket) => `${bucket[0].toUpperCase()}${bucket.slice(1)} found`,
  ),
  'Mask IoU',
  'False positive',
  'Must-not marked',
];

const percent = (share: number) => `${(share * 100).toFixed(1)} %`;

function cells(run: Omit<ScoredRun, 'searched'> & { searched: string }) {
  const { scores } = run;
  const { mustNot, markedOnMustNot } = scores.pixels;
  return [
    run.photo,
    run.detail,
    run.searched,
    run.seconds.toFixed(1),
    ...SIZE_BUCKETS.map((bucket) => {
      const { found, total } = scores.recall[bucket];
      return total === 0 ? '–' : `${found} of ${total}`;
    }),
    maskIoU(scores).toFixed(2),
    percent(falsePositiveShare(scores)),
    mustNot === 0 ? '–' : percent(markedOnMustNot / mustNot),
  ];
}

const row = (values: readonly string[]) => `| ${values.join(' | ')} |`;

/** One Markdown table: every photo at every detail, then the photos of each detail added up as if they were one. */
export function peopleReport(
  runs: readonly ScoredRun[],
  totals: readonly Omit<ScoredRun, 'searched' | 'photo'>[],
): string {
  return [
    row(HEADER),
    row(HEADER.map(() => '---')),
    ...runs.map((run) =>
      row(
        cells({
          ...run,
          searched: `${run.searched.width} × ${run.searched.height}`,
        }),
      ),
    ),
    ...totals.map((total) =>
      row(cells({ ...total, photo: 'All', searched: '–' })),
    ),
  ].join('\n');
}
