// @vitest-environment jsdom
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  DEFAULT_BURST_SETTINGS,
  DEFAULT_SINGLE_DETAIL,
} from '../../exposure/moversChoice';
import type { PickedPhoto } from '../../exposure/pickedPhotos';
import { usePickedPhotos } from '../../exposure/usePickedPhotos';
import { I18nProvider } from '../../i18n/I18nProvider';
import PhotoPicker, { type PhotoPickerProps } from './index';

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('lang', 'en');
  // jsdom has no object URLs; the thumbnails only need some src.
  vi.stubGlobal('URL', {
    ...URL,
    createObjectURL: vi.fn(() => 'blob:thumb'),
    revokeObjectURL: vi.fn(),
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function image(name: string) {
  return new File(['x'], name, { type: 'image/jpeg', lastModified: 1 });
}

const DEVICE = { poolSize: 1, budgetBytes: 256 * 1024 * 1024 };
const PHONE = { width: 4032, height: 3024 };

function picked(names: string[]): PickedPhoto[] {
  return names.map((name) => ({ id: name, file: image(name) }));
}

function renderPicker(overrides: Partial<PhotoPickerProps> = {}) {
  const props: PhotoPickerProps = {
    photos: [],
    reference: -1,
    notice: null,
    unsupported: false,
    referenceSize: { kind: 'none' },
    device: DEVICE,
    initialSettings: DEFAULT_BURST_SETTINGS,
    initialDetail: DEFAULT_SINGLE_DETAIL,
    onAdd: vi.fn(),
    onRemove: vi.fn(),
    onChooseReference: vi.fn(),
    onClear: vi.fn(),
    onCombine: vi.fn(),
    onSinglePhoto: vi.fn(),
    ...overrides,
  };
  render(
    <I18nProvider>
      <PhotoPicker {...props} />
    </I18nProvider>,
  );
  return props;
}

// The picker as the page wires it: the hook decides what is accepted, the component shows it.
function WiredPicker({
  onCombine,
}: {
  onCombine: PhotoPickerProps['onCombine'];
}) {
  const photos = usePickedPhotos();
  return (
    <PhotoPicker
      photos={photos.photos}
      reference={photos.reference}
      notice={photos.notice}
      unsupported={false}
      referenceSize={{ kind: 'none' }}
      device={DEVICE}
      initialSettings={DEFAULT_BURST_SETTINGS}
      initialDetail={DEFAULT_SINGLE_DETAIL}
      onAdd={photos.add}
      onRemove={photos.remove}
      onChooseReference={photos.chooseReference}
      onClear={photos.clear}
      onCombine={onCombine}
      onSinglePhoto={vi.fn()}
    />
  );
}

function renderWired() {
  const onCombine = vi.fn();
  render(
    <I18nProvider>
      <WiredPicker onCombine={onCombine} />
    </I18nProvider>,
  );
  return { onCombine, input: screen.getByTestId('photo-input') };
}

describe('PhotoPicker, empty', () => {
  it('shows the title, the choose button, the drop hint and the tips', () => {
    renderPicker();
    expect(
      screen.getByRole('heading', {
        level: 2,
        name: 'Pick a burst, or one photo',
      }),
    ).toBeVisible();
    expect(
      screen.getByText(/One photo turns the people in it into ghosts/),
    ).toBeVisible();
    expect(screen.getByRole('button', { name: 'Choose photos' })).toBeVisible();
    expect(screen.getByText('or drop them here')).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'How to shoot a burst' }),
    ).toBeVisible();
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
    expect(screen.queryByTestId('photo-thumb')).toBeNull();
    expect(screen.queryByTestId('photo-count')).toBeNull();
  });

  it('names both modes in the heading, the app name living in the header', () => {
    renderPicker();
    expect(
      screen.getByRole('heading', {
        level: 1,
        name: 'Long exposures from a burst, or ghosts from one photo',
      }),
    ).toBeVisible();
    expect(screen.queryByText('ExposureBuddy')).toBeNull();
  });

  it('opens the hidden file input from the choose button', async () => {
    const user = userEvent.setup();
    renderPicker();
    const input = screen.getByTestId<HTMLInputElement>('photo-input');
    const click = vi.spyOn(input, 'click');
    await user.click(screen.getByTestId('pick-photos'));
    expect(click).toHaveBeenCalledOnce();
    expect(input).toHaveAttribute('accept', 'image/*');
    expect(input).toHaveAttribute('multiple');
    expect(input).toHaveAccessibleName('Choose photos');
  });

  it('shows no settings and no action before a photo is picked', () => {
    renderPicker();
    expect(screen.queryByTestId('quality-select')).toBeNull();
    expect(screen.queryByTestId('movers-select')).toBeNull();
    expect(screen.queryByTestId('result-size')).toBeNull();
    expect(screen.queryByTestId('combine')).toBeNull();
    expect(screen.queryByTestId('single-photo')).toBeNull();
  });

  it('shows the unsupported notice and keeps combine disabled', () => {
    renderPicker({ photos: picked(['a.jpg', 'b.jpg']), unsupported: true });
    expect(screen.getByTestId('picker-notice')).toHaveTextContent(
      'This browser cannot run the pipeline',
    );
    expect(screen.getByTestId('combine')).toBeDisabled();
  });

  it('keeps the notice region mounted, but silent, with nothing to say', () => {
    renderPicker();
    const notice = screen.getByRole('status');
    expect(notice).toHaveAttribute('data-testid', 'picker-notice');
    expect(notice).toBeEmptyDOMElement();
  });

  it('lists the refused files by name', () => {
    renderPicker({
      notice: { kind: 'refused', names: ['notes.txt', 'song.mp3'] },
    });
    const notice = screen.getByTestId('picker-notice');
    expect(notice).toHaveTextContent('notes.txt is not an image');
    expect(notice).toHaveTextContent('song.mp3 is not an image');
  });

  it('explains the cap', () => {
    renderPicker({ notice: { kind: 'truncated', limit: 100 } });
    expect(screen.getByTestId('picker-notice')).toHaveTextContent(
      'more than 100 photos',
    );
  });
});

