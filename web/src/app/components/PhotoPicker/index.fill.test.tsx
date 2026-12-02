// @vitest-environment jsdom
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { picked, renderPicker, setUpPicker } from './picker.test-support';

beforeEach(setUpPicker);

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('PhotoPicker, what no photo showed', () => {
  it('offers to invent what no photo showed with Remove alone, off at first, and passes the choice', async () => {
    const user = userEvent.setup();
    const { onCombine } = renderPicker({ photos: picked(['a.jpg', 'b.jpg']) });
    const select = screen.getByRole('combobox', { name: 'Moving things' });
    expect(screen.queryByTestId('learned-fill-toggle')).toBeNull();
    await user.selectOptions(select, 'blur');
    expect(screen.queryByTestId('learned-fill-toggle')).toBeNull();

    await user.selectOptions(select, 'remove');
    const learned = screen.getByRole('switch', {
      name: 'Invent what no photo showed',
    });
    expect(learned).toHaveAttribute('data-testid', 'learned-fill-toggle');
    expect(learned).not.toBeChecked();
    expect(learned).toHaveAccessibleDescription(
      expect.stringContaining('about 56 MB'),
    );
    await user.click(learned);
    await user.click(screen.getByTestId('combine'));
    expect(onCombine).toHaveBeenLastCalledWith('high', {
      mode: 'remove',
      detail: 'fast',
      standing: 'keep',
      fill: 'learned',
    });

    await user.click(learned);
    await user.click(screen.getByTestId('combine'));
    expect(onCombine).toHaveBeenLastCalledWith(
      'high',
      expect.objectContaining({ fill: 'surround' }),
    );
  });

  it('opens on the learned fill when it was last combined with', () => {
    renderPicker({
      photos: picked(['a.jpg', 'b.jpg']),
      initialSettings: {
        movers: {
          mode: 'remove',
          detail: 'fast',
          standing: 'keep',
          fill: 'learned',
        },
      },
    });
    expect(screen.getByTestId('learned-fill-toggle')).toBeChecked();
  });
});
