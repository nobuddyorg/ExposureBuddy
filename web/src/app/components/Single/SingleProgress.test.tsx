// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { SingleProgress as Progress } from '../../exposure/runSingle';
import { I18nProvider } from '../../i18n/I18nProvider';
import SingleProgress from './SingleProgress';

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('lang', 'en');
});

function renderProgress(
  progress: Progress,
  extra: { photo?: File; millisecondsLeft?: number } = {},
) {
  const onCancel = vi.fn();
  render(
    <I18nProvider>
      <SingleProgress progress={progress} onCancel={onCancel} {...extra} />
    </I18nProvider>,
  );
  return onCancel;
}

describe('SingleProgress', () => {
  it('names the stage and shows the megabytes while the model downloads', () => {
    renderProgress({
      stage: 'model',
      done: 5 * 1024 * 1024,
      total: 17 * 1024 * 1024,
    });
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      'Ghosting the people',
    );
    expect(screen.getByTestId('progress-stage')).toHaveTextContent(
      'Loading the detection model',
    );
    expect(screen.getByText('5 of 17 MB')).toBeVisible();
    const bar = screen.getByRole('progressbar', {
      name: 'Loading the detection model',
    });
    expect(bar).toHaveAttribute('aria-valuenow', '24');
    expect(bar).toHaveAttribute(
      'aria-valuetext',
      'Loading the detection model: 5 of 17 MB',
    );
  });

  it('counts the sections searched while people are found', () => {
    renderProgress({ stage: 'detect', done: 40, total: 90 });
    expect(screen.getByTestId('progress-count')).toHaveTextContent(
      '40 of 90 sections',
    );
    expect(screen.getByRole('progressbar')).toHaveAttribute(
      'aria-valuetext',
      'Finding people: 40 of 90 sections',
    );
  });

  it('has no count for a step of one item', () => {
    renderProgress({ stage: 'decode', done: 0, total: 1 });
    const bar = screen.getByRole('progressbar');
    expect(bar).toHaveAttribute('aria-valuenow', '0');
    expect(bar).toHaveAttribute('aria-valuetext', 'Reading the photo');
    expect(screen.queryByTestId('progress-count')).toBeNull();
  });

  it('says how long the step still needs once that is known, and nothing before', () => {
    renderProgress({ stage: 'detect', done: 40, total: 90 });
    expect(screen.queryByTestId('progress-time-left')).toBeNull();
    cleanup();
    renderProgress(
      { stage: 'detect', done: 40, total: 90 },
      { millisecondsLeft: 38_000 },
    );
    expect(screen.getByTestId('progress-time-left')).toHaveTextContent(
      'About 40 s left for this step',
    );
  });

  it('shows the photo, and nothing in its place before one is given', async () => {
    vi.stubGlobal('URL', {
      ...URL,
      createObjectURL: () => 'blob:photo',
      revokeObjectURL: () => {},
    });
    renderProgress(
      { stage: 'decode', done: 0, total: 1 },
      { photo: new File(['x'], 'one.jpg') },
    );
    expect(
      await screen.findByRole('img', { name: 'The photo being worked on' }),
    ).toHaveAttribute('src', 'blob:photo');
    cleanup();
    vi.unstubAllGlobals();
    renderProgress({ stage: 'decode', done: 0, total: 1 });
    expect(screen.queryByTestId('progress-photo')).toBeNull();
  });

  it('names the first render as a step of its own, at the end of the bar', () => {
    renderProgress({ stage: 'render', done: 0, total: 1 });
    expect(screen.getByTestId('progress-stage')).toHaveTextContent(
      'Rendering the picture',
    );
    expect(screen.getByRole('progressbar')).toHaveAttribute(
      'aria-valuenow',
      '95',
    );
  });

  it('lets the visitor cancel', async () => {
    const onCancel = renderProgress({ stage: 'decode', done: 0, total: 1 });
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
