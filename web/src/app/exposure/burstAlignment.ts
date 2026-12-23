import { blurredFrames, misalignedFrames } from '../vision/pipeline/blurred';
import type {
  AlignWorkerResponse,
  WorkingSizing,
} from '../vision/pipeline/protocol';
import { transferablesOf } from '../vision/pipeline/protocol';
import type {
  AlignedFrame,
  FrameReport,
  RowRange,
  Size,
} from '../vision/types';
import { PipelineError } from './failure';
import type { Placement } from './keptWork';
import { request, type WorkerPort } from './workerPort';

/** What the alignment steps share with the run they are part of. */
export interface AlignmentRun {
  readonly files: readonly Blob[];
  /** One per file, for error messages. */
  readonly names: readonly string[];
  readonly reference: number;
  /** Every photo's verdict, updated in place as the steps go; `emit` reports them. */
  readonly frames: FrameReport[];
  readonly aligners: readonly WorkerPort[];
  readonly stack: WorkerPort;
  readonly signal?: AbortSignal;
  readonly nextId: () => number;
  readonly emit: (
    stage: 'aligning' | 'placing',
    done: number,
    total: number,
  ) => void;
}

type ReferenceDecoded = Extract<
  AlignWorkerResponse,
  { type: 'reference-decoded' }
>;

/** The reference decoded on the first align worker: the working size, the strips and the pool follow from it and `sizing`. */
export async function decodeReference(
  run: AlignmentRun,
  sizing: WorkingSizing,
): Promise<ReferenceDecoded> {
  const { reference } = run;
  const response = await request<AlignWorkerResponse>(
    run.aligners[0],
    {
      type: 'decode-reference',
      id: run.nextId(),
      file: run.files[reference],
      sizing,
    },
    { signal: run.signal },
  );
  if (response.type === 'unreadable') {
    throw new PipelineError({
      kind: 'decode_failed',
      name: run.names[reference],
    });
  }
  if (response.type !== 'reference-decoded') {
    throw new Error(
      `Unexpected ${response.type} while decoding the reference.`,
    );
  }
  return response;
}

/** Runs `task` on every item, each port taking the next item as soon as it is free; resolves when all are done. */
export async function onPool<Item>(
  ports: readonly WorkerPort[],
  items: readonly Item[],
  task: (port: WorkerPort, item: Item) => Promise<void>,
): Promise<void> {
  let next = 0;
  const drain = async (port: WorkerPort) => {
    while (next < items.length) {
      const item = items[next];
      next += 1;
      await task(port, item);
    }
  };
  await Promise.all(ports.map(drain));
}

/** Frame `index` decoded and warped again with the transform its alignment found, only `rows` of it. */
export async function warpAgain(
  run: AlignmentRun,
  port: WorkerPort,
  frame: {
    readonly index: number;
    readonly placement: Placement;
    readonly target: Size;
    readonly rows: RowRange;
  },
): Promise<AlignedFrame> {
  const { index, placement, target, rows } = frame;
  const response = await request<AlignWorkerResponse>(
    port,
    {
      type: 'warp-rows',
      id: run.nextId(),
      file: run.files[index],
      target,
      homography: placement.homography,
      mesh: placement.mesh,
      kernel: placement.kernel,
      rows,
    },
    { signal: run.signal },
  );
  if (response.type === 'unreadable')
    throw new PipelineError({ kind: 'decode_failed', name: run.names[index] });
  if (response.type !== 'warped-rows')
    throw new Error(`Unexpected ${response.type} while warping again.`);
  return response.frame;
}

/** An earlier run's alignment: every frame it stacked is warped whole again with its placement and handed to the stack worker, nothing matched again. */
export async function placeKept(
  run: AlignmentRun,
  placements: ReadonlyMap<number, Placement>,
  target: Size,
): Promise<void> {
  // The reference counts as the first photo in place, as while aligning.
  let done = 1;
  const total = placements.size + 1;
  run.emit('placing', done, total);
  const rows = { start: 0, end: target.height };
  await onPool(
    run.aligners,
    [...placements],
    async (port, [index, placement]) => {
      const frame = await warpAgain(run, port, {
        index,
        placement,
        target,
        rows,
      });
      await request(
        run.stack,
        { type: 'add-frame', id: run.nextId(), index, frame },
        { transfer: transferablesOf(frame), signal: run.signal },
      );
      done += 1;
      run.emit('placing', done, total);
    },
  );
}

