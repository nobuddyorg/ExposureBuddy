// @vitest-environment jsdom
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  DEVICE,
  PHONE,
  picked,
  renderPicker,
  setUpPicker,
} from './picker.test-support';

beforeEach(setUpPicker);

afterEach(() => {
  vi.unstubAllGlobals();
});

const MEBIBYTE = 1024 * 1024;
const DESKTOP = { poolSize: 3, budgetBytes: 2048 * MEBIBYTE };
const PHONE_DEVICE = { poolSize: 3, budgetBytes: 768 * MEBIBYTE };
const sizeSelect = () => screen.getByTestId('quality-select');
const sizeLine = () => screen.getByTestId('result-size');
const photos = (count: number) =>
  picked(Array.from({ length: count }, (_, index) => `${index}.jpg`));

describe('the output size of a burst', () => {
  it('opens on the largest size the device holds whole in one pass', () => {
    renderPicker({
      photos: photos(10),
      referenceSize: { kind: 'known', size: PHONE },
      device: DESKTOP,
    });
    expect(sizeSelect()).toHaveValue('original');
    expect(sizeLine()).toHaveTextContent('Comes out up to 4,032 × 3,024 px');
  });

  it('opens smaller where a longer burst would need more memory or more passes', () => {
    renderPicker({
      photos: photos(20),
      referenceSize: { kind: 'known', size: PHONE },
      device: DEVICE,
    });
    expect(sizeSelect()).toHaveValue('standard');
    expect(sizeLine()).toHaveTextContent('Comes out up to 1,600 × 1,200 px');
  });

  it('opens on the size last chosen, whatever the device holds', () => {
    renderPicker({
      photos: photos(3),
      referenceSize: { kind: 'known', size: PHONE },
      device: DESKTOP,
      initialSize: 'low',
    });
    expect(sizeSelect()).toHaveValue('low');
  });

  it('hands a chosen size to the page to keep, and combines with it', async () => {
    const user = userEvent.setup();
    const props = renderPicker({ photos: photos(3), device: DESKTOP });
    await user.selectOptions(sizeSelect(), 'standard');
    expect(props.onChooseSize).toHaveBeenCalledExactlyOnceWith('standard');
    expect(sizeSelect()).toHaveValue('standard');
    await user.click(screen.getByTestId('combine'));
    expect(props.onCombine).toHaveBeenLastCalledWith(
      'standard',
      expect.anything(),
    );
  });
});

describe('the output size of one photo', () => {
  const single = (overrides: Parameters<typeof renderPicker>[0] = {}) =>
    renderPicker({
      photos: photos(1),
      reference: 0,
      referenceSize: { kind: 'known', size: PHONE },
      ...overrides,
    });

  it('is offered in the card, read out with what comes out', () => {
    single({ device: DESKTOP });
    const card = screen.getByTestId('single-photo-card');
    const select = within(card).getByRole('combobox', { name: 'Output size' });
    expect(select).toBe(sizeSelect());
    expect(select).toHaveAttribute('aria-describedby', sizeLine().id);
    expect(within(card).getByTestId('result-size')).toBe(sizeLine());
  });

  it('opens on the original where the device holds it, and starts with it', async () => {
    const props = single({ device: DESKTOP });
    expect(sizeSelect()).toHaveValue('original');
    expect(sizeLine()).toHaveTextContent('Comes out up to 4,032 × 3,024 px');
    expect(sizeLine()).not.toHaveTextContent('Smaller than the size chosen');
    await userEvent.click(screen.getByTestId('single-photo'));
    expect(props.onSinglePhoto).toHaveBeenCalledExactlyOnceWith(
      'thorough',
      'original',
    );
  });

  it('opens on the largest size a phone holds, and says when the original comes out smaller', async () => {
    const user = userEvent.setup();
    const props = single({ device: PHONE_DEVICE });
    expect(sizeSelect()).toHaveValue('high');
    expect(sizeLine()).toHaveTextContent('Comes out up to 2,400 × 1,800 px');
    await user.selectOptions(sizeSelect(), 'original');
    expect(props.onChooseSize).toHaveBeenCalledExactlyOnceWith('original');
    expect(sizeLine()).toHaveTextContent(
      'Comes out up to 3,663 × 2,747 px. Smaller than the size chosen: this device does not have the memory for this photo at that size.',
    );
    await user.click(screen.getByTestId('single-photo'));
    expect(props.onSinglePhoto).toHaveBeenCalledExactlyOnceWith(
      'thorough',
      'original',
    );
  });

  it('opens on the size last chosen', () => {
    single({ device: DESKTOP, initialSize: 'low' });
    expect(sizeSelect()).toHaveValue('low');
    expect(sizeLine()).toHaveTextContent('Comes out up to 1,024 × 768 px');
  });

  it('says it is working the size out while the photo is read', () => {
    single({ referenceSize: { kind: 'none' } });
    expect(sizeLine()).toHaveTextContent('Working out the result size');
  });

  it('says nothing for a photo the browser cannot read', () => {
    single({ referenceSize: { kind: 'unreadable' } });
    expect(sizeLine()).toHaveTextContent('');
  });
});
