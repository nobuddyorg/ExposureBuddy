import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { resizeMask } from '../../vision/effects/mask';
import {
  addPeopleScores,
  scorePeople,
} from '../../vision/quality/personScores';
import { readLabels } from './peopleLabels.test-support';
import { type ScoredRun, peopleReport } from './peopleReport.test-support';

// The people benchmark: the masks scripts/segment-people.mjs kept, scored against the hand-checked labels, one table.
// Run it with `npm run benchmark:people` (docs/how-to/developer-guide.md); `npm test` leaves it out.

const BENCHMARK = join(process.cwd(), 'benchmark');
const PHOTOS = join(BENCHMARK, 'plain', 'detection');
const SEGMENTED = join(BENCHMARK, 'segmented');

interface KeptRun {
  readonly photo: string;
  readonly detail: string;
  readonly width: number;
  readonly height: number;
  readonly detectionLongEdge: number;
  readonly seconds: number;
}

const kept: KeptRun[] = existsSync(SEGMENTED)
  ? readdirSync(SEGMENTED, { recursive: true, encoding: 'utf8' })
      .filter((name) => name.endsWith('.json'))
      .sort()
      .map(
        (name) =>
          JSON.parse(readFileSync(join(SEGMENTED, name), 'utf8')) as KeptRun,
      )
  : [];

function scoreRun(run: KeptRun): ScoredRun {
  const name = run.photo.replace(/\.jpg$/, '');
  const labels = readLabels(join(PHOTOS, `${name}.labels.json`));
  const searched = { width: run.width, height: run.height };
  const mask = {
    ...searched,
    data: new Uint8Array(
      readFileSync(join(SEGMENTED, run.detail, `${name}.mask`)),
    ),
  };
  // Stretched onto the labels' size as the app stretches it onto a larger output.
  const scores = scorePeople(resizeMask(mask, labels.size), labels);
  return { ...run, searched, scores };
}

describe('the people benchmark', () => {
  it('scores every kept mask against its labels', () => {
    expect(
      kept,
      'Run `npm run benchmark:people`, which segments the photos first.',
    ).not.toEqual([]);
    const runs = kept.map(scoreRun);
    const details = [...new Set(runs.map((run) => run.detail))];
    const totals = details.map((detail) => {
      const ofDetail = runs.filter((run) => run.detail === detail);
      return {
        detail,
        seconds: ofDetail.reduce((sum, run) => sum + run.seconds, 0),
        scores: ofDetail.map((run) => run.scores).reduce(addPeopleScores),
      };
    });
    const searchedAt = [...new Set(kept.map((run) => run.detectionLongEdge))];
    process.stdout.write(
      `\nPeople searched at a long edge of ${searchedAt.join(', ')} px, scored at the labels' size; ` +
        `seconds from the request to the end of the search (decode, model, detection).\n\n` +
        `${peopleReport(runs, totals)}\n\n`,
    );
    expect(runs.length).toBe(kept.length);
  });
});
