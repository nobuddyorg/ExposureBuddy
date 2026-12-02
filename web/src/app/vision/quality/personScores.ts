import { maskBounds } from '../effects/mask';
import type { GrayImage, Size } from '../types';

const HALF = 128;

/** How large a person shows in the photo, judged by the longer side of their mask's bounding box against the photo's shorter side. */
export const SIZE_BUCKETS = ['near', 'mid', 'far'] as const;
export type SizeBucket = (typeof SIZE_BUCKETS)[number];

/** From this share of the photo's shorter side on, a person is near; from `MID_SHARE` on, mid; below it, far. */
const NEAR_SHARE = 1 / 4;
const MID_SHARE = 1 / 16;

/** A person counts as found when at least this share of their pixels is marked. */
const FOUND_COVERAGE = 0.5;

/** What a photo is labelled with, every mask the photo's size and 255 where it holds. */
export interface PeopleLabels {
  /** One mask per person. */
  readonly people: readonly GrayImage[];
  /** Statues, figurines, reflections, shadows: what looks like a person and must not be marked. */
  readonly mustNot: GrayImage;
}

interface Recall {
  readonly found: number;
  readonly total: number;
}

/** Counts, so the scores of several photos add up; the shares follow from them (`maskIoU`, `falsePositiveShare`). */
export interface PeopleScores {
  readonly recall: Readonly<Record<SizeBucket, Recall>>;
  readonly pixels: {
    readonly photo: number;
    /** Inside any person. */
    readonly people: number;
    readonly marked: number;
    readonly markedOnPeople: number;
    /** Must-not pixels outside every person, and how many of them are marked. */
    readonly mustNot: number;
    readonly markedOnMustNot: number;
  };
}

/** The size bucket of one person's mask; throws on an empty one. */
export function sizeBucket(person: GrayImage): SizeBucket {
  const bounds = maskBounds(person, 0);
  if (!bounds) throw new RangeError('A labelled person has no pixels.');
  const share =
    Math.max(bounds.width, bounds.height) /
    Math.min(person.width, person.height);
  if (share >= NEAR_SHARE) return 'near';
  return share >= MID_SHARE ? 'mid' : 'far';
}

function requireSize(mask: GrayImage, size: Size): void {
  if (mask.width !== size.width || mask.height !== size.height)
    throw new RangeError(
      `A ${mask.width} × ${mask.height} mask against a ${size.width} × ${size.height} one.`,
    );
}

/** Per bucket, how many people are labelled and how many of them `marked` covers. */
function recallOf(
  marked: GrayImage,
  people: readonly GrayImage[],
): Record<SizeBucket, Recall> {
  const recall = {
    near: { found: 0, total: 0 },
    mid: { found: 0, total: 0 },
    far: { found: 0, total: 0 },
  };
  for (const person of people) {
    let inside = 0;
    let covered = 0;
    person.data.forEach((value, at) => {
      if (value < HALF) return;
      inside += 1;
      if (marked.data[at] >= HALF) covered += 1;
    });
    const bucket = recall[sizeBucket(person)];
    bucket.total += 1;
    if (covered >= inside * FOUND_COVERAGE) bucket.found += 1;
  }
  return recall;
}

/** How well `marked` (what the segmenter marks, 128 or more) matches the labelled people of one photo. */
export function scorePeople(
  marked: GrayImage,
  labels: PeopleLabels,
): PeopleScores {
  for (const mask of [...labels.people, labels.mustNot])
    requireSize(mask, marked);
  const anyPerson = new Uint8Array(marked.data.length);
  for (const person of labels.people)
    person.data.forEach((value, at) => {
      if (value >= HALF) anyPerson[at] = 1;
    });
  const pixels = {
    photo: marked.data.length,
    people: 0,
    marked: 0,
    markedOnPeople: 0,
    mustNot: 0,
    markedOnMustNot: 0,
  };
  marked.data.forEach((value, at) => {
    const isMarked = value >= HALF;
    const onPerson = anyPerson[at] === 1;
    const onMustNot = !onPerson && labels.mustNot.data[at] >= HALF;
    pixels.people += Number(onPerson);
    pixels.marked += Number(isMarked);
    pixels.markedOnPeople += Number(isMarked && onPerson);
    pixels.mustNot += Number(onMustNot);
    pixels.markedOnMustNot += Number(isMarked && onMustNot);
  });
  return { recall: recallOf(marked, labels.people), pixels };
}

/** `a` and `b` added up, as if they were one photo. */
export function addPeopleScores(
  a: PeopleScores,
  b: PeopleScores,
): PeopleScores {
  const recallSum = (bucket: SizeBucket): Recall => ({
    found: a.recall[bucket].found + b.recall[bucket].found,
    total: a.recall[bucket].total + b.recall[bucket].total,
  });
  return {
    recall: {
      near: recallSum('near'),
      mid: recallSum('mid'),
      far: recallSum('far'),
    },
    pixels: {
      photo: a.pixels.photo + b.pixels.photo,
      people: a.pixels.people + b.pixels.people,
      marked: a.pixels.marked + b.pixels.marked,
      markedOnPeople: a.pixels.markedOnPeople + b.pixels.markedOnPeople,
      mustNot: a.pixels.mustNot + b.pixels.mustNot,
      markedOnMustNot: a.pixels.markedOnMustNot + b.pixels.markedOnMustNot,
    },
  };
}

/** Marked pixels on people over the pixels marked or on people; 1 when both are empty. */
export function maskIoU({ pixels }: PeopleScores): number {
  const union = pixels.people + pixels.marked - pixels.markedOnPeople;
  return union === 0 ? 1 : pixels.markedOnPeople / union;
}

/** Marked pixels outside every person, as a share of the photo. */
export function falsePositiveShare({ pixels }: PeopleScores): number {
  return (pixels.marked - pixels.markedOnPeople) / pixels.photo;
}
