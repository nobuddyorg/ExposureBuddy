import {
  DEFAULT_SINGLE_PARAMS,
  type SingleParams,
} from '../vision/effects/effectParams';
import type { FoundInstances } from '../vision/effects/instanceMask';
import type { DetectionDetail } from '../vision/effects/detectionDetail';
import { wantsPreview } from '../vision/pipeline/preview';
import { transferablesOf } from '../vision/pipeline/protocol';
import type {
  SingleStage,
  SingleWorkerResponse,
} from '../vision/pipeline/singleProtocol';
import type { RgbaImage } from '../vision/types';
import { PipelineError } from './failure';
import { request, type WorkerFactory, type WorkerPort } from './workerPort';

/** The worker's stages, then the first render, which this side asks for. */
export type SingleProgressStage = SingleStage | 'render';

export interface SingleProgress {
  readonly stage: SingleProgressStage;
  /** Bytes of the model while it downloads; else 0 of 1 as a step begins. A `total` of 0 means the size is unknown. */
  readonly done: number;
  readonly total: number;
}

export interface SingleInput {
  readonly file: Blob;
  readonly workers: WorkerFactory;
  /** The effect and the export run at the photo fitted to this long edge. */
  readonly longEdge: number;
  /** People are looked for in the photo fitted to this long edge, at most `longEdge`. */
  readonly detectionLongEdge: number;
  /** While a slider moves the effect renders at this long edge in a second worker, if that saves enough over `longEdge`. */
  readonly previewLongEdge: number;
  /** Absolute URL of the folder the model and the Wasm runtime are served from. */
  readonly assetBase: string;
  /** How hard the people are looked for. */
  readonly detail: DetectionDetail;
  readonly onProgress: (progress: SingleProgress) => void;
  readonly signal?: AbortSignal;
}

/** One photo with its people found: renders live in its worker until disposed. */
export interface SingleResult {
  readonly width: number;
  readonly height: number;
  /** Everyone the model found, in reading order, at the size it looked at: what the edits in the params refer to. */
  readonly people: FoundInstances;
  /** The effect at the params the result opens with, rendered before the run resolves, so the result screen never shows an empty canvas. */
  readonly opening: {
    readonly params: SingleParams;
    readonly image: RgbaImage;
  };
  /** The effect at the output size, from the worker that prepared the photo. */
  render(params: SingleParams): Promise<RgbaImage>;
  /** The effect at the preview size, from a second worker, so it never waits for an output-size render; only for a large output. */
  readonly preview?: (params: SingleParams) => Promise<RgbaImage>;
  /** The photo as it was, for comparing; named as the burst result names it, so the compare toggle serves both. */
  renderReference(): Promise<RgbaImage>;
  dispose(): void;
}

type Prepared = Extract<SingleWorkerResponse, { type: 'single-prepared' }>;
type Rendered = Extract<SingleWorkerResponse, { type: 'single-rendered' }>;
type Downscaled = Extract<SingleWorkerResponse, { type: 'single-downscaled' }>;

interface PreviewSetup {
  /** The prepared worker, which hands out the copy. */
  readonly source: WorkerPort;
  /** The worker that adopts it. */
  readonly preview: WorkerPort;
  readonly people: FoundInstances;
  readonly longEdge: number;
  readonly nextId: () => number;
  readonly signal?: AbortSignal;
}

/** Has `preview` adopt a copy of the photo at `longEdge` and the people found; resolves once it renders. */
async function adoptPreview(setup: PreviewSetup): Promise<WorkerPort> {
  const { source, preview, longEdge, people, nextId, signal } = setup;
  const { image } = await request<Downscaled>(
    source,
    { type: 'single-downscale', id: nextId(), longEdge },
    { signal },
  );
  // The people are copied, not moved: this side keeps them for the overlay.
  await request(
    preview,
    { type: 'single-adopt', id: nextId(), image, people },
    { signal, transfer: transferablesOf({ image }) },
  );
  return preview;
}

const renderOn = async (
  port: WorkerPort,
  {
    signal,
    ...message
  }: {
    readonly id: number;
    readonly params: SingleParams;
    readonly signal?: AbortSignal;
  },
) =>
  (
    await request<Rendered>(
      port,
      { type: 'single-render', ...message },
      { signal },
    )
  ).image;

/** Finds the people in one photo on this device; rejects with a `no_people` failure when there are none. */
export async function runSinglePhoto(
  input: SingleInput,
): Promise<SingleResult> {
  const { file, workers, assetBase, detail, onProgress, signal } = input;
  const port = workers.createSingleWorker();
  const ports = [port];
  const terminate = () => ports.forEach((each) => each.terminate());
  signal?.addEventListener('abort', terminate);
  let lastId = 0;
  const nextId = () => (lastId += 1);
  try {
    const prepared = await request<Prepared>(
      port,
      {
        type: 'single-prepare',
        id: nextId(),
        file,
        longEdge: input.longEdge,
        detectionLongEdge: input.detectionLongEdge,
        assetBase,
        detail,
      },
      {
        signal,
        onProgress: (message) => {
          const { stage, done, total } = message as Extract<
            SingleWorkerResponse,
            { type: 'single-progress' }
          >;
          onProgress({ stage, done, total });
        },
      },
    );
    if (!prepared.found) throw new PipelineError({ kind: 'no_people' });
    onProgress({ stage: 'render', done: 0, total: 1 });
    const opening = await request<Rendered>(
      port,
      { type: 'single-render', id: nextId(), params: DEFAULT_SINGLE_PARAMS },
      { signal },
    );
    const result: SingleResult = {
      width: prepared.width,
      height: prepared.height,
      people: prepared.people,
      opening: { params: DEFAULT_SINGLE_PARAMS, image: opening.image },
      render: (params) => renderOn(port, { id: nextId(), params, signal }),
      renderReference: async () =>
        (
          await request<Rendered>(
            port,
            { type: 'single-render-original', id: nextId() },
            { signal },
          )
        ).image,
      dispose: () => {
        signal?.removeEventListener('abort', terminate);
        terminate();
      },
    };
    if (!wantsPreview(input.previewLongEdge, input.longEdge)) return result;
    const preview = workers.createSingleWorker();
    ports.push(preview);
    const ready = adoptPreview({
      source: port,
      preview,
      longEdge: input.previewLongEdge,
      people: prepared.people,
      nextId,
      signal,
    });
    // Not awaited here: a copy that fails is reported by the first preview asked for.
    ready.catch(() => {});
    return {
      ...result,
      preview: async (params) =>
        renderOn(await ready, { id: nextId(), params, signal }),
    };
  } catch (error) {
    signal?.removeEventListener('abort', terminate);
    terminate();
    throw error;
  }
}
