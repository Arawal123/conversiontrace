import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname } from "node:path";
createServer(async (req, res) => {
  let p = req.url.split("?")[0];
  if (p === "/") p = "/index.html";
  if (!/^\/[\w./-]+$/.test(p) || p.includes(".."))
    return res.writeHead(400).end();
  try {
    let body = await readFile("dist" + p);
    res
      .writeHead(200, {
        "Content-Type":
          {
            ".js": "text/javascript",
            ".html": "text/html",
            ".css": "text/css",
            ".wasm": "application/wasm",
            ".woff2": "font/woff2",
          }[extname(p)] || "application/octet-stream",
      })
      .end(body);
  } catch {
    res.writeHead(404).end();
  }
}).listen(4217, "127.0.0.1");
