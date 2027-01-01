#!/usr/bin/env node
import {spawn} from "node:child_process";
import {existsSync} from "node:fs";
import {join} from "node:path";
import {parseArgs} from "node:util";
import {startSession} from "./session-server.mjs";

const HELP = `Usage: pinpoint <image, Markdown file, or folder>... [options]

Opens images and Markdown files in the browser. A folder gives every image inside it.
Point at pixels in an image, or select text in a document, to comment. Comments are saved to disk while the person types.
The command ends, and prints the comments, when the person presses "Send to agent".

  --out <file.json>   Where to save (default: pinpoint-annotations.json next to the files)
  --port <number>     Port to try first (default: 4177)
  --host <address>    Address to listen on (default: 127.0.0.1, this computer only).
                      0.0.0.0 lets other devices on your networks open it, without a password
  --proxy-url <url>   Address of an HTTPS proxy in front of Pinpoint, such as "tailscale serve"
  --no-open           Print the address without opening a browser`;

try {
  const {values, positionals} = parseArgs({
    allowPositionals: true,
    options: {
      out: {type: "string"},
      port: {type: "string"},
      host: {type: "string"},
      "proxy-url": {type: "string"},
      "no-open": {type: "boolean"},
      help: {type: "boolean", short: "h"}
    }
  });
  if (values.help || positionals.length === 0) {
    console.log(HELP);
    process.exit(values.help ? 0 : 1);
  }
  const appDir = join(import.meta.dirname, "../dist");
  if (!existsSync(join(appDir, "index.html"))) {
    throw new Error("The app is not built yet. Run: pnpm build");
  }
  const session = await startSession({
    inputs: positionals,
    appDir,
    output: values.out,
    port: values.port ? Number(values.port) : undefined,
    host: values.host,
    proxyUrl: values["proxy-url"],
    onDone: async ({count, markdown}) => {
      console.log(`\nDone: ${count} ${count === 1 ? "comment" : "comments"}.\n\n${markdown}`);
      await session.close();
      process.exit(0);
    }
  });
  console.log(`Files: ${session.images.length}`);
  console.log(`Open: ${session.url}`);
  if (values["proxy-url"]) console.log(`Through the proxy: ${values["proxy-url"]}`);
  for (const url of session.remoteUrls) console.log(`Other devices: ${url}`);
  console.log(`Comments: ${session.jsonPath}`);
  if (!values["no-open"]) {
    const [command, ...args] =
      process.platform === "darwin"
        ? ["open"]
        : process.platform === "win32"
          ? ["cmd", "/c", "start", ""]
          : ["xdg-open"];
    spawn(command, [...args, session.url], {stdio: "ignore", detached: true}).unref();
  }
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
