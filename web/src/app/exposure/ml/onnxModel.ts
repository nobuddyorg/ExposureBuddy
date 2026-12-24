import * as ort from 'onnxruntime-web/webgpu';

import type { OpenInpaintModel } from '../../vision/pipeline/fillService';
import type { InferenceBackend } from '../../vision/pipeline/moverFinders';
import { combineProgress, fetchBytes, firstAvailable } from './fetchBytes';
import { openWithFallback, type ResilientModel } from './gpuFallback';
import type { OpenModel } from './instanceSegmenter';
import { probeInferenceBackend } from './probeInferenceBackend';
import { inferenceThreads, runtimeBuilds } from './runtimeSupport';

// Browser-only (ONNX Runtime Web and a model in a worker): proven by the e2e suite, not by unit tests.

/** RF-DETR-Seg Small (Apache-2.0, 54 MB): 384² input, 100 queries, 91 COCO class slots, masks at 96². */
const MODEL_FILE = 'rfdetr-seg-small.q8.onnx';
/** big-lama, 8-bit weights (Apache-2.0, 52.8 MB): `image` 0–1 and `mask` 1 on the hole at 512², `output` 0–255. */
const INPAINT_FILE = 'lama-inpaint.q8.onnx';

const SESSION_OPTIONS: Record<
  InferenceBackend,
  ort.InferenceSession.SessionOptions
> = {
  webgpu: {
    executionProviders: ['webgpu', 'wasm'],
    // Without it three int64 nodes after the query selection fall back to the CPU, with copies on every pass.
    extra: { 'ep.webgpuexecutionprovider.enableInt64': '1' },
  },
  wasm: { executionProviders: ['wasm'] },
};

/** ORT waits for its threads without a limit by default; one that never starts must end the run, not hang it. */
const THREAD_START_LIMIT_MS = 60_000;

/** ORT starts its Wasm once per worker, from one binary; later sessions reuse it, so it is fetched only the first time. */
let runtimeStarted = false;
/** Asked once per worker, for the first model it opens. */
let workerBackend: Promise<InferenceBackend> | undefined;

type OnProgress = (loaded: number, total: number) => void;

/** Fetches the runtime build for `backend` and hands it to ORT, unless this worker's runtime already runs, whichever build that is. */
async function prepareRuntime(
  {
    base,
    onProgress,
  }: { readonly base: string; readonly onProgress: OnProgress },
  backend: InferenceBackend,
): Promise<void> {
  if (runtimeStarted) return;
  const { wasm } = ort.env;
  await firstAvailable(runtimeBuilds(backend), async ({ loader, binary }) => {
    wasm.wasmBinary = await fetchBytes(`${base}/${binary}`, onProgress);
    wasm.wasmPaths = { mjs: `${base}/${loader}` };
  });
  wasm.numThreads = inferenceThreads(backend, globalThis);
  wasm.initTimeout = wasm.numThreads > 1 ? THREAD_START_LIMIT_MS : 0;
  wasm.proxy = false;
}

function inputResolution(session: ort.InferenceSession): number {
  const [input] = session.inputMetadata;
  if (!input.isTensor) throw new Error('The model takes no image tensor.');
  return Number(input.shape[2]);
}

async function openSession(
  model: Uint8Array,
  backend: InferenceBackend,
): Promise<ort.InferenceSession> {
  try {
    return await ort.InferenceSession.create(model, SESSION_OPTIONS[backend]);
  } finally {
    // The runtime runs, even where the session failed: its binary is no longer needed in memory.
    runtimeStarted = true;
    ort.env.wasm.wasmBinary = undefined;
  }
}

/** Opens `file` where this device runs it best, and moves it to Wasm should its GPU fail. */
async function openFile(
  assetBase: string,
  file: string,
  onProgress: OnProgress,
): Promise<ResilientModel<ort.InferenceSession>> {
  const base = assetBase.replace(/\/$/, '');
  workerBackend ??= probeInferenceBackend(navigator);
  const preferred = await workerBackend;
  const progressOf = combineProgress(onProgress);
  // Fetched before the fallback watches: a download that fails is no broken GPU.
  const downloads = await Promise.all([
    fetchBytes(`${base}/${file}`, progressOf(0)),
    prepareRuntime({ base, onProgress: progressOf(1) }, preferred),
  ]);
  let fetched: Uint8Array | undefined = downloads[0];
  return openWithFallback(preferred, {
    open: async (backend) => {
      // Opened again after the GPU failed, the model comes from the cache: the screen stays on the step that is running.
      const model = fetched ?? (await fetchBytes(`${base}/${file}`, () => {}));
      // Not kept for the whole run: ORT holds its own copy.
      fetched = undefined;
      return openSession(model, backend);
    },
    release: (session) => session.release(),
  });
}

/** The people model, opened. */
export const openOnnxModel: OpenModel = async (assetBase, onProgress) => {
  const model = await openFile(assetBase, MODEL_FILE, onProgress);
  const resolution = await model.run((session) =>
    Promise.resolve(inputResolution(session)),
  );
  return {
    resolution,
    run: (input) =>
      model.run(async (session) => {
        const tensor = new ort.Tensor('float32', input, [
          1,
          3,
          resolution,
          resolution,
        ]);
        try {
          const outputs = await session.run({
            [session.inputNames[0]]: tensor,
          });
          const labels = (await outputs.labels.getData()) as Float32Array;
          const masks = (await outputs.masks.getData()) as Float32Array;
          const maskSide = outputs.masks.dims[3];
          for (const output of Object.values(outputs)) output.dispose();
          return { labels, masks, maskSide };
        } finally {
          tensor.dispose();
        }
      }),
    release: () => model.release(),
  };
};

/** The inpainting model, opened. */
export const openInpaintModel: OpenInpaintModel = async (
  assetBase,
  onProgress,
) => {
  const model = await openFile(assetBase, INPAINT_FILE, onProgress);
  const side = await model.run((session) =>
    Promise.resolve(inputResolution(session)),
  );
  return {
    side,
    run: (image, mask) =>
      model.run(async (session) => {
        const feeds = {
          image: new ort.Tensor('float32', image, [1, 3, side, side]),
          mask: new ort.Tensor('float32', mask, [1, 1, side, side]),
        };
        try {
          const { output } = await session.run(feeds);
          const filled = (await output.getData()) as Float32Array;
          output.dispose();
          return filled;
        } finally {
          feeds.image.dispose();
          feeds.mask.dispose();
        }
      }),
    release: () => model.release(),
  };
};
