import { type Locator, type Page } from '@playwright/test';

/** A count as the screen shows it: `3 of 12 photos`, `40 of 90 sections`, `4 of 17 MB`. */
interface Count {
  done: number;
  total: number;
}

interface Progress {
  (): Locator;
  do: {
    cancel(): Promise<void>;
    tryCancel(): Promise<boolean>;
    /** The step's count, or none while the step has no count (or the screen is gone). */
    readCount(): Promise<Count | undefined>;
    /** The estimate's text, or none while there is no estimate yet (or the screen is gone). */
    readTimeLeft(): Promise<string | undefined>;
  };
  locators: {
    bar: Locator;
    buttons: {
      cancel: Locator;
    };
    count: Locator;
    frameStatuses: Locator;
    photo: Locator;
    /** The steps taken over from the last run, each with its name in `data-step`. */
    reusedSteps: Locator;
    stage: Locator;
    timeLeft: Locator;
  };
}

const COUNT = /(\d+)\s+(?:of|von)\s+(\d+)/;

/** The text of `locator` if it is on screen now, without waiting for it. */
async function textNow(locator: Locator): Promise<string | undefined> {
  if ((await locator.count()) === 0) return undefined;
  return (
    (await locator.textContent({ timeout: 1_000 }).catch(() => null)) ??
    undefined
  );
}

/** The screen shown while the pipeline runs. */
export function initProgress(page: Page): Progress {
  const root = page.getByTestId('progress');
  const locators = {
    bar: root.getByTestId('progress-bar'),
    buttons: {
      cancel: root.getByTestId('cancel'),
    },
    count: root.getByTestId('progress-count'),
    frameStatuses: root.getByTestId('frame-status'),
    photo: root.getByTestId('progress-photo'),
    reusedSteps: root.getByTestId('progress-reused-step'),
    stage: root.getByTestId('progress-stage'),
    timeLeft: root.getByTestId('progress-time-left'),
  };
  const interactions = {
    cancel: async () => {
      await locators.buttons.cancel.click();
    },
    // True when the click landed while the pipeline still ran; false when the screen went away first.
    // The button unmounts the moment the pipeline finishes, so a click that lands is a cancellation and one that cannot land is not.
    tryCancel: () =>
      locators.buttons.cancel.click({ timeout: 5_000 }).then(
        () => true,
        () => false,
      ),
    readCount: async () => {
      const match = COUNT.exec((await textNow(locators.count)) ?? '');
      return match
        ? { done: Number(match[1]), total: Number(match[2]) }
        : undefined;
    },
    readTimeLeft: () => textNow(locators.timeLeft),
  };
  return Object.assign(() => root, { locators, do: interactions });
}
