/** How hard the people are looked for: `thorough` also reads the photo in tiles at the model's own size, to find people far away. */
export type DetectionDetail = 'fast' | 'thorough';
export const DETECTION_DETAILS: readonly DetectionDetail[] = [
  'fast',
  'thorough',
];
