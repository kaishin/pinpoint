<script lang="ts">
  import {
    actualSizeViewport,
    centerOnPixel,
    fitToViewport,
    imageBoundsOnScreen,
    imageToScreen,
    minZoomForImage,
    pixelRectOnScreen,
    screenToImage,
    zoomAtPoint
  } from "../lib/coordinates";
  import {
    createGestureState,
    onPointerCancelGesture,
    onPointerDownGesture,
    onPointerMoveGesture,
    onPointerUpGesture,
    onSafariGestureChange,
    onSafariGestureEnd,
    onSafariGestureStart,
    type GestureEffect
  } from "../lib/gestures";
  import {samplePixelColor} from "../lib/image-loader";
  import {computePinGeometry, drawPin} from "../lib/render-exports";
  import type {DraftPinData} from "../lib/pins";
  import type {LoadedImage, PinComment, PixelPoint, ScreenPoint, Viewport} from "../lib/types";
  import PinEditor from "./PinEditor.svelte";

  interface Props {
    image: LoadedImage | null;
    isLoading: boolean;
    selectedCommentId: string | null;
    editingComment: PinComment | null;
    draftPin: DraftPinData | null;
    editorText: string;
    centerRequestCounter: number;
    spacePressed: boolean;
    onViewportChange: (imageId: string, viewport: Viewport) => void;
    onZoomChange: (zoomLabel: string) => void;
    onStartDraftPin: (x: number, y: number) => void;
    onEditorInput: (text: string) => void;
    onCommitDraftPin: (text: string) => void;
    onCancelDraftPin: () => void;
    onFlushEditor: () => void;
    onSelectComment: (commentId: string | null, opts?: {edit?: boolean}) => void;
    onUpdateCommentText: (commentId: string, text: string) => void;
    onCloseEditor: () => void;
    onMoveComment: (commentId: string, x: number, y: number, persistNow: boolean) => void;
    onDeleteComment: (commentId: string) => void;
    onOpenImages: () => void;
  }

  let {
    image,
    isLoading,
    selectedCommentId,
    editingComment,
    draftPin,
    editorText,
    centerRequestCounter,
    spacePressed,
    onViewportChange,
    onZoomChange,
    onStartDraftPin,
    onEditorInput,
    onCommitDraftPin,
    onCancelDraftPin,
    onFlushEditor,
    onSelectComment,
    onUpdateCommentText,
    onCloseEditor,
    onMoveComment,
    onDeleteComment,
    onOpenImages
  }: Props = $props();

  let stageEl: HTMLElement | undefined = $state();
  let canvasEl: HTMLCanvasElement | undefined = $state();
  let stageWidth = $state(800);
  let stageHeight = $state(600);
  let dpr = $state(typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1);

  let viewport = $state<Viewport>({zoom: 1, offsetX: 0, offsetY: 0});
  let hoveredPixel = $state<PixelPoint | null>(null);
  let hoveredColor = $state<string | null>(null);
  let hoveredPinId = $state<string | null>(null);

  let isPanning = $state(false);
  let draggingPinId = $state<string | null>(null);

  const gesture = createGestureState();
  let lastPointerPos: ScreenPoint | null = null;
  let panAnimFrame: number | null = null;
  let lastImageId: string | null = null;
  let lastCenterCounter = 0;

  let checkerPattern: CanvasPattern | null = null;

  function formatZoomLabel(zoom: number): string {
    const pct = zoom * 100;
    if (pct < 10) {
      return `${Math.round(pct * 10) / 10}%`;
    }
    return `${Math.round(pct)}%`;
  }

  function currentMinZoom(): number {
    if (!image) {
      return 0.05;
    }
    return minZoomForImage(
      {width: image.width, height: image.height},
      {width: stageWidth, height: stageHeight}
    );
  }

  function ensureCheckerPattern(ctx: CanvasRenderingContext2D): CanvasPattern | null {
    if (checkerPattern) {
      return checkerPattern;
    }
    const tile = document.createElement("canvas");
    tile.width = 16;
    tile.height = 16;
    const tctx = tile.getContext("2d");
    if (!tctx) {
      return null;
    }
    tctx.fillStyle = "#e4e4e7";
    tctx.fillRect(0, 0, 16, 16);
    tctx.fillStyle = "#ffffff";
    tctx.fillRect(0, 0, 8, 8);
    tctx.fillRect(8, 8, 8, 8);
    checkerPattern = ctx.createPattern(tile, "repeat");
    return checkerPattern;
  }

  function applyViewport(next: Viewport, persist = true): void {
    viewport = next;
    onZoomChange(formatZoomLabel(next.zoom));
    if (persist && image) {
      onViewportChange(image.id, next);
    }
  }

  export function zoomToFit(): void {
    if (!image) {
      return;
    }
    cancelPanAnimation();
    applyViewport(
      fitToViewport(
        {width: image.width, height: image.height},
        {width: stageWidth, height: stageHeight}
      )
    );
  }

  export function zoomToActual(): void {
    if (!image) {
      return;
    }
    cancelPanAnimation();
    applyViewport(
      actualSizeViewport(
        {width: image.width, height: image.height},
        {width: stageWidth, height: stageHeight}
      )
    );
  }

  export function zoomByFactor(factor: number): void {
    if (!image) {
      return;
    }
    cancelPanAnimation();
    const next = zoomAtPoint(
      viewport,
      stageWidth / 2,
      stageHeight / 2,
      viewport.zoom * factor,
      currentMinZoom()
    );
    applyViewport(next);
  }

  function cancelPanAnimation(): void {
    if (panAnimFrame !== null) {
      cancelAnimationFrame(panAnimFrame);
      panAnimFrame = null;
    }
  }

  function animateToViewport(target: Viewport): void {
    cancelPanAnimation();
    const reducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reducedMotion) {
      applyViewport(target);
      return;
    }
    const start = {...viewport};
    const startTime = performance.now();
    const duration = 180;

    const tick = (now: number): void => {
      const t = Math.min(1, (now - startTime) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      viewport = {
        zoom: start.zoom + (target.zoom - start.zoom) * eased,
        offsetX: start.offsetX + (target.offsetX - start.offsetX) * eased,
        offsetY: start.offsetY + (target.offsetY - start.offsetY) * eased
      };
      onZoomChange(formatZoomLabel(viewport.zoom));
      if (t < 1) {
        panAnimFrame = requestAnimationFrame(tick);
      } else {
        panAnimFrame = null;
        applyViewport(target);
      }
    };
    panAnimFrame = requestAnimationFrame(tick);
  }

  function syncGestureFlags(): void {
    isPanning = Boolean(gesture.pan?.moved || gesture.touchPinch);
    draggingPinId = gesture.pinDrag ? gesture.pinDrag.pinId : null;
  }

  function applyGestureEffects(effects: ReadonlyArray<GestureEffect>): void {
    for (const effect of effects) {
      switch (effect.type) {
        case "select-pin":
          onSelectComment(effect.pinId, {edit: effect.edit});
          break;
        case "move-pin":
          onMoveComment(effect.pinId, effect.pixel.x, effect.pixel.y, effect.persist);
          if (image) {
            hoveredPixel = effect.pixel;
            hoveredColor = samplePixelColor(image.bitmap, effect.pixel.x, effect.pixel.y);
          }
          break;
        case "viewport":
          applyViewport(effect.viewport, effect.persist);
          break;
        case "drop-pin":
          onStartDraftPin(effect.pixel.x, effect.pixel.y);
          break;
        case "click-outside":
          onFlushEditor();
          break;
      }
    }
  }

  // Observe container size & DPR
  $effect(() => {
    const el = stageEl;
    if (!el) {
      return;
    }
    const updateSize = (): void => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        stageWidth = rect.width;
        stageHeight = rect.height;
      }
      dpr = window.devicePixelRatio || 1;
    };
    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(el);
    window.addEventListener("resize", updateSize);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", updateSize);
    };
  });

  // Restore or initialize viewport whenever the active image changes
  $effect(() => {
    const current = image;
    if (!current) {
      lastImageId = null;
      hoveredPixel = null;
      hoveredColor = null;
      hoveredPinId = null;
      return;
    }
    if (current.id !== lastImageId && stageWidth > 0 && stageHeight > 0) {
      lastImageId = current.id;
      cancelPanAnimation();
      const restored = current.viewport
        ? {...current.viewport}
        : fitToViewport(
            {width: current.width, height: current.height},
            {width: stageWidth, height: stageHeight}
          );
      applyViewport(restored, !current.viewport);
      hoveredPixel = null;
      hoveredColor = null;
      hoveredPinId = null;
    }
  });

  // Center on selected comment when requested from the comment list or undo
  $effect(() => {
    const counter = centerRequestCounter;
    if (counter === lastCenterCounter) {
      return;
    }
    lastCenterCounter = counter;
    if (!image || !selectedCommentId) {
      return;
    }
    const comment = image.comments.find((c) => c.id === selectedCommentId);
    if (!comment) {
      return;
    }
    const target = centerOnPixel(
      {x: comment.x, y: comment.y},
      viewport,
      {width: stageWidth, height: stageHeight}
    );
    animateToViewport(target);
  });

  // Attach non-passive wheel listener for zoom-to-pointer & two-finger pan
  $effect(() => {
    const el = canvasEl;
    if (!el) {
      return;
    }
    const onWheel = (event: WheelEvent): void => {
      if (!image) {
        return;
      }
      event.preventDefault();
      cancelPanAnimation();

      const rect = el.getBoundingClientRect();
      const sx = event.clientX - rect.left;
      const sy = event.clientY - rect.top;
      lastPointerPos = {x: sx, y: sy};

      const isDiscreteWheel =
        event.deltaMode !== 0 ||
        (event.deltaX === 0 &&
          Math.abs(event.deltaY) >= 100 &&
          Math.abs(event.deltaY) % 20 === 0);

      if (event.ctrlKey || event.metaKey || isDiscreteWheel) {
        const delta =
          event.deltaMode === 1
            ? event.deltaY * 32
            : event.deltaMode === 2
              ? event.deltaY * 120
              : event.deltaY;
        const intensity = event.ctrlKey ? 0.01 : 0.0022;
        const factor = Math.exp(-delta * intensity);
        applyViewport(
          zoomAtPoint(viewport, sx, sy, viewport.zoom * factor, currentMinZoom())
        );
      } else {
        applyViewport({
          zoom: viewport.zoom,
          offsetX: viewport.offsetX - event.deltaX,
          offsetY: viewport.offsetY - event.deltaY
        });
      }

      updateHover(sx, sy);
    };

    el.addEventListener("wheel", onWheel, {passive: false});
    return () => el.removeEventListener("wheel", onWheel);
  });

  // Safari trackpad pinch GestureEvent listeners (prevent page zoom, zoom around pointer)
  interface SafariGestureEventLike extends Event {
    scale?: number;
    clientX?: number;
    clientY?: number;
  }

  $effect(() => {
    const el = stageEl;
    if (!el) {
      return;
    }

    const resolveAnchor = (event: SafariGestureEventLike): ScreenPoint => {
      const targetEl = canvasEl ?? el;
      const rect = targetEl.getBoundingClientRect();
      if (
        typeof event.clientX === "number" &&
        typeof event.clientY === "number" &&
        (event.clientX !== 0 || event.clientY !== 0)
      ) {
        return {x: event.clientX - rect.left, y: event.clientY - rect.top};
      }
      if (lastPointerPos) {
        return {...lastPointerPos};
      }
      return {x: stageWidth / 2, y: stageHeight / 2};
    };

    const handleGestureStart = (rawEvent: Event): void => {
      rawEvent.preventDefault();
      if (!image) {
        return;
      }
      cancelPanAnimation();
      const ev = rawEvent as SafariGestureEventLike;
      const anchor = resolveAnchor(ev);
      const effects = onSafariGestureStart(gesture, anchor, viewport);
      syncGestureFlags();
      applyGestureEffects(effects);
    };

    const handleGestureChange = (rawEvent: Event): void => {
      rawEvent.preventDefault();
      if (!image) {
        return;
      }
      const ev = rawEvent as SafariGestureEventLike;
      const scale = typeof ev.scale === "number" ? ev.scale : 1;
      const anchor = resolveAnchor(ev);
      const next = onSafariGestureChange(gesture, scale, anchor, viewport, currentMinZoom());
      if (next) {
        applyViewport(next, false);
        updateHover(anchor.x, anchor.y);
      }
    };

    const handleGestureEnd = (rawEvent: Event): void => {
      rawEvent.preventDefault();
      if (!image) {
        return;
      }
      onSafariGestureEnd(gesture);
      syncGestureFlags();
      onViewportChange(image.id, viewport);
    };

    el.addEventListener("gesturestart", handleGestureStart, {passive: false});
    el.addEventListener("gesturechange", handleGestureChange, {passive: false});
    el.addEventListener("gestureend", handleGestureEnd, {passive: false});
    return () => {
      el.removeEventListener("gesturestart", handleGestureStart);
      el.removeEventListener("gesturechange", handleGestureChange);
      el.removeEventListener("gestureend", handleGestureEnd);
    };
  });

  // Render canvas whenever image, viewport, comments, hover, selection, or size changes
  $effect(() => {
    const el = canvasEl;
    const current = image;
    const vp = viewport;
    const width = stageWidth;
    const height = stageHeight;
    const pixelRatio = dpr;
    const activeHover = hoveredPixel;
    const selId = selectedCommentId;
    const hovPin = hoveredPinId;
    const draft = draftPin && current && draftPin.imageId === current.id ? draftPin : null;
    const commentsSnapshot = current
      ? current.comments.map((c) => ({id: c.id, number: c.number, x: c.x, y: c.y}))
      : [];

    if (!el || !current || width <= 0 || height <= 0) {
      return;
    }

    const backingW = Math.max(1, Math.round(width * pixelRatio));
    const backingH = Math.max(1, Math.round(height * pixelRatio));
    if (el.width !== backingW || el.height !== backingH) {
      el.width = backingW;
      el.height = backingH;
    }

    const ctx = el.getContext("2d");
    if (!ctx) {
      return;
    }

    ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const bounds = imageBoundsOnScreen({width: current.width, height: current.height}, vp);

    const pattern = ensureCheckerPattern(ctx);
    if (pattern) {
      ctx.save();
      ctx.fillStyle = pattern;
      ctx.fillRect(bounds.x, bounds.y, bounds.width, bounds.height);
      ctx.restore();
    }

    ctx.imageSmoothingEnabled = vp.zoom < 1;
    if (ctx.imageSmoothingEnabled) {
      ctx.imageSmoothingQuality = "high";
    }
    ctx.drawImage(current.bitmap, bounds.x, bounds.y, bounds.width, bounds.height);

    if (vp.zoom >= 8) {
      const startX = Math.max(0, Math.floor(-vp.offsetX / vp.zoom));
      const endX = Math.min(current.width, Math.ceil((width - vp.offsetX) / vp.zoom));
      const startY = Math.max(0, Math.floor(-vp.offsetY / vp.zoom));
      const endY = Math.min(current.height, Math.ceil((height - vp.offsetY) / vp.zoom));

      ctx.save();
      ctx.strokeStyle = "rgba(128, 128, 128, 0.22)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let gx = startX; gx <= endX; gx += 1) {
        const sx = Math.round(vp.offsetX + gx * vp.zoom) + 0.5;
        ctx.moveTo(sx, Math.max(bounds.y, 0));
        ctx.lineTo(sx, Math.min(bounds.y + bounds.height, height));
      }
      for (let gy = startY; gy <= endY; gy += 1) {
        const sy = Math.round(vp.offsetY + gy * vp.zoom) + 0.5;
        ctx.moveTo(Math.max(bounds.x, 0), sy);
        ctx.lineTo(Math.min(bounds.x + bounds.width, width), sy);
      }
      ctx.stroke();
      ctx.restore();
    }

    ctx.save();
    ctx.strokeStyle = "rgba(120, 120, 128, 0.45)";
    ctx.lineWidth = 1;
    ctx.strokeRect(
      Math.round(bounds.x) + 0.5,
      Math.round(bounds.y) + 0.5,
      Math.round(bounds.width),
      Math.round(bounds.height)
    );
    ctx.restore();

    if (activeHover && vp.zoom >= 4 && !isPanning && !draggingPinId) {
      const pr = pixelRectOnScreen(activeHover, vp);
      ctx.save();
      ctx.strokeStyle = "#FFFFFF";
      ctx.lineWidth = 2;
      ctx.strokeRect(pr.x, pr.y, pr.size, pr.size);
      ctx.strokeStyle = "#2563EB";
      ctx.lineWidth = 1;
      ctx.strokeRect(pr.x, pr.y, pr.size, pr.size);
      ctx.restore();
    }

    const ordered = [...commentsSnapshot].sort((a, b) => {
      if (a.id === selId) {
        return 1;
      }
      if (b.id === selId) {
        return -1;
      }
      return a.number - b.number;
    });

    for (const c of ordered) {
      const pos = imageToScreen({x: c.x, y: c.y}, vp);
      drawPin(ctx, pos.x, pos.y, c.number, {
        selected: c.id === selId,
        hovered: c.id === hovPin,
        bounds: {width, height}
      });
    }

    if (draft) {
      const pos = imageToScreen({x: draft.x, y: draft.y}, vp);
      drawPin(ctx, pos.x, pos.y, draft.number, {
        selected: true,
        bounds: {width, height}
      });
    }
  });

  function hitTestPin(sx: number, sy: number): PinComment | null {
    if (!image) {
      return null;
    }
    const candidates = [...image.comments].sort((a, b) => {
      if (a.id === selectedCommentId) {
        return -1;
      }
      if (b.id === selectedCommentId) {
        return 1;
      }
      return b.number - a.number;
    });

    for (const c of candidates) {
      const tip = imageToScreen({x: c.x, y: c.y}, viewport);
      const geom = computePinGeometry(tip.x, tip.y, c.number, 1, {
        width: stageWidth,
        height: stageHeight
      });

      const halfW = geom.badgeWidth / 2 + 5;
      const halfH = geom.badgeHeight / 2 + 5;
      if (
        sx >= geom.badgeCenterX - halfW &&
        sx <= geom.badgeCenterX + halfW &&
        sy >= geom.badgeCenterY - halfH &&
        sy <= geom.badgeCenterY + halfH
      ) {
        return c;
      }

      if (Math.hypot(sx - tip.x, sy - tip.y) <= 8) {
        return c;
      }
    }
    return null;
  }

  function updateHover(sx: number, sy: number): void {
    if (!image) {
      hoveredPixel = null;
      hoveredColor = null;
      hoveredPinId = null;
      return;
    }
    const pixel = screenToImage(sx, sy, viewport, {
      width: image.width,
      height: image.height
    });
    hoveredPixel = pixel;
    hoveredColor = pixel ? samplePixelColor(image.bitmap, pixel.x, pixel.y) : null;
    if (!isPanning && !draggingPinId) {
      hoveredPinId = hitTestPin(sx, sy)?.id ?? null;
    }
  }

  function getCanvasLocalPoint(event: PointerEvent): ScreenPoint {
    const rect = canvasEl!.getBoundingClientRect();
    return {
      x: event.clientX - rect.left,
      y: event.clientY - rect.top
    };
  }

  function handlePointerDown(event: PointerEvent): void {
    if (!image || !canvasEl) {
      return;
    }
    cancelPanAnimation();
    const pt = getCanvasLocalPoint(event);
    lastPointerPos = pt;
    try {
      canvasEl.setPointerCapture(event.pointerId);
    } catch {
      // Synthetic PointerEvents without active native pointer may not support capture
    }

    const hit = !spacePressed && event.button === 0 ? hitTestPin(pt.x, pt.y) : null;
    const effects = onPointerDownGesture(gesture, {
      pointerId: event.pointerId,
      pointerType: event.pointerType || "mouse",
      button: event.button,
      point: pt,
      viewport,
      forcePan: spacePressed,
      hitPin: hit ? {id: hit.id, x: hit.x, y: hit.y} : null
    });
    syncGestureFlags();
    applyGestureEffects(effects);
  }

  function handlePointerMove(event: PointerEvent): void {
    if (!image || !canvasEl) {
      return;
    }
    const pt = getCanvasLocalPoint(event);
    lastPointerPos = pt;

    const effects = onPointerMoveGesture(gesture, {
      pointerId: event.pointerId,
      pointerType: event.pointerType || "mouse",
      point: pt,
      viewport,
      imageSize: {width: image.width, height: image.height},
      minZoom: currentMinZoom()
    });
    syncGestureFlags();
    if (effects.length > 0) {
      applyGestureEffects(effects);
      return;
    }

    if (gesture.activePointerId === null && !gesture.touchPinch) {
      updateHover(pt.x, pt.y);
    }
  }

  function handlePointerUp(event: PointerEvent): void {
    if (!image || !canvasEl) {
      return;
    }
    const pt = getCanvasLocalPoint(event);
    lastPointerPos = pt;
    if (canvasEl.hasPointerCapture(event.pointerId)) {
      canvasEl.releasePointerCapture(event.pointerId);
    }

    const effects = onPointerUpGesture(gesture, {
      pointerId: event.pointerId,
      pointerType: event.pointerType || "mouse",
      button: event.button,
      point: pt,
      viewport,
      imageSize: {width: image.width, height: image.height},
      spacePressed
    });
    syncGestureFlags();
    applyGestureEffects(effects);
  }

  function handlePointerCancel(event: PointerEvent): void {
    if (!image || !canvasEl) {
      return;
    }
    if (canvasEl.hasPointerCapture(event.pointerId)) {
      canvasEl.releasePointerCapture(event.pointerId);
    }

    const effects = onPointerCancelGesture(gesture, {
      pointerId: event.pointerId,
      pointerType: event.pointerType || "mouse",
      viewport
    });
    syncGestureFlags();
    applyGestureEffects(effects);
  }

  function handlePointerLeave(): void {
    if (gesture.activePointerId === null && !gesture.touchPinch) {
      hoveredPixel = null;
      hoveredColor = null;
      hoveredPinId = null;
    }
  }

  let activeEditorAnchor = $derived.by(() => {
    if (!image) {
      return null;
    }
    if (draftPin && draftPin.imageId === image.id) {
      const pt = imageToScreen({x: draftPin.x, y: draftPin.y}, viewport);
      return {
        isNew: true,
        id: null as string | null,
        number: draftPin.number,
        x: draftPin.x,
        y: draftPin.y,
        color: draftPin.color,
        anchorX: pt.x,
        anchorY: pt.y
      };
    }
    if (editingComment) {
      const pt = imageToScreen({x: editingComment.x, y: editingComment.y}, viewport);
      return {
        isNew: false,
        id: editingComment.id,
        number: editingComment.number,
        x: editingComment.x,
        y: editingComment.y,
        color: editingComment.color,
        anchorX: pt.x,
        anchorY: pt.y
      };
    }
    return null;
  });

  let cursorClass = $derived.by(() => {
    if (isPanning || draggingPinId) {
      return "cursor-grabbing";
    }
    if (spacePressed) {
      return "cursor-grab";
    }
    if (hoveredPinId) {
      return "cursor-pointer";
    }
    if (hoveredPixel) {
      return "cursor-crosshair";
    }
    return "cursor-default";
  });
