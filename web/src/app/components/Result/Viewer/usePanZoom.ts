'use client';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react';

import {
  canZoomIn,
  canZoomOut,
  fitView,
  KEY_VIEWS,
  panBy,
  pinch,
  wheelFactor,
  zoomAt,
  zoomIn,
  zoomOut,
  type Frame,
  type Point,
  type Size,
  type View,
} from './zoomView';

type ViewChange = (frame: Frame, view: View) => View;

export interface PanZoom {
  readonly stageRef: RefObject<HTMLDivElement | null>;
  readonly view: View;
  readonly canZoomIn: boolean;
  readonly canZoomOut: boolean;
  zoomIn: () => void;
  zoomOut: () => void;
  fit: () => void;
  /** Spread on the stage: one pointer drags, two pinch. */
  readonly pointerHandlers: {
    onPointerDown: (event: ReactPointerEvent) => void;
    onPointerMove: (event: ReactPointerEvent) => void;
    onPointerUp: (event: ReactPointerEvent) => void;
    onPointerCancel: (event: ReactPointerEvent) => void;
    onPointerLeave: (event: ReactPointerEvent) => void;
  };
}

function frameOf(stage: HTMLElement | null, image: Size): Frame {
  // A stage not laid out yet counts as one pixel, so the scale never reaches zero.
  return {
    stage: {
      width: Math.max(stage?.clientWidth ?? 0, 1),
      height: Math.max(stage?.clientHeight ?? 0, 1),
    },
    image,
  };
}

function stagePoint(stage: HTMLElement, event: MouseEvent): Point {
  const box = stage.getBoundingClientRect();
  return { x: event.clientX - box.left, y: event.clientY - box.top };
}

/** The view of a `image`-sized picture on the stage: fitted on open and on resize, moved by pointers, the wheel and the view keys. */
export function usePanZoom(image: Size): PanZoom {
  const stageRef = useRef<HTMLDivElement>(null);
  const { width, height } = image;
  const [state, setState] = useState(() => {
    const frame = frameOf(null, { width, height });
    return { frame, view: fitView(frame) };
  });
  const pointers = useRef(new Map<number, Point>());

  const change = useCallback(
    (next: ViewChange) =>
      setState(({ frame, view }) => ({ frame, view: next(frame, view) })),
    [],
  );

  // A layout effect: the stage is measured before the first paint, so the picture never shows at the wrong size.
  useLayoutEffect(() => {
    const measure = () => {
      const frame = frameOf(stageRef.current, { width, height });
      setState({ frame, view: fitView(frame) });
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [width, height]);

  // Native and not passive: only then may the wheel's own scroll or the browser's page zoom be prevented.
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const anchor = stagePoint(stage, event);
      const factor = wheelFactor(event);
      change((frame, view) => zoomAt(frame, { view, factor, anchor }));
    };
    stage.addEventListener('wheel', onWheel, { passive: false });
    return () => stage.removeEventListener('wheel', onWheel);
  }, [change]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // Ctrl and ⌘ with + or − are the browser's own zoom.
      if (event.defaultPrevented || event.ctrlKey || event.metaKey) return;
      const next = KEY_VIEWS.get(event.key);
      if (!next) return;
      event.preventDefault();
      change(next);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [change]);

  const release = (event: ReactPointerEvent) =>
    pointers.current.delete(event.pointerId);

  const pointerHandlers = {
    onPointerDown: (event: ReactPointerEvent) => {
      pointers.current.set(
        event.pointerId,
        stagePoint(event.currentTarget as HTMLElement, event.nativeEvent),
      );
    },
    onPointerMove: (event: ReactPointerEvent) => {
      const before = pointers.current.get(event.pointerId);
      if (!before) return;
      const after = stagePoint(
        event.currentTarget as HTMLElement,
        event.nativeEvent,
      );
      pointers.current.set(event.pointerId, after);
      const other = [...pointers.current].find(
        ([id]) => id !== event.pointerId,
      );
      if (!other) {
        const delta = { x: after.x - before.x, y: after.y - before.y };
        change((frame, view) => panBy(frame, { view, delta }));
        return;
      }
      const second = other[1];
      change((frame, view) =>
        pinch(frame, {
          view,
          before: { first: before, second },
          after: { first: after, second },
        }),
      );
    },
    onPointerUp: release,
    onPointerCancel: release,
    // A mouse let go outside the stage sends no pointerup here; its next move must not drag.
    onPointerLeave: release,
  };

  const { frame, view } = state;
  return {
    stageRef,
    view,
    canZoomIn: canZoomIn(view),
    canZoomOut: canZoomOut(frame, view),
    zoomIn: () => change(zoomIn),
    zoomOut: () => change(zoomOut),
    fit: () => change(fitView),
    pointerHandlers,
  };
}
