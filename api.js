import { pbkdf2, scrypt } from "node:crypto";

const stages = ["lead", "applied", "in_progress", "delivered", "paid"];
const fields = "id, title, client, stage, url, due, notes, created";
const day = 86_400_000;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function json(data, status = 200, headers = {}) {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store", ...headers } });
}

async function readJson(request) {
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    throw new HttpError(415, "Send an application/json request.");
  }
  const reader = request.body?.getReader();
  if (!reader) throw new HttpError(400, "Send a JSON object.");
  const decoder = new TextDecoder();
  let text = "";
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 16_384) {
      await reader.cancel();
      throw new HttpError(413, "Request body is too large.");
    }
    text += decoder.decode(value, { stream: true });
  }
  try {
    const data = JSON.parse(text + decoder.decode());
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error();
    return data;
  } catch {
    throw new HttpError(400, "Send a valid JSON object.");
  }
}

function hex(data) {
  return Array.from(new Uint8Array(data), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function random(size) {
  return hex(crypto.getRandomValues(new Uint8Array(size)));
}

async function digest(value) {
  return hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
}

function hashPassword(password, salt, legacy = false) {
  return new Promise((resolve, reject) => {
    const finish = (error, key) => {
      if (error) reject(error);
      else resolve((legacy ? "" : "scrypt:") + key.toString("hex"));
    };
    if (legacy) pbkdf2(password, salt, 600_000, 32, "sha256", finish);
    else scrypt(password, salt, 32, { N: 32_768, r: 8, p: 3, maxmem: 48 * 1024 * 1024 }, finish);
  });
}

function equalHash(first, second) {
  let difference = first.length ^ second.length;
  for (let index = 0; index < first.length; index++) {
    difference |= first.charCodeAt(index) ^ second.charCodeAt(index);
  }
  return difference === 0;
}

function cookie(request, value, maxAge) {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `tracker_session=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`;
}

async function sessionHash(request) {
  const value = (request.headers.get("cookie") ?? "").match(/(?:^|;\s*)tracker_session=([0-9a-f]{64})(?:;|$)/)?.[1];
  return value ? digest(value) : "";
}

function cleanField(data, name, limit, required = false) {
  const value = data[name] ?? "";
  if (typeof value !== "string" || value.trim().length > limit || (required && !value.trim())) {
    throw new HttpError(400, `Enter a valid ${name}.`);
  }
  return value.trim();
}

function jobInput(data) {
  const title = cleanField(data, "title", 120, true);
  const client = cleanField(data, "client", 100);
  const stage = cleanField(data, "stage", 20, true);
  const url = cleanField(data, "url", 1000);
  const due = cleanField(data, "due", 10);
  const notes = cleanField(data, "notes", 2000);
  if (!stages.includes(stage)) throw new HttpError(400, "Choose a valid stage.");
  if (url) {
    try {
      const link = new URL(url);
      if (!["http:", "https:"].includes(link.protocol) || link.username || link.password) throw new Error();
    } catch {
      throw new HttpError(400, "Use a valid HTTP or HTTPS listing URL.");
    }
  }
  if (due && (!/^\d{4}-\d{2}-\d{2}$/.test(due) || !Number.isFinite(Date.parse(due)) ||
      new Date(due).toISOString().slice(0, 10) !== due)) {
    throw new HttpError(400, "Use a real due date.");
  }
  return { title, client, stage, url, due, notes };
}

export async function handleApi(request, database, address = "local") {
  const url = new URL(request.url);
  const method = request.method;
  const query = (sql, ...values) => database.prepare(sql).bind(...values);
  try {
    if (method !== "GET" && ((request.headers.has("origin") && request.headers.get("origin") !== url.origin) ||
        request.headers.get("sec-fetch-site") === "cross-site")) {
      throw new HttpError(403, "This request must come from the app.");
    }
    const now = Date.now();
    if (method === "POST" && ["/api/register", "/api/login"].includes(url.pathname)) {
      const data = await readJson(request);
      const username = cleanField(data, "username", 30, true).toLowerCase();
      const { password } = data;
      if (!/^[a-z0-9][a-z0-9_-]{2,29}$/.test(username) || typeof password !== "string" || password.length < 12 || password.length > 128) {
        throw new HttpError(400, "Use a 3–30 character username and a 12–128 character password.");
      }
      const limitKey = await digest(address);
      const limit = await query(
        "INSERT INTO auth_limits VALUES (?, ?, 1) ON CONFLICT(key) DO UPDATE SET requests = CASE WHEN expires <= ? THEN 1 ELSE MIN(requests + 1, 21) END, expires = CASE WHEN expires <= ? THEN excluded.expires ELSE expires END RETURNING requests",
        limitKey, now + 900_000, now, now
      ).first();
      if (limit.requests > 20) throw new HttpError(429, "Too many sign-in attempts. Try again in 15 minutes.");
      if (limit.requests === 1) await query("DELETE FROM auth_limits WHERE expires <= ?", now).run();
      await query("DELETE FROM sessions WHERE expires <= ?", now).run();
      let user = await query("SELECT * FROM users WHERE username = ?", username).first();
      if (url.pathname === "/api/register") {
        const salt = random(16);
        const passwordHash = await hashPassword(password, salt);
        user = await query("INSERT INTO users VALUES (?, ?, ?, ?) ON CONFLICT(username) DO NOTHING RETURNING id, username",
          crypto.randomUUID(), username, passwordHash, salt).first();
        if (!user) throw new HttpError(409, "Choose another username.");
      } else {
        const legacy = user ? !user.password_hash.startsWith("scrypt:") : false;
        const passwordHash = await hashPassword(password, user?.salt ?? "00000000000000000000000000000000", legacy);
        if (!equalHash(passwordHash, user?.password_hash ?? "scrypt:" + "0".repeat(64)) || !user) {
          throw new HttpError(401, "Incorrect username or password.");
        }
      }
      const token = random(32);
      const previous = await sessionHash(request);
      if (previous) await query("DELETE FROM sessions WHERE token_hash = ?", previous).run();
      await query("INSERT INTO sessions VALUES (?, ?, ?)", await digest(token), user.id, now + day).run();
      return json({ username: user.username }, url.pathname.endsWith("register") ? 201 : 200,
        { "Set-Cookie": cookie(request, token, day / 1000) });
    }

    const tokenHash = await sessionHash(request);
    if (method === "POST" && url.pathname === "/api/logout") {
      if (tokenHash) await query("DELETE FROM sessions WHERE token_hash = ?", tokenHash).run();
      return json({}, 200, { "Set-Cookie": cookie(request, "", 0) });
    }
    const user = tokenHash ? await query(
      "SELECT users.id, users.username FROM sessions JOIN users ON users.id = sessions.user_id WHERE token_hash = ? AND expires > ?",
      tokenHash, now
    ).first() : null;
    if (!user) throw new HttpError(401, "Sign in to continue.");
    if (method === "GET" && url.pathname === "/api/session") return json({ username: user.username });

    if (url.pathname === "/api/jobs") {
      if (method === "GET") {
        const { results } = await query(`SELECT ${fields} FROM jobs WHERE user_id = ? ORDER BY created DESC, id`, user.id).all();
        return json(results);
      }
      if (method === "POST") {
        const job = jobInput(await readJson(request));
        const row = await query(`INSERT INTO jobs SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE (SELECT count(*) FROM jobs WHERE user_id = ?) < 250 RETURNING ${fields}`,
          crypto.randomUUID(), user.id, job.title, job.client, job.stage, job.url, job.due, job.notes, now, user.id).first();
        if (!row) throw new HttpError(409, "This workspace already has 250 jobs.");
        return json(row, 201);
      }
    }
    const id = url.pathname.match(/^\/api\/jobs\/([a-f0-9-]{36})$/)?.[1];
    if (id) {
      let result;
      if (method === "GET") result = await query(`SELECT ${fields} FROM jobs WHERE id = ? AND user_id = ?`, id, user.id).first();
      if (method === "PUT") {
        const job = jobInput(await readJson(request));
        result = await query(`UPDATE jobs SET title = ?, client = ?, stage = ?, url = ?, due = ?, notes = ? WHERE id = ? AND user_id = ? RETURNING ${fields}`,
          job.title, job.client, job.stage, job.url, job.due, job.notes, id, user.id).first();
      }
      if (method === "DELETE") result = await query("DELETE FROM jobs WHERE id = ? AND user_id = ? RETURNING id", id, user.id).first();
      if (result) return method === "DELETE" ? new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } }) : json(result);
    }
    throw new HttpError(404, "Resource not found.");
  } catch (error) {
    if (error instanceof HttpError) return json({ error: error.message }, error.status);
    console.error("API request failed", error.name);
    return json({ error: "The request could not be completed." }, 500);
  }
}
