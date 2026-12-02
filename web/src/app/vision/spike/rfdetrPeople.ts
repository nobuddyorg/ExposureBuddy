import type { GrayImage, Rect, RgbaImage, Size } from '../types';

// Spike #62 (throwaway): RF-DETR-Seg's pre- and post-processing, as rfdetr's own predict() does it, for people only.

const MEAN = [0.485, 0.456, 0.406];
const STD = [0.229, 0.224, 0.225];
/** COCO's category id for a person: RF-DETR keeps the 91 COCO ids as its class slots. */
const PERSON = 1;
const CLASSES = 91;

/** The model's raw outputs for one pass: class logits [queries × 91], mask logits [queries × side × side]. */
export interface SegmentationOutputs {
  readonly labels: Float32Array;
  readonly masks: Float32Array;
  readonly maskSide: number;
}

/** Half-pixel bilinear sample position, as torch's `interpolate(align_corners=False)` takes it. */
function sourceAt(target: number, scale: number, limit: number) {
  const position = Math.min(
    limit - 1,
    Math.max(0, (target + 0.5) * scale - 0.5),
  );
  const low = Math.floor(position);
  return { low, high: Math.min(limit - 1, low + 1), fraction: position - low };
}

/** `region` of `image` resized to `resolution`² (bilinear, no antialias), normalised with ImageNet's mean and std, as CHW. */
export function toInputTensor(
  image: RgbaImage,
  region: Rect,
  resolution: number,
): Float32Array {
  const plane = resolution * resolution;
  const tensor = new Float32Array(3 * plane);
  const columns = Array.from({ length: resolution }, (_, x) =>
    sourceAt(x, region.width / resolution, region.width),
  );
  for (let y = 0; y < resolution; y += 1) {
    const row = sourceAt(y, region.height / resolution, region.height);
    const top = (region.y + row.low) * image.width + region.x;
    const bottom = (region.y + row.high) * image.width + region.x;
    for (let x = 0; x < resolution; x += 1) {
      const column = columns[x];
      for (let channel = 0; channel < 3; channel += 1) {
        const at = (offset: number) => image.data[offset * 4 + channel];
        const upper =
          at(top + column.low) * (1 - column.fraction) +
          at(top + column.high) * column.fraction;
        const lower =
          at(bottom + column.low) * (1 - column.fraction) +
          at(bottom + column.high) * column.fraction;
        const value = (upper * (1 - row.fraction) + lower * row.fraction) / 255;
        tensor[channel * plane + y * resolution + x] =
          (value - MEAN[channel]) / STD[channel];
      }
    }
  }
  return tensor;
}

/** Queries whose person probability passes `threshold`. */
export function peopleQueries(
  labels: Float32Array,
  threshold: number,
): number[] {
  const queries: number[] = [];
  for (let query = 0; query < labels.length / CLASSES; query += 1) {
    const logit = labels[query * CLASSES + PERSON];
    if (1 / (1 + Math.exp(-logit)) > threshold) queries.push(query);
  }
  return queries;
}

/** Marks 255 in `into` wherever a person's mask logit, stretched bilinearly onto `region`, is positive; returns the people. */
export function paintPeople(
  outputs: SegmentationOutputs,
  {
    region,
    threshold,
    into,
  }: { region: Rect; threshold: number; into: GrayImage },
): number {
  const side = outputs.maskSide;
  const queries = peopleQueries(outputs.labels, threshold);
  const columns = Array.from({ length: region.width }, (_, x) =>
    sourceAt(x, side / region.width, side),
  );
  for (const query of queries) {
    const mask = outputs.masks.subarray(
      query * side * side,
      (query + 1) * side * side,
    );
    for (let y = 0; y < region.height; y += 1) {
      const row = sourceAt(y, side / region.height, side);
      const offset = (region.y + y) * into.width + region.x;
      for (let x = 0; x < region.width; x += 1) {
        const column = columns[x];
        const upper =
          mask[row.low * side + column.low] * (1 - column.fraction) +
          mask[row.low * side + column.high] * column.fraction;
        const lower =
          mask[row.high * side + column.low] * (1 - column.fraction) +
          mask[row.high * side + column.high] * column.fraction;
        if (upper * (1 - row.fraction) + lower * row.fraction > 0)
          into.data[offset + x] = 255;
      }
    }
  }
  return queries.length;
}

function planAxis(length: number, tile: number, overlap: number) {
  if (length <= tile) return [{ start: 0, size: length }];
  const count = Math.ceil((length - tile) / (tile * (1 - overlap))) + 1;
  const step = (length - tile) / (count - 1);
  return Array.from({ length: count }, (_, index) => ({
    start: Math.round(index * step),
    size: tile,
  }));
}

/** Overlapping `tile`² squares covering `size`, spread evenly, row by row. */
export function planTiles(size: Size, tile: number, overlap: number): Rect[] {
  return planAxis(size.height, tile, overlap).flatMap((row) =>
    planAxis(size.width, tile, overlap).map((column) => ({
      x: column.start,
      y: row.start,
      width: column.size,
      height: row.size,
    })),
  );
}
