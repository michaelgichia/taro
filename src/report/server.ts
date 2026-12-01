import { createReadStream } from "node:fs";
import { readdir } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join } from "node:path";
import { pipeline } from "node:stream/promises";

const contentTypes: Record<string, string> = {
  ".css": "text/css",
  ".html": "text/html",
  ".js": "text/javascript",
  ".json": "application/json",
  ".txt": "text/plain",
};

export async function reportAssets(
  root: string,
  prefix = ""
): Promise<string[]> {
  const entries = await readdir(join(root, prefix), { withFileTypes: true });
  const groups = await Promise.all(
    entries.map((entry) => {
      const path = prefix + entry.name;
      if (entry.isDirectory()) return reportAssets(root, path + "/");
      return entry.isFile() ? [path] : [];
    })
  );
  return groups.flat();
}

export async function serveReport(
  root: string,
  assets: readonly string[],
  port: number,
  base = "/"
) {
  const routes = new Map(assets.map((path) => [base + path, path]));
  routes.set(base, "index.html");
  const server = createServer(async (request, response) => {
    if (request.method !== "GET" && request.method !== "HEAD") {
      response.writeHead(405, { Allow: "GET, HEAD" }).end();
      return;
    }
    const path = routes.get(request.url?.split("?")[0] ?? "");
    if (!path) {
      response.writeHead(404).end();
      return;
    }
    response.setHeader(
      "Content-Type",
      contentTypes[extname(path)] ?? "application/octet-stream"
    );
    response.setHeader("X-Content-Type-Options", "nosniff");
    if (request.method === "HEAD") {
      response.end();
      return;
    }
    await pipeline(createReadStream(join(root, path)), response).catch(() => {
      response.destroy();
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("Report server has no TCP address.");
  return { server, url: `http://127.0.0.1:${address.port}${base}` };
}
