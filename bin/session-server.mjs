import {createHash} from "node:crypto";
import {existsSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync} from "node:fs";
import {createServer} from "node:http";
import {isIPv4} from "node:net";
import {hostname, networkInterfaces} from "node:os";
import {basename, dirname, extname, join, relative, resolve, sep} from "node:path";

const IMAGE_TYPES = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".avif": "image/avif",
  ".svg": "image/svg+xml",
  ".bmp": "image/bmp",
  ".heic": "image/heic",
  ".heif": "image/heif",
  ".tif": "image/tiff",
  ".tiff": "image/tiff"
};
const DOCUMENT_TYPES = [".md", ".markdown", ".mdown", ".mkd"];
const APP_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml"
};
const MAX_BODY = 20 * 1024 * 1024;

const imageType = (path) => IMAGE_TYPES[extname(path).toLowerCase()];

function filesIn(folder) {
  return readdirSync(folder, {withFileTypes: true}).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.name.startsWith(".")) return [];
    if (entry.isDirectory()) return filesIn(path);
    return entry.isFile() && imageType(path) ? [path] : [];
  });
}

const fileType = (path) =>
  DOCUMENT_TYPES.includes(extname(path).toLowerCase()) ? "text/markdown" : imageType(path);

/** Files are taken as given. Folders give every image inside them, but not their Markdown files. */
export function collectImages(inputs) {
  const found = inputs.flatMap((input) => {
    const path = resolve(input);
    if (!existsSync(path)) throw new Error(`No such file or folder: ${input}`);
    if (!statSync(path).isDirectory()) return [path];
    return filesIn(path).sort((a, b) => a.localeCompare(b, undefined, {numeric: true}));
  });
  const paths = [...new Set(found)];
  if (paths.length === 0) throw new Error("No images found.");
  return paths;
}

export function commonFolder(paths) {
  let folder = dirname(paths[0]);
  while (!paths.every((path) => path.startsWith(folder === sep ? sep : folder + sep))) {
    folder = dirname(folder);
  }
  return folder;
}

const localAddresses = () =>
  Object.values(networkInterfaces())
    .flat()
    .filter((entry) => entry.family === "IPv4")
    .map((entry) => entry.address);

/** Same files, same content: same session, so its comments come back. */
function sessionIdFor(paths) {
  const hash = createHash("sha256");
  for (const path of paths) {
    const {size, mtimeMs} = statSync(path);
    hash.update(`${path}\0${size}\0${mtimeMs}\0`);
  }
  return hash.digest("hex").slice(0, 16);
}

function readBody(request) {
  return new Promise((done, fail) => {
    const chunks = [];
    let size = 0;
    request.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        fail(new Error("Body is too large"));
        request.destroy();
      } else chunks.push(chunk);
    });
    request.on("end", () => done(Buffer.concat(chunks).toString("utf8")));
    request.on("error", fail);
  });
}

/**
 * Serves the built app together with the given files, and writes the comments to disk.
 * Only the listed files are readable. By default only this computer can reach the server.
 * With `host: "0.0.0.0"`, every device on its networks can, without a password.
 */
