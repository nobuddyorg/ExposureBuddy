import { render } from '@testing-library/react';
import { vi } from 'vitest';

import {
  DEFAULT_BURST_SETTINGS,
  DEFAULT_SINGLE_DETAIL,
} from '../../exposure/moversChoice';
import type { PickedPhoto } from '../../exposure/pickedPhotos';
import { I18nProvider } from '../../i18n/I18nProvider';
import PhotoPicker, { type PhotoPickerProps } from './index';

/** English, no stored choices, and object URLs jsdom lacks: the thumbnails only need some src. */
export function setUpPicker(): void {
  localStorage.clear();
  localStorage.setItem('lang', 'en');
  vi.stubGlobal('URL', {
    ...URL,
    createObjectURL: vi.fn(() => 'blob:thumb'),
    revokeObjectURL: vi.fn(),
  });
}

export function image(name: string) {
  return new File(['x'], name, { type: 'image/jpeg', lastModified: 1 });
}

export const DEVICE = { poolSize: 1, budgetBytes: 256 * 1024 * 1024 };
export const PHONE = { width: 4032, height: 3024 };

export function picked(names: string[]): PickedPhoto[] {
  return names.map((name) => ({ id: name, file: image(name) }));
}

/** The picker with every handler a mock, on a 256 MiB device, with `overrides` on top. */
export function renderPicker(
  overrides: Partial<PhotoPickerProps> = {},
): PhotoPickerProps {
  const props: PhotoPickerProps = {
    photos: [],
    reference: -1,
    notice: null,
    unsupported: false,
    referenceSize: { kind: 'none' },
    device: DEVICE,
    initialSettings: DEFAULT_BURST_SETTINGS,
    initialDetail: DEFAULT_SINGLE_DETAIL,
    initialSize: 'device',
    onAdd: vi.fn(),
    onRemove: vi.fn(),
    onChooseReference: vi.fn(),
    onClear: vi.fn(),
    onChooseSize: vi.fn(),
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
