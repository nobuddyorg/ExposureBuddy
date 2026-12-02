import { open, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { xfeatDetector } from '../../vision/features/xfeat/detect';
import { parseXFeatWeights } from '../../vision/features/xfeat/net';
import { resizeRgba } from '../../vision/image/resize';
import { fitWithin } from '../../vision/image/fitWithin';
import { createAlignService } from '../../vision/pipeline/alignService';
import {
  chooseWorkingSize,
  type WorkingPlan,
} from '../../vision/pipeline/budget';
import type {
  AlignWorkerRequest,
  Decoders,
  Served,
  StackWorkerRequest,
  StackWorkerResponse,
  WorkerMessage,
  WorkerRequest,
  WorkerResponse,
} from '../../vision/pipeline/protocol';
import type {
  SingleWorkerRequest,
  SingleWorkerResponse,
} from '../../vision/pipeline/singleProtocol';
import type {
  FillRequest,
  FillWorkerResponse,
} from '../../vision/pipeline/fillProtocol';
import { createFillService } from '../../vision/pipeline/fillService';
import { createSingleService } from '../../vision/pipeline/singleService';
import { createStackService } from '../../vision/pipeline/stackService';
import { createStackSession } from '../../vision/pipeline/stackSession';
import type { RgbaImage, Size } from '../../vision/types';
import { createInstanceSegmenter } from '../ml/instanceSegmenter';
import { openInpaintModel, openOnnxModel } from '../ml/onnxModel';
import type { WorkerFactory, WorkerPort } from '../workerPort';

// The burst benchmark's workers: the app's own services, run in this process on photos Chromium decoded beforehand.

/** Bytes before the pixels of a decoded frame: its width and height, little-endian 32-bit. */
const RAW_HEADER_BYTES = 8;

/** The size of a decoded frame, from its header alone. */
export async function readRawSize(path: string): Promise<Size> {
  const file = await open(path);
  try {
    const { buffer } = await file.read(
      Buffer.alloc(RAW_HEADER_BYTES),
      0,
      RAW_HEADER_BYTES,
      0,
    );
    return { width: buffer.readUInt32LE(0), height: buffer.readUInt32LE(4) };
  } finally {
    await file.close();
  }
}

/** A decoded frame as scripts/decode-bursts.mjs writes it: width, height, then RGBA. */
async function readRawFrame(path: string): Promise<RgbaImage> {
  const bytes = await readFile(path);
  const width = bytes.readUInt32LE(0);
  const height = bytes.readUInt32LE(4);
  const data = new Uint8ClampedArray(
    bytes.buffer,
    bytes.byteOffset + RAW_HEADER_BYTES,
    width * height * 4,
  );
  return { width, height, data };
}

/** A frame's "file" as the coordinator passes it around: its path, which the decoders below read. */
export function rawFrameFile(path: string): Blob {
  return new Blob([path]);
}

// Chromium decoded the photo at its own size; a smaller working size is resampled here, not by a canvas as in the app.
function atSize(image: RgbaImage, target: Size): RgbaImage {
  return image.width === target.width && image.height === target.height
    ? image
    : resizeRgba(image, target);
}

/** Decoders over raw frames; `onPlan` gets the working plan the reference's decode chose. */
function rawDecoders(onPlan: (plan: WorkingPlan) => void): Decoders {
  return {
    async decodeReference(file, sizing) {
      const image = await readRawFrame(await file.text());
      const source = { width: image.width, height: image.height };
      const plan = chooseWorkingSize({ source, ...sizing });
      onPlan(plan);
      return {
        image: atSize(image, plan),
        source,
        alignWorkers: plan.alignWorkers,
        stripRows: plan.stripRows,
        passes: plan.passes,
      };
    },
    async decodeAt(file, target) {
      return atSize(await readRawFrame(await file.text()), target);
    },
  };
}

type Handler = (
  request: WorkerRequest,
  post: (message: WorkerMessage) => void,
) => Promise<Served<WorkerMessage>>;

/** Lets the app's own model loader, which fetches, read `file:` URLs (Node's fetch does not): the model and its runtime from public/ml. */
function fetchLocalFiles(): void {
  const network = globalThis.fetch;
  // The loader asks for a URL string; anything else goes to the network as before.
  globalThis.fetch = async (input, init) =>
    typeof input === 'string' && input.startsWith('file:')
      ? new Response(await readFile(fileURLToPath(input)))
      : network(input, init);
}

/** The single-photo worker's service over raw frames, with the app's segmenter and ONNX Runtime Web's Wasm build in Node. */
function singleService(
  post: (message: SingleWorkerResponse) => void,
): (request: SingleWorkerRequest) => Promise<Served<SingleWorkerResponse>> {
  return createSingleService(
    {
      decode: async (file, longEdge) => {
        const image = await readRawFrame(await file.text());
        return atSize(image, fitWithin(image, longEdge));
      },
      decodeAt: async (file, target) =>
        atSize(await readRawFrame(await file.text()), target),
      ...createInstanceSegmenter(openOnnxModel, globalThis),
    },
    post,
  );
}

/** A worker in this process: answers on a later tick, as a real one would, and keeps nothing it was sent. */
function inProcessPort(handle: Handler): WorkerPort {
  const listeners = new Set<(message: unknown) => void>();
  const post = (message: WorkerMessage) =>
    listeners.forEach((listener) => listener(message));
  let terminated = false;
  return {
    postMessage(message) {
      const request = message as WorkerRequest;
      setImmediate(() => {
        if (terminated) return;
        handle(request, post).then(
          (served) => post(served.response),
          (error: unknown) =>
            post({
              type: 'error',
              id: request.id,
              message: error instanceof Error ? error.message : String(error),
            } as WorkerResponse),
        );
      });
    },
    onMessage(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    onError: () => () => {},
    terminate() {
      terminated = true;
    },
  };
}

/** What the benchmark watches the stack worker receive and answer, to measure the frames and the crop the pipeline used. */
export interface StackObserver {
  onRequest(request: StackWorkerRequest): void;
  onResponse(response: StackWorkerResponse): void;
}

/**
 * The app's worker factory, in this process: the align workers decode raw frames, the stack worker is watched by `observer`, and
 * the single-photo worker searches movers with the app's model; `shadows: false` hands the coordinator no shadows, for comparison.
 */
export function inProcessWorkers(options: {
  readonly observer: StackObserver;
  readonly onPlan: (plan: WorkingPlan) => void;
  readonly shadows?: boolean;
}): WorkerFactory {
  fetchLocalFiles();
  const align = createAlignService(rawDecoders(options.onPlan), () => false, {
    load: async (assetBase) => {
      const bytes = await readFile(join(assetBase, 'xfeat-core.bin'));
      return xfeatDetector(
        parseXFeatWeights(
          bytes.buffer.slice(
            bytes.byteOffset,
            bytes.byteOffset + bytes.byteLength,
          ),
        ),
      );
    },
  });
  return {
    createAlignWorker: () =>
      inProcessPort((request) => align(request as AlignWorkerRequest)),
    createStackWorker: () => {
      let post: (message: WorkerResponse) => void = () => {};
      const stack = createStackService(createStackSession(), (message) =>
        post(message),
      );
      return inProcessPort(async (request, reply) => {
        post = reply;
        options.observer.onRequest(request as StackWorkerRequest);
        const served = await stack(request as StackWorkerRequest);
        options.observer.onResponse(served.response);
        return served;
      });
    },
    createSingleWorker: () =>
      inProcessPort(async (request, post) => {
        const served = await singleService(post)(
          request as unknown as SingleWorkerRequest,
        );
        const { response } = served;
        if (response.type !== 'movers-masked' || options.shadows !== false)
          return served;
        const shadows = response.shadows.map((mask) => ({
          ...mask,
          data: new Uint8Array(mask.data.length),
        }));
        return { ...served, response: { ...response, shadows } };
      }),
    createFillWorker: () =>
      inProcessPort((request, post) =>
        createFillService(openInpaintModel, (message: FillWorkerResponse) =>
          post(message),
        )(request as unknown as FillRequest),
      ),
  };
}