export async function startSession({
  inputs,
  appDir,
  output,
  host = "127.0.0.1",
  port = 4177,
  proxyUrl,
  onSave,
  onDone
}) {
  if (!isIPv4(host)) throw new Error(`--host needs an IPv4 address, such as 0.0.0.0. Got: ${host}`);
  const proxyOrigin = proxyUrl && new URL(proxyUrl).origin;
  // Read for each request: a VPN can connect after the start.
  const ownNames = () => {
    if (host.startsWith("127.")) return ["localhost", "127.0.0.1", host];
    if (host !== "0.0.0.0") return [host];
    return ["localhost", hostname().toLowerCase(), ...localAddresses()];
  };
  const paths = collectImages(inputs);
  const folder = commonFolder(paths);
  const jsonPath = resolve(output ?? join(folder, "pinpoint-annotations.json"));
  const markdownPath = jsonPath.replace(/\.json$/i, "") + ".md";
  // Saving would rename and replace the file that the person comments on.
  if (paths.some((path) => path === jsonPath || path === markdownPath)) {
    throw new Error("The comments would replace an opened file. Choose another place with --out.");
  }
  const id = sessionIdFor(paths);
  const images = paths.map((path, index) => ({
    index,
    name: basename(path),
    path: relative(folder, path).split(sep).join("/"),
    absolutePath: path,
    type: fileType(path) ?? ""
  }));
  let ownsOutput = false;

  // An earlier session may have left comments in the same place. Keep them.
  function keepEarlierOutput() {
    if (ownsOutput) return;
    ownsOutput = true;
    for (const path of [jsonPath, markdownPath]) {
      if (!existsSync(path)) continue;
      const stamp = statSync(path).mtime.toISOString().replace(/[:.]/g, "-");
      const extension = extname(path);
      renameSync(path, `${path.slice(0, -extension.length)}-${stamp}${extension}`);
    }
  }

  function write(path, text) {
    writeFileSync(`${path}.tmp`, text);
    renameSync(`${path}.tmp`, path);
  }

  const server = createServer(async (request, response) => {
    const reply = (status, body = "", type = "text/plain; charset=utf-8") => {
      response.writeHead(status, {
        "content-type": type,
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
        "cross-origin-resource-policy": "same-origin"
      });
      response.end(body);
    };
    try {
      const actualPort = server.address().port;
      const origins = ownNames().map((name) => `http://${name}:${actualPort}`);
      if (proxyOrigin) origins.push(proxyOrigin);
      const origin = origins.find((item) => item.split("//")[1] === request.headers.host);
      // Blocks other websites that point their own name at this computer.
      if (!origin) return reply(403);
      const {pathname} = new URL(request.url, origin);

      if (request.method === "PUT" && pathname === "/session/annotations") {
        if (request.headers.origin !== origin) return reply(403);
        const {json, markdown, done} = JSON.parse(await readBody(request));
        const data = JSON.parse(json);
        if (data.schema !== "pinpoint/1" || typeof markdown !== "string") return reply(400);
        const count = [...data.images, ...(data.documents ?? [])].reduce(
          (sum, item) => sum + item.comments.length,
          0
        );
        if (count > 0 || ownsOutput || done) {
          keepEarlierOutput();
          write(jsonPath, json);
          write(markdownPath, markdown);
        }
        reply(204);
        onSave?.({count});
        if (done) response.on("close", () => onDone?.({count, data, markdown}));
        return;
      }
      if (request.method !== "GET") return reply(405);
      if (pathname === "/session/manifest") {
        return reply(200, JSON.stringify({images}), "application/json");
      }
      const match = /^\/session\/images\/(\d+)$/.exec(pathname);
      if (match) {
        const image = images[Number(match[1])];
        return image
          ? reply(200, readFileSync(image.absolutePath), image.type || "application/octet-stream")
          : reply(404);
      }
      const file = resolve(appDir, "." + (pathname === "/" ? "/index.html" : decodeURIComponent(pathname)));
      if (!file.startsWith(resolve(appDir) + sep) || !existsSync(file) || !statSync(file).isFile()) {
        return reply(404);
      }
      if (basename(file) === "index.html") {
        const html = readFileSync(file, "utf8").replace(
          "<head>",
          `<head><meta name="pinpoint-session" content="${id}">`
        );
        return reply(200, html, APP_TYPES[".html"]);
      }
      return reply(200, readFileSync(file), APP_TYPES[extname(file)] ?? "application/octet-stream");
    } catch (error) {
      if (!response.headersSent) reply(error instanceof SyntaxError ? 400 : 500);
    }
  });

  const listen = (wanted) =>
    new Promise((done, fail) => {
      server.once("error", fail);
      server.listen(wanted, host, () => {
        server.off("error", fail);
        done();
      });
    });
  await listen(port).catch((error) => {
    if (error.code !== "EADDRINUSE") throw error;
    return listen(0);
  });

  const urlFor = (name) => `http://${name}:${server.address().port}/`;
  const everywhere = host === "0.0.0.0";
  return {
    url: urlFor(everywhere || host === "127.0.0.1" ? "localhost" : host),
    remoteUrls: everywhere
      ? localAddresses()
          .filter((address) => !address.startsWith("127."))
          .map(urlFor)
      : [],
    images,
    jsonPath,
    markdownPath,
    close: () =>
      new Promise((done) => {
        server.close(done);
        server.closeAllConnections();
      })
  };
}
