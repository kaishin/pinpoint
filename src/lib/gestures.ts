import type {ImageSize, PixelPoint, ScreenPoint, Viewport} from "./types";
import {clampZoom, imageToScreen, screenToImage, screenToImageClamped} from "./coordinates";

export interface PinTarget {
  id: string;
  x: number;
  y: number;
}

export interface PinDragState {
  pinId: string;
  startPixel: PixelPoint;
  grabOffsetX: number;
  grabOffsetY: number;
  moved: boolean;
}

export interface PanState {
  startPointer: ScreenPoint;
  startViewport: Viewport;
  moved: boolean;
}

export interface TouchPinchState {
  startDistance: number;
  startMidpoint: ScreenPoint;
  startViewport: Viewport;
}

export interface SafariGestureState {
  startZoom: number;
  anchor: ScreenPoint;
}

export interface GestureState {
  activePointerId: number | null;
  pointerDownPos: ScreenPoint | null;
  pointerButton: number;
  pinDrag: PinDragState | null;
  pan: PanState | null;
  touchPointers: Map<number, ScreenPoint>;
  touchPinch: TouchPinchState | null;
  suppressTapUntilAllTouchUp: boolean;
  safariGesture: SafariGestureState | null;
}

export type GestureEffect =
  | {type: "select-pin"; pinId: string; edit: boolean}
  | {type: "move-pin"; pinId: string; pixel: PixelPoint; persist: boolean}
  | {type: "viewport"; viewport: Viewport; persist: boolean}
  | {type: "drop-pin"; pixel: PixelPoint}
  | {type: "click-outside"};

export const PIN_DRAG_THRESHOLD = 3;
export const PAN_DRAG_THRESHOLD = 4;

export function createGestureState(): GestureState {
  return {
    activePointerId: null,
    pointerDownPos: null,
    pointerButton: 0,
    pinDrag: null,
    pan: null,
    touchPointers: new Map(),
    touchPinch: null,
    suppressTapUntilAllTouchUp: false,
    safariGesture: null
  };
}

function twoTouchMetrics(
  pointers: Map<number, ScreenPoint>
): {distance: number; midpoint: ScreenPoint} | null {
  if (pointers.size < 2) {
    return null;
  }
  const iter = pointers.values();
  const a = iter.next().value;
  const b = iter.next().value;
  if (!a || !b) {
    return null;
  }
  return {
    distance: Math.hypot(b.x - a.x, b.y - a.y),
    midpoint: {x: (a.x + b.x) / 2, y: (a.y + b.y) / 2}
  };
}

export function onPointerDownGesture(
  state: GestureState,
  input: {
    pointerId: number;
    pointerType: string;
    button: number;
    point: ScreenPoint;
    viewport: Viewport;
    forcePan: boolean;
    hitPin: PinTarget | null;
  }
): GestureEffect[] {
  const effects: GestureEffect[] = [];

  if (input.pointerType === "touch") {
    state.touchPointers.set(input.pointerId, {...input.point});

    if (state.touchPointers.size >= 2) {
      // Transition into two-finger pinch; cancel any single-finger drag or tap
      if (state.pinDrag && state.pinDrag.moved) {
        effects.push({
          type: "move-pin",
          pinId: state.pinDrag.pinId,
          pixel: {...state.pinDrag.startPixel},
          persist: true
        });
      }
      state.activePointerId = null;
      state.pointerDownPos = null;
      state.pinDrag = null;
      state.pan = null;
      state.suppressTapUntilAllTouchUp = true;

      const metrics = twoTouchMetrics(state.touchPointers);
      if (metrics && metrics.distance > 0) {
        state.touchPinch = {
          startDistance: metrics.distance,
          startMidpoint: metrics.midpoint,
          startViewport: {...input.viewport}
        };
      }
      return effects;
    }

    if (state.suppressTapUntilAllTouchUp) {
      return effects;
    }
  }

  if (input.button !== 0 && input.button !== 1) {
    return effects;
  }

  state.activePointerId = input.pointerId;
  state.pointerDownPos = {...input.point};
  state.pointerButton = input.button;
  state.pinDrag = null;
  state.pan = null;

  const shouldPan = input.forcePan || input.button === 1;
  if (!shouldPan && input.hitPin) {
    const tip = imageToScreen({x: input.hitPin.x, y: input.hitPin.y}, input.viewport);
    state.pinDrag = {
      pinId: input.hitPin.id,
      startPixel: {x: input.hitPin.x, y: input.hitPin.y},
      grabOffsetX: input.point.x - tip.x,
      grabOffsetY: input.point.y - tip.y,
      moved: false
    };
    effects.push({type: "select-pin", pinId: input.hitPin.id, edit: false});
    return effects;
  }

  state.pan = {
    startPointer: {...input.point},
    startViewport: {...input.viewport},
    moved: shouldPan
  };
  return effects;
}