describe('PhotoPicker, with photos', () => {
  it('shows thumbnails, the count, add more and clear', () => {
    renderPicker({ photos: picked(['a.jpg', 'b.jpg', 'c.jpg']) });
    const thumbs = screen.getAllByTestId('photo-thumb');
    expect(thumbs).toHaveLength(3);
    expect(thumbs[0]).toHaveAttribute('alt', 'Photo 1');
    expect(thumbs[2]).toHaveAttribute('alt', 'Photo 3');
    expect(thumbs[0]).toHaveAttribute('src', 'blob:thumb');
    expect(thumbs[0]).toHaveAttribute('loading', 'lazy');
    expect(
      screen.getByRole('heading', { level: 2, name: 'Your photos' }),
    ).toBeVisible();
    expect(screen.getByTestId('photo-count')).toHaveTextContent('3 photos');
    expect(screen.getByRole('button', { name: 'Add more' })).toHaveAttribute(
      'data-testid',
      'pick-photos',
    );
    expect(screen.getByTestId('clear-photos')).toBeVisible();
  });

  it('counts one photo in the singular', () => {
    renderPicker({ photos: picked(['a.jpg']) });
    expect(screen.getByTestId('photo-count')).toHaveTextContent('1 photo');
  });

  it('enables combine from the minimum and passes the chosen quality', async () => {
    const user = userEvent.setup();
    const { onCombine } = renderPicker({ photos: picked(['a.jpg', 'b.jpg']) });
    const combine = screen.getByTestId('combine');
    expect(combine).toBeEnabled();
    expect(combine).toHaveTextContent('Combine 2 photos');
    expect(combine).not.toHaveAttribute('aria-describedby');

    await user.click(combine);
    expect(onCombine).toHaveBeenLastCalledWith('standard', {
      mode: 'classic',
      detail: 'fast',
      standing: 'keep',
    });

    await user.selectOptions(screen.getByTestId('quality-select'), 'high');
    await user.click(combine);
    expect(onCombine).toHaveBeenLastCalledWith('high', {
      mode: 'classic',
      detail: 'fast',
      standing: 'keep',
    });
  });

  it('opens with the settings it is given, as after going back to change one', async () => {
    const user = userEvent.setup();
    const { onCombine } = renderPicker({
      photos: picked(['a.jpg', 'b.jpg']),
      initialSettings: {
        quality: 'low',
        movers: { mode: 'blur', detail: 'thorough', standing: 'strong' },
      },
    });
    expect(screen.getByTestId('quality-select')).toHaveValue('low');
    expect(screen.getByTestId('movers-select')).toHaveValue('blur');
    expect(screen.getByTestId('movers-detail-select')).toHaveValue('thorough');
    expect(screen.getByTestId('standing-select')).toHaveValue('strong');
    await user.click(screen.getByTestId('combine'));
    expect(onCombine).toHaveBeenLastCalledWith('low', {
      mode: 'blur',
      detail: 'thorough',
      standing: 'strong',
    });
  });

  it('offers to deal with what moves, off at first, and passes the choice with the quality', async () => {
    const user = userEvent.setup();
    const { onCombine } = renderPicker({ photos: picked(['a.jpg', 'b.jpg']) });
    const select = screen.getByRole('combobox', { name: 'Moving things' });
    expect(select).toHaveAttribute('data-testid', 'movers-select');
    expect(select).toHaveValue('classic');
    expect(
      within(select)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['Classic', 'Blur']);
    expect(select).toHaveAccessibleDescription(
      expect.stringContaining('Classic needs no model'),
    );
    // Nothing is searched for while the moving things are kept, so there is nothing to say how hard.
    expect(screen.queryByTestId('movers-detail-select')).toBeNull();

    await user.selectOptions(select, 'blur');
    const detail = screen.getByRole('combobox', { name: 'Search' });
    expect(detail).toHaveValue('fast');
    expect(
      within(detail)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['Fast', 'Thorough']);
    await user.selectOptions(detail, 'thorough');
    const standing = screen.getByRole('combobox', { name: 'Standing people' });
    expect(standing).toHaveValue('keep');
    expect(
      within(standing)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['Unchanged', 'Blur a little', 'Blur a lot']);
    await user.selectOptions(standing, 'soft');
    await user.click(screen.getByTestId('combine'));
    expect(onCombine).toHaveBeenLastCalledWith('standard', {
      mode: 'blur',
      detail: 'thorough',
      standing: 'soft',
    });

    // Only the blur has anything to do with people who stand about.
    await user.selectOptions(select, 'classic');
    expect(screen.queryByTestId('standing-select')).toBeNull();
    expect(screen.queryByTestId('movers-detail-select')).toBeNull();
  });

  it('labels the quality select with its four options', () => {
    renderPicker({ photos: picked(['a.jpg', 'b.jpg']) });
    const select = screen.getByRole('combobox', { name: 'Output size' });
    expect(select).toHaveAttribute('data-testid', 'quality-select');
    expect(
      within(select)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual([
      'Small, fast',
      'Standard',
      'Large, slow',
      'Original size, slowest',
    ]);
  });

  it('marks the reference photo, and names what each tile button does', () => {
    renderPicker({ photos: picked(['a.jpg', 'b.jpg', 'c.jpg']), reference: 1 });
    const tiles = screen.getAllByTestId('photo-tile');
    expect(tiles.map((tile) => tile.dataset.reference)).toEqual([
      'false',
      'true',
      'false',
    ]);
    expect(within(tiles[1]).getByTestId('reference-badge')).toHaveTextContent(
      'Reference',
    );
    expect(screen.getAllByTestId('reference-badge')).toHaveLength(1);
    expect(
      screen.getByRole('button', { name: 'Align the others to photo 2' }),
    ).toHaveAttribute('aria-pressed', 'true');
    expect(
      screen.getByRole('button', { name: 'Align the others to photo 3' }),
    ).toHaveAttribute('aria-pressed', 'false');
    const remove = screen.getByRole('button', { name: 'Remove photo 3' });
    // Side by side in the tile, never one inside the other.
    expect(remove.closest('[data-testid="choose-reference"]')).toBeNull();
    expect(
      within(tiles[2]).getByTestId('choose-reference'),
    ).not.toContainElement(remove);
    expect(screen.getByTestId('reference-hint')).toHaveTextContent(
      'Tap another photo to use that one instead',
    );
  });

  it('hands a tapped photo and a removed one to the page by id', async () => {
    const user = userEvent.setup();
    const { onChooseReference, onRemove } = renderPicker({
      photos: picked(['a.jpg', 'b.jpg', 'c.jpg']),
      reference: 1,
    });
    await user.click(screen.getByRole('button', { name: /to photo 3/ }));
    expect(onChooseReference).toHaveBeenCalledExactlyOnceWith('c.jpg');
    await user.click(screen.getByRole('button', { name: 'Remove photo 1' }));
    expect(onRemove).toHaveBeenCalledExactlyOnceWith('a.jpg');
  });

  it('clears through the clear button', async () => {
    const user = userEvent.setup();
    const { onClear } = renderPicker({ photos: picked(['a.jpg', 'b.jpg']) });
    await user.click(screen.getByTestId('clear-photos'));
    expect(onClear).toHaveBeenCalledOnce();
  });
});

describe('PhotoPicker, wired to the hook', () => {
  it('adds files through the input and shows them', async () => {
    const user = userEvent.setup();
    const { input } = renderWired();
    await user.upload(input, [image('a.jpg'), image('b.jpg')]);
    expect(screen.getAllByTestId('photo-thumb')).toHaveLength(2);
    expect(screen.getByTestId('photo-count')).toHaveTextContent('2 photos');
    expect(screen.getByTestId('combine')).toBeEnabled();
  });

  it('accepts the same files again after a clear', async () => {
    const user = userEvent.setup();
    const { input } = renderWired();
    const files = [image('a.jpg'), image('b.jpg')];
    await user.upload(input, files);
    await user.click(screen.getByTestId('clear-photos'));
    expect(screen.queryByTestId('photo-thumb')).toBeNull();
    await user.upload(input, files);
    expect(screen.getAllByTestId('photo-thumb')).toHaveLength(2);
  });

  it('removes a photo and moves the reference with a tap', async () => {
    const user = userEvent.setup();
    const { input } = renderWired();
    await user.upload(input, ['a', 'b', 'c', 'd'].map(image));
    const referenceTile = () =>
      screen
        .getAllByTestId('photo-tile')
        .findIndex((tile) => tile.dataset.reference === 'true');
    expect(referenceTile()).toBe(1);
    await user.click(screen.getByRole('button', { name: /to photo 4/ }));
    expect(referenceTile()).toBe(3);
    await user.click(screen.getByRole('button', { name: 'Remove photo 1' }));
    expect(screen.getByTestId('photo-count')).toHaveTextContent('3 photos');
    expect(referenceTile()).toBe(2);
  });

  it('keeps the keyboard on the grid when a photo is removed', async () => {
    const user = userEvent.setup();
    const { input } = renderWired();
    await user.upload(input, ['a', 'b', 'c'].map(image));
    await user.click(screen.getByRole('button', { name: 'Remove photo 2' }));
    // Photo 3 moved into the second place; its remove button takes the focus.
    expect(
      screen.getByRole('button', { name: 'Remove photo 2' }),
    ).toHaveFocus();
    await user.keyboard('{Enter}');
    // The last one went, so the one before it takes over.
    expect(
      screen.getByRole('button', { name: 'Remove photo 1' }),
    ).toHaveFocus();
    expect(screen.getAllByTestId('photo-thumb')).toHaveLength(1);
  });

  it('keeps the focus where it is when the grid changes without a removal', async () => {
    const user = userEvent.setup();
    const { input } = renderWired();
    await user.upload(input, ['a', 'b'].map(image));
    await user.click(screen.getByRole('button', { name: /to photo 2/ }));
    // Straight through the change event: user-event would focus the input first.
    fireEvent.change(input, { target: { files: [image('c')] } });
    expect(screen.getAllByTestId('photo-thumb')).toHaveLength(3);
    expect(screen.getByRole('button', { name: /to photo 2/ })).toHaveFocus();
  });

  it('takes a drop on the dropzone', () => {
    renderWired();
    const dropzone = screen.getByTestId('photo-dropzone');
    fireEvent.dragEnter(dropzone);
    expect(dropzone).toHaveAttribute('data-dragging', 'true');
    fireEvent.drop(dropzone, {
      dataTransfer: { files: [image('a.jpg'), image('b.jpg')] },
    });
    expect(dropzone).toHaveAttribute('data-dragging', 'false');
    expect(screen.getAllByTestId('photo-thumb')).toHaveLength(2);
  });

  it('refuses a text file with a notice and no thumbnail', () => {
    const { input } = renderWired();
    const text = new File(['hello'], 'not-an-image.txt', {
      type: 'text/plain',
    });
    // Straight through the change event: user-event would apply the accept filter itself.
    fireEvent.change(input, { target: { files: [text] } });
    expect(screen.getByTestId('picker-notice')).toHaveTextContent(
      'not-an-image.txt is not an image and was left out.',
    );
    expect(screen.queryByTestId('photo-thumb')).toBeNull();
  });

  it.each([[[]], [null]])(
    'ignores a dismissed chooser (files: %o)',
    (files) => {
      const { input } = renderWired();
      fireEvent.change(input, { target: { files } });
      expect(screen.queryByTestId('photo-thumb')).toBeNull();
      expect(screen.getByTestId('picker-notice')).toBeEmptyDOMElement();
    },
  );
});

describe('PhotoPicker, result size', () => {
  const sizeLine = () => screen.getByTestId('result-size');

  it('says it is working the size out while the reference photo is read', () => {
    renderPicker({ photos: picked(['a.jpg', 'b.jpg']) });
    expect(sizeLine()).toHaveTextContent('Working out the result size');
  });

  it('says nothing for a reference photo the browser cannot read', () => {
    renderPicker({
      photos: picked(['a.jpg', 'b.jpg']),
      referenceSize: { kind: 'unreadable' },
    });
    expect(sizeLine()).toHaveTextContent('');
  });

  it('shows the size the chosen quality comes out at, and follows the choice', async () => {
    const user = userEvent.setup();
    renderPicker({
      photos: picked(['a.jpg', 'b.jpg', 'c.jpg']),
      referenceSize: { kind: 'known', size: PHONE },
    });
    expect(sizeLine()).toHaveTextContent('Comes out up to 1,600 × 1,200 px');
    expect(sizeLine()).not.toHaveTextContent('Smaller than the size chosen');
    await user.selectOptions(screen.getByTestId('quality-select'), 'low');
    expect(sizeLine()).toHaveTextContent('Comes out up to 1,024 × 768 px');
    expect(screen.getByTestId('quality-select')).toHaveAttribute(
      'aria-describedby',
      sizeLine().id,
    );
  });

  it('says when the burst needs several passes, and only then', async () => {
    const user = userEvent.setup();
    renderPicker({
      photos: picked(Array.from({ length: 40 }, (_, index) => `${index}.jpg`)),
      referenceSize: { kind: 'known', size: PHONE },
      device: { poolSize: 1, budgetBytes: 512 * 1024 * 1024 },
    });
    expect(sizeLine()).not.toHaveTextContent('passes');
    await user.selectOptions(screen.getByTestId('quality-select'), 'high');
    expect(sizeLine()).toHaveTextContent(
      'Comes out up to 2,400 × 1,800 px. Needs 2 passes over the photos, so it takes longer.',
    );
  });

  it('says so when this many photos make the result smaller than chosen', async () => {
    const user = userEvent.setup();
    renderPicker({
      photos: picked(Array.from({ length: 100 }, (_, index) => `${index}.jpg`)),
      referenceSize: { kind: 'known', size: PHONE },
    });
    await user.selectOptions(screen.getByTestId('quality-select'), 'high');
    expect(sizeLine()).toHaveTextContent('Smaller than the size chosen');
  });
});

describe('PhotoPicker, single-photo mode', () => {
  it('is offered for exactly one photo, and starts when asked', async () => {
    const props = renderPicker({ photos: picked(['a.jpg']), reference: 0 });
    const card = screen.getByTestId('single-photo-card');
    expect(
      within(card).getByRole('heading', { name: 'Only one photo?' }),
    ).toBeVisible();
    await userEvent.click(
      within(card).getByRole('button', { name: 'Turn people into ghosts' }),
    );
    expect(props.onSinglePhoto).toHaveBeenCalledExactlyOnceWith('thorough');
  });

  it('offers the detection as thorough first and starts as fast when that is chosen', async () => {
    const props = renderPicker({ photos: picked(['a.jpg']), reference: 0 });
    const select = screen.getByTestId('detail-select');
    expect(select).toHaveValue('thorough');
    expect(select).toHaveAccessibleName('Detection');
    await userEvent.selectOptions(select, 'fast');
    await userEvent.click(screen.getByTestId('single-photo'));
    expect(props.onSinglePhoto).toHaveBeenCalledExactlyOnceWith('fast');
  });

  it('opens with the detail it is given, as after going back to change it', async () => {
    const props = renderPicker({
      photos: picked(['a.jpg']),
      reference: 0,
      initialDetail: 'fast',
    });
    expect(screen.getByTestId('detail-select')).toHaveValue('fast');
    await userEvent.click(screen.getByTestId('single-photo'));
    expect(props.onSinglePhoto).toHaveBeenCalledExactlyOnceWith('fast');
  });

  it('describes the download of the model on the button', () => {
    renderPicker({ photos: picked(['a.jpg']), reference: 0 });
    expect(screen.getByTestId('single-photo')).toHaveAccessibleDescription(
      /detection model of about 17 MB/,
    );
  });

  it('is not offered with no photo or with a burst', () => {
    renderPicker();
    expect(screen.queryByTestId('single-photo-card')).toBeNull();
  });

  it('is not offered for a burst', () => {
    renderPicker({ photos: picked(['a.jpg', 'b.jpg']), reference: 0 });
    expect(screen.queryByTestId('single-photo-card')).toBeNull();
  });

  it('is disabled where the browser cannot run the pipeline', () => {
    renderPicker({
      photos: picked(['a.jpg']),
      reference: 0,
      unsupported: true,
    });
    expect(screen.getByTestId('single-photo')).toBeDisabled();
  });

  it('shows no burst settings and no reference for a single photo, but keeps Add more and remove', () => {
    renderPicker({ photos: picked(['a.jpg']), reference: 0 });
    expect(screen.queryByTestId('combine')).toBeNull();
    expect(screen.queryByTestId('quality-select')).toBeNull();
    expect(screen.queryByTestId('movers-select')).toBeNull();
    expect(screen.queryByTestId('reference-hint')).toBeNull();
    expect(screen.queryByTestId('reference-badge')).toBeNull();
    expect(screen.queryByTestId('choose-reference')).toBeNull();
    expect(screen.getByTestId('photo-tile')).toHaveAttribute(
      'data-reference',
      'false',
    );
    expect(screen.getByTestId('photo-thumb')).toHaveAttribute('alt', 'Photo 1');
    expect(screen.getByTestId('pick-photos')).toBeVisible();
    expect(
      screen.getByRole('button', { name: 'Remove photo 1' }),
    ).toBeVisible();
  });

  it('brings the burst settings, the reference and the hint back with a second photo', () => {
    renderPicker({ photos: picked(['a.jpg', 'b.jpg']), reference: 0 });
    expect(screen.getByTestId('combine')).toBeEnabled();
    expect(screen.getByTestId('quality-select')).toBeVisible();
    expect(screen.getByTestId('movers-select')).toBeVisible();
    expect(screen.getByTestId('reference-hint')).toBeVisible();
    expect(screen.getByTestId('reference-badge')).toBeVisible();
    expect(screen.getAllByTestId('choose-reference')).toHaveLength(2);
    expect(screen.queryByTestId('single-photo-card')).toBeNull();
  });
});
