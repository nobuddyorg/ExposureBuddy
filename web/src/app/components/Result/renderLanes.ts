/** Which worker a picture comes from: the small preview that follows a moving slider, or the result at its full size. */
export type Lane = 'preview' | 'full';

/** A picture as drawn: the change of settings it shows, counted from the opening picture's 0, and its size. */
export interface Drawn {
  readonly version: number;
  readonly lane: Lane;
}

/** What the result screen opens on: the full-size picture of the opening settings. */
export const OPENING_DRAWN: Drawn = { version: 0, lane: 'full' };

/** Whether `landed` takes the place of `shown`: it shows a later change, or the same change at full size where its preview stood. */
export function replaces(shown: Drawn, landed: Drawn): boolean {
  return (
    landed.version > shown.version ||
    (landed.version === shown.version &&
      landed.lane === 'full' &&
      shown.lane === 'preview')
  );
}

/** Whether `shown` is the full-size picture of the latest change, `version`: the only one that is saved, shared or viewed full screen. */
export function isFinal(shown: Drawn, version: number): boolean {
  return shown.version === version && shown.lane === 'full';
}

/** One worker's renders: at most one in flight, and of those asked for meanwhile only the newest waits. */
export interface RenderQueue<Item> {
  readonly busy: boolean;
  /** At most one. */
  readonly waiting: readonly Item[];
}

export const IDLE_QUEUE: RenderQueue<never> = { busy: false, waiting: [] };

/** The queue after a step, and the renders to start now. */
export interface QueueStep<Item> {
  readonly queue: RenderQueue<Item>;
  readonly start: readonly Item[];
}

/** `item` is asked for: it starts at once on an idle queue, else it waits in place of whatever waited before it. */
export function offer<Item>(
  queue: RenderQueue<Item>,
  item: Item,
): QueueStep<Item> {
  if (queue.busy) return { queue: { busy: true, waiting: [item] }, start: [] };
  return { queue: { busy: true, waiting: [] }, start: [item] };
}

/** The render in flight is done: the one waiting, if any, starts. */
export function finish<Item>(queue: RenderQueue<Item>): QueueStep<Item> {
  return {
    queue: { busy: queue.waiting.length > 0, waiting: [] },
    start: queue.waiting,
  };
}