/** Matches every frame against the reference, gives the skipped ones a second try and drops the blurred ones; resolves with the placement of every frame left to stack. */
export async function alignBurst(
  run: AlignmentRun,
  options: {
    readonly target: Size;
    readonly referenceSharpness: number;
    /** When set, the folder a skipped frame's learned second try reads its network from. */
    readonly learnedAssetBase?: string;
  },
): Promise<ReadonlyMap<number, Placement>> {
  const { files, reference, frames, aligners, stack, signal, nextId } = run;
  const { target } = options;
  const placements = new Map<number, Placement>();
  // How crisp the reference and every aligned frame are, by burst index: the blurred ones are dropped before the crop.
  const sharpnessByFrame = new Map([[reference, options.referenceSharpness]]);
  // How much of the reference's texture every aligned frame shows where the alignment put it: a frame far below the rest is not aligned.
  const agreementByFrame = new Map<number, number>();

  const alignOne = async (
    port: WorkerPort,
    index: number,
    type: 'align' | 'align-learned' = 'align',
  ): Promise<FrameReport> => {
    const response = await request<AlignWorkerResponse>(
      port,
      { type, id: nextId(), file: files[index], target },
      { signal },
    );
    if (response.type === 'unreadable')
      return { index, status: 'unreadable', matches: 0, inliers: 0 };
    if (response.type === 'skipped') {
      return {
        index,
        status: 'skipped',
        matches: response.matches,
        inliers: response.inliers,
      };
    }
    if (response.type !== 'aligned')
      throw new Error(`Unexpected ${response.type} while aligning.`);
    await request(
      stack,
      { type: 'add-frame', id: nextId(), index, frame: response.frame },
      { transfer: transferablesOf(response.frame), signal },
    );
    // Only once the stack worker holds it: a frame it refused is not one a later step may count on.
    placements.set(index, {
      homography: response.homography,
      mesh: response.mesh,
      kernel: response.kernel,
    });
    sharpnessByFrame.set(index, response.sharpness);
    agreementByFrame.set(index, response.agreement);
    return {
      index,
      status: 'aligned',
      matches: response.matches,
      inliers: response.inliers,
    };
  };

  // A second try, with learned keypoints, for every frame the corner-based alignment skipped; one worker, since the network is slow.
  // Failing to load or run it leaves those frames skipped, as they were: this is a second chance, not a new way to fail.
  const retryWithLearning = async (assetBase: string) => {
    const skippedFrames = frames.filter((frame) => frame.status === 'skipped');
    if (skippedFrames.length === 0) return;
    try {
      const [port] = aligners;
      const prepared = await request<AlignWorkerResponse>(
        port,
        {
          type: 'learned-reference',
          id: nextId(),
          file: files[reference],
          target,
          assetBase,
        },
        { signal },
      );
      if (prepared.type !== 'learned-reference-set') return;
      for (const { index } of skippedFrames) {
        frames[index] = await alignOne(port, index, 'align-learned');
      }
    } catch (error) {
      if (signal?.aborted) throw error;
    }
  };

  const order = frames
    .map((frame) => frame.index)
    .filter((index) => index !== reference);
  // The reference counts as the first photo in place, so the count reads in the photos the user picked.
  let done = 1;
  run.emit('aligning', done, files.length);
  await onPool(aligners, order, async (port, index) => {
    frames[index] = await alignOne(port, index);
    done += 1;
    run.emit('aligning', done, files.length);
  });

  if (options.learnedAssetBase !== undefined)
    await retryWithLearning(options.learnedAssetBase);

  const leaveOut = async (index: number, status: 'skipped' | 'blurred') => {
    await request(
      stack,
      { type: 'drop-frame', id: nextId(), index },
      { signal },
    );
    placements.delete(index);
    sharpnessByFrame.delete(index);
    frames[index] = { ...frames[index], status };
  };
  // A frame that cannot be aligned is skipped and reported, never blended in; the blur check then judges the frames that are left.
  for (const index of misalignedFrames(agreementByFrame))
    await leaveOut(index, 'skipped');
  for (const index of blurredFrames(sharpnessByFrame, reference))
    await leaveOut(index, 'blurred');
  return placements;
}
