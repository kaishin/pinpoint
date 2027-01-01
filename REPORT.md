# Pinpoint Report

## What was built

Pinpoint is a static, offline-only single-page app built with Vite 6, Svelte 5, strict TypeScript, and `pnpm`, with **zero runtime dependencies** and zero runtime network requests.

### Core modules (`src/lib/`)

- `src/lib/types.ts`: Domain, storage, viewport, `ImageSource` (`"file" | "pasted"`), and `pinpoint/1` export types.
- `src/lib/coordinates.ts`: Single pure module for all screen/canvas/image pixel conversions (`screenToImage`, `screenToImageClamped`, `imageToScreen`, `canvasToImage`, `imageToCanvas`), dynamic minimum zoom (`minZoomForImage = min(5%, fitZoom)`), zoom-around-pointer, fit-to-viewport, 100% view, center-on-pixel, pixel-center percentages, and 9-region area classification.
- `src/lib/gestures.ts`: Pure pointer, pin-drag, pan, `pointercancel`, two-finger touch pinch, and Safari `gesturestart`/`gesturechange`/`gestureend` state machine preserving the pointer-to-tip grab offset throughout pin drags, restoring dragged pins on cancel, and preventing cancelled pointers or pinch gestures from dropping pins.
- `src/lib/exif.ts`: JPEG EXIF Orientation (`0x0112`) parser supporting both little-endian (`II`) and big-endian (`MM`) TIFF headers, plus exact bijective `rawToDisplay` / `displayToRaw` coordinate transforms and dimension mapping across all 8 orientations.
- `src/lib/export.ts`: Single data-structure builder for `annotations.json` (`pinpoint/1`) and `annotations.md`:
  - Omits `absolutePath` for pasted images and whenever two or more images would collide on the same `absolutePath`.
  - Marks pasted images with `"source": "pasted"` in JSON and explicitly notes them as pasted in Markdown.
  - Uses the full 64-character SHA-256 hash everywhere in Markdown, instructs the agent to verify SHA-256 before trusting any path, and explicitly warns when files share a name and must be matched by SHA-256.
  - Supports EXIF `orientation`/`rawWidth`/`rawHeight`/`rawX`/`rawY`, optional `crop` paths, single-line reviewed-without-comments entries, and dynamically sized backtick fences for hostile multi-line Markdown comment text.
- `src/lib/pins.ts`: Pure stable pin-numbering operations (`addPinComment`, `removePinComment`, `restorePinComment`) and pure `flushEditorState` auto-save rule (commit non-empty draft/edit on close, drop empty draft).
- `src/lib/image-loader.ts`: File picker, folder picker (`webkitRelativePath`), drag-and-drop file/folder traversal (`webkitGetAsEntry`), clipboard paste ingestion (tagged `source: "pasted"`), SVG intrinsic-size fallback (handling missing `width`/`height` and missing `viewBox`), `ImageBitmap` decoding with `imageOrientation: "from-image"`, exact 1×1 pixel color sampling (`#RRGGBB`, `#RRGGBBAA`, or `null` when alpha is 0), and thumbnail generation.
- `src/lib/render-exports.ts`: Shared high-contrast non-occluding pin renderer (`drawPin`), full-resolution marked PNG renderer (`renderMarkedImagePng`), and 5× nearest-neighbor close-up crop renderer (`renderCropImagePng`, 65×65 source pixels centered on `(x, y)` with an open pixel frame, crosshair, and coordinate footer).
- `src/lib/hash.ts`: SHA-256 hex digest via `crypto.subtle` with a pure TypeScript fallback.
- `src/lib/zip.ts`: Zero-dependency PKZIP archive builder (STORE method, IEEE CRC-32, UTF-8 filename flag).
- `src/lib/storage.ts`: IndexedDB persistence for images (stored as raw `ArrayBuffer` for cross-browser and WebKit reliability), comments, pin counters, viewports, active image, and `Folder on disk`, plus synchronous `localStorage` pending-editor recovery across page close/reload.
- `src/lib/store.svelte.ts`: Svelte 5 runes reactive store with controlled `editorText`, `flushEditor()` wired into every non-Cancel/non-Escape transition and export, synchronous `localStorage` snapshot on input/unload, undo stack, clipboard Markdown copy, JSON download, and ZIP bundle export.

### Interface (`src/components/`, `src/App.svelte`, `src/app.css`)

- `Toolbar.svelte`, `ImageStrip.svelte`, `CanvasStage.svelte`, `PinEditor.svelte`, `CommentSidebar.svelte`, `ConfirmDialog.svelte`.
- Light and dark themes via `prefers-color-scheme`, visible `:focus-visible` outlines, and `prefers-reduced-motion` support.

## Review round 1 fixes applied