export function onPointerMoveGesture(
  state: GestureState,
  input: {
    pointerId: number;
    pointerType: string;
    point: ScreenPoint;
    viewport: Viewport;
    imageSize: ImageSize;
    minZoom: number;
  }
): GestureEffect[] {
  const effects: GestureEffect[] = [];

  if (input.pointerType === "touch" && state.touchPointers.has(input.pointerId)) {
    state.touchPointers.set(input.pointerId, {...input.point});

    if (state.touchPinch && state.touchPointers.size >= 2) {
      const metrics = twoTouchMetrics(state.touchPointers);
      if (metrics && state.touchPinch.startDistance > 0 && metrics.distance > 0) {
        const startVp = state.touchPinch.startViewport;
        const scale = metrics.distance / state.touchPinch.startDistance;
        const nextZoom = clampZoom(startVp.zoom * scale, input.minZoom);
        const imgX = (state.touchPinch.startMidpoint.x - startVp.offsetX) / startVp.zoom;
        const imgY = (state.touchPinch.startMidpoint.y - startVp.offsetY) / startVp.zoom;
        const nextViewport: Viewport = {
          zoom: nextZoom,
          offsetX: metrics.midpoint.x - imgX * nextZoom,
          offsetY: metrics.midpoint.y - imgY * nextZoom
        };
        effects.push({type: "viewport", viewport: nextViewport, persist: false});
      }
      return effects;
    }

    if (state.suppressTapUntilAllTouchUp) {
      return effects;
    }
  }

  if (state.activePointerId !== input.pointerId || !state.pointerDownPos) {
    return effects;
  }

  const dx = input.point.x - state.pointerDownPos.x;
  const dy = input.point.y - state.pointerDownPos.y;
  const dist = Math.hypot(dx, dy);

  if (state.pinDrag) {
    if (dist >= PIN_DRAG_THRESHOLD) {
      state.pinDrag.moved = true;
    }
    if (state.pinDrag.moved) {
      const tipX = input.point.x - state.pinDrag.grabOffsetX;
      const tipY = input.point.y - state.pinDrag.grabOffsetY;
      const nextPixel = screenToImageClamped(tipX, tipY, input.viewport, input.imageSize);
      effects.push({
        type: "move-pin",
        pinId: state.pinDrag.pinId,
        pixel: nextPixel,
        persist: false
      });
    }
    return effects;
  }

  if (state.pan) {
    if (dist >= PAN_DRAG_THRESHOLD || state.pan.moved) {
      state.pan.moved = true;
      effects.push({
        type: "viewport",
        viewport: {
          zoom: state.pan.startViewport.zoom,
          offsetX: state.pan.startViewport.offsetX + dx,
          offsetY: state.pan.startViewport.offsetY + dy
        },
        persist: false
      });
    }
  }

  return effects;
}

