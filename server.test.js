import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createTracker } from "./server.js";

test("accounts own their jobs and data survives a restart", async () => {
  const directory = await mkdtemp(join(tmpdir(), "freelance-tracker-"));
  const database = join(directory, "tracker.sqlite");
  let server;
  let base;

  async function start() {
    server = await createTracker(database);
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    base = `http://127.0.0.1:${server.address().port}`;
  }

  async function stop() {
    if (!server?.listening) return;
    const closed = once(server, "close");
    server.close();
    await closed;
  }

  function api(path, options = {}) {
    const { method = "GET", data, cookie, origin } = options;
    const headers = {};
    if (data) headers["Content-Type"] = "application/json";
    if (cookie) headers.Cookie = cookie;
    if (origin) headers.Origin = origin;
    return fetch(base + "/api/" + path, { method, headers, body: data ? JSON.stringify(data) : undefined });
  }

  function credentials(username) {
    return { username, password: "A local test password" };
  }

  async function register(username) {
    const response = await api("register", { method: "POST", data: credentials(username) });
    assert.equal(response.status, 201);
    assert.match(response.headers.get("set-cookie"), /HttpOnly; SameSite=Strict/);
    return response.headers.get("set-cookie").split(";")[0];
  }

  try {
    await start();
    assert.equal((await api("jobs")).status, 401);
    const alice = await register("alice");
    const erin = await register("erin");
    const data = { title: "Landing page", stage: "applied", due: "2027-01-05" };
    assert.equal((await api("jobs", { data, method: "POST", cookie: alice, origin: "https://example.org" })).status, 403);
    const create = await api("jobs", { data, method: "POST", cookie: alice });
    assert.equal(create.status, 201);
    const job = await create.json();
    assert.deepEqual(await (await api("jobs", { cookie: erin })).json(), []);
    for (const method of ["GET", "PUT", "DELETE"]) {
      const response = await api(`jobs/${job.id}`, { method, cookie: erin, data: method === "PUT" ? data : undefined });
      assert.equal(response.status, 404);
    }
    const invalid = await api("jobs", { method: "POST", cookie: alice, data: { ...data, due: "2027-02-30" } });
    assert.equal(invalid.status, 400);
    const update = await api(`jobs/${job.id}`, { method: "PUT", cookie: alice, data: { ...data, stage: "delivered" } });
    assert.equal((await update.json()).stage, "delivered");
    await stop();
    await start();
    assert.equal((await (await api(`jobs/${job.id}`, { cookie: alice })).json()).stage, "delivered");
    const login = await api("login", { method: "POST", data: credentials("alice"), cookie: alice });
    assert.equal(login.status, 200);
    assert.equal((await api("session", { cookie: alice })).status, 401);
    const active = login.headers.get("set-cookie").split(";")[0];
    assert.equal((await api(`jobs/${job.id}`, { cookie: active, method: "DELETE" })).status, 204);
    assert.equal((await api(`jobs/${job.id}`, { cookie: active })).status, 404);
    assert.equal((await api("logout", { cookie: active, method: "POST" })).status, 200);
    assert.equal((await api("session", { cookie: active })).status, 401);
  } finally {
    await stop();
    await rm(directory, { recursive: true, force: true });
  }
});
