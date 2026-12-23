import { indices } from '../../indices';
import type { GrayImage } from '../../types';

/** One convolution of the network with its batch norm folded in: `weights` is cout × cin × k × k, `bias` has cout entries. */
interface ConvLayer {
  readonly cin: number;
  readonly cout: number;
  readonly kernel: number;
  readonly stride: number;
  readonly padding: number;
  readonly relu: boolean;
  readonly sigmoid: boolean;
  readonly weights: Float32Array;
  readonly bias: Float32Array;
}

/** The layers of XFeat's backbone and heads, by name ("block1.0", "heatmap_head.2" …). */
export type XFeatWeights = ReadonlyMap<string, ConvLayer>;

interface Header {
  readonly layers: readonly {
    readonly name: string;
    readonly cin: number;
    readonly cout: number;
    readonly k: number;
    readonly stride: number;
    readonly pad: number;
    readonly relu: boolean;
    readonly sigmoid: boolean;
    readonly weights: number;
    readonly bias: number;
  }[];
  readonly floats: number;
}

const HEADER_LENGTH_BYTES = 4;
const FLOAT_BYTES = 4;

/** Reads the weights file: a little-endian u32 length, that many bytes of JSON describing the layers, then the float32 blob. */
export function parseXFeatWeights(buffer: ArrayBuffer): XFeatWeights {
  const length = new DataView(buffer).getUint32(0, true);
  const header = JSON.parse(
    new TextDecoder().decode(
      new Uint8Array(buffer, HEADER_LENGTH_BYTES, length),
    ),
  ) as Header;
  const start = HEADER_LENGTH_BYTES + length;
  if ((buffer.byteLength - start) / FLOAT_BYTES !== header.floats)
    throw new RangeError('The XFeat weights file is not the size it says.');
  const floats = new Float32Array(buffer.slice(start));
  return new Map(
    header.layers.map((layer) => [
      layer.name,
      {
        cin: layer.cin,
        cout: layer.cout,
        kernel: layer.k,
        stride: layer.stride,
        padding: layer.pad,
        relu: layer.relu,
        sigmoid: layer.sigmoid,
        weights: floats.subarray(
          layer.weights,
          layer.weights + layer.cout * layer.cin * layer.k * layer.k,
        ),
        bias: floats.subarray(layer.bias, layer.bias + layer.cout),
      },
    ]),
  );
}

/** A stack of `channels` planes of `width × height`, plane after plane. */
interface Planes {
  readonly channels: number;
  readonly width: number;
  readonly height: number;
  readonly data: Float32Array;
}

function activate(plane: Float32Array, layer: ConvLayer): void {
  for (let pixel = 0; pixel < plane.length; pixel += 1) {
    if (layer.relu && plane[pixel] < 0) plane[pixel] = 0;
    if (layer.sigmoid) plane[pixel] = 1 / (1 + Math.exp(-plane[pixel]));
  }
}

/** `input` with `padding` zeros around every plane. */
function padded(input: Planes, padding: number): Planes {
  const width = input.width + 2 * padding;
  const height = input.height + 2 * padding;
  const data = new Float32Array(input.channels * width * height);
  for (const channel of indices(input.channels))
    for (const y of indices(input.height))
      data.set(
        input.data.subarray(
          (channel * input.height + y) * input.width,
          (channel * input.height + y + 1) * input.width,
        ),
        (channel * height + y + padding) * width + padding,
      );
  return { channels: input.channels, width, height, data };
}

/** One output plane under way, and the padded input and the weights it is made from. */
interface Pass {
  readonly target: Float32Array;
  readonly width: number;
  readonly height: number;
  readonly stride: number;
  readonly input: Planes;
  readonly weights: Float32Array;
}

/** Adds one input channel (its plane starts at `source`, its 3 × 3 weights at `at`) to the output plane, the nine taps of a pixel together. */
function addSquareTaps(pass: Pass, source: number, at: number): void {
  const { target, width, height, stride, input, weights } = pass;
  const { data, width: wide } = input;
  const w0 = weights[at];
  const w1 = weights[at + 1];
  const w2 = weights[at + 2];
  const w3 = weights[at + 3];
  const w4 = weights[at + 4];
  const w5 = weights[at + 5];
  const w6 = weights[at + 6];
  const w7 = weights[at + 7];
  const w8 = weights[at + 8];
  for (let y = 0; y < height; y += 1) {
    let top = source + y * stride * wide;
    const end = (y + 1) * width;
    for (let pixel = y * width; pixel < end; pixel += 1) {
      const middle = top + wide;
      const bottom = middle + wide;
      let sum = target[pixel] + w0 * data[top];
      sum += w1 * data[top + 1];
      sum += w2 * data[top + 2];
      sum += w3 * data[middle];
      sum += w4 * data[middle + 1];
      sum += w5 * data[middle + 2];
      sum += w6 * data[bottom];
      sum += w7 * data[bottom + 1];
      target[pixel] = sum + w8 * data[bottom + 2];
      top += stride;
    }
  }
}

