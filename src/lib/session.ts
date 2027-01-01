import type {IncomingFile} from "./image-loader";

export interface SessionImage {
  index: number;
  name: string;
  path: string;
  absolutePath: string;
  type: string;
}

/** Set by bin/pinpoint.mjs. Null in the plain static app, which then makes no requests. */
export function currentSessionId(): string | null {
  return (
    document.querySelector('meta[name="pinpoint-session"]')?.getAttribute("content") ?? null
  );
}

const PARALLEL_DOWNLOADS = 3;
const RETRY_DELAYS = [500, 2000];

async function fetchWithRetry(url: string): Promise<Response> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      const response = await fetch(url);
      if (response.ok) {
        return response;
      }
      throw new Error(`${url} answered ${response.status}`);
    } catch (error) {
      const delay = RETRY_DELAYS[attempt];
      if (delay === undefined) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
}

/** The images of the session, except those that are already open. */
export async function listSessionImages(
  openPaths: ReadonlySet<string>
): Promise<SessionImage[]> {
  const response = await fetchWithRetry("/session/manifest");
  const {images} = (await response.json()) as {images: SessionImage[]};
  return images.filter((image) => !openPaths.has(image.absolutePath));
}

async function downloadImage(image: SessionImage): Promise<IncomingFile | null> {
  try {
    const response = await fetchWithRetry(`/session/images/${image.index}`);
    return {
      file: new File([await response.arrayBuffer()], image.name, {type: image.type}),
      path: image.path,
      absolutePath: image.absolutePath,
      source: "file"
    };
  } catch {
    return null;
  }
}

/** Gives each image in order, as soon as it is here. Null stands for one that did not arrive. */
export async function* downloadSessionImages(
  images: ReadonlyArray<SessionImage>
): AsyncGenerator<IncomingFile | null> {
  const active = images.slice(0, PARALLEL_DOWNLOADS).map(downloadImage);
  for (let next = PARALLEL_DOWNLOADS; active.length > 0; next += 1) {
    yield await active.shift()!;
    const image = images[next];
    if (image) {
      active.push(downloadImage(image));
    }
  }
}

export async function saveSession(
  body: {json: string; markdown: string; done: boolean},
  keepalive = false
): Promise<void> {
  const response = await fetch("/session/annotations", {
    method: "PUT",
    headers: {"content-type": "application/json"},
    body: JSON.stringify(body),
    keepalive
  });
  if (!response.ok) {
    throw new Error("Could not save the comments");
  }
}
