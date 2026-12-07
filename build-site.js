import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { pageHeaders, staticFiles } from "./server.js";

const assets = {};
for (const [route, [file, type]] of Object.entries(staticFiles)) {
  assets[route] = { text: await readFile(new URL(file, import.meta.url), "utf8"), type };
}
const api = await readFile(new URL("api.js", import.meta.url), "utf8");
const code = `${api}
const assets = ${JSON.stringify(assets)};
const pageHeaders = ${JSON.stringify(pageHeaders)};
export default {
  fetch(request, env) {
    const path = new URL(request.url).pathname;
    if (path.startsWith("/api/")) {
      return handleApi(request, env.DB, request.headers.get("CF-Connecting-IP") || "unknown");
    }
    const asset = Object.hasOwn(assets, path) ? assets[path] : null;
    return request.method === "GET" && asset
      ? new Response(asset.text, { headers: { "Content-Type": asset.type, ...pageHeaders } })
      : new Response("Not found", { status: 404 });
  }
};
`;

await mkdir("dist/server", { recursive: true });
await mkdir("dist/.openai", { recursive: true });
await mkdir("drizzle", { recursive: true });
await writeFile("dist/server/index.js", code);
await copyFile(".openai/hosting.json", "dist/.openai/hosting.json");
await copyFile("schema.sql", "drizzle/0000_initial.sql");