</script>

<main class="stage" bind:this={stageEl} aria-label="Image canvas">
  {#if !image && isLoading}
    <div class="empty-state" role="status">
      <div class="empty-card">
        <h1>Loading files…</h1>
        <p>Each file appears as soon as it arrives.</p>
      </div>
    </div>
  {:else if !image}
    <div class="empty-state">
      <div class="empty-card">
        <h1>Pinpoint exact spots for your agent</h1>
        <p>
          Open images or Markdown files, comment on exact pixels or passages, and copy structured
          Markdown or download a bundle with exact positions, marked copies, and close crops.
        </p>
        <div class="empty-actions">
          <button type="button" class="btn btn-primary" onclick={onOpenImages}>
            Open files
          </button>
        </div>
        <ul class="empty-hints">
          <li>Drop one or more image or Markdown files, or an entire folder</li>
          <li>Paste screenshots directly with Cmd/Ctrl + V</li>
          <li>Everything stays in your browser with no network requests</li>
        </ul>
      </div>
    </div>
  {:else}
    <canvas
      bind:this={canvasEl}
      class={`canvas ${cursorClass}`}
      onpointerdown={handlePointerDown}
      onpointermove={handlePointerMove}
      onpointerup={handlePointerUp}
      onpointercancel={handlePointerCancel}
      onpointerleave={handlePointerLeave}
      aria-label={`Canvas showing ${image.file}, ${image.width} by ${image.height} pixels`}
    ></canvas>

    {#if activeEditorAnchor}
      {#key activeEditorAnchor.isNew ? `draft-${activeEditorAnchor.x}-${activeEditorAnchor.y}` : activeEditorAnchor.id}
        <PinEditor
          pinNumber={activeEditorAnchor.number}
          placeholder="Describe what should change at this pixel…"
          text={editorText}
          isNew={activeEditorAnchor.isNew}
          anchorX={activeEditorAnchor.anchorX}
          anchorY={activeEditorAnchor.anchorY}
          {stageWidth}
          {stageHeight}
          onInput={onEditorInput}
          onSave={(text) => {
            if (activeEditorAnchor.isNew) {
              onCommitDraftPin(text);
            } else if (activeEditorAnchor.id) {
              onUpdateCommentText(activeEditorAnchor.id, text);
            }
          }}
          onCancel={() => {
            if (activeEditorAnchor.isNew) {
              onCancelDraftPin();
            } else {
              onCloseEditor();
            }
          }}
          onDelete={activeEditorAnchor.id
            ? () => onDeleteComment(activeEditorAnchor.id!)
            : undefined}
        >
          {#snippet target()}
            <span class="coords mono">({activeEditorAnchor.x}, {activeEditorAnchor.y})</span>
            {#if activeEditorAnchor.color}
              <span class="swatch" style={`background:${activeEditorAnchor.color}`} aria-hidden="true"></span>
              <span class="color-text mono">{activeEditorAnchor.color}</span>
            {:else}
              <span class="color-text mono">transparent</span>
            {/if}
          {/snippet}
        </PinEditor>
      {/key}
    {/if}

    <div class="hud mono" aria-live="off">
      <span class="hud-item">
        {#if hoveredPixel}
          x {hoveredPixel.x}, y {hoveredPixel.y}
        {:else}
          x —, y —
        {/if}
      </span>
      {#if hoveredPixel}
        <span class="hud-sep" aria-hidden="true">·</span>
        <span class="hud-item color-readout">
          {#if hoveredColor}
            <span class="hud-swatch" style={`background:${hoveredColor}`}></span>
            {hoveredColor}
          {:else}
            transparent
          {/if}
        </span>
      {/if}
      <span class="hud-sep" aria-hidden="true">·</span>
      <span class="hud-item">
        {image.width}×{image.height}
      </span>
      {#if image.isJpeg && image.orientation !== 1}
        <span class="hud-sep" aria-hidden="true">·</span>
        <span class="hud-item">
          EXIF {image.orientation} (raw {image.rawWidth}×{image.rawHeight})
        </span>
      {/if}
    </div>
  {/if}
</main>

<style>
  .stage {
    position: relative;
    flex: 1;
    min-width: 0;
    min-height: 0;
    background: var(--bg-canvas);
    overflow: hidden;
    user-select: none;
  }

  .canvas {
    display: block;
    width: 100%;
    height: 100%;
    touch-action: none;
  }

  .cursor-crosshair {
    cursor: crosshair;
  }

  .cursor-grab {
    cursor: grab;
  }

  .cursor-grabbing {
    cursor: grabbing;
  }

  .cursor-pointer {
    cursor: pointer;
  }

  .cursor-default {
    cursor: default;
  }

  .hud {
    position: absolute;
    left: 12px;
    bottom: 12px;
    display: inline-flex;
    align-items: center;
    gap: 7px;
    padding: 4px 9px;
    border-radius: 5px;
    border: 1px solid var(--border);
    background: var(--hud-bg);
    color: var(--text);
    font-size: 11.5px;
    pointer-events: none;
  }

  .hud-sep {
    color: var(--text-muted);
  }

  .color-readout {
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }

  .hud-swatch {
    width: 10px;
    height: 10px;
    border-radius: 2px;
    border: 1px solid var(--border-strong);
  }

  .empty-state {
    width: 100%;
    height: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 24px;
  }

  .empty-card {
    max-width: 420px;
    padding: 28px;
    background: var(--bg-panel);
    border: 1px solid var(--border);
    border-radius: 8px;
  }

  .empty-card h1 {
    margin: 0 0 8px;
    font-size: 17px;
    font-weight: 600;
    letter-spacing: -0.01em;
  }

  .empty-card p {
    margin: 0 0 18px;
    color: var(--text-muted);
    font-size: 13px;
  }

  .empty-actions {
    margin-bottom: 18px;
  }

  .empty-hints {
    margin: 0;
    padding-left: 18px;
    color: var(--text-muted);
    font-size: 12.5px;
    display: flex;
    flex-direction: column;
    gap: 5px;
  }

  .coords {
    color: var(--text);
    font-weight: 500;
  }

  .swatch {
    width: 10px;
    height: 10px;
    border-radius: 2px;
    border: 1px solid var(--border-strong);
    flex-shrink: 0;
  }

  .color-text {
    color: var(--text-muted);
    font-size: 11px;
  }
</style>
