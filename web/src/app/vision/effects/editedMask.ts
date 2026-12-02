import { stretchMask } from '../stack/ghostMask';
import type { GrayImage } from '../types';
import { includedMask } from './instances';
import type { FoundInstances } from './instanceMask';
import { UNPAINTED, type PeopleEdit } from './peopleEdit';

/** The mask the effect covers, at the size `found` was found at: the instances left in, then the painted cells over them. */
export function editedMask(found: FoundInstances, edit: PeopleEdit): GrayImage {
  const mask = includedMask(found, edit.excluded);
  const painted = stretchMask(edit.painted, {
    width: found.width,
    height: found.height,
  });
  painted.data.forEach((cell, pixel) => {
    if (cell !== UNPAINTED) mask.data[pixel] = cell;
  });
  return mask;
}

/** Whether two edits give the same mask: the same instances left out, in any order, and the same cells painted. */
export function sameEdit(first: PeopleEdit, second: PeopleEdit): boolean {
  const sorted = (excluded: readonly number[]) =>
    excluded.toSorted((one, other) => one - other).join();
  return (
    sorted(first.excluded) === sorted(second.excluded) &&
    first.painted.width === second.painted.width &&
    first.painted.height === second.painted.height &&
    first.painted.data.every((cell, at) => cell === second.painted.data[at])
  );
}
