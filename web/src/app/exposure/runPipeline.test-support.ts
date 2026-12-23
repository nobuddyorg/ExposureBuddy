import type {
  Served,
  WorkerMessage,
  WorkingSizing,
} from '../vision/pipeline/protocol';
import { SHARP_KERNEL, SOFT_KERNEL } from '../vision/warp/warp';
import { PipelineError } from './failure';
import {
  createFakeFactory,
  rgba,
  type FakeFactory,
  type FakeHandler,
} from './fakeWorkers.test-support';
import { middleIndex } from './pickedPhotos';
import {
  runPipeline,
  type PipelineInput,
  type PipelineProgress,
} from './runPipeline';

export const WORKING = { width: 8, height: 6 };
export const HOMOGRAPHY = Float64Array.from([1, 0, 0.5, 0, 1, 0, 0, 0, 1]);
// Sharpness of a crisp frame and of one blurred well below the burst's median.
const CRISP = 0.4;
const SOFT = 0.1;
export const MESH = {
  columns: 1,
  rows: 1,
  dx: Float32Array.of(0.5),
  dy: Float32Array.of(0),
};
// The share of the reference's squares a frame finds again: `astray` finds far fewer than the rest of the burst.
const AGREEING = 0.6;
const ASTRAY = 0.3;
const FEATURES = {
  width: 8,
  height: 6,
  keypoints: [],
  descriptors: new Uint32Array(0),
};

/** An align worker that reads the file's text as its verdict: 'skip', 'bad', 'crash', 'blur' for aligned but soft, 'astray' for aligned but off, or anything else for aligned. */
export function alignHandler(): FakeHandler {
  return async (request) => {
    const { id } = request;
    if (request.type === 'decode-reference') {
      const verdict = await (request.file as Blob).text();
      if (verdict === 'bad')
        return { response: { type: 'unreadable', id }, transfer: [] };
      const image = rgba(WORKING.width, WORKING.height, 9);
      return {
        response: {
          type: 'reference-decoded',
          id,
          image,
          source: { width: 80, height: 60 },
          // The fake has memory to spare: every worker the device could run fits, in one pass.
          alignWorkers: (request.sizing as WorkingSizing).requestedWorkers,
          stripRows: WORKING.height,
          passes: 1,
          features: FEATURES,
          sharpness: verdict === 'blur' ? SOFT : CRISP,
          smoothingRadius: 1,
        },
        transfer: [image.data.buffer],
      };
    }
    if (request.type === 'set-reference')
      return { response: { type: 'reference-set', id }, transfer: [] };
    const verdict = await (request.file as Blob).text();
    if (verdict === 'bad')
      return { response: { type: 'unreadable', id }, transfer: [] };
    if (verdict === 'skip')
      return {
        response: { type: 'skipped', id, matches: 30, inliers: 4 },
        transfer: [],
      };
    if (verdict === 'crash') throw new Error('kernel exploded');
    if (request.type === 'warp-rows') {
      if (verdict === 'gone')
        return { response: { type: 'unreadable', id }, transfer: [] };
      const strip = rgba(WORKING.width, WORKING.height, 2);
      return {
        response: { type: 'warped-rows', id, frame: { image: strip } },
        transfer: [strip.data.buffer],
      };
    }
    const image = rgba(WORKING.width, WORKING.height, 1);
    return {
      response: {
        type: 'aligned',
        id,
        frame: { image, coverage: new Uint8Array(48).fill(1) },
        homography: HOMOGRAPHY,
        mesh: MESH,
        matches: 120,
        inliers: 90,
        sharpness: verdict === 'blur' ? SOFT : CRISP,
        agreement: verdict === 'astray' ? ASTRAY : AGREEING,
        kernel: verdict === 'noisy' ? SOFT_KERNEL : SHARP_KERNEL,
      },
      transfer: [image.data.buffer],
    };
  };
}

/** An align worker whose reference decode plans strips of `stripRows` rows. */
export function stripAlignHandler(stripRows: number): FakeHandler {
  const align = alignHandler();
  return async (request, post) => {
    const served = (await align(request, post)) as Served<WorkerMessage>;
    if (request.type !== 'decode-reference') return served;
    const response = { ...served.response, stripRows, passes: 3 };
    return { response, transfer: served.transfer };
  };
}

/** An align worker that never answers `type`, so a run is guaranteed to still be waiting on it when an abort lands. */
export function alignHandlerStalledOn(type: string): FakeHandler {
  const align = alignHandler();
  return (request, post) =>
    request.type === type ? new Promise<void>(() => {}) : align(request, post);
}

export function stackHandler(): FakeHandler {
  return (request, post) => {
    const { id } = request;
    switch (request.type) {
      case 'crop':
        return {
          response: {
            type: 'cropped',
            id,
            ...WORKING,
            rect: { x: 1, y: 1, width: 6, height: 4 },
            frameCount: 3,
          },
          transfer: [],
        };
      case 'stack-rows':
        post({ type: 'stack-progress', id, fraction: 0.5 } as WorkerMessage);
        return { response: { type: 'stacked', id }, transfer: [] };
      case 'render':
      case 'render-reference':
        return {
          response: {
            type: 'rendered',
            id,
            image: rgba(6, 4, request.type === 'render' ? 5 : 7),
          },
          transfer: [],
        };
      default:
        return { response: { type: 'added', id }, transfer: [] };
    }
  };
}

export const file = (verdict: string, name = `${verdict}.jpg`) =>
  Object.assign(new Blob([verdict], { type: 'image/jpeg' }), { name });

type RunOverrides = Partial<Omit<PipelineInput, 'workers'>> & {
  readonly workers?: FakeFactory;
};

export function run(verdicts: string[], overrides: RunOverrides = {}) {
  const factory =
    overrides.workers ?? createFakeFactory(alignHandler(), stackHandler());
  const progress: PipelineProgress[] = [];
  const files = verdicts.map((verdict) => file(verdict));
  const result = runPipeline({
    files,
    reference: middleIndex((overrides.files ?? files).length),
    names: files.map((each) => each.name),
    options: { quality: 'low', poolSize: 2 },
    onProgress: (update) => progress.push(update),
    ...overrides,
    workers: factory,
  });
  return { factory, progress, result };
}

/** Every request the run posted, across all of its workers. */
export function everyRequest(factory: FakeFactory) {
  return [...factory.aligners, ...factory.stacks].flatMap((port) => port.sent);
}

/** How `result` settled by the next macrotask: its failure kind, 'resolved', or 'pending' when a cancelled step hangs. */
export function outcomeOf(result: Promise<unknown>): Promise<string> {
  return Promise.race([
    result.then(
      () => 'resolved',
      (error: unknown) =>
        error instanceof PipelineError ? error.failure.kind : String(error),
    ),
    new Promise<string>((resolve) => {
      setTimeout(() => resolve('pending'));
    }),
  ]);
}
