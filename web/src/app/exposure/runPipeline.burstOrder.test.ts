import { describe, expect, it, vi } from 'vitest';

import { emptySmearSum } from '../vision/effects/smear';
import type { Served, WorkerMessage } from '../vision/pipeline/protocol';
import type { SingleWorkerResponse } from '../vision/pipeline/singleProtocol';
import {
  createFakeFactory,
  fakeSearch,
  type FakeFactory,
  type FakeHandler,
} from './fakeWorkers.test-support';
import type { KeptWork } from './keptWork';
import {
  alignHandler,
  file,
  run,
  stackHandler,
  WORKING,
} from './runPipeline.test-support';

const PHOTOS = ['a', 'b', 'c', 'd', 'e'].map((name) => file(name));
const MOVERS = {
  assetBase: 'https://example.test/ml',
  detail: 'fast',
  finders: 1,
} as const;
const TRAIL = { standingBlur: 0 };

/** Answers the first photos last: the later a photo comes in the burst, the sooner it is aligned. */
const lastFirst: FakeHandler = async (request, post) => {
  const align = alignHandler();
  if (request.type === 'align') {
    const position = PHOTOS.findIndex((photo) => photo === request.file);
    await new Promise((resolve) =>
      setTimeout(resolve, (PHOTOS.length - position) * 5),
    );
  }
  const served = await align(request, post);
  if (!served) throw new Error('The align worker always answers.');
  return served;
};

/** One pixel holding `value`. */
const pixel = (value: number) => ({
  width: 1,
  height: 1,
  data: Uint8Array.of(value),
});

/** Every mask holds the first letter of the photo it was made for. */
const single: FakeHandler = async (
  request,
  post,
): Promise<Served<WorkerMessage>> => {
  if (request.type === 'movers-search') return fakeSearch(request, post);
  const items = request.items as { file: Blob }[];
  const letters = await Promise.all(items.map((item) => item.file.text()));
  const masks = letters.map((letter) => pixel(letter.charCodeAt(0)));
  const trail = { sum: emptySmearSum(WORKING), frames: items.length };
  const { id } = request;
  const response: SingleWorkerResponse =
    request.type === 'movers-trail'
      ? { type: 'movers-trailed', id, trail }
      : {
          type: 'movers-masked',
          id,
          masks,
          standing: masks,
          shadows: masks.map(() => pixel(0)),
          trail,
        };
  return { response, transfer: [] };
};

function start(
  reference: number,
  overrides: {
    kept?: KeptWork;
    files?: ReturnType<typeof file>[];
    names?: string[];
  } = {},
) {
  const factory = createFakeFactory(lastFirst, stackHandler(), single);
  const onKeep = vi.fn<(work: KeptWork) => void>();
  const { result } = run([], {
    files: PHOTOS,
    names: PHOTOS.map(({ name }) => name),
    reference,
    options: {
      quality: 'low',
      poolSize: PHOTOS.length,
      movers: { ...MOVERS, trail: TRAIL },
    },
    workers: factory,
    onKeep,
    ...overrides,
  });
  return { factory, onKeep, result };
}

const requestsTo = (port: FakeFactory['stacks'][number], type: string) =>
  port.sent.filter((request) => request.type === type);

/** The letter in each mask the stack worker got, by the frame it got it for. */
const masksGiven = (factory: FakeFactory) =>
  requestsTo(factory.stacks[0], 'add-mask').map(({ index, mask }) => [
    index,
    String.fromCharCode((mask as { data: Uint8Array }).data[0]),
  ]);

const filesOf = (request: Record<string, unknown>) =>
  (request.items as { file: Blob }[]).map((item) => item.file);

describe('runPipeline, the order the movers are followed in', () => {
  it.each([0, 2, 4])(
    'takes the photos in burst order around reference %i, though they finished aligning in another',
    async (reference) => {
      const { factory, result } = start(reference);
      await result;
      const added = requestsTo(factory.stacks[0], 'add-frame').map(
        ({ index }) => index,
      );
      expect(added).toEqual(
        [4, 3, 2, 1, 0].filter((index) => index !== reference),
      );

      const [search, masks] = factory.singles[0].sent;
      expect(search.files).toEqual(PHOTOS);
      expect(filesOf(masks)).toEqual(PHOTOS);
      expect(masks.reference).toBe(reference);
      expect(masksGiven(factory)).toEqual(
        ['a', 'b', 'c', 'd', 'e'].map((letter, index) => [
          index === reference ? 'reference' : index,
          letter,
        ]),
      );
    },
  );

  it('leaves out a photo that could not be aligned, and names the reference among the others', async () => {
    const files = [PHOTOS[0], file('skip'), PHOTOS[2], PHOTOS[3]];
    const { factory, result } = start(2, {
      files,
      names: files.map(({ name }) => name),
    });
    await result;
    const [search, masks] = factory.singles[0].sent;
    expect(search.files).toEqual([PHOTOS[0], PHOTOS[2], PHOTOS[3]]);
    expect(filesOf(masks)).toEqual([PHOTOS[0], PHOTOS[2], PHOTOS[3]]);
    expect(masks.reference).toBe(1);
    expect(masksGiven(factory)).toEqual([
      [0, 'a'],
      ['reference', 'c'],
      [3, 'd'],
    ]);
  });

  it('draws the trails of a second run in the same order, over the masks kept from the first', async () => {
    const first = start(2);
    await first.result;
    const kept = first.onKeep.mock.lastCall?.[0];
    const second = start(2, { kept });
    await second.result;
    const [again] = second.factory.singles[0].sent;
    expect(again.type).toBe('movers-trail');
    expect(filesOf(again)).toEqual(PHOTOS);
    expect(again.reference).toBe(2);
    expect(masksGiven(second.factory)).toEqual(masksGiven(first.factory));
  });
});
