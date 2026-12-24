import { render } from '@testing-library/react';
import { vi } from 'vitest';

import type { ExposureResult } from '../../exposure/runPipeline';
import { I18nProvider } from '../../i18n/I18nProvider';
import {
  defaultCompositeParams,
  trailCompositeParams,
} from '../../vision/stack/compositeParams';
import type { AlignmentStatus, FrameReport } from '../../vision/types';
import { rgbaImage } from './canvas.test-support';
import Result from './index';

const RESULT_SIZE = { width: 4, height: 3 };

/** What the fake stack opens with: the defaults for its 5 aligned frames and 4 px long edge, drawn in 50. */
export const FAKE_OPENING = {
  params: defaultCompositeParams({ frameCount: 5, longEdge: 4 }),
  image: rgbaImage(4, 3, 50),
};

/** One frame report per status, in the order of the photos. */
export function frameReports(
  statuses: readonly AlignmentStatus[],
): FrameReport[] {
  return statuses.map((status, index) => ({
    index,
    status,
    matches: 90,
    inliers: 60,
  }));
}

/** A finished stack whose renders answer at once with a distinct image each; override to control timing. */
export function fakeResult(
  overrides: Partial<ExposureResult> = {},
): ExposureResult {
  const trailed = overrides.trailedMovers === true;
  return {
    ...RESULT_SIZE,
    frames: [],
    alignedCount: 5,
    totalCount: 6,
    trailedMovers: false,
    unseenShare: 0,
    fill: { kind: 'surround' },
    opening: trailed
      ? { ...FAKE_OPENING, params: trailCompositeParams(FAKE_OPENING.params) }
      : FAKE_OPENING,
    render: vi.fn(async () => rgbaImage(4, 3, 100)),
    renderReference: vi.fn(async () => rgbaImage(4, 3, 200)),
    dispose: vi.fn(),
    ...overrides,
  };
}

export function renderResult(result: ExposureResult = fakeResult()) {
  const onChangeSettings = vi.fn();
  const onNewPhotos = vi.fn();
  localStorage.setItem('lang', 'en');
  const view = render(
    <I18nProvider>
      <Result
        result={result}
        totalCount={6}
        onChangeSettings={onChangeSettings}
        onNewPhotos={onNewPhotos}
        shotDate={{ kind: 'undated' }}
      />
    </I18nProvider>,
  );
  return { ...view, result, onChangeSettings, onNewPhotos };
}
