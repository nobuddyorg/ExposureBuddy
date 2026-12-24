import type { Served, WorkerMessage } from '../vision/pipeline/protocol';
import type { WorkerFactory, WorkerPort } from './workerPort';

export type FakeHandler = (
  request: WorkerMessage & Record<string, unknown>,
  post: (message: WorkerMessage) => void,
) =>
  Served<WorkerMessage> | Promise<Served<WorkerMessage>> | Promise<void> | void;

export interface FakePort extends WorkerPort {
  readonly sent: (WorkerMessage & Record<string, unknown>)[];
  readonly transfers: (readonly ArrayBuffer[])[];
  /** How often `terminate()` was called: a real worker ignores repeats, a test can see them. */
  terminations: number;
  readonly terminated: boolean;
  /** Delivers a message as if the worker had posted it. */
  emit(message: WorkerMessage): void;
  /** Fails the worker outright, as a script that does not load would; remembered like `portFromWorker` does until it has answered. */
  emitError(message: string): void;
}

// structuredClone alone would strip the File stand-ins the tests pass of their names and types.
/** `value` as the other side of a `postMessage` gets it: every buffer in `transfer` moved, so the sender's views on it are empty. */
function delivered<Message>(
  value: Message,
  transfer: readonly ArrayBuffer[],
): Message {
  const moved = new Map(
    transfer.map((buffer) => [buffer as ArrayBufferLike, buffer.slice(0)]),
  );
  const copy = (part: unknown): unknown => {
    if (part instanceof Blob) return part;
    if (ArrayBuffer.isView(part)) {
      const view = part as Uint8Array;
      const buffer = moved.get(view.buffer);
      if (!buffer) return view.slice();
      const TypedArray = view.constructor as Uint8ArrayConstructor;
      return new TypedArray(buffer, view.byteOffset, view.length);
    }
    if (Array.isArray(part)) return part.map(copy);
    if (part === null || typeof part !== 'object') {
      if (typeof part === 'function')
        throw new TypeError('A function cannot be cloned.');
      return part;
    }
    return Object.fromEntries(
      Object.entries(part).map(([key, inner]) => [key, copy(inner)]),
    );
  };
  const message = copy(value) as Message;
  // Empties the sender's buffers; a buffer named twice throws, as it does from a real postMessage.
  structuredClone(null, { transfer: [...transfer] });
  return message;
}

/** A port whose worker is `handle`, answering on the next microtask like a real one would. */
export function createFakePort(handle: FakeHandler): FakePort {
  const listeners = new Set<(message: unknown) => void>();
  const errorListeners = new Set<(message: string) => void>();
  let answered = false;
  let startFailure = '';
  const post = (message: WorkerMessage) => {
    answered = true;
    listeners.forEach((listener) => listener(message));
  };
  const port: FakePort = {
    sent: [],
    transfers: [],
    terminations: 0,
    get terminated() {
      return port.terminations > 0;
    },
    emit: post,
    emitError(message) {
      if (!answered) startFailure = message;
      errorListeners.forEach((listener) => listener(message));
    },
    postMessage(message, transfer = []) {
      const request = delivered(message, transfer) as WorkerMessage &
        Record<string, unknown>;
      port.sent.push(request);
      port.transfers.push(transfer);
      if (port.terminated) return;
      queueMicrotask(() => {
        // A synchronous throw in the handler must become a rejection, as it would inside a real worker.
        new Promise<Awaited<ReturnType<FakeHandler>>>((resolve) =>
          resolve(handle(request, post)),
        ).then(
          (served) => {
            if (served && !port.terminated)
              post(delivered(served.response, served.transfer));
          },
          (error: unknown) =>
            post({
              type: 'error',
              id: request.id,
              message: error instanceof Error ? error.message : String(error),
            } as WorkerMessage),
        );
      });
    },
    onMessage(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    onError(listener) {
      errorListeners.add(listener);
      if (startFailure) queueMicrotask(() => listener(startFailure));
      return () => errorListeners.delete(listener);
    },
    terminate() {
      port.terminations += 1;
    },
  };
  return port;
}

export interface FakeFactory extends WorkerFactory {
  readonly aligners: FakePort[];
  readonly stacks: FakePort[];
  readonly singles: FakePort[];
  readonly fills: FakePort[];
}

export function createFakeFactory(
  align: FakeHandler,
  stack: FakeHandler,
  single: FakeHandler = () => {
    throw new Error('No single-photo worker was expected.');
  },
  fill: FakeHandler = () => {
    throw new Error('No fill worker was expected.');
  },
): FakeFactory {
  const factory: FakeFactory = {
    aligners: [],
    stacks: [],
    singles: [],
    fills: [],
    createAlignWorker() {
      const port = createFakePort(align);
      factory.aligners.push(port);
      return port;
    },
    createStackWorker() {
      const port = createFakePort(stack);
      factory.stacks.push(port);
      return port;
    },
    createSingleWorker() {
      const port = createFakePort(single);
      factory.singles.push(port);
      return port;
    },
    createFillWorker() {
      const port = createFakePort(fill);
      factory.fills.push(port);
      return port;
    },
  };
  return factory;
}

export function rgba(width: number, height: number, fill = 0) {
  return {
    width,
    height,
    data: new Uint8ClampedArray(width * height * 4).fill(fill),
  };
}

/** A single-photo worker's answer to `movers-search`: per file a tiny photo and a one-pixel mask holding its name's first letter. */
export function fakeSearch(
  request: WorkerMessage & Record<string, unknown>,
  post: (message: WorkerMessage) => void,
): Served<WorkerMessage> {
  const files = request.files as readonly { name?: string }[];
  files.forEach((_, index) =>
    post({
      type: 'movers-progress',
      id: request.id,
      phase: 'search',
      done: index + 1,
      total: files.length,
    } as WorkerMessage),
  );
  return {
    response: {
      type: 'movers-searched',
      id: request.id,
      images: files.map(() => rgba(2, 2)),
      found: files.map((file) => ({
        width: 1,
        height: 1,
        instances: [
          {
            bounds: { x: 0, y: 0, width: 1, height: 1 },
            data: Uint8Array.of(file.name?.charCodeAt(0) ?? 0),
            score: 0.9,
          },
        ],
      })),
    } as WorkerMessage,
    transfer: [],
  };
}
