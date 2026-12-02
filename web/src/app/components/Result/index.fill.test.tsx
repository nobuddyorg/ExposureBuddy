// @vitest-environment jsdom
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { installCanvasStubs, type CanvasStubs } from './canvas.test-support';
import { fakeResult, renderResult } from './result.test-support';

let stubs: CanvasStubs;

beforeEach(() => {
  localStorage.clear();
  stubs = installCanvasStubs();
});

afterEach(() => {
  stubs.restore();
});

// fakeResult is 4 × 3 px; the model invented its left column.
const INVENTED = {
  width: 4,
  height: 3,
  data: Uint8Array.of(255, 0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0),
};

describe('Result, what no photo showed', () => {
  it('says the surroundings filled it, and offers no outline, without the learned model', () => {
    renderResult(fakeResult({ unseenShare: 0.25 }));
    expect(screen.getByTestId('result-unseen')).toHaveTextContent(
      'that part is filled from its surroundings',
    );
    expect(screen.queryByTestId('invented-toggle')).toBeNull();
    expect(screen.queryByTestId('result-fill-error')).toBeNull();
  });

  it('says a learned model invented it, and outlines the invented area on the picture when asked', async () => {
    const user = userEvent.setup();
    renderResult(
      fakeResult({
        unseenShare: 0.25,
        fill: { kind: 'learned', invented: INVENTED },
      }),
    );
    expect(screen.getByTestId('result-unseen')).toHaveTextContent(
      '25 % of the picture showed something moving in every photo, so no photo showed what is behind it: a learned model invented that part.',
    );
    const toggle = screen.getByRole('switch', {
      name: 'Show what was invented',
    });
    expect(toggle).toHaveAttribute('data-testid', 'invented-toggle');
    expect(toggle).not.toBeChecked();
    expect(screen.queryByTestId('invented-overlay')).toBeNull();

    await user.click(toggle);
    const overlay = screen.getByTestId('invented-overlay');
    expect(overlay).toHaveAttribute('width', '4');
    expect(overlay).toHaveAttribute('height', '3');
    await waitFor(() =>
      expect(
        stubs.context.putImageData.mock.calls.some(
          ([image]) => (image as ImageData).data[3] > 0,
        ),
      ).toBe(true),
    );

    await user.click(toggle);
    expect(screen.queryByTestId('invented-overlay')).toBeNull();
  });

  it('still offers the outline where the browser gives it no canvas to draw on', async () => {
    const user = userEvent.setup();
    renderResult(
      fakeResult({
        unseenShare: 0.25,
        fill: { kind: 'learned', invented: INVENTED },
      }),
    );
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    await user.click(screen.getByTestId('invented-toggle'));
    expect(screen.getByTestId('invented-overlay')).toBeInTheDocument();
    expect(screen.getByTestId('invented-toggle')).toBeChecked();
  });

  it('hides the outline while the photo is compared, and brings it back after', async () => {
    const user = userEvent.setup();
    renderResult(
      fakeResult({
        unseenShare: 0.25,
        fill: { kind: 'learned', invented: INVENTED },
      }),
    );
    await user.click(screen.getByTestId('invented-toggle'));
    await user.click(screen.getByTestId('compare-toggle'));
    await waitFor(() =>
      expect(screen.queryByTestId('invented-overlay')).toBeNull(),
    );
    await user.click(screen.getByTestId('compare-toggle'));
    expect(await screen.findByTestId('invented-overlay')).toBeVisible();
  });

  it('says why the learned model failed, and that the surroundings filled the area instead', () => {
    renderResult(
      fakeResult({
        unseenShare: 0.25,
        fill: { kind: 'failed', message: 'out of memory' },
      }),
    );
    expect(screen.getByTestId('result-unseen')).toHaveTextContent(
      'that part is filled from its surroundings',
    );
    expect(screen.getByRole('alert')).toHaveTextContent(
      'The learned fill did not work (out of memory), so that part is filled from its surroundings.',
    );
    expect(screen.getByRole('alert')).toHaveAttribute(
      'data-testid',
      'result-fill-error',
    );
    expect(screen.queryByTestId('invented-toggle')).toBeNull();
  });
});
