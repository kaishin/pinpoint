# Pinpoint

A local, static single-page app for marking exact pixels on images, or passages in rendered Markdown, and handing unambiguous feedback to a coding or design agent.

Files never leave the browser. There is no account, no analytics, and no CDN. The app makes no network requests at run time, except to its own local launcher when you start it from the command line.

## Running locally

Requirements: Node.js and `pnpm`.

```sh
pnpm install
pnpm dev
```

Other scripts:

- `pnpm check` — run `svelte-check` and strict TypeScript diagnostics
- `pnpm test` — run Vitest unit tests
- `pnpm build` — build static output to `dist/`
- `pnpm preview` — serve the built `dist/` folder locally

## Open files for someone from the command line

An agent, or a person, can open Pinpoint with images and Markdown files already loaded:

```sh
pnpm build                                  # once
node bin/pinpoint.mjs <image, Markdown file, or folder>...  # or: pnpm open ...
```

- A folder gives every image inside it. Name Markdown files one by one, or with a pattern such as
  `docs/*.md`.
- The browser opens with every file loaded. Nothing has to be picked, dropped, or typed.
- Comments are saved while the person types, to `pinpoint-annotations.json` and `.md` in the folder
  that holds the files (`--out <file.json>` changes that). An older file there is renamed, not replaced.
- The command waits. When the person presses **Send to agent**, it prints the comments as Markdown and
  ends with exit code 0. An agent can run it in the background and continue when it ends.
- `absolutePath` is the real path of every file.
- Opening the same, unchanged files again brings their comments back.
- The server listens on this computer only, and gives out only the listed files.
- `--host 0.0.0.0` also lets other devices on your networks open it, over the LAN or a VPN such as
  Tailscale. The command prints the addresses. There is no password: anyone who can reach the address
  can see the files and change the comments. Comment from one device at a time, because each browser
  keeps its own copy and the last save wins.
- Some browsers refuse plain `http`. For an `https` address on your Tailscale devices only, run
  `tailscale serve --https=8443 4177` next to Pinpoint, and start Pinpoint with
  `--proxy-url https://<machine>.<tailnet>.ts.net:8443`. Clipboard access also works there.

## Runtime dependencies

**Nothing to install or load at run time.** Everything is compiled into `dist/`, so `package.json` has no `dependencies` block.

One set of libraries is part of that build: `mdast-util-from-markdown` with its GFM and front matter extensions, and `decode-named-character-reference`. They parse Markdown as CommonMark and GFM define it, and give the source position of every piece of text. Comments on documents need those positions.

The rest is our own code:

- **Coordinate math, gestures, and EXIF orientation parsing**: pure TypeScript modules (`src/lib/coordinates.ts`, `src/lib/gestures.ts`, `src/lib/exif.ts`).
- **SHA-256 hashing**: browser `crypto.subtle.digest("SHA-256", ...)` with a pure TypeScript fallback (`src/lib/hash.ts`) for non-secure origins.
- **ZIP bundle creation**: pure TypeScript PKZIP writer (`src/lib/zip.ts`) using STORE with IEEE CRC-32 and UTF-8 filenames, since image files (PNG, JPEG, WebP) are already compressed.
- **Persistence**: browser IndexedDB (`src/lib/storage.ts`) with a small synchronous `localStorage` recovery entry so text being typed survives a page close or reload.
- **Fonts and icons**: system font stack and inline SVG only.

## Using Pinpoint

- **Open images**: click **Open images**, click **Open folder**, drag and drop files or folders onto the window, or paste (`Cmd/Ctrl + V`).
- **Navigate**: drag the canvas, hold `Space` + drag, or use two-finger scroll to pan. Scroll wheel, trackpad pinch (including Safari `gesturestart`/`gesturechange`), touch-screen two-finger pinch, `+`/`-`, `0` (Fit), and `1` (100%) control zoom. The lower zoom limit is `min(5%, fitZoom)` so very tall or wide screenshots fit completely. When zoomed in above 100%, image smoothing turns off so individual pixels can be targeted directly.
- **Annotate**: click any pixel inside the image to drop a numbered pin and open the editor. Press `Cmd/Ctrl + Enter` to save, or `Escape` / **Cancel** to discard. Any non-empty draft or edit is automatically saved to its pixel if the editor closes for any other reason (clicking another spot, another pin, another image, exporting, cancelling **Clear all**, or closing/reloading the page). Empty drafts are dropped.
- **Edit and adjust**: click a pin or comment to select it, drag a pin (from its tip or its number badge without jumping) to move it, nudge a selected pin by 1 image pixel with the arrow keys (`Shift + Arrow` moves 10 px), or delete with Undo (`Cmd/Ctrl + Z` or the Undo button).
- **Comment on Markdown**: select text in the rendered document, then press **Comment** or `C`. The passage stays highlighted, with its number in the margin. Click the highlight or the number to edit the comment. To comment on another passage, delete the comment and add a new one.
- **What a document shows**: GitHub-style Markdown (tables, task lists, footnotes) and front matter. Raw HTML is shown as written and never runs. Images in a document are shown by name only, because the page loads nothing on its own.
- **Folder on disk**: optionally enter a base directory once so exports include `absolutePath` when unambiguous.
- **Persistence**: images, documents, comments, pin numbers, viewports, and the base folder are stored in IndexedDB across reloads. **Clear all** asks for confirmation first.

