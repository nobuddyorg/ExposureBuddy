/** A width and a height: CSS px for the stage, image pixels for the picture; both positive. */
export interface Size {
  readonly width: number;
  readonly height: number;
}

export interface Point {
  readonly x: number;
  readonly y: number;
}

/** The stage the picture is shown on, and the picture's own size. */
export interface Frame {
  readonly stage: Size;
  readonly image: Size;
}

/** Where the picture sits: its top-left corner on the stage in CSS px, and CSS px per image pixel. */
export interface View {
  readonly scale: number;
  readonly x: number;
  readonly y: number;
}

/** Two fingers on the stage. */
export interface Pair {
  readonly first: Point;
  readonly second: Point;
}

/** 100 %: one image pixel per CSS pixel, the closest look the view allows. */
export const FULL_SIZE = 1;
/** One press of zoom in or out. */
export const ZOOM_STEP = 1.25;
/** One arrow key moves the picture by this share of the stage. */
const PAN_STEP = 0.1;
/** Wheel travel, in pixels, that halves or doubles the scale: a 100 px mouse notch zooms by about 1.26. */
const WHEEL_PIXELS_PER_DOUBLING = 300;
/** WheelEvent.DOM_DELTA_LINE, spelled out so this module needs no DOM. */
const DELTA_LINE = 1;
const LINE_PIXELS = 16;

/** The scale that shows the whole picture, never above 100 %. */
export function fitScale({ stage, image }: Frame): number {
  return Math.min(
    stage.width / image.width,
    stage.height / image.height,
    FULL_SIZE,
  );
}

/** A picture narrower than the stage is centred; a wider one may move only as far as leaves no gap at either edge. */
function clampOffset(offset: number, length: number, room: number): number {
  if (length <= room) return (room - length) / 2;
  return Math.min(0, Math.max(room - length, offset));
}

/** Holds the scale between fitting the stage and 100 %, and the picture over the stage. */
export function clampView(frame: Frame, view: View): View {
  const scale = Math.min(FULL_SIZE, Math.max(fitScale(frame), view.scale));
  return {
    scale,
    x: clampOffset(view.x, frame.image.width * scale, frame.stage.width),
    y: clampOffset(view.y, frame.image.height * scale, frame.stage.height),
  };
}

/** The whole picture, centred. */
export function fitView(frame: Frame): View {
  return clampView(frame, { scale: 0, x: 0, y: 0 });
}

/** Scales by `factor` while the picture's point under `anchor` stays under it. */
export function zoomAt(
  frame: Frame,
  { view, factor, anchor }: { view: View; factor: number; anchor: Point },
): View {
  const scale = clampView(frame, { ...view, scale: view.scale * factor }).scale;
  const ratio = scale / view.scale;
  return clampView(frame, {
    scale,
    x: anchor.x - (anchor.x - view.x) * ratio,
    y: anchor.y - (anchor.y - view.y) * ratio,
  });
}

export function panBy(
  frame: Frame,
  { view, delta }: { view: View; delta: Point },
): View {
  return clampView(frame, {
    scale: view.scale,
    x: view.x + delta.x,
    y: view.y + delta.y,
  });
}

function midpoint({ first, second }: Pair): Point {
  return { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 };
}

function spread({ first, second }: Pair): number {
  return Math.hypot(first.x - second.x, first.y - second.y);
}

/** Two fingers moving from `before` to `after`: the picture follows their midpoint and scales with their spread. */
export function pinch(
  frame: Frame,
  { view, before, after }: { view: View; before: Pair; after: Pair },
): View {
  const from = midpoint(before);
  const to = midpoint(after);
  const moved = panBy(frame, {
    view,
    delta: { x: to.x - from.x, y: to.y - from.y },
  });
  // Two fingers on one spot have no spread to compare against.
  const start = spread(before);
  const factor = start > 0 ? spread(after) / start : 1;
  return zoomAt(frame, { view: moved, factor, anchor: to });
}

/** How much one wheel event scales by: scrolling down (positive delta) zooms out. */
export function wheelFactor({
  deltaY,
  deltaMode,
}: {
  deltaY: number;
  deltaMode: number;
}): number {
  const pixels = deltaMode === DELTA_LINE ? deltaY * LINE_PIXELS : deltaY;
  return 2 ** (-pixels / WHEEL_PIXELS_PER_DOUBLING);
}

function centre({ stage }: Frame): Point {
  return { x: stage.width / 2, y: stage.height / 2 };
}

export function zoomIn(frame: Frame, view: View): View {
  return zoomAt(frame, { view, factor: ZOOM_STEP, anchor: centre(frame) });
}

export function zoomOut(frame: Frame, view: View): View {
  return zoomAt(frame, { view, factor: 1 / ZOOM_STEP, anchor: centre(frame) });
}

export function canZoomIn(view: View): boolean {
  return view.scale < FULL_SIZE;
}

export function canZoomOut(frame: Frame, view: View): boolean {
  return view.scale > fitScale(frame);
}

/** The scale as the whole percentage the toolbar shows. */
export function zoomPercent(view: View): number {
  return Math.round(view.scale * 100);
}

/** An arrow moves the view over the picture the way it points, so the picture moves the other way. */
function panStep(right: number, down: number) {
  return (frame: Frame, view: View) =>
    panBy(frame, {
      view,
      delta: {
        x: -right * frame.stage.width * PAN_STEP,
        y: -down * frame.stage.height * PAN_STEP,
      },
    });
}

/** The view keys: + and − zoom on the centre, 0 fits, the arrows move. */
export const KEY_VIEWS: ReadonlyMap<
  string,
  (frame: Frame, view: View) => View
> = new Map([
  ['+', zoomIn],
  ['=', zoomIn],
  ['-', zoomOut],
  ['0', fitView],
  ['ArrowLeft', panStep(-1, 0)],
  ['ArrowRight', panStep(1, 0)],
  ['ArrowUp', panStep(0, -1)],
  ['ArrowDown', panStep(0, 1)],
]);