1. **Auto-save unsaved editor text**: Moved live editor text into `store.editorText` and added `flushEditor()` (backed by pure `flushEditorState` in `src/lib/pins.ts`). Non-empty draft and edited comments now auto-save to their exact pixel on clicking another spot, clicking outside the image, selecting/editing/deleting another pin, switching/removing images, opening **Clear all** (so cancelling keeps the text), exporting (Copy/JSON/Bundle), and page close/reload (via synchronous `localStorage` snapshot + `beforeunload`/`pagehide`/`visibilitychange`, applied on `hydrate()`). Empty drafts are dropped; `Escape` and **Cancel** still discard.
2. **Pin drag grab offset**: Moved drag logic into `src/lib/gestures.ts`. At `pointerdown`, `grabOffsetX`/`grabOffsetY` records the exact offset between pointer and pixel tip (`imageToScreen`) and subtracts it throughout `pointermove` and `pointerup`, eliminating the jump when dragging by the number badge.
3. **`pointercancel` handling**: Separated `onpointercancel` from `onpointerup` in `CanvasStage.svelte` and implemented `onPointerCancelGesture` in `src/lib/gestures.ts`. Cancelled pointers end the gesture, restore any pin being dragged back to its starting pixel, and never create a pin.
4. **Fit zoom for very large images**: Added `minZoomForImage(imageSize, viewportSize, padding)` in `src/lib/coordinates.ts` returning `min(0.05, fitZoom)`, threaded through `fitToViewport`, `zoomAtPoint`, wheel zoom, button zoom, Safari gesture zoom, and touch pinch. Zoom readout formats values `< 10%` to one decimal place (e.g. `2.7%`).
5. **Safari trackpad pinch & touch pinch**: Added non-passive `gesturestart`, `gesturechange`, and `gestureend` handlers on the stage in `CanvasStage.svelte` (calling `preventDefault()` to block page zoom and zooming around the pointer) plus two-finger touch pinch tracking in `src/lib/gestures.ts`. Both cancel any pending tap/drag and suppress pin creation until all touch points lift.
6. **Safe `absolutePath`, pasted source, full SHA-256**: Tagged pasted images with `source: "pasted"` (in JSON and Markdown), omitted `absolutePath` for pasted images and colliding paths, switched Markdown to full 64-character SHA-256 hashes everywhere, added an explicit shared-name SHA-256 matching note on ambiguous paths, and updated the Markdown intro and `README.md` to tell agents to verify SHA-256 before trusting any path.

## Checks run and real results

1. **`pnpm check`** (`svelte-check --tsconfig ./tsconfig.json`):
   - Result: **PASS** — `svelte-check found 0 errors and 0 warnings`.
2. **`pnpm test`** (`vitest run`):
   - Result: **PASS** — 6 test files, 27 tests passed (0 failed):
     - `tests/coordinates.test.ts` (9 tests): screen/image and canvas/image round-trips across 6 zooms/offsets and 5 DPRs (`1`–`3`) including edges, outside-image rejection, clamped dragging, `zoomAtPoint`, `centerOnPixel`, `fitToViewport`, very tall `1200×26000` fit (`~0.0273 < 0.05`) and `minZoomForImage`, brief percentages, and all 9 area names.
     - `tests/gestures.test.ts` (4 tests): badge drag from `(33, 377)` by `+60 px` at 100% landing at exact `(93, 377)` (plus 200% zoom with offset), `pointercancel` dropping no pin on tap and snapping a dragged pin back to `(33, 377)`, two-finger touch pinch zooming around midpoint without dropping a pin, and Safari `gesturestart`/`gesturechange`/`gestureend` zooming around pointer without dropping a pin.
     - `tests/pins.test.ts` (2 tests): per-image stable numbering, non-renumbering after delete, undo restoring original ID/number, and `flushEditorState` auto-save/drop rules for new drafts and edited comments.
     - `tests/exif.test.ts` (4 tests): JPEG binary EXIF parsing for orientations `1`–`8` (little-endian & big-endian), fallback to `1`, bijective raw↔display mapping across all 8 orientations, and exact corner mappings for `4000×3000`.
     - `tests/export.test.ts` (5 tests): `pinpoint/1` JSON schema, EXIF raw fields, optional `crop` and `absolutePath`, transparent `color: null`, colliding duplicate filenames omitting `absolutePath` with full 64-char SHA-256 and shared-name warning in Markdown, pasted images exporting `"source": "pasted"` without `absolutePath`, uncommented images in JSON and single-line Markdown, and hostile comment text fenced with 5 backticks.
     - `tests/zip.test.ts` (3 tests): IEEE CRC-32 test vector, PKZIP header/EOCD structure with UTF-8 filenames, and NIST SHA-256 vector matching between Web Crypto and fallback.
3. **`pnpm build`** (`vite build`):
   - Result: **PASS** — built static output in `dist/` (`index.html` 0.39 kB, CSS 14.49 kB / 3.33 kB gzip, JS 123.36 kB / 42.34 kB gzip).
