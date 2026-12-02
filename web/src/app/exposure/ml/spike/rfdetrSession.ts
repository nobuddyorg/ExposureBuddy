import * as ort from 'onnxruntime-web/webgpu';

import { fetchBytes } from '../fetchBytes';

// Spike #62 (throwaway), browser-only: ONNX Runtime Web with its runtime and the model served from the app's own ml/ folder.

export type Provider = 'webgpu' | 'wasm';

export interface SessionChoice {
  /** File name under ml/rfdetr/, e.g. rfdetr-seg-medium.int8.onnx. */
  readonly modelFile: string;
  readonly providers: readonly Provider[];
  /** ORT's verbose log, which names the provider every node was placed on. */
  readonly verbose: boolean;
  /** Lets the WebGPU provider take int64 tensors, which it otherwise leaves to the CPU. */
  readonly int64: boolean;
}

export interface OpenedSession {
  readonly session: ort.InferenceSession;
  readonly downloadSeconds: number;
  readonly createSeconds: number;
  readonly modelBytes: number;
}

const seconds = (since: number) => (performance.now() - since) / 1000;

/** Fetches the model and creates a session on the first provider in `providers` that ORT can initialise. */
export async function openSession(
  assetBase: string,
  choice: SessionChoice,
): Promise<OpenedSession> {
  // The .wasm (and, for the non-bundled build, its .mjs loader) come from ml/, never from a CDN.
  ort.env.wasm.wasmPaths = `${assetBase}/`;
  // GitHub Pages cannot send the cross-origin isolation headers threads need.
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.proxy = false;
  ort.env.logLevel = choice.verbose ? 'verbose' : 'warning';
  const fetched = performance.now();
  const model = await fetchBytes(
    `${assetBase}/rfdetr/${choice.modelFile}`,
    () => undefined,
  );
  const downloadSeconds = seconds(fetched);
  const created = performance.now();
  const session = await ort.InferenceSession.create(model, {
    executionProviders: [...choice.providers],
    logSeverityLevel: choice.verbose ? 0 : 2,
    logVerbosityLevel: 0,
    extra: choice.int64
      ? { 'ep.webgpuexecutionprovider.enableInt64': '1' }
      : {},
  });
  return {
    session,
    downloadSeconds,
    createSeconds: seconds(created),
    modelBytes: model.byteLength,
  };
}

/** One pass on a 1 × 3 × resolution² tensor; the outputs' data, copied off whatever device they ran on. */
export async function runPass(
  session: ort.InferenceSession,
  input: Float32Array,
  resolution: number,
): Promise<{ labels: Float32Array; masks: Float32Array; maskSide: number }> {
  const tensor = new ort.Tensor('float32', input, [
    1,
    3,
    resolution,
    resolution,
  ]);
  const outputs = await session.run({ input: tensor });
  const labels = (await outputs.labels.getData()) as Float32Array;
  const masks = (await outputs.masks.getData()) as Float32Array;
  const maskSide = outputs.masks.dims[3];
  for (const output of Object.values(outputs)) output.dispose();
  tensor.dispose();
  return { labels, masks, maskSide };
}

export function inputResolution(session: ort.InferenceSession): number {
  const metadata = session.inputMetadata[0];
  if (!metadata.isTensor) throw new Error('The model takes no tensor.');
  return Number(metadata.shape[2]);
}
