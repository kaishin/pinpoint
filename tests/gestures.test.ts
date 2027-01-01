import {describe, expect, it} from "vitest";
import {imageToScreen} from "../src/lib/coordinates";
import {
  createGestureState,
  onPointerCancelGesture,
  onPointerDownGesture,
  onPointerMoveGesture,
  onPointerUpGesture,
  onSafariGestureChange,
  onSafariGestureEnd,
  onSafariGestureStart
} from "../src/lib/gestures";
import type {ImageSize, Viewport} from "../src/lib/types";

describe("gestures: pin drag grab-offset, pointercancel, and pinch", () => {
  const imageSize: ImageSize = {width: 800, height: 600};

  it("preserves pointer-to-tip grab offset when dragging a pin by its badge (100% and 200%)", () => {
    // Exact scenario from review: pin at (33, 377) dragged 60 px right by its badge at 100%
    const viewport: Viewport = {zoom: 1, offsetX: 0, offsetY: 0};
    const state = createGestureState();
    const tip = imageToScreen({x: 33, y: 377}, viewport); // (33.5, 377.5)
    const badgeGrab = {x: tip.x + 18, y: tip.y - 18}; // (51.5, 359.5)

    const downEffects = onPointerDownGesture(state, {
      pointerId: 1,
      pointerType: "mouse",
      button: 0,
      point: badgeGrab,
      viewport,
      forcePan: false,
      hitPin: {id: "img-1/c-1", x: 33, y: 377}
    });
    expect(downEffects).toEqual([{type: "select-pin", pinId: "img-1/c-1", edit: false}]);

    // Drag 60 px to the right -> tip must land at (93, 377), NOT (111, 359)
    const dragPoint = {x: badgeGrab.x + 60, y: badgeGrab.y};
    const moveEffects = onPointerMoveGesture(state, {
      pointerId: 1,
      pointerType: "mouse",
      point: dragPoint,
      viewport,
      imageSize,
      minZoom: 0.05
    });
    expect(moveEffects).toEqual([
      {type: "move-pin", pinId: "img-1/c-1", pixel: {x: 93, y: 377}, persist: false}
    ]);

    const upEffects = onPointerUpGesture(state, {
      pointerId: 1,
      pointerType: "mouse",
      button: 0,
      point: dragPoint,
      viewport,
      imageSize,
      spacePressed: false
    });
    expect(upEffects).toEqual([
      {type: "move-pin", pinId: "img-1/c-1", pixel: {x: 93, y: 377}, persist: true}
    ]);

    // Also verify at 200% zoom with non-zero offset: dragging 40 CSS px right moves 20 image px
    const vp2: Viewport = {zoom: 2, offsetX: 50, offsetY: -20};
    const tip2 = imageToScreen({x: 100, y: 200}, vp2);
    const grab2 = {x: tip2.x + 16, y: tip2.y - 16};

    onPointerDownGesture(state, {
      pointerId: 2,
      pointerType: "mouse",
      button: 0,
      point: grab2,
      viewport: vp2,
      forcePan: false,
      hitPin: {id: "img-1/c-2", x: 100, y: 200}
    });
    const move2 = onPointerMoveGesture(state, {
      pointerId: 2,
      pointerType: "mouse",
      point: {x: grab2.x + 40, y: grab2.y - 20},
      viewport: vp2,
      imageSize,
      minZoom: 0.05
    });
    expect(move2).toEqual([
      {type: "move-pin", pinId: "img-1/c-2", pixel: {x: 120, y: 190}, persist: false}
    ]);
  });

  it("never drops a pin on pointercancel and restores a dragged pin to its start pixel", () => {
    const viewport: Viewport = {zoom: 1, offsetX: 0, offsetY: 0};
    const state = createGestureState();

    // Case A: pointerdown on empty canvas followed by pointercancel must NOT drop a pin
    onPointerDownGesture(state, {
      pointerId: 10,
      pointerType: "mouse",
      button: 0,
      point: {x: 120, y: 140},
      viewport,
      forcePan: false,
      hitPin: null
    });
    const cancelTap = onPointerCancelGesture(state, {
      pointerId: 10,
      pointerType: "mouse",
      viewport
    });
    expect(cancelTap).toEqual([]);
    expect(state.activePointerId).toBeNull();

    // Case B: dragging a pin followed by pointercancel restores the pin to its start pixel
    const tip = imageToScreen({x: 33, y: 377}, viewport);
    const grab = {x: tip.x + 18, y: tip.y - 18};
    onPointerDownGesture(state, {
      pointerId: 11,
      pointerType: "mouse",
      button: 0,
      point: grab,
      viewport,
      forcePan: false,
      hitPin: {id: "img-1/c-1", x: 33, y: 377}
    });
    const move = onPointerMoveGesture(state, {
      pointerId: 11,
      pointerType: "mouse",
      point: {x: grab.x + 80, y: grab.y - 40},
      viewport,
      imageSize,
      minZoom: 0.05
    });
    expect(move[0]).toEqual({
      type: "move-pin",
      pinId: "img-1/c-1",
      pixel: {x: 113, y: 337},
      persist: false
    });

    const cancelDrag = onPointerCancelGesture(state, {
      pointerId: 11,
      pointerType: "mouse",
      viewport
    });
    expect(cancelDrag).toEqual([
      {type: "move-pin", pinId: "img-1/c-1", pixel: {x: 33, y: 377}, persist: true}
    ]);
    expect(state.pinDrag).toBeNull();
  });

  it("handles two-finger touch pinch without ever dropping a pin", () => {
    let viewport: Viewport = {zoom: 1, offsetX: 100, offsetY: 50};
    const state = createGestureState();

    // Finger 1 down
    onPointerDownGesture(state, {
      pointerId: 1,
      pointerType: "touch",
      button: 0,
      point: {x: 200, y: 200},
      viewport,
      forcePan: false,
      hitPin: null
    });
    // Finger 2 down -> starts pinch, suppresses tap
    onPointerDownGesture(state, {
      pointerId: 2,
      pointerType: "touch",
      button: 0,
      point: {x: 300, y: 200},
      viewport,
      forcePan: false,
      hitPin: null
    });

    // Spread fingers from 100 px apart to 200 px apart -> 2x zoom around midpoint (250, 200)
    const moveEffects = onPointerMoveGesture(state, {
      pointerId: 2,
      pointerType: "touch",
      point: {x: 400, y: 200},
      viewport,
      imageSize,
      minZoom: 0.05
    });
    expect(moveEffects).toHaveLength(1);
    expect(moveEffects[0]!.type).toBe("viewport");
    if (moveEffects[0]!.type === "viewport") {
      expect(moveEffects[0]!.viewport.zoom).toBeCloseTo(2, 6);
      viewport = moveEffects[0]!.viewport;
    }

    // Lift finger 2, then finger 1 -> neither may drop a pin
    const up2 = onPointerUpGesture(state, {
      pointerId: 2,
      pointerType: "touch",
      button: 0,
      point: {x: 400, y: 200},
      viewport,
      imageSize,
      spacePressed: false
    });
    expect(up2.some((e) => e.type === "drop-pin")).toBe(false);

    const up1 = onPointerUpGesture(state, {
      pointerId: 1,
      pointerType: "touch",
      button: 0,
      point: {x: 200, y: 200},
      viewport,
      imageSize,
      spacePressed: false
    });
    expect(up1.some((e) => e.type === "drop-pin")).toBe(false);
    expect(state.suppressTapUntilAllTouchUp).toBe(false);
  });

  it("handles Safari gesturestart/gesturechange zooming around the pointer without dropping a pin", () => {
    const viewport: Viewport = {zoom: 1, offsetX: 100, offsetY: 50};
    const state = createGestureState();
    const anchor = {x: 250, y: 200};

    // Pending pointerdown cancelled by gesturestart
    onPointerDownGesture(state, {
      pointerId: 5,
      pointerType: "mouse",
      button: 0,
      point: anchor,
      viewport,
      forcePan: false,
      hitPin: null
    });
    onSafariGestureStart(state, anchor, viewport);
    expect(state.activePointerId).toBeNull();

    const zoomed = onSafariGestureChange(state, 2, anchor, viewport, 0.05);
    expect(zoomed).not.toBeNull();
    expect(zoomed!.zoom).toBeCloseTo(2, 6);
    // Image pixel (150, 150) under anchor (250, 200) stays at (250, 200)
    expect((anchor.x - zoomed!.offsetX) / zoomed!.zoom).toBeCloseTo(150, 6);
    expect((anchor.y - zoomed!.offsetY) / zoomed!.zoom).toBeCloseTo(150, 6);

    onSafariGestureEnd(state);
    expect(state.safariGesture).toBeNull();
  });
});
