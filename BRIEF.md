# Pinpoint: brief

A single-page app. A person opens any images, clicks exact spots, and leaves a comment on each spot.
The result goes to a coding or design agent, which must know, without guessing, **which file** and
**which pixel** each comment is about. That handoff is the point of the product. When a choice is
unclear, pick what makes the handoff less ambiguous.

## Stack

- Vite, Svelte 5, TypeScript (strict), pnpm. Static output only: no server, no account.
- No network requests at run time: no CDN, web fonts, or analytics. Images never leave the browser.
- Few runtime dependencies. Say why in the README for each one.
- Formatting: 2 spaces, no trailing commas, no spaces inside braces, double quotes.

## What the person can do

1. **Open images** by file picker (several at once), drag and drop (files or a folder), or paste.
   Accept every format that the browser can decode. When a file cannot be decoded (often HEIC or
   TIFF), name the file and say so. One bad file must not stop the others. Handle SVGs that have no
   intrinsic size.
2. **Switch between images** in a strip that shows a thumbnail, the file name, and the comment count.
   Each image keeps its own zoom and position.
3. **See the image on a canvas**: fit to window, 100%, zoom to the pointer (wheel and pinch), pan
   (drag, space + drag, two-finger scroll). Sharp on high-density screens. When zoomed in, show real
   pixels without smoothing, so that one exact pixel can be hit.
4. **Click to comment.** A click drops a numbered pin and opens a small editor beside it. A drag
   pans and must never drop a pin. Show the pixel coordinate under the pointer. Escape cancels a new
   pin without text. Cmd/Ctrl + Enter saves.
5. **Change comments**: edit the text, drag a pin to move it, nudge the selected pin by one image
   pixel with the arrow keys, delete with undo.
6. **Use the comment list** next to the canvas. Selecting a comment centers its pin, and selecting a
   pin highlights its comment. The list is real DOM, so every comment is reachable by keyboard and
   screen reader even though the pins are on a canvas.
7. **Reload without loss.** Keep images and comments in IndexedDB. "Clear all" asks first.

Pins are single points. Do not add regions, arrows, freehand drawing, or accounts.

## Coordinates: get this exactly right

- Store positions in **image pixels**, never in screen or canvas pixels. Origin is the top left
  corner of the image, x goes right, y goes down. `x` and `y` are integers: the pixel that was hit,
  so `0 <= x < width` and `0 <= y < height`. A click outside the image does nothing.
- Zoom, pan, window size, and device pixel ratio must not change a stored position.
- Keep the screen/image conversion in one pure, tested module. Nothing else does this math.
- **EXIF orientation**: browsers show a photo rotated, but many tools read the raw file unrotated.
  `x`, `y`, `width`, and `height` describe the image as shown, after orientation. For a JPEG whose
  orientation is not 1, also export `orientation`, and `rawX`, `rawY`, `rawWidth`, `rawHeight` for
  the stored, unrotated pixels. Test all eight orientations.

## The handoff

Three ways out, all built from one data structure:

1. **Copy for agent** (the main button): Markdown on the clipboard, ready to paste.
2. **Download JSON**: `annotations.json`.
3. **Download bundle**: a zip with `annotations.json`, `annotations.md`, each original image, a
   marked copy of each image with its numbered pins, and one close crop per comment with a crosshair
   on the exact pixel. An agent that can see images can then check its reading.

`annotations.json`:

```json
{
  "schema": "pinpoint/1",
  "createdAt": "2026-12-22T12:30:00.000Z",
  "coordinateSpace": "Image pixels as displayed, after EXIF orientation. Origin top left, x right, y down.",
  "images": [
    {
      "id": "img-1",
      "file": "checkout.png",
      "path": "screens/mobile/checkout.png",
      "sha256": "…",
      "type": "image/png",
      "bytes": 184223,
      "width": 1170,
      "height": 2532,
      "comments": [
        {
          "id": "img-1/c-1",
          "number": 1,
          "x": 584,
          "y": 1310,
          "xPercent": 49.96,
          "yPercent": 51.76,
          "area": "center",
          "color": "#7C3AED",
          "text": "This button is too close to the total.",
          "crop": "crops/img-1-c-1.png"
        }
      ]
    }
  ]
}
```

- **Naming the file.** A browser does not reveal the full path of a file. So:
  - `path` is the relative path when a folder was opened, otherwise the file name.
  - One optional field, "Folder on disk", lets the person type a base folder once. When it is set,
    each image also exports `absolutePath`.
  - `sha256` is of the original bytes. It identifies the file even when two images share a name or
    the file has moved. Two images with the same name must stay clearly separate in every output.
- `area` is one of nine words, from "top left" to "bottom right". `color` is the color of the exact
  pixel, or null when the pixel is fully transparent. Leave `crop` out when there are no crop files.
- Pin numbers restart at 1 for each image and match the marked copy. Numbers must not change when
  another comment is deleted.
- Images without comments stay in the JSON with an empty list, and are named in one line in the
  Markdown, so that the agent knows they were reviewed.
- The Markdown opens with two or three sentences on how to read the coordinates, then has one section
  per file (path, size in pixels, short hash) and one entry per comment with number, `x, y`, percent,
  area, color, and text. Comment text can contain Markdown, backticks, or several lines, and must not
  break the structure. The agent must be able to tell comment text from the rest.

## Look and feel

A quiet, precise tool, where the image is the most important thing on screen. Neutral surfaces around
the image, one accent color, light and dark themes from the system setting. Pins must stay readable
on any image, light, dark, or busy, and must not hide the pixel they mark: put the tip on the pixel
and the number beside it. Use a real empty state that says what to do. Visible focus, keyboard access
to every action, and respect for reduced motion. No gradients, glass, or decoration without a job.
Use plain, short interface text.

## Done means

- `pnpm check`, `pnpm test`, and `pnpm build` pass, and `pnpm dev` starts the app.
- Unit tests (Vitest) cover: screen/image conversion both ways at several zooms, offsets, and pixel
  ratios, including the edges of the image; all eight EXIF orientations; the JSON and the Markdown,
  with duplicate names, hostile comment text, and images without comments; stable pin numbers.
- You used the app in a real browser with at least three images, one of them larger than 4000 px and
  one rotated by EXIF, placed pins at known pixels, and compared the export with those pixels.
- `README.md` covers how to run it, the export format, and what an agent should do with it.

## Rules

- Work only inside this folder. Do not commit, push, publish, or deploy.
- Do not start other agents.
- For browser checks use `agweb`. Do not start Playwright, Puppeteer, or headless Chrome.
- Stop only processes that you started. Leave no dev server running.
- Do not claim a check that you did not run. List anything that is unfinished or unverified.
