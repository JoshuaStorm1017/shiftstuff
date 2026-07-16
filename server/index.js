import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { APP_CONFIG } from "./config.js";
import { handleApi, sendJson } from "./routes.js";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const publicDir = path.join(projectRoot, "public");
const staticSecurityHeaders = {
  "content-security-policy": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY"
};

export function createAppServer() {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    if (url.pathname.startsWith("/api/")) return handleApi(req, res, url);
    return serveStatic(res, url.pathname);
  });
}

async function serveStatic(res, pathname) {
  let decodedPath;
  try {
    decodedPath = decodeURIComponent(pathname === "/" ? "/index.html" : pathname);
  } catch {
    return sendJson(res, 400, { errors: ["Invalid request path"] });
  }
  if (decodedPath.includes("\0")) return sendJson(res, 400, { errors: ["Invalid request path"] });
  const filePath = path.resolve(publicDir, `.${decodedPath}`);
  if (filePath !== publicDir && !filePath.startsWith(`${publicDir}${path.sep}`)) return sendJson(res, 403, { errors: ["Forbidden"] });
  try {
    const info = await stat(filePath);
    if (!info.isFile()) return sendJson(res, 404, { errors: ["Not found"] });
    res.writeHead(200, {
      ...staticSecurityHeaders,
      "cache-control": filePath.endsWith("index.html") ? "no-cache" : "public, max-age=3600",
      "content-type": contentType(filePath)
    });
    createReadStream(filePath).pipe(res);
  } catch {
    return sendJson(res, 404, { errors: ["Not found"] });
  }
}

function contentType(filePath) {
  if (filePath.endsWith(".html")) return "text/html; charset=utf-8";
  if (filePath.endsWith(".css")) return "text/css; charset=utf-8";
  if (filePath.endsWith(".js")) return "text/javascript; charset=utf-8";
  if (filePath.endsWith(".svg")) return "image/svg+xml";
  return "application/octet-stream";
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || APP_CONFIG.port);
  const host = process.env.HOST || "127.0.0.1";
  createAppServer().listen(port, host, () => {
    console.log(`${APP_CONFIG.name} running at http://${host}:${port}`);
  });
}
