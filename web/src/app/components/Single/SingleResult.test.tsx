// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { SingleResult as Result } from '../../exposure/runSingle';
import { I18nProvider } from '../../i18n/I18nProvider';
import { DEFAULT_SINGLE_PARAMS } from '../../vision/effects/effectParams';
import type { FoundInstances } from '../../vision/effects/instanceMask';
import {
  NO_EDIT,
  PAINTED_OUT,
  UNPAINTED,
} from '../../vision/effects/peopleEdit';
import {
  installCanvasStubs,
  rgbaImage,
  type CanvasStubs,
} from '../Result/canvas.test-support';
import SingleResult from './SingleResult';

let stubs: CanvasStubs;

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('lang', 'en');
  stubs = installCanvasStubs();
});

afterEach(() => {
  stubs.restore();
  vi.restoreAllMocks();
});

const OPENING = rgbaImage(4, 3, 50);

// Found at twice the picture's size: a person on the left, a statue on the right.
const PEOPLE: FoundInstances = {
  width: 8,
  height: 6,
  instances: [
    {
      score: 0.9,
      bounds: { x: 1, y: 1, width: 2, height: 4 },
      data: new Uint8Array(8).fill(255),
    },
    {
      score: 0.9,
      bounds: { x: 6, y: 0, width: 1, height: 3 },
      data: new Uint8Array(3).fill(255),
    },
  ],
};

function renderSingle(overrides: Partial<Result> = {}) {
  const renderEffect = vi.fn<Result['render']>(async () =>
    rgbaImage(4, 3, 100),
  );
  const renderOriginal = vi.fn<Result['renderReference']>(async () =>
    rgbaImage(4, 3, 200),
  );
  const result: Result = {
    width: 4,
    height: 3,
    people: PEOPLE,
    opening: { params: DEFAULT_SINGLE_PARAMS, image: OPENING },
    render: renderEffect,
    renderReference: renderOriginal,
    dispose: vi.fn(),
    ...overrides,
  };
  const onChangeSettings = vi.fn();
  const onNewPhotos = vi.fn();
  render(
    <I18nProvider>
      <SingleResult
        result={result}
        onChangeSettings={onChangeSettings}
        onNewPhotos={onNewPhotos}
        shotDate={{ kind: 'undated' }}
      />
    </I18nProvider>,
  );
  return { renderEffect, renderOriginal, onChangeSettings, onNewPhotos };
}

