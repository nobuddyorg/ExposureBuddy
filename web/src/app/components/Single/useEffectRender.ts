'use client';

import { useEffect, useRef, useState } from 'react';

import type { SingleResult } from '../../exposure/runSingle';
import type { EffectParams } from '../../vision/effects/effectParams';
import type { RgbaImage } from '../../vision/types';
import { errorMessage } from '../Result/errorMessage';

export interface EffectRenderController {
  readonly params: EffectParams;
  /** The latest render the worker produced; the result's opening picture until the params change. */
  readonly image: RgbaImage;
  /** The message of a render that failed, empty while every render succeeded. */
  readonly error: string;
  setParams: (params: EffectParams) => void;
}

const DEBOUNCE_MS = 80;

/** Opens on the result's own first picture, then renders `result` for every change of params in its worker: debounced, newest wins. */
export function useEffectRender(result: SingleResult): EffectRenderController {
  const [params, setParams] = useState(result.opening.params);
  const [image, setImage] = useState(result.opening.image);
  const [error, setError] = useState('');
  const sequence = useRef(0);

  useEffect(() => {
    if (params === result.opening.params) return;
    sequence.current += 1;
    const id = sequence.current;
    // Only the newest request may draw: a slow earlier render resolving late is dropped.
    const isCurrent = () => id === sequence.current;
    const render = () =>
      result.render(params).then(
        (rendered) => {
          if (isCurrent()) setImage(rendered);
        },
        (cause: unknown) => {
          if (isCurrent()) setError(errorMessage(cause));
        },
      );
    const timer = setTimeout(() => void render(), DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [params, result]);

  // A result that unmounts with a render in flight must not set state afterwards.
  useEffect(
    () => () => {
      sequence.current += 1;
    },
    [],
  );

  return { params, image, error, setParams };
}