4. **Initial `agweb` end-to-end verification (round 1, workspace `pinpoint-e2e`, closed)**:
   - Verified 5 files (`bad-file.heic`, `exif-rot6.jpg` raw `800×600` -> displayed `600×800`, `large-4200x2800.png`, `no-size.svg` -> `1024×1024`, `unreviewed.png`), exact pixel coordinates and colors (`rawX: 120, rawY: 80` for `(519, 120)` and `rawX: 680, rawY: 500` for `(99, 680)` on EXIF-6; `(1200, 900)` `#E11D48` and `(49, 47)` `null` on `4200×2800`; `(320, 420)` `#7C3AED` on SVG), drag-pan without dropping a pin, `Cmd+Enter` save, arrow-key 1 px nudging, delete/undo + stable `#3` after deleting `#2`, light and dark mode screenshots, `unzip -t` validation of all 15 entries in `pinpoint-bundle.zip` (plus visual inspection of marked PNG and crop PNGs), zero console errors, zero external network requests, and `Clear all` dialog.
5. **Review round 1 fix verification in `agweb` (WebKit, workspace `pinpoint-r2`, closed; dev server stopped)**:
   - Uploaded two distinct `screen.png` files (`dirA/screen.png` and `dirB/screen.png`, 600×600), `tall-1200x26000.png` (1200×26000), `unique-photo.png` (400×300), and pasted a 5th PNG (`clipboard-shot.png`, 160×120) via `ClipboardEvent("paste")` with `Folder on disk` set to `/Users/dev/project`.
   - **Check #4 (Fit on 1200×26000)**: Switched to `tall-1200x26000.png` — zoom readout showed `2.7%` and visual screenshot confirmed the entire 26,000 px height (top blue bar to bottom rose bar) fit cleanly in the canvas.
   - **Check #2 (Drag pin by badge)**: Placed pin `#1` at `(33, 377)` (`#16A34A`) at 100% zoom, grabbed its number badge at `(349, 492)` and dragged 60 px right to `(409, 492)` — pin `#1` landed at exact `(93, 377)` (`#2563EB`).
   - **Check #3 (`pointercancel`)**: Dispatched `pointerdown` + `pointercancel` on empty canvas — no pin or editor opened. Dispatched `pointerdown` on `#1`'s badge + `pointermove` `+50 px` (confirmed live move to `(143, 377)`) + `pointercancel` — confirmed `#1` snapped back to exact `(93, 377)` (`#2563EB`).
   - **Check #1 (Unsaved text)**:
     - Typed `"Unsaved click-away note"` on draft `#2` at `(200, 200)` and clicked `(124, 300)` without clicking Save -> `#2` saved at `(200, 200)` and draft `#3` opened at `(124, 300)`.
     - Left draft `#3` empty and clicked `Edit comment 2` -> empty draft `#3` dropped cleanly.
     - Edited `#2` to `"Edited before switching image"` and clicked `dirB/screen.png` -> switching back confirmed `"Edited before switching image"` saved at `(200, 200)`.
     - Typed `"Saved before Clear all cancel"` on `dirB/screen.png`, clicked `Clear all`, then clicked `Cancel` -> comment saved at `(204, 217)`.
     - Typed `"Typed right before export on pasted image"` on `clipboard-shot.png` and clicked `Copy for agent` without saving -> both clipboard Markdown and downloaded `annotations.json` included the comment at `(80, 60)`.
     - Typed `"Escape must discard this"` on `unique-photo.png` and pressed `Escape` -> discarded cleanly.
     - Typed `"Saved automatically on page reload"` on `unique-photo.png` and ran `agweb reload` -> survived reload and rendered as `#1 (200, 150) #E0E7FF Saved automatically on page reload`.
   - **Check #6 (Exports)**: Inspected downloaded `annotations.json` and clipboard Markdown:
     - Both colliding `screen.png` images omitted `absolutePath` in JSON, showed full 64-char SHA-256 hashes in Markdown, omitted `Disk:`, and included `Note: multiple images share this name; match this file by SHA-256.`
     - `clipboard-shot.png` exported `"source": "pasted"` with no `absolutePath` in JSON, and `Source: pasted (not from a file on disk)` with full 64-char SHA-256 in Markdown.
     - `tall-1200x26000.png` and `unique-photo.png` kept their valid `absolutePath` (`/Users/dev/project/...`) and full 64-char SHA-256 hashes.
     - Markdown opening instructed: `Verify a file's full SHA-256 hash before trusting any file path.`
   - Confirmed `agweb console error` reported `no console messages`.

## Unfinished or unverified

- All brief requirements and all six review round 1 items are implemented.
- Physical hardware multi-touch pinch and physical macOS Safari trackpad `GestureEvent` pinch were not exercised on physical touch/trackpad hardware in `agweb` (the gesture math, pointer-anchor zoom, page-zoom prevention, and no-pin-drop invariants are covered by unit tests in `tests/gestures.test.ts`).
- OS-level folder drag-and-drop via `DataTransferItem.webkitGetAsEntry()` was not automated in `agweb` (implemented in `src/lib/image-loader.ts`; multi-file picker upload and clipboard paste were verified in `agweb`).
