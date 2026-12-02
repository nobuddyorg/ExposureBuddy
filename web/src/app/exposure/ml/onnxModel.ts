import * as ort from 'onnxruntime-web/webgpu';

import type { OpenInpaintModel } from '../../vision/pipeline/fillService';
import { combineProgress, fetchBytes } from './fetchBytes';
import type { OpenModel } from './instanceSegmenter';

// Browser-only (ONNX Runtime Web and a model in a worker): proven by the e2e suite, not by unit tests.

/** RF-DETR-Seg Small (Apache-2.0, 54 MB): 384² input, 100 queries, 91 COCO class slots, masks at 96². */
const MODEL_FILE = 'rfdetr-seg-small.q8.onnx';
/** big-lama, 8-bit weights (Apache-2.0, 55.8 MB): `image` 0–1 and `mask` 1 on the hole at 512², `output` 0–255. */
const INPAINT_FILE = 'lama-inpaint.q8.onnx';
/** The runtime binary of ORT's WebGPU build; its `.mjs` loader beside it is imported from the same folder. */
const RUNTIME_FILE = 'ort-wasm-simd-threaded.asyncify.wasm';

/** WebGPU where the device has it, Wasm on one thread elsewhere: GitHub Pages cannot send the headers threads need. */
const SESSION_OPTIONS: ort.InferenceSession.SessionOptions = {
  executionProviders: ['webgpu', 'wasm'],
  // Without it three int64 nodes after the query selection fall back to the CPU, with copies on every pass.
  extra: { 'ep.webgpuexecutionprovider.enableInt64': '1' },
};

/** ORT starts its Wasm once per worker, from this binary; later sessions reuse it, so it is fetched only the first time. */
let runtimeStarted = false;

async function prepareRuntime(
  base: string,
  onProgress: (loaded: number, total: number) => void,
): Promise<void> {
  if (runtimeStarted) return;
  ort.env.wasm.wasmPaths = `${base}/`;
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.proxy = false;
  ort.env.wasm.wasmBinary = await fetchBytes(
    `${base}/${RUNTIME_FILE}`,
    onProgress,
  );
}

function inputResolution(session: ort.InferenceSession): number {
  const [input] = session.inputMetadata;
  if (!input.isTensor) throw new Error('The model takes no image tensor.');
  return Number(input.shape[2]);
}

/** `file` and, the first time, the runtime, fetched side by side from the app's own folder with one progress, then opened. */
async function openSession(
  assetBase: string,
  file: string,
  onProgress: (loaded: number, total: number) => void,
): Promise<ort.InferenceSession> {
  const base = assetBase.replace(/\/$/, '');
  const progressOf = combineProgress(onProgress);
  const [model] = await Promise.all([
    fetchBytes(`${base}/${file}`, progressOf(0)),
    prepareRuntime(base, progressOf(1)),
  ]);
  const session = await ort.InferenceSession.create(model, SESSION_OPTIONS);
  // The runtime has started: its binary is no longer needed in memory.
  runtimeStarted = true;
  ort.env.wasm.wasmBinary = undefined;
  return session;
}

/** The people model, opened. */
export const openOnnxModel: OpenModel = async (assetBase, onProgress) => {
  const session = await openSession(assetBase, MODEL_FILE, onProgress);
  const resolution = inputResolution(session);
  return {
    resolution,
    run: async (input) => {
      const tensor = new ort.Tensor('float32', input, [
        1,
        3,
        resolution,
        resolution,
      ]);
      try {
        const outputs = await session.run({ [session.inputNames[0]]: tensor });
        const labels = (await outputs.labels.getData()) as Float32Array;
        const masks = (await outputs.masks.getData()) as Float32Array;
        const maskSide = outputs.masks.dims[3];
        for (const output of Object.values(outputs)) output.dispose();
        return { labels, masks, maskSide };
      } finally {
        tensor.dispose();
      }
    },
    release: () => session.release(),
  };
};

/** The inpainting model, opened. */
export const openInpaintModel: OpenInpaintModel = async (
  assetBase,
  onProgress,
) => {
  const session = await openSession(assetBase, INPAINT_FILE, onProgress);
  const side = inputResolution(session);
  return {
    side,
    run: async (image, mask) => {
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
    },
    release: () => session.release(),
  };
};
