import { createReadStream } from "node:fs";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { createUserDataApiHandler } from "./userDataApi.mjs";

const serverDir = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(serverDir, "..");
const buildDir = path.join(appDir, "build");
const port = Number(process.env.PORT || 5001);
const host = process.env.HOST || "localhost";

const contentTypes = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".wasm": "application/wasm",
  ".woff2": "font/woff2",
};

const sendNotFound = (res) => {
  res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
  res.end("Not found");
};

const serveStaticFile = async (req, res) => {
  const url = new URL(req.url || "/", `http://${req.headers.host}`);
  const decodedPathname = decodeURIComponent(url.pathname);
  const candidate = path.normalize(path.join(buildDir, decodedPathname));

  if (!candidate.startsWith(buildDir)) {
    sendNotFound(res);
    return;
  }

  let filePath = candidate;
  try {
    const stat = await fs.stat(filePath);
    if (stat.isDirectory()) {
      filePath = path.join(filePath, "index.html");
    }
  } catch (error) {
    filePath = path.join(buildDir, "index.html");
  }

  try {
    const stat = await fs.stat(filePath);
    if (!stat.isFile()) {
      sendNotFound(res);
      return;
    }

    const ext = path.extname(filePath);
    res.writeHead(200, {
      "content-type": contentTypes[ext] || "application/octet-stream",
      "content-length": stat.size,
    });
    createReadStream(filePath).pipe(res);
  } catch (error) {
    sendNotFound(res);
  }
};

const apiHandler = createUserDataApiHandler();

const server = http.createServer((req, res) => {
  if (req.url?.startsWith("/api/")) {
    apiHandler(req, res);
    return;
  }
  serveStaticFile(req, res);
});

server.listen(port, host, () => {
  console.log(`Excalidraw app server running at http://${host}:${port}`);
});