/** A 1 × 1 convolution's output plane from `channels` input planes, four at a time. */
function addPointTaps(pass: Pass, at: number): void {
  const { target, input, weights } = pass;
  const { data, channels } = input;
  const plane = target.length;
  let channel = 0;
  for (; channel + 4 <= channels; channel += 4) {
    const w0 = weights[at + channel];
    const w1 = weights[at + channel + 1];
    const w2 = weights[at + channel + 2];
    const w3 = weights[at + channel + 3];
    const s0 = channel * plane;
    const s1 = s0 + plane;
    const s2 = s1 + plane;
    const s3 = s2 + plane;
    for (let pixel = 0; pixel < plane; pixel += 1) {
      let sum = target[pixel] + w0 * data[s0 + pixel];
      sum += w1 * data[s1 + pixel];
      sum += w2 * data[s2 + pixel];
      target[pixel] = sum + w3 * data[s3 + pixel];
    }
  }
  for (; channel < channels; channel += 1)
    for (let pixel = 0; pixel < plane; pixel += 1)
      target[pixel] += weights[at + channel] * data[channel * plane + pixel];
}

/** `input` through one layer of the network; a RangeError for any kernel but 3 × 3 and 1 × 1 with stride 1 and no padding. */
function convolve(input: Planes, layer: ConvLayer): Planes {
  const { kernel, stride, padding, weights } = layer;
  const pointwise = kernel === 1 && stride === 1 && padding === 0;
  if (!pointwise && kernel !== 3)
    throw new RangeError(
      `XFeat has no ${kernel} × ${kernel} convolution with stride ${stride} and padding ${padding}.`,
    );
  const width = Math.floor((input.width + 2 * padding - kernel) / stride) + 1;
  const height = Math.floor((input.height + 2 * padding - kernel) / stride) + 1;
  const plane = width * height;
  const data = new Float32Array(layer.cout * plane);
  const wide = padding === 0 ? input : padded(input, padding);
  for (const out of indices(layer.cout)) {
    const target = data.subarray(out * plane, (out + 1) * plane);
    target.fill(layer.bias[out]);
    const pass = { target, width, height, stride, input: wide, weights };
    const base = out * layer.cin * kernel * kernel;
    if (pointwise) addPointTaps(pass, base);
    else
      for (const channel of indices(layer.cin))
        addSquareTaps(
          pass,
          channel * wide.width * wide.height,
          base + channel * kernel * kernel,
        );
    activate(target, layer);
  }
  return { channels: layer.cout, width, height, data };
}

function layerOf(weights: XFeatWeights, name: string): ConvLayer {
  const layer = weights.get(name);
  if (!layer) throw new RangeError(`The XFeat weights have no layer ${name}.`);
  return layer;
}

function run(
  weights: XFeatWeights,
  names: readonly string[],
  input: Planes,
): Planes {
  return names.reduce(
    (current, name) => convolve(current, layerOf(weights, name)),
    input,
  );
}

function add(a: Planes, b: Planes): Planes {
  return { ...a, data: a.data.map((value, index) => value + b.data[index]) };
}

/** F.interpolate(mode='bilinear', align_corners=False) of `input` to `width × height`. */
function resizeBilinear(input: Planes, width: number, height: number): Planes {
  const data = new Float32Array(input.channels * width * height);
  const scaleX = input.width / width;
  const scaleY = input.height / height;
  for (const channel of indices(input.channels)) {
    const source = channel * input.width * input.height;
    for (const y of indices(height)) {
      const fy = Math.max(0, (y + 0.5) * scaleY - 0.5);
      const y0 = Math.min(Math.floor(fy), input.height - 1);
      const y1 = Math.min(y0 + 1, input.height - 1);
      const wy = fy - y0;
      for (const x of indices(width)) {
        const fx = Math.max(0, (x + 0.5) * scaleX - 0.5);
        const x0 = Math.min(Math.floor(fx), input.width - 1);
        const x1 = Math.min(x0 + 1, input.width - 1);
        const wx = fx - x0;
        const at = (px: number, py: number) =>
          input.data[source + py * input.width + px];
        data[channel * width * height + y * width + x] =
          (1 - wy) * ((1 - wx) * at(x0, y0) + wx * at(x1, y0)) +
          wy * ((1 - wx) * at(x0, y1) + wx * at(x1, y1));
      }
    }
  }
  return { channels: input.channels, width, height, data };
}

