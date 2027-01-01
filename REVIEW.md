# Review, round 1

Coordinates, EXIF, hashes, crops, reload, and the zip are correct. I checked them against images with
known pixels. These problems remain. Each was reproduced in a browser unless it says otherwise.

1. **Unsaved text is lost.** Type a comment, then click another spot without saving: the text is gone.
   Save a new or edited comment that has text whenever the editor closes for any reason except Escape
   or Cancel: a click elsewhere on the image, another pin, another image, an export, "Clear all"
   (after its confirmation is cancelled), or a page close. The text must stay with the pixel it was
   written for. An empty draft is dropped. Exports must include the text that is being typed.
2. **A pin jumps when dragged by its number.** The pin at (33, 377), dragged by its badge 60 px to
   the right at 100%, landed at (111, 359), not (93, 377). Keep the offset between the pointer and
   the tip from the moment of the grab, for the whole drag and for the release.
3. **A cancelled pointer drops a pin.** `pointercancel` runs `handlePointerUp`. It must end the
   gesture, put a pin that was being dragged back where it started, and never create a pin.
4. **Fit does not fit very large images.** A 1200x26000 screenshot stops at 5%. The lower zoom limit
   must be the smaller of 5% and the zoom that fits this image.
5. **Pinch.** (From reading the code.) Safari sends trackpad pinches as `gesturestart` and
   `gesturechange`, not as wheel events with ctrlKey, so there the pinch zooms the whole page. Handle
   them, zoom around the pointer, and prevent the page zoom. Also handle a two-finger pinch on a
   touch screen. Neither may drop a pin.
6. **`absolutePath` can be wrong, which is worse than missing.** With "Folder on disk" set, two
   images named `screen.png` export the same `absolutePath`, and a pasted image gets a path to a file
   that does not exist. Leave `absolutePath` out when two images would get the same one, and for
   pasted images. Mark pasted images with `"source": "pasted"` in the JSON, and say it in the
   Markdown. For an ambiguous path, the Markdown says that the files share a name and must be matched
   by SHA-256. Tell the agent to check the SHA-256 before it trusts any path. In the Markdown, give
   the full hash, because twelve characters cannot be compared directly with every tool's output.

Add a unit test for 2, 3, 4, and 6, and for the rule in 1. Move gesture logic into a pure module if
that is what makes it testable. Check 1 to 4 and 6 in `agweb`. Update README.md and REPORT.md, with
the real result of each check. Rebuild `dist`. The rules in BRIEF.md still apply.
