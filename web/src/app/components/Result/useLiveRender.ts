'use client';

import { useEffect, useRef, useState } from 'react';

import type { RgbaImage } from '../../vision/types';
import { errorMessage } from './errorMessage';
import {
  IDLE_QUEUE,
  OPENING_DRAWN,
  finish,
  isFinal,
  offer,
  replaces,
  type Drawn,
  type Lane,
  type QueueStep,
  type RenderQueue,
} from './renderLanes';

/** What a result renders with: a burst's and a single photo's both have it; only a large single photo has a preview. */
export interface LiveRenderer<Params> {
  readonly opening: { readonly params: Params; readonly image: RgbaImage };
  /** The picture at its full size. */
  render(params: Params): Promise<RgbaImage>;
  /** A smaller picture from another worker, quick enough to follow a slider; never waits for `render`. */
  readonly preview?: (params: Params) => Promise<RgbaImage>;
}

export interface LiveRenderController<Params> {
  readonly params: Params;
  /** The newest picture a worker rendered, a preview or the full size; the opening picture until the params change. */
  readonly image: RgbaImage;
  /** Whether `image` is the full-size picture of `params`: only then may it be saved, shared or viewed full screen. */
  readonly final: boolean;
  /** Why a render of the latest params failed; empty again once they change or their full-size picture arrives. */
  readonly error: string;
  setParams: (params: Params) => void;
}

/** How long the params must rest before the full-size picture is asked for, while the previews follow every change. */
export const SETTLE_MS = 250;

interface LiveState<Params> {
  version: number;
  shown: Drawn;
  mounted: boolean;
  readonly queues: Record<Lane, RenderQueue<Request<Params>>>;
}

interface Request<Params> {
  readonly drawn: Drawn;
  readonly params: Params;
  readonly draw: (params: Params) => Promise<RgbaImage>;
}

/**
 * Opens on the result's own picture, then renders every change of params: with a preview, the preview at once and the full size
 * once the params rest; without, the full size at once. Each worker renders one request at a time, the newest of those waiting next.
 */
export function useLiveRender<Params>(
  renderer: LiveRenderer<Params>,
): LiveRenderController<Params> {
  const [params, setParamsState] = useState(renderer.opening.params);
  const [version, setVersion] = useState(0);
  const [picture, setPicture] = useState({
    image: renderer.opening.image,
    drawn: OPENING_DRAWN,
  });
  const [error, setError] = useState('');
  const live = useRef<LiveState<Params>>({
    version: 0,
    shown: OPENING_DRAWN,
    mounted: true,
    queues: { preview: IDLE_QUEUE, full: IDLE_QUEUE },
  });
  const settle = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    const state = live.current;
    state.mounted = true;
    return () => {
      state.mounted = false;
      clearTimeout(settle.current);
    };
  }, []);

  const step = (lane: Lane, next: QueueStep<Request<Params>>) => {
    live.current.queues[lane] = next.queue;
    next.start.forEach(run);
  };

  const land = (request: Request<Params>, image: RgbaImage) => {
    if (!replaces(live.current.shown, request.drawn)) return;
    live.current.shown = request.drawn;
    setPicture({ image, drawn: request.drawn });
    // A late preview is no such proof: the full size of the same change may have failed before it.
    if (request.drawn.lane === 'full') setError('');
  };

  function run(request: Request<Params>) {
    const { lane, version: asked } = request.drawn;
    request
      .draw(request.params)
      .then(
        (image) => {
          if (live.current.mounted) land(request, image);
        },
        (cause: unknown) => {
          if (live.current.mounted && asked === live.current.version)
            setError(errorMessage(cause));
        },
      )
      .finally(() => {
        // An unmounted result is disposed: what waited is never started.
        if (live.current.mounted) step(lane, finish(live.current.queues[lane]));
      });
  }

  const submit = (request: Request<Params>) =>
    step(
      request.drawn.lane,
      offer(live.current.queues[request.drawn.lane], request),
    );

  const setParams = (next: Params) => {
    live.current.version += 1;
    const current = live.current.version;
    setParamsState(next);
    setVersion(current);
    setError('');
    clearTimeout(settle.current);
    const full: Request<Params> = {
      drawn: { version: current, lane: 'full' },
      params: next,
      draw: (asked) => renderer.render(asked),
    };
    const { preview } = renderer;
    if (!preview) return submit(full);
    submit({
      drawn: { version: current, lane: 'preview' },
      params: next,
      draw: preview,
    });
    settle.current = setTimeout(() => submit(full), SETTLE_MS);
  };

  return {
    params,
    image: picture.image,
    final: isFinal(picture.drawn, version),
    error,
    setParams,
  };
}
