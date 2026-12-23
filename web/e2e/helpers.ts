import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';

import { expect, type Page } from '@playwright/test';

export type PageProblems = { errors: string[]; console: string[] };

/** Where `npm run fixtures` (scripts/make-fixtures.mjs) writes the synthetic bursts. */
const GENERATED_FIXTURES = resolve(process.cwd(), 'e2e/fixtures/generated');

/** The light theme's accent as a computed style holds it: what marks a control as on, above the edge it has anyway. */
export const LIGHT_ACCENT = /rgb\(154, 83, 0\)/;

/** Call before the first navigation -- listeners attached later miss everything from page load. */
export function collectPageProblems(page: Page): PageProblems {
  const problems: PageProblems = { errors: [], console: [] };
  page.on('pageerror', (error) => problems.errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') problems.console.push(message.text());
  });
  return problems;
}

/** The main landmark, which receives focus whenever the screen changes. */
export function mainLandmark(page: Page) {
  return page.getByRole('main');
}

/** Console errors are held to the same standard as thrown ones. */
export function expectNoPageProblems(problems: PageProblems) {
  expect(problems.errors, 'uncaught errors').toEqual([]);
  expect(problems.console, 'console errors').toEqual([]);
}

/** The computed value of a custom property (or any property) on `<html>`, trimmed. */
export function cssVariable(page: Page, name: string) {
  return page.evaluate(
    (property) =>
      getComputedStyle(document.documentElement)
        .getPropertyValue(property)
        .trim(),
    name,
  );
}

/** Absolute path of a generated fixture, e.g. `burst-street/meta.json` or `not-an-image.txt`. */
export function fixturePath(name: string): string {
  return resolve(GENERATED_FIXTURES, name);
}

/** Absolute paths of a generated burst's frames (`frame-NN.png`), sorted, without background.png. */
export function listBurst(name: string): string[] {
  return readdirSync(fixturePath(name))
    .filter((file) => /^frame-\d+\.png$/.test(file))
    .sort()
    .map((file) => fixturePath(`${name}/${file}`));
}

interface WakeLockRecord {
  requested: number;
  held: number;
}

/** Call before the first navigation: swaps navigator.wakeLock for a recorder, since a headless screen never sleeps. */
export async function recordWakeLocks(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const record = { requested: 0, held: 0 };
    Object.defineProperty(window, '__wakeLocks', { value: record });
    Object.defineProperty(navigator, 'wakeLock', {
      configurable: true,
      value: {
        request: () => {
          record.requested += 1;
          record.held += 1;
          let released = false;
          const release = () => {
            if (!released) record.held -= 1;
            released = true;
            return Promise.resolve();
          };
          return Promise.resolve({ release });
        },
      },
    });
  });
}

/** How many screen locks the app asked for so far, and how many it still holds. */
export function wakeLocks(page: Page): Promise<WakeLockRecord> {
  return page.evaluate(
    () => (window as unknown as { __wakeLocks: WakeLockRecord }).__wakeLocks,
  );
}

/** True when leaving now would ask to confirm: a synthetic beforeunload reaches the app's listener without opening a real dialog. */
export function leaveIsGuarded(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  });
}

/** Whether the focused control can be seen: nothing beside it, such as the header or the picture, is drawn over its middle. */
export function focusIsOnTop(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const focused = document.activeElement;
    if (!focused) return false;
    const { x, y, width, height } = focused.getBoundingClientRect();
    const drawn = document.elementFromPoint(x + width / 2, y + height / 2);
    // On touch a slider's track takes no pointer, so the hit goes through to the box around it.
    return focused.contains(drawn) || Boolean(drawn?.contains(focused));
  });
}

/** What one call of the share sheet was handed: its title and each file's name and type. */
export interface ShareRecord {
  readonly title: string;
  readonly files: readonly { name: string; type: string }[];
}

/** Call before the first navigation: a share sheet, which headless browsers lack, that records what it is handed, or turns it down. */
export async function recordShares(
  page: Page,
  outcome: 'accept' | 'fail' = 'accept',
): Promise<void> {
  await page.addInitScript((fails) => {
    const record: ShareRecord[] = [];
    Object.defineProperty(window, '__shares', { value: record });
    Object.defineProperty(navigator, 'canShare', {
      configurable: true,
      value: (data: ShareData) => (data.files ?? []).length > 0,
    });
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: (data: ShareData) => {
        record.push({
          title: data.title ?? '',
          files: (data.files ?? []).map(({ name, type }) => ({ name, type })),
        });
        return fails
          ? Promise.reject(new Error('No app took the image.'))
          : Promise.resolve();
      },
    });
  }, outcome === 'fail');
}

/** Everything the share sheet was handed so far, oldest first. */
export function shares(page: Page): Promise<ShareRecord[]> {
  return page.evaluate(
    () => (window as unknown as { __shares: ShareRecord[] }).__shares,
  );
}
