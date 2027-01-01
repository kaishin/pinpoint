import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import {downloadSessionImages, listSessionImages, type SessionImage} from "../src/lib/session";

const images: SessionImage[] = [0, 1, 2, 3, 4].map((index) => ({
  index,
  name: `${index}.png`,
  path: `${index}.png`,
  absolutePath: `/shots/${index}.png`,
  type: "image/png"
}));

const indexOf = (url: string) => Number(url.split("/").pop());

async function namesFrom(list: SessionImage[]): Promise<(string | null)[]> {
  const names: (string | null)[] = [];
  for await (const item of downloadSessionImages(list)) {
    names.push(item?.path ?? null);
  }
  return names;
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("session downloads", () => {
  it("gives the first image before the others are here, at most three at a time", async () => {
    const answers = new Map<number, () => void>();
    vi.stubGlobal("fetch", (url: string) =>
      new Promise((resolve) => {
        answers.set(indexOf(url), () => resolve(new Response("x")));
      })
    );
    const files = downloadSessionImages(images);
    const first = files.next();
    expect([...answers.keys()]).toEqual([0, 1, 2]);
    answers.get(0)!();
    expect((await first).value?.absolutePath).toBe("/shots/0.png");
  });

  it("keeps the order when a later image arrives first", async () => {
    vi.stubGlobal("fetch", async (url: string) => {
      await new Promise((resolve) => setTimeout(resolve, 100 - indexOf(url) * 20));
      return new Response("x");
    });
    const names = namesFrom(images);
    await vi.runAllTimersAsync();
    expect(await names).toEqual(images.map((image) => image.path));
  });

  it("tries again, and one lost image does not hide the others", async () => {
    const tries: number[] = [0, 0, 0, 0, 0];
    vi.stubGlobal("fetch", async (url: string) => {
      const index = indexOf(url);
      tries[index]! += 1;
      if (index === 1 && tries[1]! < 3) throw new TypeError("Load failed");
      return new Response("x", {status: index === 3 ? 502 : 200});
    });
    const names = namesFrom(images);
    await vi.runAllTimersAsync();
    expect(await names).toEqual(["0.png", "1.png", "2.png", null, "4.png"]);
    expect(tries).toEqual([1, 3, 1, 3, 1]);
  });

  it("skips images that are already open", async () => {
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({images})));
    const open = new Set(images.slice(0, 4).map((image) => image.absolutePath));
    expect(await listSessionImages(open)).toEqual([images[4]]);
  });
});
