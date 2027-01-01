import {describe, expect, it} from "vitest";
import {
  addPinComment,
  flushEditorState,
  removePinComment,
  restorePinComment,
  type ImagePinState
} from "../src/lib/pins";

describe("pins: stable numbering, delete/undo, and editor auto-save rule", () => {
  it("restarts numbering at 1 for each image and never renumbers on delete", () => {
    let img1: ImagePinState = {id: "img-1", nextPinNumber: 1, comments: []};
    let img2: ImagePinState = {id: "img-2", nextPinNumber: 1, comments: []};

    // Add 3 pins on img-1
    let r = addPinComment(img1, {x: 10, y: 10, color: "#111111", text: "First"});
    img1 = {...img1, nextPinNumber: r.nextPinNumber, comments: r.comments};
    r = addPinComment(img1, {x: 20, y: 20, color: "#222222", text: "Second"});
    img1 = {...img1, nextPinNumber: r.nextPinNumber, comments: r.comments};
    r = addPinComment(img1, {x: 30, y: 30, color: "#333333", text: "Third"});
    img1 = {...img1, nextPinNumber: r.nextPinNumber, comments: r.comments};

    expect(img1.comments.map((c) => c.number)).toEqual([1, 2, 3]);
    expect(img1.comments.map((c) => c.id)).toEqual(["img-1/c-1", "img-1/c-2", "img-1/c-3"]);

    // img-2 independently starts at 1
    const r2 = addPinComment(img2, {x: 5, y: 5, color: "#FFFFFF", text: "Img2 first"});
    img2 = {...img2, nextPinNumber: r2.nextPinNumber, comments: r2.comments};
    expect(img2.comments[0]!.number).toBe(1);
    expect(img2.comments[0]!.id).toBe("img-2/c-1");

    // Delete pin #2 on img-1 -> pin #3 stays #3, next pin becomes #4
    const del = removePinComment(img1.comments, "img-1/c-2");
    expect(del.removed?.number).toBe(2);
    img1 = {...img1, comments: del.comments};
    expect(img1.comments.map((c) => c.number)).toEqual([1, 3]);

    r = addPinComment(img1, {x: 40, y: 40, color: "#444444", text: "Fourth"});
    img1 = {...img1, nextPinNumber: r.nextPinNumber, comments: r.comments};
    expect(img1.comments.map((c) => c.number)).toEqual([1, 3, 4]);
    expect(r.comment.id).toBe("img-1/c-4");

    // Undo restores pin #2 with its original number and id in sorted position
    img1 = {...img1, comments: restorePinComment(img1.comments, del.removed!)};
    expect(img1.comments.map((c) => c.number)).toEqual([1, 2, 3, 4]);
    expect(img1.comments[1]!.id).toBe("img-1/c-2");
    expect(img1.comments[1]!.text).toBe("Second");
  });

  it("auto-saves non-empty draft or edited comment on flush and drops empty drafts", () => {
    const img: ImagePinState = {id: "img-1", nextPinNumber: 1, comments: []};

    // Empty/whitespace draft is dropped without consuming pin number
    const dropped = flushEditorState({
      images: [img],
      draftPin: {imageId: "img-1", number: 1, x: 50, y: 60, color: "#112233"},
      editingImageId: "img-1",
      editingCommentId: null,
      editorText: "   \n  "
    });
    expect(dropped.action).toBe("drop-draft");
    expect(dropped.comment).toBeNull();
    expect(img.nextPinNumber).toBe(1);

    // Non-empty draft commits to the exact pixel it was written for
    const committed = flushEditorState({
      images: [img],
      draftPin: {imageId: "img-1", number: 1, x: 50, y: 60, color: "#112233"},
      editingImageId: "img-1",
      editingCommentId: null,
      editorText: "Align icon with label"
    });
    expect(committed.action).toBe("commit-draft");
    expect(committed.nextPinNumber).toBe(2);
    expect(committed.comment?.x).toBe(50);
    expect(committed.comment?.y).toBe(60);
    expect(committed.comment?.text).toBe("Align icon with label");

    const updatedImg: ImagePinState = {
      id: "img-1",
      nextPinNumber: committed.nextPinNumber!,
      comments: committed.comments!
    };

    // Edited existing comment with text saves on flush and stays at its original pixel
    const edited = flushEditorState({
      images: [updatedImg],
      draftPin: null,
      editingImageId: "img-1",
      editingCommentId: "img-1/c-1",
      editorText: "Align icon 2px lower"
    });
    expect(edited.action).toBe("update-comment");
    expect(edited.comment?.x).toBe(50);
    expect(edited.comment?.y).toBe(60);
    expect(edited.comment?.text).toBe("Align icon 2px lower");
  });
});
