import { readFileSync } from 'node:fs';
import { basename } from 'node:path';

import { type Page } from '@playwright/test';

type SharedFile = { name: string; type: string; bytes: number[] };

interface ShareSheet {
  do: {
    share(
      paths: readonly string[],
      others?: readonly SharedFile[],
    ): Promise<void>;
    /** Shares, but the page the redirect leads to never opens, as when the phone locks first. */
    shareAndLeave(paths: readonly string[]): Promise<void>;
    storedShareCount(): Promise<number>;
    waitForWorker(): Promise<void>;
  };
}

// sw.js's SHARED_PHOTOS_CACHE: what is left of a share the page has not taken yet.
const SHARED_PHOTOS_CACHE = 'exposurebuddy-shared-photos';

/** PNG fixtures as the page can rebuild them: name, MIME type and bytes. */
function sharedPngs(paths: readonly string[]): SharedFile[] {
  return paths.map((path) => ({
    name: basename(path),
    type: 'image/png',
    bytes: [...readFileSync(path)],
  }));
}

/** Another app's share sheet, as Android's sends to an installed app: a form POST of the files to the manifest's share target. */
export function initShareSheet(page: Page): ShareSheet {
  // Resolved against the page, which sits at the scope, as the manifest's `action` resolves against it.
  const shareFiles = (files: readonly SharedFile[]) =>
    page.evaluate((shared) => {
      const form = Object.assign(document.createElement('form'), {
        method: 'POST',
        enctype: 'multipart/form-data',
        action: 'share-target/',
      });
      const title = Object.assign(document.createElement('input'), {
        type: 'hidden',
        name: 'title',
        value: 'not a file',
      });
      const input = Object.assign(document.createElement('input'), {
        type: 'file',
        name: 'photos',
        multiple: true,
      });
      const transfer = new DataTransfer();
      for (const { name, type, bytes } of shared)
        transfer.items.add(new File([new Uint8Array(bytes)], name, { type }));
      input.files = transfer.files;
      form.append(title, input);
      document.body.append(form);
      form.submit();
    }, files);
  const interactions = {
    // PNG fixtures by path, then any file made up on the spot, such as one that is no image.
    share: (paths: readonly string[], others: readonly SharedFile[] = []) =>
      shareFiles([...sharedPngs(paths), ...others]),
    shareAndLeave: (paths: readonly string[]) =>
      page.evaluate(async (shared) => {
        const body = new FormData();
        for (const { name, type, bytes } of shared)
          body.append(
            'photos',
            new File([new Uint8Array(bytes)], name, { type }),
          );
        await fetch('share-target/', {
          method: 'POST',
          body,
          redirect: 'manual',
        });
      }, sharedPngs(paths)),
    storedShareCount: () =>
      page.evaluate(async (name) => {
        const cache = await caches.open(name);
        return (await cache.keys()).length;
      }, SHARED_PHOTOS_CACHE),
    // Controlling, not merely registered: only a controlled page's POST reaches the worker.
    waitForWorker: async () => {
      await page.waitForFunction(
        () => navigator.serviceWorker.controller !== null,
      );
    },
  };
  return { do: interactions };
}