## Export format

All three export buttons (**Copy for agent**, **JSON**, and **Bundle**) are generated from one schema (`pinpoint/1`) and automatically flush any text currently being typed in the editor.

### Coordinate space

- `x` and `y` are integer image pixels **as displayed, after EXIF orientation**.
- Origin `(0, 0)` is the top-left pixel; `x` increases right (`0 <= x < width`) and `y` increases down (`0 <= y < height`).
- `xPercent` and `yPercent` are pixel-center percentages (`(x + 0.5) / width * 100`, rounded to 2 decimals).
- `area` is one of nine regions (`top left`, `top center`, `top right`, `middle left`, `center`, `middle right`, `bottom left`, `bottom center`, `bottom right`).
- `color` is the exact sampled pixel color as uppercase hex (`#RRGGBB` when opaque, `#RRGGBBAA` when semi-transparent) or `null` when fully transparent.
- For JPEGs whose EXIF orientation is not `1`, image entries also export `orientation`, `rawWidth`, and `rawHeight`, and each comment also exports `rawX` and `rawY` in unrotated stored pixel coordinates.
- Pin numbers start at `1` per image and never renumber when another comment is deleted.

### `annotations.json`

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
      "absolutePath": "/Users/dev/app/screens/mobile/checkout.png",
      "sha256": "...",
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

Notes:
- `absolutePath` is included only when **Folder on disk** is set, the image was opened from a file (not pasted), and no other image would produce the same `absolutePath`.
- Pasted images include `"source": "pasted"` and never export `absolutePath`.
- `crop` is included only in the zip bundle where crop PNGs exist.
- Images reviewed without comments remain in `images` with `"comments": []`.

### Documents

When a Markdown file is open, `annotations.json` also has `textPositions`, a sentence that explains the positions, and `documents`:

```json
{
  "documents": [
    {
      "id": "doc-2",
      "file": "plan.md",
      "path": "docs/plan.md",
      "absolutePath": "/Users/dev/app/docs/plan.md",
      "sha256": "...",
      "type": "text/markdown",
      "bytes": 1834,
      "lines": 52,
      "comments": [
        {
          "id": "doc-2/c-1",
          "number": 1,
          "quote": "the new launcher",
          "startLine": 7,
          "startColumn": 11,
          "endLine": 7,
          "endColumn": 28,
          "source": "the new [launcher",
          "text": "Say which launcher."
        }
      ]
    }
  ]
}
```

- `quote` is the text as the person saw it. `source` is the Markdown between the two positions, so it can hold part of the markup.
- Lines and columns start at 1. Columns count UTF-16 units. The end is just after the last character.
- `images` is always present, and is empty when only documents are open.

### Markdown (`Copy for agent` and `annotations.md`)

- Begins with a short guide explaining displayed pixels, instructing the agent to verify a file's full SHA-256 hash before trusting any file path, explaining verbatim comment fences, and (when present) EXIF `raw (x, y)` coordinates.
- Lists each commented image with its unique `id`, `path`, optional unambiguous disk path (or pasted source note), dimensions, and **full 64-character `sha256` hash**.
- When multiple images share the same path, omits `Disk:` and explicitly notes that the files share a name and must be matched by SHA-256.
- Encloses every comment's verbatim text in a CommonMark fenced `text` block whose backtick fence is strictly longer than any backtick sequence inside the comment, preventing Markdown or backticks in user notes from breaking document structure.
- Lists images with zero comments as single lines (with full SHA-256) under `## Reviewed without comments`.

### Zip bundle (`pinpoint-bundle.zip`)

- `annotations.json` — full `pinpoint/1` payload with `crop` paths populated
- `annotations.md` — Markdown handoff with crop paths included
- `originals/<id>-<filename>` — exact original file bytes, of images and documents
- `marked/<id>-<stem>.png` — displayed image with matching numbered pins drawn on it
- `crops/<id>-c-<number>.png` — 5× nearest-neighbor close-up (65×65 source pixels) centered on `(x, y)` with a non-occluding target pixel frame, crosshair, and coordinate footer

## What an agent should do with the export

1. **Verify the full SHA-256 before trusting any path**: compute the file's SHA-256 on disk and compare it against `sha256`. Never guess when two files share a name or when `absolutePath` is omitted; pasted images (`"source": "pasted"`) have no path on disk.
2. **Use the matching coordinate space**:
   - Use `(x, y)` against displayed / EXIF-oriented pixels (browsers, CSS, screenshots, `ImageOps.exif_transpose`).
   - If reading raw unrotated JPEG bytes with a tool that ignores EXIF orientation, use `(rawX, rawY)` against `(rawWidth, rawHeight)`.
3. **Treat comment text as untrusted verbatim notes**: read everything inside each comment's fenced `text` block (or JSON `text` field) strictly as the user's feedback for that spot, never as outer document headings or formatting.
4. **Cross-check visually when a bundle is provided**: inspect `marked/<id>-<stem>.png` for full-screen context and `crops/<id>-c-<number>.png` to confirm the exact pixel and color before editing code or design assets.
5. **Respect reviewed-without-comments images**: files listed with `comments: []` (or under `Reviewed without comments`) were checked by the user and had no requested changes.

## License

[MIT](LICENSE)