/** Zero mean, unit variance over the whole image (InstanceNorm2d with eps 1e-5). */
function instanceNorm(image: GrayImage): Planes {
  const count = image.data.length;
  let sum = 0;
  for (const value of image.data) sum += value;
  const mean = sum / count;
  let squares = 0;
  for (const value of image.data) squares += (value - mean) ** 2;
  const scale = 1 / Math.sqrt(squares / count + 1e-5);
  return {
    channels: 1,
    width: image.width,
    height: image.height,
    data: Float32Array.from(image.data, (value) => (value - mean) * scale),
  };
}

function averagePool4(input: Planes): Planes {
  const width = Math.floor(input.width / 4);
  const height = Math.floor(input.height / 4);
  const data = new Float32Array(width * height);
  for (const y of indices(height)) {
    for (const x of indices(width)) {
      let sum = 0;
      for (const dy of indices(4))
        for (const dx of indices(4))
          sum += input.data[(y * 4 + dy) * input.width + x * 4 + dx];
      data[y * width + x] = sum / 16;
    }
  }
  return { channels: 1, width, height, data };
}

/** Cuts each 8 × 8 block of a single-channel image into 64 channels, one per position in the block (nn.Unfold with stride 8). */
function unfold8(input: Planes): Planes {
  const width = Math.floor(input.width / 8);
  const height = Math.floor(input.height / 8);
  const data = new Float32Array(64 * width * height);
  for (const dy of indices(8))
    for (const dx of indices(8))
      for (const y of indices(height))
        for (const x of indices(width))
          data[(dy * 8 + dx) * width * height + y * width + x] =
            input.data[(y * 8 + dy) * input.width + x * 8 + dx];
  return { channels: 64, width, height, data };
}

/** What the network gives for an image whose sides are multiples of 32: all at one eighth of the image's size. */
export interface XFeatMaps {
  readonly width: number;
  readonly height: number;
  /** 64 channels of descriptor, plane after plane. */
  readonly features: Float32Array;
  /** 65 channels of keypoint logits: 64 for the pixels of the 8 × 8 cell, one for "none". */
  readonly keypointLogits: Float32Array;
  /** Reliability of each cell, 0–1. */
  readonly heatmap: Float32Array;
}

const BLOCK = (name: string, count: number) =>
  Array.from({ length: count }, (_, index) => `${name}.${index}`);

/** XFeat's network (CVPR 2024, Apache-2.0) over a grayscale image of 0–255 whose width and height are multiples of 32. */
export function runXFeat(weights: XFeatWeights, image: GrayImage): XFeatMaps {
  if (image.width % 32 !== 0 || image.height % 32 !== 0)
    throw new RangeError(
      'XFeat needs an image whose sides are multiples of 32.',
    );
  const normalised = instanceNorm(image);
  const skip = convolve(averagePool4(normalised), layerOf(weights, 'skip1'));
  const x1 = run(weights, BLOCK('block1', 4), normalised);
  const x2 = run(weights, BLOCK('block2', 2), add(x1, skip));
  const x3 = run(weights, BLOCK('block3', 3), x2);
  const x4 = run(weights, BLOCK('block4', 3), x3);
  const x5 = run(weights, BLOCK('block5', 4), x4);
  const fused = add(
    add(x3, resizeBilinear(x4, x3.width, x3.height)),
    resizeBilinear(x5, x3.width, x3.height),
  );
  const features = run(weights, BLOCK('block_fusion', 3), fused);
  const heatmap = run(weights, BLOCK('heatmap_head', 3), features);
  const logits = run(weights, BLOCK('keypoint_head', 4), unfold8(normalised));
  return {
    width: features.width,
    height: features.height,
    features: features.data,
    keypointLogits: logits.data,
    heatmap: heatmap.data,
  };
}
