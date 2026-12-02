import { quantile } from '../../vision/quality/quantile';
import type { RegionResidual } from '../../vision/quality/patchShift';
import type { BurstRegions } from './burstRegions.test-support';
import {
  RESIDUAL_PATCH,
  SEARCH_RADIUS,
  type BurstRun,
} from './burstRun.test-support';
import type { BurstScores, Picture } from './burstScores.test-support';

const GIBIBYTE = 1024 ** 3;

function table(header: readonly string[], rows: readonly string[][]): string {
  const line = (cells: readonly string[]) => `| ${cells.join(' | ')} |`;
  return [line(header), line(header.map(() => '---')), ...rows.map(line)].join(
    '\n',
  );
}

const fixed = (value: number, digits = 2) => value.toFixed(digits);
const gibibytes = (bytes: number) => `${fixed(bytes / GIBIBYTE)} GiB`;

/** The median distance of a region's matched patches, and how many matched of those with texture. */
function residualCell(residual: RegionResidual): string {
  const { distances, textured } = residual;
  if (distances.length === 0) return `– (0/${textured})`;
  return `${fixed(quantile(distances, 0.5))} (${distances.length}/${textured})`;
}

function setup(burst: string, run: BurstRun): string {
  const { plan, result, source } = run;
  const unseen =
    run.masks.length === 0
      ? ''
      : ` No photo showed the scene behind the movers on ${fixed(100 * result.unseenShare)} % of the result.`;
  return [
    `### ${burst}`,
    '',
    `${run.frames.length} photos of ${source.width} × ${source.height}, reference ${run.frames[run.reference]}. ` +
      `Output size ${run.quality}: working size ${plan.width} × ${plan.height} in ${plan.passes} pass(es), ` +
      `result ${result.width} × ${result.height}, ${result.alignedCount} of ${result.totalCount} photos stacked. ` +
      `Node ${process.version}, the app's services in one thread (the plan counts ${plan.alignWorkers} align workers).` +
      unseen,
  ].join('\n');
}

function timeAndMemory(run: BurstRun): string {
  const { memory } = run;
  return [
    table(
      ['Step', 'Seconds'],
      [
        ...run.stages.map(({ stage, seconds }) => [stage, fixed(seconds, 1)]),
        ['total', fixed(run.seconds, 1)],
      ],
    ),
    '',
    `Peak memory: ${gibibytes(memory.peak)} resident (${gibibytes(memory.before)} before the run). ` +
      `The budget's arithmetic expects ${gibibytes(memory.planned)} at the peak, of a ${gibibytes(run.budgetBytes)} budget.`,
  ].join('\n');
}

function residualTable(
  run: BurstRun,
  regions: BurstRegions,
  scores: BurstScores,
): string {
  const names = regions.patches.map((patch) => patch.name);
  const rows = scores.residuals.map(({ report, regions: cells }) => [
    run.frames[report.index],
    report.status,
    `${report.inliers}/${report.matches}`,
    ...cells.map(residualCell),
  ]);
  const all = names.map((_, patch) =>
    scores.residuals.flatMap(({ regions: cells }) => cells[patch].distances),
  );
  const summary = all.map((distances) =>
    distances.length === 0
      ? '–'
      : `${fixed(quantile(distances, 0.5))} · ${fixed(quantile(distances, 0.9))}`,
  );
  return [
    `Alignment residual, in working pixels: per frame, the median distance the ${RESIDUAL_PATCH} px squares of each static patch ` +
      `moved after the warp (matched of textured squares in brackets; searched ±${SEARCH_RADIUS} px). Last row: median · 90th percentile over all frames.`,
    '',
    table(
      ['Photo', 'Status', 'Inliers', ...names],
      [...rows, ['all', '', '', ...summary]],
    ),
  ].join('\n');
}

function sharpnessTable(
  scores: BurstScores,
  pictures: readonly Picture[],
): string {
  const rows = scores.sharpness.map(({ patch, variances }) => {
    const [reference, ...stacked] = variances;
    return [
      patch.name,
      fixed(reference, 0),
      ...stacked.map(
        (variance) => `${fixed((100 * variance) / reference, 0)} %`,
      ),
    ];
  });
  return [
    'Sharpness kept: the variance of the Laplacian over each static patch, the reference frame in levels², every picture as a share of it.',
    '',
    table(['Patch', ...pictures.map((picture) => picture.name)], rows),
  ].join('\n');
}

function groundTable(
  scores: BurstScores,
  measured: { readonly pictures: readonly Picture[]; readonly masked: boolean },
): string {
  const { pictures, masked } = measured;
  const unseen = masked
    ? [
        '',
        `No photo showed ${fixed(100 * scores.groundUnseen, 1)} % of the ground region behind the movers.`,
      ]
    : [];
  return [
    "Ghost residue on the ground region, in 8-bit levels: mean distance from the region's own median luma, and from its median chroma (Cb, Cr). " +
      "The paving's own pattern is part of both numbers; compare rows, not with zero.",
    '',
    table(
      ['Picture', 'Luma deviation', 'Colour error', 'Render s'],
      scores.ground.map((deviation, index) => [
        pictures[index].name,
        fixed(deviation.luma, 1),
        fixed(deviation.colour, 1),
        pictures[index].seconds === 0 ? '–' : fixed(pictures[index].seconds, 1),
      ]),
    ),
    ...unseen,
  ].join('\n');
}

/** The burst's tables as Markdown, ready for design-decisions.md. */
export function burstReport(
  burst: string,
  measured: {
    readonly run: BurstRun;
    readonly regions: BurstRegions;
    readonly scores: BurstScores;
    readonly pictures: readonly Picture[];
  },
): string {
  const { run, regions, scores, pictures } = measured;
  return [
    setup(burst, run),
    timeAndMemory(run),
    residualTable(run, regions, scores),
    sharpnessTable(scores, pictures),
    groundTable(scores, { pictures, masked: run.masks.length > 0 }),
  ].join('\n\n');
}
