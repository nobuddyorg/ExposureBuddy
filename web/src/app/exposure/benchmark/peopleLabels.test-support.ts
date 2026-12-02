import { readFileSync } from 'node:fs';

import type { PeopleLabels } from '../../vision/quality/personScores';
import { maskFromRuns } from '../../vision/quality/pixelRuns';
import type { GrayImage, Size } from '../../vision/types';

/** One labelled area: runs of row-major pixel offsets and lengths in the photo at its own size, EXIF orientation applied. */
interface LabelledArea {
  readonly runs: readonly number[];
}

/**
 * `<photo>.labels.json` beside the photo in benchmark/plain/detection/, sealed like it; docs/how-to/developer-guide.md
 * describes the format and how a photo is labelled.
 */
interface LabelsFile {
  readonly photo: string;
  readonly width: number;
  readonly height: number;
  /** Who drew the labels and how, for whoever checks them next. */
  readonly source: string;
  /** One area per person, as the person shows, without their shadow or reflection. */
  readonly people: readonly (LabelledArea & {
    /** `traced` follows the outline; `polygon` and `box` were drawn by hand where the draft missed someone small. */
    readonly shape: 'traced' | 'polygon' | 'box';
  })[];
  /** Statues, figurines, mannequins, posters, shadows and reflections of people: what must not be marked. */
  readonly mustNot: readonly (LabelledArea & { readonly what: string })[];
}

export interface PhotoLabels extends PeopleLabels {
  readonly photo: string;
  readonly size: Size;
}

function requireLabels(value: unknown, path: string): LabelsFile {
  const file = value as Partial<LabelsFile>;
  const valid =
    typeof file.photo === 'string' &&
    Number.isInteger(file.width) &&
    Number.isInteger(file.height) &&
    Array.isArray(file.people) &&
    Array.isArray(file.mustNot);
  if (!valid)
    throw new Error(
      `${path} is not a labels file (photo, width, height, people, mustNot).`,
    );
  return file as LabelsFile;
}

/** Every must-not area of a photo in one mask. */
function unionOf(masks: readonly GrayImage[], size: Size): GrayImage {
  const data = new Uint8Array(size.width * size.height);
  for (const mask of masks)
    mask.data.forEach((value, at) => {
      if (value > 0) data[at] = value;
    });
  return { ...size, data };
}

/** The labels of one photo, every area decoded to a mask the photo's size. */
export function readLabels(path: string): PhotoLabels {
  const file = requireLabels(JSON.parse(readFileSync(path, 'utf8')), path);
  const size = { width: file.width, height: file.height };
  return {
    photo: file.photo,
    size,
    people: file.people.map(({ runs }) => maskFromRuns(runs, size)),
    mustNot: unionOf(
      file.mustNot.map(({ runs }) => maskFromRuns(runs, size)),
      size,
    ),
  };
}