describe('SingleResult', () => {
  it('draws the default effect the run rendered in the same commit, at the photo size, without rendering again', () => {
    const { renderEffect } = renderSingle();
    expect(renderEffect).not.toHaveBeenCalled();
    expect(stubs.context.putImageData).toHaveBeenCalledOnce();
    const [[drawn]] = stubs.context.putImageData.mock.calls as [[ImageData]];
    expect(drawn.data).toBe(OPENING.data);
    expect(screen.getByTestId('download')).toBeEnabled();
    const canvas = screen.getByTestId('result-canvas');
    expect(canvas).toHaveAccessibleName(
      'Photo with the people turned into ghosts',
    );
    expect(canvas).toHaveAttribute('width', '4');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      'Your ghosted photo',
    );
    expect(screen.getByTestId('result-stats')).toHaveTextContent('4 × 3 px');
  });

  it('shows the strength as a percentage and re-renders when it moves', async () => {
    const { renderEffect } = renderSingle();
    const slider = screen.getByTestId('strength-slider');
    expect(slider).toHaveValue('50');
    fireEvent.change(slider, { target: { value: '80' } });
    await waitFor(() =>
      expect(renderEffect).toHaveBeenLastCalledWith({
        ...DEFAULT_SINGLE_PARAMS,
        strength: 0.8,
      }),
    );
  });

  it('starts with the mask as the model drew it and re-renders when the outline grows', async () => {
    const { renderEffect } = renderSingle();
    const slider = screen.getByTestId('grow-slider');
    expect(slider).toHaveValue('0');
    fireEvent.change(slider, { target: { value: '40' } });
    await waitFor(() =>
      expect(renderEffect).toHaveBeenLastCalledWith({
        ...DEFAULT_SINGLE_PARAMS,
        grow: 0.4,
      }),
    );
  });

  it('offers a direction for motion blur and smear only', async () => {
    const { renderEffect } = renderSingle();
    expect(screen.getByTestId('angle-slider')).toBeVisible();
    fireEvent.change(screen.getByTestId('angle-slider'), {
      target: { value: '90' },
    });
    await waitFor(() =>
      expect(renderEffect).toHaveBeenLastCalledWith({
        ...DEFAULT_SINGLE_PARAMS,
        angle: 90,
      }),
    );
    await userEvent.selectOptions(screen.getByTestId('effect-select'), 'smear');
    expect(screen.getByTestId('angle-slider')).toBeVisible();
    await userEvent.selectOptions(
      screen.getByTestId('effect-select'),
      'liquid',
    );
    expect(screen.queryByTestId('angle-slider')).toBeNull();
    await userEvent.selectOptions(screen.getByTestId('effect-select'), 'smoke');
    expect(screen.queryByTestId('angle-slider')).toBeNull();
    await waitFor(() =>
      expect(renderEffect).toHaveBeenLastCalledWith({
        ...DEFAULT_SINGLE_PARAMS,
        effect: 'smoke',
        angle: 90,
      }),
    );
  });

  it('shows the original photo while comparing, and disables the controls and the export', async () => {
    const { renderOriginal } = renderSingle();
    await waitFor(() =>
      expect(stubs.context.putImageData).toHaveBeenCalledTimes(1),
    );
    await userEvent.click(screen.getByTestId('compare-toggle'));
    await waitFor(() => expect(renderOriginal).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(stubs.context.putImageData).toHaveBeenCalledTimes(2),
    );
    expect(screen.getByTestId('result-canvas')).toHaveAccessibleName(
      'One of the original photos',
    );
    expect(screen.getByTestId('strength-slider')).toBeDisabled();
    expect(screen.getByTestId('grow-slider')).toBeDisabled();
    expect(screen.getByTestId('effect-select')).toBeDisabled();
    expect(screen.getByTestId('download')).toBeDisabled();
  });

  it('saves the picture and says so', async () => {
    renderSingle();
    await waitFor(() => expect(stubs.context.putImageData).toHaveBeenCalled());
    const createObjectURL = vi.fn(() => 'blob:x');
    vi.stubGlobal('URL', { ...URL, createObjectURL, revokeObjectURL: vi.fn() });
    await userEvent.click(screen.getByTestId('download'));
    await waitFor(() =>
      expect(screen.getByTestId('export-status')).toHaveTextContent(/Saved as/),
    );
    vi.unstubAllGlobals();
  });

  it('goes back to the picker to change the detail, or to pick a new photo', async () => {
    const { onChangeSettings, onNewPhotos } = renderSingle();
    await userEvent.click(screen.getByTestId('change-settings'));
    expect(onChangeSettings).toHaveBeenCalledTimes(1);
    expect(onNewPhotos).not.toHaveBeenCalled();
    await userEvent.click(screen.getByTestId('new-photos'));
    expect(onNewPhotos).toHaveBeenCalledTimes(1);
  });

  it('says why a render failed', async () => {
    renderSingle({
      render: vi.fn(async () => {
        throw new Error('out of memory');
      }),
    });
    fireEvent.change(screen.getByTestId('strength-slider'), {
      target: { value: '80' },
    });
    expect(await screen.findByRole('alert')).toHaveTextContent('out of memory');
  });

  it('claims no drawing once a render failed, and drops the message with the next change', async () => {
    const render = vi
      .fn<Result['render']>(async () => rgbaImage(4, 3, 100))
      .mockRejectedValueOnce(new Error('lost'));
    renderSingle({ render });
    const slider = screen.getByTestId('strength-slider');
    fireEvent.change(slider, { target: { value: '80' } });
    await screen.findByRole('alert');
    expect(screen.getByTestId('export-status')).toBeEmptyDOMElement();
    fireEvent.change(slider, { target: { value: '70' } });
    await waitFor(() => expect(screen.getByTestId('download')).toBeEnabled());
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows the original while the picture is held, and the effect again on release', async () => {
    renderSingle();
    await waitFor(() =>
      expect(stubs.context.putImageData).toHaveBeenCalledTimes(1),
    );
    const canvas = screen.getByTestId('result-canvas');
    fireEvent.pointerDown(canvas);
    await waitFor(() =>
      expect(canvas).toHaveAccessibleName('One of the original photos'),
    );
    fireEvent.pointerUp(canvas);
    await waitFor(() =>
      expect(canvas).toHaveAccessibleName(
        'Photo with the people turned into ghosts',
      ),
    );
    fireEvent.pointerDown(canvas);
    fireEvent.pointerCancel(canvas);
    fireEvent.pointerDown(canvas);
    fireEvent.pointerLeave(canvas);
    fireEvent.contextMenu(canvas);
    await waitFor(() =>
      expect(canvas).toHaveAccessibleName(
        'Photo with the people turned into ghosts',
      ),
    );
  });

  it('opens the picture full screen on a tap, as the burst result does', async () => {
    const user = userEvent.setup();
    const { renderEffect } = renderSingle();
    const canvas = screen.getByTestId('result-canvas');
    fireEvent.pointerDown(canvas);
    fireEvent.pointerUp(canvas);
    expect(screen.getByTestId('viewer-canvas')).toHaveAccessibleName(
      'Photo with the people turned into ghosts',
    );
    expect(renderEffect).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Close full screen' }));
    expect(screen.queryByTestId('viewer')).toBeNull();
  });

  describe('where the browser can share files', () => {
    const stubShare = (share: (data: ShareData) => Promise<void>) => {
      Object.defineProperty(navigator, 'canShare', {
        value: () => true,
        configurable: true,
      });
      Object.defineProperty(navigator, 'share', {
        value: share,
        configurable: true,
      });
      return () => {
        delete (navigator as { canShare?: unknown }).canShare;
        delete (navigator as { share?: unknown }).share;
      };
    };

    it('shares the JPEG with the screen title', async () => {
      const share = vi.fn(async () => {});
      const restore = stubShare(share);
      try {
        renderSingle();
        await userEvent.click(await screen.findByTestId('share'));
        await waitFor(() => expect(share).toHaveBeenCalledOnce());
        const [data] = share.mock.calls[0] as unknown as [ShareData];
        expect(data.title).toBe('Your ghosted photo');
        expect(data.files?.[0].type).toBe('image/jpeg');
      } finally {
        restore();
      }
    });

    it('saves instead, and says so, when sharing fails', async () => {
      vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(
        () => {},
      );
      vi.stubGlobal('URL', {
        ...URL,
        createObjectURL: () => 'blob:x',
        revokeObjectURL: () => {},
      });
      const restore = stubShare(() => Promise.reject(new Error('no app')));
      try {
        renderSingle();
        await userEvent.click(await screen.findByTestId('share'));
        await waitFor(() =>
          expect(screen.getByTestId('export-status')).toHaveTextContent(
            'Sharing did not work, so the image was saved instead.',
          ),
        );
      } finally {
        restore();
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
      }
    });
  });

  it('says why the picture could not be saved', async () => {
    renderSingle();
    await waitFor(() => expect(stubs.context.putImageData).toHaveBeenCalled());
    stubs.toBlob.mockImplementation((callback: BlobCallback) => callback(null));
    await userEvent.click(screen.getByTestId('download'));
    await waitFor(() =>
      expect(screen.getByTestId('export-status')).toHaveTextContent(
        'Something went wrong',
      ),
    );
  });

  describe('correcting who the effect covers', () => {
    // The picture shows 80 × 60 on screen: ten screen pixels a detection pixel, the brush's grid a cell per 40.
    const BOX = {
      left: 0,
      top: 0,
      right: 80,
      bottom: 60,
      width: 80,
      height: 60,
    };

    beforeEach(() => {
      HTMLElement.prototype.setPointerCapture = vi.fn();
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
        BOX as DOMRect,
      );
    });

    const persons = () => screen.queryAllByTestId('person-toggle');
    const lastPeople = (
      renderEffect: ReturnType<typeof renderSingle>['renderEffect'],
    ) => renderEffect.mock.lastCall?.[0].people;

    it('shows nothing of the detection until asked, then outlines it over the picture and lists everyone in reading order', async () => {
      renderSingle();
      expect(screen.queryByTestId('people-surface')).toBeNull();
      expect(persons()).toHaveLength(0);
      const toggle = screen.getByTestId('people-toggle');
      expect(toggle).toHaveAttribute('aria-pressed', 'false');
      expect(toggle).toHaveAccessibleName('Show who was found');
      await userEvent.click(toggle);
      expect(toggle).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByTestId('people-surface')).toHaveAttribute(
        'width',
        '8',
      );
      expect(persons().map((person) => person.textContent)).toEqual([
        'Person 1, included',
        'Person 2, included',
      ]);
      const drawn = stubs.context.putImageData.mock.calls
        .map(([image]) => image as ImageData)
        .filter((image) => image.width === PEOPLE.width);
      expect(drawn).toHaveLength(1);
      expect(screen.getByText(/Tap a marked person/)).toBeInTheDocument();
      await userEvent.click(toggle);
      expect(screen.queryByTestId('people-surface')).toBeNull();
    });

    it('leaves a person out with Space on their button and brings them back with a second, rendering each time', async () => {
      const { renderEffect } = renderSingle();
      await userEvent.click(screen.getByTestId('people-toggle'));
      persons()[1].focus();
      await userEvent.keyboard(' ');
      await waitFor(() =>
        expect(lastPeople(renderEffect)).toEqual({ ...NO_EDIT, excluded: [1] }),
      );
      expect(persons()[1]).toHaveAccessibleName('Person 2, left out');
      expect(persons()[1]).toHaveFocus();
      await userEvent.keyboard(' ');
      await waitFor(() =>
        expect(lastPeople(renderEffect)).toEqual({ ...NO_EDIT, excluded: [] }),
      );
      expect(persons()[1]).toHaveAccessibleName('Person 2, included');
    });

    it('toggles the person under a tap on the picture, and nothing beside everyone', async () => {
      const { renderEffect } = renderSingle();
      await userEvent.click(screen.getByTestId('people-toggle'));
      const surface = screen.getByTestId('people-surface');
      // (25, 35) on screen is detection pixel (2, 3): the person.
      fireEvent.pointerUp(surface, {
        isPrimary: true,
        clientX: 25,
        clientY: 35,
      });
      await waitFor(() =>
        expect(lastPeople(renderEffect)).toEqual({ ...NO_EDIT, excluded: [0] }),
      );
      expect(persons()[0]).toHaveAccessibleName('Person 1, left out');
      const calls = renderEffect.mock.calls.length;
      fireEvent.pointerUp(surface, {
        isPrimary: true,
        clientX: 45,
        clientY: 55,
      });
      fireEvent.pointerUp(surface, {
        isPrimary: false,
        clientX: 65,
        clientY: 5,
      });
      fireEvent.pointerUp(surface, {
        isPrimary: true,
        button: 2,
        clientX: 65,
        clientY: 5,
      });
      fireEvent.contextMenu(surface);
      expect(renderEffect).toHaveBeenCalledTimes(calls);
    });

    it('paints what the model got wrong with the shared brush, on a grid of the detection, and undoes it', async () => {
      const { renderEffect } = renderSingle();
      await userEvent.click(screen.getByTestId('paint-toggle'));
      expect(screen.getByTestId('brush-keep')).toHaveAccessibleName(
        'Add to the effect',
      );
      expect(screen.getByTestId('brush-empty')).toHaveAccessibleName(
        'Keep as photographed',
      );
      const surface = screen.getByTestId('paint-surface');
      // An 8 × 6 detection is a 2 × 2 grid; a dab on the centre of the top left cell.
      fireEvent.pointerDown(surface, {
        pointerId: 1,
        isPrimary: true,
        clientX: 20,
        clientY: 15,
      });
      fireEvent.pointerUp(surface, {
        pointerId: 1,
        isPrimary: true,
        clientX: 20,
        clientY: 15,
      });
      await waitFor(() =>
        expect(lastPeople(renderEffect)?.painted.width).toBe(2),
      );
      const painted = lastPeople(renderEffect)?.painted;
      expect(painted?.height).toBe(2);
      expect(painted?.data[0]).toBe(PAINTED_OUT);
      expect(painted?.data[3]).toBe(UNPAINTED);
      expect(screen.getByText(/Paint over the picture/)).toBeInTheDocument();
      await userEvent.click(screen.getByTestId('paint-undo'));
      await waitFor(() => expect(lastPeople(renderEffect)).toEqual(NO_EDIT));
    });

    it('still lists everyone where the browser gives the overlay no canvas to draw on', async () => {
      renderSingle();
      vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
      await userEvent.click(screen.getByTestId('people-toggle'));
      expect(screen.getByTestId('people-surface')).toBeInTheDocument();
      expect(persons()).toHaveLength(2);
    });

    it('hides the detection and the brush while comparing, and takes no correction then', async () => {
      renderSingle();
      await userEvent.click(screen.getByTestId('people-toggle'));
      await userEvent.click(screen.getByTestId('paint-toggle'));
      await userEvent.click(screen.getByTestId('compare-toggle'));
      await waitFor(() =>
        expect(screen.queryByTestId('people-surface')).toBeNull(),
      );
      expect(screen.queryByTestId('paint-surface')).toBeNull();
      expect(screen.getByTestId('people-toggle')).toBeDisabled();
      expect(persons()[0]).toBeDisabled();
      expect(screen.getByTestId('paint-toggle')).toBeDisabled();
    });
  });
});