export function onPointerUpGesture(
  state: GestureState,
  input: {
    pointerId: number;
    pointerType: string;
    button: number;
    point: ScreenPoint;
    viewport: Viewport;
    imageSize: ImageSize;
    spacePressed: boolean;
  }
): GestureEffect[] {
  const effects: GestureEffect[] = [];

  if (input.pointerType === "touch") {
    state.touchPointers.delete(input.pointerId);
    if (state.touchPinch) {
      if (state.touchPointers.size < 2) {
        state.touchPinch = null;
        effects.push({type: "viewport", viewport: {...input.viewport}, persist: true});
      }
      if (state.touchPointers.size === 0) {
        state.suppressTapUntilAllTouchUp = false;
      }
      return effects;
    }
    if (state.suppressTapUntilAllTouchUp) {
      if (state.touchPointers.size === 0) {
        state.suppressTapUntilAllTouchUp = false;
      }
      return effects;
    }
  }

  if (state.activePointerId !== input.pointerId) {
    return effects;
  }

  const pinDrag = state.pinDrag;
  const pan = state.pan;
  const button = state.pointerButton;

  state.activePointerId = null;
  state.pointerDownPos = null;
  state.pinDrag = null;
  state.pan = null;

  if (pinDrag) {
    if (pinDrag.moved) {
      const tipX = input.point.x - pinDrag.grabOffsetX;
      const tipY = input.point.y - pinDrag.grabOffsetY;
      const finalPixel = screenToImageClamped(tipX, tipY, input.viewport, input.imageSize);
      effects.push({
        type: "move-pin",
        pinId: pinDrag.pinId,
        pixel: finalPixel,
        persist: true
      });
    } else {
      effects.push({type: "select-pin", pinId: pinDrag.pinId, edit: true});
    }
    return effects;
  }

  if (pan && pan.moved) {
    effects.push({type: "viewport", viewport: {...input.viewport}, persist: true});
    return effects;
  }

  if (!input.spacePressed && button === 0 && input.button === 0) {
    const pixel = screenToImage(
      input.point.x,
      input.point.y,
      input.viewport,
      input.imageSize
    );
    if (pixel) {
      effects.push({type: "drop-pin", pixel});
    } else {
      effects.push({type: "click-outside"});
    }
  }

  return effects;
}

export function onPointerCancelGesture(
  state: GestureState,
  input: {
    pointerId: number;
    pointerType: string;
    viewport: Viewport;
  }
): GestureEffect[] {
  const effects: GestureEffect[] = [];

  if (input.pointerType === "touch") {
    state.touchPointers.delete(input.pointerId);
    if (state.touchPinch && state.touchPointers.size < 2) {
      state.touchPinch = null;
      effects.push({type: "viewport", viewport: {...input.viewport}, persist: true});
    }
    if (state.touchPointers.size === 0) {
      state.suppressTapUntilAllTouchUp = false;
    }
  }

  if (state.activePointerId !== input.pointerId) {
    return effects;
  }

  const pinDrag = state.pinDrag;
  const pan = state.pan;

  state.activePointerId = null;
  state.pointerDownPos = null;
  state.pinDrag = null;
  state.pan = null;

  if (pinDrag) {
    // Always restore dragged pin back to where it started on cancel
    if (pinDrag.moved) {
      effects.push({
        type: "move-pin",
        pinId: pinDrag.pinId,
        pixel: {...pinDrag.startPixel},
        persist: true
      });
    }
    return effects;
  }

  if (pan && pan.moved) {
    effects.push({type: "viewport", viewport: {...input.viewport}, persist: true});
  }

  // Never drop a pin on cancel
  return effects;
}

export function onSafariGestureStart(
  state: GestureState,
  anchor: ScreenPoint,
  viewport: Viewport
): GestureEffect[] {
  const effects: GestureEffect[] = [];
  if (state.pinDrag && state.pinDrag.moved) {
    effects.push({
      type: "move-pin",
      pinId: state.pinDrag.pinId,
      pixel: {...state.pinDrag.startPixel},
      persist: true
    });
  }
  state.activePointerId = null;
  state.pointerDownPos = null;
  state.pinDrag = null;
  state.pan = null;
  state.safariGesture = {
    startZoom: viewport.zoom,
    anchor: {...anchor}
  };
  return effects;
}

export function onSafariGestureChange(
  state: GestureState,
  scale: number,
  anchor: ScreenPoint | null,
  viewport: Viewport,
  minZoom: number
): Viewport | null {
  if (!state.safariGesture || !Number.isFinite(scale) || scale <= 0) {
    return null;
  }
  const pt = anchor ?? state.safariGesture.anchor;
  const nextZoom = clampZoom(state.safariGesture.startZoom * scale, minZoom);
  const imgX = (pt.x - viewport.offsetX) / viewport.zoom;
  const imgY = (pt.y - viewport.offsetY) / viewport.zoom;
  return {
    zoom: nextZoom,
    offsetX: pt.x - imgX * nextZoom,
    offsetY: pt.y - imgY * nextZoom
  };
}

export function onSafariGestureEnd(state: GestureState): void {
  state.safariGesture = null;
}
