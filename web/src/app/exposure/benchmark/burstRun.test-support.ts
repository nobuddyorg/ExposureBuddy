import { readdir } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';

import { cropBanded, toRgba } from '../../vision/image/banded';
import { rgbaToGray } from '../../vision/image/gray';
import { indices } from '../../vision/indices';
import {
  peakBytes,
  workerPoolSize,
  type OutputQuality,
  type WorkingPlan,
} from '../../vision/pipeline/budget';
import { deviceBudgetBytes } from '../../vision/pipeline/deviceBudget';
import type { StackWorkerResponse } from '../../vision/pipeline/protocol';
import type { GrayImage, Rect, RgbaImage, Size } from '../../vision/types';
import type { MoversOptions } from '../burstMovers';
import {
  runPipeline,
  type ExposureResult,
  type PipelineStage,
} from '../runPipeline';
import {
  grown,
  requireMarkedInside,
  scaled,
  type BurstRegions,
} from './burstRegions.test-support';
import {
  inProcessWorkers,
  rawFrameFile,
  readRawSize,
} from './inProcessWorkers.test-support';

/** How far, in working pixels, a patch of a frame is searched for around its place in the reference. */
export const SEARCH_RADIUS = 8;
/** The side of the squares the alignment residual matches, in working pixels. */
export const RESIDUAL_PATCH = 32;
/** What headless Chromium reports on the machines the benchmark runs on: 8 GiB, so the app's largest budget. */
const BENCHMARK_BUDGET = deviceBudgetBytes({ kind: 'reported', gibibytes: 8 });

interface StageTime {
  readonly stage: PipelineStage;
  readonly seconds: number;
}

/** One burst through today's pipeline, with what the measures need of it. */
export interface BurstRun {
  readonly frames: readonly string[];
  readonly reference: number;
  readonly source: Size;
  readonly quality: OutputQuality;
  readonly plan: WorkingPlan;
  readonly budgetBytes: number;
  readonly crop: Rect;
  readonly result: ExposureResult;
  readonly stages: readonly StageTime[];
  readonly seconds: number;
  readonly memory: {
    /** The process's resident set before the run and at its peak, in bytes. */
    readonly before: number;
    readonly peak: number;
    /** The peak the memory budget's arithmetic expects of this plan. */
    readonly planned: number;
  };
  /** Per static patch, the reference's grey pixels around it at the working size, searched margin included. */
  readonly referenceWindows: readonly GrayImage[];
  /** Per frame index, the same windows of the frame as it was warped onto the reference. */
  readonly frameWindows: ReadonlyMap<number, readonly GrayImage[]>;
  /** The movers' masks the stack worker was given, one per stacked photo; none without movers. */
  readonly masks: readonly GrayImage[];
}

function grayWindow(image: RgbaImage, rect: Rect): GrayImage {
  const data = new Uint8ClampedArray(rect.width * rect.height * 4);
  for (const row of indices(rect.height)) {
    const start = ((rect.y + row) * image.width + rect.x) * 4;
    data.set(
      image.data.subarray(start, start + rect.width * 4),
      row * rect.width * 4,
    );
  }
  return rgbaToGray({ width: rect.width, height: rect.height, data });
}

/** The decoded frames of `directory`, by name, in the order the burst was shot. */
async function framesOf(directory: string): Promise<string[]> {
  const names = await readdir(directory);
  return names
    .filter((name) => name.endsWith('.rgba'))
    .map((name) => name.slice(0, -'.rgba'.length))
    .sort();
}

/** Runs the burst in `directory` through runPipeline with the app's own services, timing every stage and watching the stack worker. */
export async function runBurst(input: {
  readonly directory: string;
  readonly regions: BurstRegions;
  readonly quality: OutputQuality;
  /** The app's public/ml folder, which the learned second try reads its weights from. */
  readonly mlFolder: string;
  /** When set, the movers are searched with the app's model from `mlFolder` and removed or blurred as these options say. */
  readonly movers?: MoversOptions;
  /** False hands the stack the movers without their shadows, to measure what the shadows add. */
  readonly shadows?: boolean;
}): Promise<BurstRun> {
  const { directory, regions, quality } = input;
  const frames = await framesOf(directory);
  const reference = frames.indexOf(regions.reference);
  if (reference === -1)
    throw new Error(`The regions name ${regions.reference}, not in the burst.`);
  const paths = frames.map((name) => join(directory, `${name}.rgba`));
  const source = await readRawSize(paths[reference]);
  for (const region of [...regions.patches, regions.ground])
    requireMarkedInside(region.name, source, region);

  const seen: { plan?: WorkingPlan; crop?: Rect } = {};
  let windowsAt: Rect[] = [];
  let referenceWindows: GrayImage[] = [];
  const frameWindows = new Map<number, GrayImage[]>();
  const masks: GrayImage[] = [];
  const workers = inProcessWorkers({
    shadows: input.shadows,
    onPlan: (plan) => {
      seen.plan = plan;
    },
    observer: {
      onRequest(request) {
        if (request.type === 'add-reference') {
          const scale = request.image.width / source.width;
          windowsAt = regions.patches.map((patch) => {
            const window = grown(scaled(patch, scale), SEARCH_RADIUS);
            requireMarkedInside(patch.name, request.image, window);
            return window;
          });
          referenceWindows = windowsAt.map((at) =>
            grayWindow(request.image, at),
          );
        }
        if (request.type === 'add-mask') masks.push(request.mask);
        if (request.type === 'add-frame')
          frameWindows.set(
            request.index,
            windowsAt.map((at) =>
              rgbaToGray(toRgba(cropBanded(request.frame.image, at))),
            ),
          );
      },
      onResponse(response: StackWorkerResponse) {
        if (response.type === 'cropped') seen.crop = response.rect;
      },
    },
  });

  const poolSize = workerPoolSize(availableParallelism());
  const stageStarts: { stage: PipelineStage; at: number }[] = [];
  const before = process.memoryUsage().rss;
  const start = performance.now();
  const result = await runPipeline({
    files: paths.map(rawFrameFile),
    reference,
    names: frames,
    options: {
      quality,
      poolSize,
      budgetBytes: BENCHMARK_BUDGET,
      learned: { assetBase: input.mlFolder },
      ...(input.movers && { movers: input.movers }),
    },
    workers,
    onProgress: ({ stage }) => {
      if (stageStarts.at(-1)?.stage !== stage)
        stageStarts.push({ stage, at: performance.now() });
    },
  });
  const end = performance.now();
  const peak = process.resourceUsage().maxRSS * 1024;
  const { plan, crop } = seen;
  if (!plan || !crop) throw new Error('The run ended without a plan or crop.');

  return {
    frames,
    reference,
    source,
    quality,
    plan,
    budgetBytes: BENCHMARK_BUDGET,
    crop,
    result,
    stages: stageStarts.map(({ stage, at }, index) => ({
      stage,
      seconds: ((stageStarts[index + 1]?.at ?? end) - at) / 1000,
    })),
    seconds: (end - start) / 1000,
    memory: {
      before,
      peak,
      planned: peakBytes({
        source,
        frameCount: frames.length,
        budgetBytes: BENCHMARK_BUDGET,
        size: plan,
        alignWorkers: plan.alignWorkers,
        passes: plan.passes,
      }),
    },
    referenceWindows,
    frameWindows,
    masks,
  };
}
