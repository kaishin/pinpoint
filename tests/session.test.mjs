import {existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync} from "node:fs";
import {request} from "node:http";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {afterEach, beforeEach, describe, expect, it} from "vitest";
import {collectImages, commonFolder, startSession} from "../bin/session-server.mjs";
import {buildExportData} from "../src/lib/export";

let root;
let session;
let sent;

const body = (texts, done = false) =>
  JSON.stringify({
    json: JSON.stringify({schema: "pinpoint/1", images: [{comments: texts.map((text) => ({text}))}]}),
    markdown: `# ${texts.join()}`,
    done
  });

const put = (data, origin = new URL(session.url).origin) =>
  fetch(`${session.url}session/annotations`, {method: "PUT", body: data, headers: {origin}});

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "pinpoint-"));
  mkdirSync(join(root, "app"));
  writeFileSync(join(root, "app/index.html"), "<html><head></head></html>");
  mkdirSync(join(root, "shots/b"), {recursive: true});
  for (const name of ["10.png", "2.png", "b/2.png"]) writeFileSync(join(root, "shots", name), name);
  writeFileSync(join(root, "shots/notes.txt"), "private");
  sent = null;
  session = await startSession({
    inputs: [join(root, "shots")],
    appDir: join(root, "app"),
    port: 0,
    onDone: (result) => {
      sent = result;
    }
  });
});

afterEach(() => session.close());

describe("session", () => {
  it("lists every image of a folder in natural order with its real path", async () => {
    const {images} = await (await fetch(`${session.url}session/manifest`)).json();
    expect(images.map((image) => image.path)).toEqual(["2.png", "10.png", "b/2.png"]);
    expect(images[2].absolutePath).toBe(join(root, "shots/b/2.png"));
    expect(await (await fetch(`${session.url}session/images/2`)).text()).toBe("b/2.png");
    expect(await (await fetch(session.url)).text()).toContain('name="pinpoint-session"');
  });

  it("does not give out other files, or answer other sites", async () => {
    expect((await fetch(`${session.url}session/images/9`)).status).toBe(404);
    expect((await fetch(`${session.url}..%2fshots%2fnotes.txt`)).status).toBe(404);
    expect((await put(body(["x"]), "https://evil.example")).status).toBe(403);
    const status = await new Promise((done) => {
      request(`${session.url}session/manifest`, {headers: {host: "evil.example"}}, (response) => {
        response.resume();
        done(response.statusCode);
      }).end();
    });
    expect(status).toBe(403);
    expect(existsSync(session.jsonPath)).toBe(false);
  });

  it("answers other devices only when asked to listen on all addresses", async () => {
    expect(session.remoteUrls).toEqual([]);
    const open = await startSession({
      inputs: [join(root, "shots")],
      appDir: join(root, "app"),
      host: "0.0.0.0",
      port: 0
    });
    const {port} = new URL(open.url);
    const statusFor = (host) =>
      new Promise((done) => {
        request(`${open.url}session/manifest`, {headers: {host}}, (response) => {
          response.resume();
          done(response.statusCode);
        }).end();
      });
    try {
      for (const url of open.remoteUrls) expect(await statusFor(new URL(url).host)).toBe(200);
      expect(await statusFor(`localhost:${port}`)).toBe(200);
      expect(await statusFor(`evil.example:${port}`)).toBe(403);
    } finally {
      await open.close();
    }
    await expect(
      startSession({inputs: [join(root, "shots")], appDir: join(root, "app"), host: "evil.example"})
    ).rejects.toThrow("IPv4");
  });

  it("accepts comments through the named HTTPS proxy only", async () => {
    const proxied = await startSession({
      inputs: [join(root, "shots")],
      appDir: join(root, "app"),
      port: 0,
      proxyUrl: "https://mac.example.ts.net:8443/"
    });
    const putAs = (host, origin) =>
      new Promise((done) => {
        request(
          `${proxied.url}session/annotations`,
          {method: "PUT", headers: {host, origin}},
          (response) => {
            response.resume();
            done(response.statusCode);
          }
        ).end(body([]));
      });
    const host = "mac.example.ts.net:8443";
    try {
      expect(await putAs(host, `https://${host}`)).toBe(204);
      expect(await putAs(host, `http://${host}`)).toBe(403);
      expect(await putAs(host, "https://evil.example")).toBe(403);
      expect(await putAs("evil.example:8443", "https://evil.example:8443")).toBe(403);
    } finally {
      await proxied.close();
    }
  });

  it("saves comments, keeps an earlier file, and writes nothing for an untouched session", async () => {
    writeFileSync(session.jsonPath, "earlier");
    await put(body([]));
    expect(readFileSync(session.jsonPath, "utf8")).toBe("earlier");
    await put(body(["one"]));
    await put(body([]));
    expect(JSON.parse(readFileSync(session.jsonPath, "utf8")).images[0].comments).toEqual([]);
    const kept = readdirSync(join(root, "shots")).filter((name) => /annotations-.*\.json$/.test(name));
    expect(kept.map((name) => readFileSync(join(root, "shots", name), "utf8"))).toEqual(["earlier"]);
    expect(sent).toBeNull();
  });

  it("reports once the person sends the comments", async () => {
    await put(body(["one", "two"], true));
    await expect.poll(() => sent?.count).toBe(2);
    expect(readFileSync(session.markdownPath, "utf8")).toBe("# one,two");
  });

  it("opens Markdown files that are named, and never replaces them with the comments", async () => {
    const notes = join(root, "shots/notes.md");
    writeFileSync(notes, "# Notes");
    expect(collectImages([join(root, "shots")])).not.toContain(notes);
    const start = (input) => startSession({inputs: [input], appDir: join(root, "app"), port: 0});
    const documents = await start(notes);
    try {
      const {images} = await (await fetch(`${documents.url}session/manifest`)).json();
      expect(images).toMatchObject([{name: "notes.md", type: "text/markdown"}]);
      const response = await fetch(`${documents.url}session/annotations`, {
        method: "PUT",
        headers: {origin: new URL(documents.url).origin},
        body: JSON.stringify({
          json: JSON.stringify({schema: "pinpoint/1", images: [], documents: [{comments: [{}]}]}),
          markdown: "# one"
        })
      });
      expect(response.status).toBe(204);
      expect(readFileSync(documents.markdownPath, "utf8")).toBe("# one");
    } finally {
      await documents.close();
    }
    await expect(start(documents.markdownPath)).rejects.toThrow("--out");
  });

  it("finds the shared folder and rejects missing or empty input", () => {
    expect(commonFolder(["/a/b/1.png", "/a/bc/2.png"])).toBe("/a");
    expect(commonFolder(["/1.png", "/a/2.png"])).toBe("/");
    expect(() => collectImages([join(root, "nope")])).toThrow("No such file");
    expect(() => collectImages([join(root, "app")])).toThrow("No images");
  });

  it("exports the real path, also for files that share a name", () => {
    const image = (id, absolutePath) => ({
      id, absolutePath, file: "2.png", path: "2.png", sha256: id, type: "image/png", bytes: 1,
      width: 4, height: 4, isJpeg: false, orientation: 1, rawWidth: 4, rawHeight: 4, comments: []
    });
    const data = buildExportData([image("a", "/s/2.png"), image("b", "/s/b/2.png")]);
    expect(data.images.map((item) => item.absolutePath)).toEqual(["/s/2.png", "/s/b/2.png"]);
  });
});
