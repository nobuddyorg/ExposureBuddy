import { readFileSync } from 'node:fs';
import { basename } from 'node:path';

import { expect, type Locator, type Page } from '@playwright/test';

type Quality = 'low' | 'standard' | 'high' | 'original';
type Detail = 'fast' | 'thorough';
type Movers = 'classic' | 'remove' | 'blur';
type Standing = 'keep' | 'soft' | 'strong';
type Box = { x: number; y: number; width: number; height: number };

interface Picker {
  (): Locator;
  do: {
    addPhotos(paths: readonly string[]): Promise<void>;
    addUnreadablePhoto(name: string): Promise<void>;
    choosePhotos(paths: readonly string[]): Promise<void>;
    dragAway(): Promise<void>;
    dragOver(paths: readonly string[]): Promise<void>;
    dropPhotos(paths: readonly string[]): Promise<void>;
    chooseReference(index: number): Promise<void>;
    clear(): Promise<void>;
    combine(): Promise<void>;
    inventUnseen(): Promise<void>;
    open(): Promise<void>;
    singlePhoto(detail?: Detail): Promise<void>;
    removePhoto(index: number): Promise<void>;
    scrollToTile(index: number): Promise<void>;
    selectMovers(movers: Movers, detail?: Detail): Promise<void>;
    selectQuality(quality: Quality): Promise<void>;
    selectStanding(standing: Standing): Promise<void>;
    thumbnailNaturalWidth(index: number): Promise<number>;
    tileTargets(index: number): Promise<{ choose: Box; remove: Box }>;
  };
  locators: {
    buttons: {
      clear: Locator;
      combine: Locator;
      pick: Locator;
      singlePhoto: Locator;
    };
    count: Locator;
    detail: Locator;
    dropzone: Locator;
    headline: Locator;
    input: Locator;
    learnedFill: Locator;
    movers: Locator;
    moversDetail: Locator;
    notice: Locator;
    quality: Locator;
    referenceBadges: Locator;
    referenceHint: Locator;
    referenceTile: Locator;
    resultSize: Locator;
    standing: Locator;
    thumbnails: Locator;
    tiles: Locator;
  };
}

/** PNG fixtures as the page can rebuild them: name, MIME type and bytes. */
function pngFiles(paths: readonly string[]) {
  return paths.map((path) => ({
    name: basename(path),
    type: 'image/png',
    bytes: [...readFileSync(path)],
  }));
}

