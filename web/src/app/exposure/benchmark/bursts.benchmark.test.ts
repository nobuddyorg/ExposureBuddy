import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';

import type { OutputQuality } from '../../vision/pipeline/budget';
import { BACKGROUND_MODES } from '../../vision/types';
import { readRegions } from './burstRegions.test-support';
import { burstReport } from './burstReport.test-support';
import { runBurst } from './burstRun.test-support';
import { scoreBurst, type Picture } from './burstScores.test-support';

// The burst benchmark: every decoded burst under benchmark/decoded/ through today's pipeline, one set of tables per burst.
// Run it with `npm run benchmark:bursts` (docs/how-to/developer-guide.md); `npm test` leaves it out, it takes minutes.

const BENCHMARK = join(process.cwd(), 'benchmark');
const DECODED = join(BENCHMARK, 'decoded');
const QUALITIES: readonly OutputQuality[] = [
  'low',
  'standard',
  'high',
  'original',
];
const quality = (process.env.BENCHMARK_QUALITY ?? 'original') as OutputQuality;
const bursts = existsSync(DECODED) ? readdirSync(DECODED).sort() : [];
/** Classic, then Remove with the fast search; `remove-unshadowed` leaves the shadows in, `remove-thorough` searches thoroughly. */
const LOOKS = ['classic', 'remove', 'remove-unshadowed', 'remove-thorough'];
const looks = (process.env.BENCHMARK_LOOKS ?? 'classic,remove').split(',');
const ML_FOLDER = join(process.cwd(), 'public', 'ml');

describe('the burst benchmark', () => {
  it('has a known output size and at least one decoded burst', () => {
    expect(QUALITIES).toContain(quality);
    for (const look of looks) expect(LOOKS).toContain(look);
    expect(
      bursts,
      'Run `npm run benchmark:photos -- decrypt` first.',
    ).not.toEqual([]);
  });

  it.each(bursts.flatMap((burst) => looks.map((look) => [burst, look])))(
    'measures %s, %s',
    async (burst, look) => {
      const regions = await readRegions(
        join(BENCHMARK, 'regions', `${burst}.json`),
      );
      const run = await runBurst({
        directory: join(DECODED, burst),
        regions,
        quality,
        mlFolder: ML_FOLDER,
        ...(look !== 'classic' && {
          movers: {
            assetBase: pathToFileURL(ML_FOLDER).href,
            detail: look === 'remove-thorough' ? 'thorough' : 'fast',
            finders: 1,
          },
          shadows: look !== 'remove-unshadowed',
        }),
      });
      const { result } = run;
      const timed = async (
        name: string,
        render: () => Promise<Picture['image']>,
      ): Promise<Picture> => {
        const start = performance.now();
        const image = await render();
        return { name, image, seconds: (performance.now() - start) / 1000 };
      };
      const pictures: Picture[] = [
        {
          name: 'reference',
          image: await result.renderReference(),
          seconds: 0,
        },
        { name: 'opening', image: result.opening.image, seconds: 0 },
      ];
      // Each background alone, Ghosts and Glow at 0: what the result screen shows of the scene behind the movers.
      for (const background of BACKGROUND_MODES)
        pictures.push(
          await timed(background, () =>
            result.render({
              ...result.opening.params,
              background,
              ghostStrength: 0,
              glow: 0,
            }),
          ),
        );
      result.dispose();

      const scores = scoreBurst(run, regions, pictures);
      process.stdout.write(
        `\n${burstReport(`${burst}, ${look}`, { run, regions, scores, pictures })}\n\n`,
      );
      expect(result.alignedCount).toBeGreaterThanOrEqual(2);
    },
  );
});
