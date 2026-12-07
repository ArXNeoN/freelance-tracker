import { createServer } from "node:http";
import { Readable } from "node:stream";
import { readFile } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { handleApi } from "./api.js";

export const staticFiles = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/tracker.css": ["tracker.css", "text/css; charset=utf-8"],
  "/tracker.js": ["tracker.js", "text/javascript; charset=utf-8"]
};

export const pageHeaders = {
  "Content-Security-Policy": "default-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer"
};

export async function createTracker(dbPath = fileURLToPath(new URL("tracker.sqlite", import.meta.url))) {
  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000;");
  db.exec(await readFile(new URL("schema.sql", import.meta.url), "utf8"));
  const adapter = {
    prepare(sql) {
      const statement = db.prepare(sql);
      return {
        bind(...values) {
          return {
            first: async () => statement.get(...values) ?? null,
            all: async () => ({ results: statement.all(...values) }),
            run: async () => statement.run(...values)
          };
        }
      };
    }
  };

  const server = createServer(async (incoming, outgoing) => {
    try {
      const base = `http://127.0.0.1:${server.address().port}`;
      const url = new URL(incoming.url, base);
      const method = incoming.method;
      let response;
      if (url.pathname.startsWith("/api/")) {
        const options = { method, headers: incoming.headers };
        if (!["GET", "HEAD"].includes(method)) {
          options.body = Readable.toWeb(incoming);
          options.duplex = "half";
        }
        response = await handleApi(new Request(url, options), adapter, incoming.socket.remoteAddress);
      } else {
        const asset = staticFiles[url.pathname];
        response = method === "GET" && asset
          ? new Response(await readFile(new URL(asset[0], import.meta.url)), { headers: { "Content-Type": asset[1], ...pageHeaders } })
          : new Response("Not found", { status: 404 });
      }
      outgoing.writeHead(response.status, [...response.headers]);
      if (response.body) Readable.fromWeb(response.body).pipe(outgoing);
      else outgoing.end();
    } catch {
      outgoing.writeHead(500).end("The request could not be completed.");
    }
  });
  server.once("close", () => db.close());
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const host = "127.0.0.1";
  const port = Number(process.env.TRACKER_PORT ?? "8787");
  const server = await createTracker();
  server.listen(port, host, () => console.log(`Freelance Tracker: http://${host}:${server.address().port}/`));
}