/** The first screen: the burst is chosen here and the pipeline started. */
export function initPicker(page: Page): Picker {
  const root = page
    .getByRole('main')
    .filter({ has: page.getByTestId('photo-dropzone') });
  const locators = {
    buttons: {
      clear: page.getByTestId('clear-photos'),
      combine: page.getByTestId('combine'),
      pick: page.getByTestId('pick-photos'),
      singlePhoto: page.getByTestId('single-photo'),
    },
    count: page.getByTestId('photo-count'),
    detail: page.getByTestId('detail-select'),
    dropzone: page.getByTestId('photo-dropzone'),
    headline: page.getByRole('main').getByRole('heading', { level: 1 }),
    input: page.getByTestId('photo-input'),
    learnedFill: page.getByTestId('learned-fill-toggle'),
    movers: page.getByTestId('movers-select'),
    moversDetail: page.getByTestId('movers-detail-select'),
    notice: page.getByTestId('picker-notice'),
    quality: page.getByTestId('quality-select'),
    referenceBadges: page.getByTestId('reference-badge'),
    referenceHint: page.getByTestId('reference-hint'),
    referenceTile: page
      .getByTestId('photo-tile')
      .and(page.locator('[data-reference="true"]')),
    resultSize: page.getByTestId('result-size'),
    standing: page.getByTestId('standing-select'),
    thumbnails: page.getByTestId('photo-thumb'),
    tiles: page.getByTestId('photo-tile'),
  };
  // PNG files dragged in from the desktop and held over the picker; dispatched, since Playwright drags only within the page.
  const holdOver = async (paths: readonly string[]) => {
    const dataTransfer = await page.evaluateHandle((files) => {
      const transfer = new DataTransfer();
      for (const { name, type, bytes } of files)
        transfer.items.add(new File([new Uint8Array(bytes)], name, { type }));
      return transfer;
    }, pngFiles(paths));
    await locators.dropzone.dispatchEvent('dragenter', { dataTransfer });
    await locators.dropzone.dispatchEvent('dragover', { dataTransfer });
    return dataTransfer;
  };
  const interactions = {
    // Straight into the hidden file input, as the chooser hands the files over.
    addPhotos: async (paths: readonly string[]) => {
      await locators.input.setInputFiles([...paths]);
    },
    // Taken for a photo by its type, but nothing a browser can decode, as a HEIC photo is in most of them.
    addUnreadablePhoto: async (name: string) => {
      await locators.input.setInputFiles({
        name,
        mimeType: 'image/heic',
        buffer: Buffer.from('not an image'),
      });
    },
    // The visible button's way: it opens the chooser, which Playwright answers with the files.
    choosePhotos: async (paths: readonly string[]) => {
      const [chooser] = await Promise.all([
        page.waitForEvent('filechooser'),
        locators.buttons.pick.click(),
      ]);
      await chooser.setFiles([...paths]);
    },
    dragOver: async (paths: readonly string[]) => {
      await holdOver(paths);
    },
    dragAway: async () => {
      await locators.dropzone.dispatchEvent('dragleave');
    },
    dropPhotos: async (paths: readonly string[]) => {
      const dataTransfer = await holdOver(paths);
      await locators.dropzone.dispatchEvent('drop', { dataTransfer });
    },
    chooseReference: async (index: number) => {
      await locators.tiles.nth(index).getByTestId('choose-reference').click();
    },
    clear: async () => {
      await locators.buttons.clear.click();
    },
    // Returns when the click landed, not when the pipeline finished: the spec watches progress and result.
    combine: async () => {
      await locators.buttons.combine.click();
    },
    // Offered only with Remove: what no photo showed is invented by the learned model instead of filled from its surroundings.
    inventUnseen: async () => {
      await locators.learnedFill.check();
    },
    open: async () => {
      await page.goto('', { waitUntil: 'networkidle' });
      await expect(locators.dropzone).toBeVisible();
    },
    // Returns when the click landed, not when people were found: the spec watches progress and result. Fast by default: a thorough run takes half a minute in headless software GL.
    singlePhoto: async (detail: Detail = 'fast') => {
      await locators.detail.selectOption(detail);
      await locators.buttons.singlePhoto.click();
    },
    removePhoto: async (index: number) => {
      await locators.tiles.nth(index).getByTestId('remove-photo').click();
    },
    scrollToTile: async (index: number) => {
      await locators.tiles.nth(index).scrollIntoViewIfNeeded();
    },
    // The detail, fast unless asked, is chosen only once there is something to search for.
    selectMovers: async (movers: Movers, detail: Detail = 'fast') => {
      await locators.movers.selectOption(movers);
      if (movers !== 'classic')
        await locators.moversDetail.selectOption(detail);
    },
    selectQuality: async (quality: Quality) => {
      await locators.quality.selectOption(quality);
    },
    // Offered only with the blur.
    selectStanding: async (standing: Standing) => {
      await locators.standing.selectOption(standing);
    },
    // A thumbnail that decoded has a natural width; a broken image has 0.
    thumbnailNaturalWidth: (index: number) =>
      locators.thumbnails
        .nth(index)
        .evaluate((element) =>
          element instanceof HTMLImageElement
            ? element.naturalWidth
            : (element.querySelector('img')?.naturalWidth ?? 0),
        ),
    // Where a tap lands on a tile: the photo chooses the reference, the button removes it.
    tileTargets: async (index: number) => {
      const tile = locators.tiles.nth(index);
      const choose = await tile.getByTestId('choose-reference').boundingBox();
      const remove = await tile.getByTestId('remove-photo').boundingBox();
      if (!choose || !remove) throw new Error(`tile ${index} is not laid out`);
      return { choose, remove };
    },
  };
  return Object.assign(() => root, { locators, do: interactions });
}
