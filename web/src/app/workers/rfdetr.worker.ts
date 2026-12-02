import { decodeFitting } from '../exposure/decode';
import { allowOnlyOwnOrigin } from '../exposure/ml/ownOriginOnly';
import {
  inputResolution,
  openSession,
  runPass,
  type OpenedSession,
  type SessionChoice,
} from '../exposure/ml/spike/rfdetrSession';
import { workerScope } from '../exposure/workerScope';
import {
  paintPeople,
  planTiles,
  toInputTensor,
} from '../vision/spike/rfdetrPeople';

// Spike #62 (throwaway): one photo through RF-DETR-Seg on ONNX Runtime Web, timed step by step.
allowOnlyOwnOrigin(self);

export interface SpikeRequest extends SessionChoice {
  readonly file: Blob;
  readonly assetBase: string;
  readonly longEdge: number;
  readonly tiled: boolean;
  readonly overlap: number;
  readonly thresholds: readonly number[];
}

const scope = workerScope();
const opened = new Map<string, Promise<OpenedSession>>();
const logs: string[] = [];
for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
  const original = console[level].bind(console);
  console[level] = (...args: unknown[]) => {
    logs.push(args.map(String).join(' '));
    original(...args);
  };
}

const since = (start: number) => (performance.now() - start) / 1000;

async function run(request: SpikeRequest) {
  logs.length = 0;
  const key = `${request.modelFile}|${request.providers.join(',')}|${request.verbose}|${request.int64}`;
  const fresh = !opened.has(key);
  if (fresh) opened.set(key, openSession(request.assetBase, request));
  const { session, ...load } = await opened.get(key)!;
  const started = performance.now();
  const image = await decodeFitting(request.file, request.longEdge);
  const decodeSeconds = since(started);
  const resolution = inputResolution(session);
  const whole = { x: 0, y: 0, width: image.width, height: image.height };
  const regions = request.tiled
    ? [whole, ...planTiles(image, resolution, request.overlap)]
    : [whole];
  const masks = request.thresholds.map(() => ({
    width: image.width,
    height: image.height,
    data: new Uint8Array(image.width * image.height),
  }));
  const passSeconds: number[] = [];
  const people = request.thresholds.map(() => 0);
  for (const region of regions) {
    const input = toInputTensor(image, region, resolution);
    const before = performance.now();
    const outputs = await runPass(session, input, resolution);
    passSeconds.push(since(before));
    request.thresholds.forEach((threshold, index) => {
      people[index] += paintPeople(outputs, {
        region,
        threshold,
        into: masks[index],
      });
    });
  }
  return {
    type: 'done',
    width: image.width,
    height: image.height,
    resolution,
    passes: regions.length,
    people,
    masks: masks.map((mask) => mask.data),
    timings: {
      ...(fresh
        ? load
        : {
            downloadSeconds: 0,
            createSeconds: 0,
            modelBytes: load.modelBytes,
          }),
      decodeSeconds,
      passSeconds,
      searchSeconds: since(started),
    },
    logs: [...logs],
  };
}

scope.onmessage = (event) => {
  run(event.data as SpikeRequest).then(
    (result) =>
      scope.postMessage(
        result,
        result.masks.map((mask) => mask.buffer),
      ),
    (error: unknown) =>
      scope.postMessage({
        type: 'error',
        message:
          error instanceof Error
            ? `${error.message}\n${error.stack}`
            : String(error),
        logs: [...logs],
      }),
  );
};
