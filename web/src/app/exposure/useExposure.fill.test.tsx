// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { DEFAULT_BUDGET_BYTES } from '../vision/pipeline/budget';
import type { WorkerMessage } from '../vision/pipeline/protocol';
import type { BurstMovers } from './moversChoice';
import {
  createFakeFactory,
  fakeSearch,
  rgba,
  type FakeHandler,
} from './fakeWorkers.test-support';
import { alignHandler, stackHandler } from './runPipeline.test-support';
import { useExposure } from './useExposure';

const oneMaskPerItem = (request: Record<string, unknown>) =>
  (request.items as unknown[]).map(() => ({
    width: 1,
    height: 1,
    data: new Uint8Array(1),
  }));

/** Finds one empty mask per photo, so the run goes on to stack. */
const moversHandler: FakeHandler = (request, post) =>
  request.type === 'movers-search'
    ? fakeSearch(request, post)
    : {
        response: {
          type: 'movers-masked',
          id: request.id,
          masks: oneMaskPerItem(request),
          standing: oneMaskPerItem(request),
          shadows: oneMaskPerItem(request),
        } as unknown as WorkerMessage,
        transfer: [],
      };

/** The fake stack, with a quarter of its crop seen by no frame, handed over when asked. */
const unseenStack: FakeHandler = (request, post) => {
  const { id } = request;
  if (request.type === 'stack-rows')
    return { response: { type: 'stacked', id, unseen: 6 }, transfer: [] };
  if (request.type === 'take-unseen')
    return {
      response: {
        type: 'unseen',
        id,
        image: rgba(6, 4),
        holes: { width: 6, height: 4, data: new Uint8Array(24) },
      } as WorkerMessage,
      transfer: [],
    };
  return stackHandler()(request, post);
};

const fillHandler: FakeHandler = (request) => ({
  response: {
    type: 'filled',
    id: request.id,
    image: request.image,
    holes: request.holes,
  } as WorkerMessage,
  transfer: [],
});

const file = (verdict: string) =>
  new File([verdict], `${verdict}.jpg`, { type: 'image/jpeg' });

async function combine(movers: BurstMovers) {
  const factory = createFakeFactory(
    alignHandler(),
    unseenStack,
    moversHandler,
    fillHandler,
  );
  const { result } = renderHook(() =>
    useExposure(factory, { poolSize: 2, budgetBytes: DEFAULT_BUDGET_BYTES }),
  );
  act(() =>
    result.current.start(
      { files: [file('ok'), file('ok'), file('ok')], reference: 1, movers },
      'low',
    ),
  );
  await vi.waitFor(() => expect(result.current.state.status).toBe('ready'));
  return factory;
}

describe('useExposure, the learned fill', () => {
  it("invents what no photo showed with the model from the page's own folder when Remove asks for it", async () => {
    const factory = await combine({
      look: 'remove',
      detail: 'fast',
      fill: 'learned',
    });
    expect(factory.fills).toHaveLength(1);
    expect(factory.fills[0].sent[0]).toMatchObject({
      type: 'fill',
      assetBase: `${window.location.origin}/ml`,
    });
  });

  it('starts no model when Remove fills from the surroundings, nor for the blur', async () => {
    const surround = await combine({
      look: 'remove',
      detail: 'fast',
      fill: 'surround',
    });
    expect(surround.fills).toHaveLength(0);
    const blur = await combine({
      look: 'blur',
      detail: 'fast',
      standingBlur: 0,
    });
    expect(blur.fills).toHaveLength(0);
  });
});
