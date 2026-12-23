// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_BUDGET_BYTES } from '../vision/pipeline/budget';
import { FINDER_BYTES } from '../vision/pipeline/moverFinders';
import type { WorkerMessage } from '../vision/pipeline/protocol';
import type { DeviceProfile } from './deviceProfile';
import {
  createFakeFactory,
  fakeSearch,
  type FakeHandler,
} from './fakeWorkers.test-support';
import { alignHandler, stackHandler } from './runPipeline.test-support';
import { useExposure } from './useExposure';

/** Finds nothing in any photo: only how many workers were asked matters here. */
const moversHandler: FakeHandler = (request, post) => {
  if (request.type === 'movers-search') return fakeSearch(request, post);
  const empty = (request.items as unknown[]).map(() => ({
    width: 1,
    height: 1,
    data: new Uint8Array(1),
  }));
  return {
    response: {
      type: 'movers-masked',
      id: request.id,
      masks: empty,
      standing: empty,
      shadows: empty,
    } as unknown as WorkerMessage,
    transfer: [],
  };
};

const roomy: DeviceProfile = { poolSize: 2, budgetBytes: 4 * FINDER_BYTES };

/** How many single-photo workers a Remove run of two photos started on `profile`. */
async function findersOn(profile: DeviceProfile): Promise<number> {
  const factory = createFakeFactory(
    alignHandler(),
    stackHandler(),
    moversHandler,
  );
  const { result } = renderHook(() => useExposure(factory, profile));
  // The browser is asked where the model runs once the hook is mounted.
  await act(async () => {});
  act(() =>
    result.current.start(
      {
        files: [new File(['ok'], 'a.jpg'), new File(['ok'], 'b.jpg')],
        reference: 0,
        movers: { look: 'remove', detail: 'fast', fill: 'surround' },
      },
      'low',
    ),
  );
  await vi.waitFor(() => expect(result.current.state.status).toBe('ready'));
  return factory.singles.length;
}

/** The page as `userAgent` shows it on a visit the service worker isolated, with four cores. */
function isolatedPage(userAgent: string) {
  vi.stubGlobal('crossOriginIsolated', true);
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(userAgent);
  vi.spyOn(navigator, 'hardwareConcurrency', 'get').mockReturnValue(4);
}

describe('the workers that search for movers', () => {
  afterEach(() => {
    Reflect.deleteProperty(navigator, 'gpu');
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('are two where the model runs on one Wasm thread and the device has the cores and the memory', async () => {
    expect(await findersOn(roomy)).toBe(2);
  });

  it('are one where the model gets several threads', async () => {
    isolatedPage('AppleWebKit/537.36 Chrome/143.0.0.0 Safari/537.36');
    expect(await findersOn(roomy)).toBe(1);
  });

  // Isolated like the others, but its model stays on one thread, so a second worker still pays.
  it('are two on WebKit, isolated or not', async () => {
    isolatedPage('AppleWebKit/605.1.15 Version/26.2 Safari/605.1.15');
    expect(await findersOn(roomy)).toBe(2);
  });

  it('are one where the budget holds no second model', async () => {
    expect(
      await findersOn({ ...roomy, budgetBytes: DEFAULT_BUDGET_BYTES }),
    ).toBe(1);
  });

  it('are one where the model runs on WebGPU', async () => {
    Object.defineProperty(navigator, 'gpu', {
      value: { requestAdapter: async () => ({}) },
      configurable: true,
    });
    expect(await findersOn(roomy)).toBe(1);
  });
});
