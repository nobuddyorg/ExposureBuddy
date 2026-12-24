// @vitest-environment jsdom
import { fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { image, renderWired, setUpPicker } from './picker.test-support';

beforeEach(setUpPicker);

afterEach(() => {
  vi.unstubAllGlobals();
});

/** The files the chooser hands over; straight through the change event, since user-event would focus the input first. */
const choose = (input: HTMLElement, names: string[]) =>
  fireEvent.change(input, { target: { files: names.map(image) } });

describe('PhotoPicker, keyboard focus', () => {
  it('takes no focus when it opens', () => {
    renderWired();
    expect(document.body).toHaveFocus();
  });

  it('goes to Add more once the first photos replace the button that chose them', () => {
    const { input } = renderWired();
    screen.getByRole('button', { name: 'Choose photos' }).focus();
    choose(input, ['a', 'b']);
    expect(screen.getByRole('button', { name: 'Add more' })).toHaveFocus();
  });

  it('goes back to the choose button after Clear', async () => {
    const user = userEvent.setup();
    const { input } = renderWired();
    choose(input, ['a', 'b']);
    await user.click(screen.getByRole('button', { name: 'Clear' }));
    expect(screen.getByRole('button', { name: 'Choose photos' })).toHaveFocus();
  });

  it('goes back to the choose button after the last photo is removed', async () => {
    const user = userEvent.setup();
    const { input } = renderWired();
    choose(input, ['a']);
    await user.click(screen.getByRole('button', { name: 'Remove photo 1' }));
    expect(screen.getByRole('button', { name: 'Choose photos' })).toHaveFocus();
  });

  it('leaves the focus alone where the visitor has put it meanwhile', () => {
    const { input } = renderWired();
    const elsewhere = document.createElement('button');
    document.body.append(elsewhere);
    elsewhere.focus();
    choose(input, ['a', 'b']);
    expect(elsewhere).toHaveFocus();
    elsewhere.remove();
  });
});
