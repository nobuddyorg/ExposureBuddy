// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';

import { I18nProvider } from '../../i18n/I18nProvider';
import { PickerNotice } from './PickerNotice';

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('lang', 'en');
});

describe('PickerNotice', () => {
  it('says so when a share from another app delivered no photo', () => {
    render(
      <I18nProvider>
        <PickerNotice notice={{ kind: 'share-empty' }} unsupported={false} />
      </I18nProvider>,
    );

    const notice = screen.getByRole('status');
    expect(notice).toHaveTextContent('No photo arrived from the share.');
    expect(notice).not.toHaveClass('sr-only');
  });
});
