import type { OutputQuality } from '../vision/pipeline/budget';
import { QUALITIES_LARGEST_FIRST } from '../vision/pipeline/outputSize';

export const SIZE_STORAGE_KEY = 'output-size';

/** The output size last chosen on this device, or, until one is, the largest the device holds for the photos picked. */
export type SizePreference = OutputQuality | 'device';

/** The preference a stored string names; anything else, nothing included, leaves the choice to the device. */
export function normalizeSizePreference(stored: string | null): SizePreference {
  return (
    QUALITIES_LARGEST_FIRST.find((quality) => quality === stored) ?? 'device'
  );
}

/** The size a run uses: the one chosen, else the device's default for the photos picked. */
export function resolveQuality(
  preference: SizePreference,
  deviceDefault: OutputQuality,
): OutputQuality {
  return preference === 'device' ? deviceDefault : preference;
}

/** The size last chosen on this device; storage that throws leaves the choice to the device. */
export function readSizePreference(): SizePreference {
  try {
    return normalizeSizePreference(localStorage.getItem(SIZE_STORAGE_KEY));
  } catch {
    // Site data blocked: nothing was stored, so the device decides.
    return 'device';
  }
}

/** Keeps `quality` for the next visit; where site data is blocked, the choice lasts only as long as the page. */
export function storeSizePreference(quality: OutputQuality): void {
  try {
    localStorage.setItem(SIZE_STORAGE_KEY, quality);
  } catch {
    // Site data blocked: the page still holds the choice until it closes.
  }
}
