# Freelance Tracker

Track leads, applications, work in progress, deliveries and payments. Each account has its own board. The client and database share the same REST contract in the Node.js app and the hosted Cloudflare Worker build.

[Open the live demo](https://freelance-tracker.arxneon.workers.dev/)

## Run locally

Requires Node.js 22.13 or newer. The app uses Node's built-in SQLite, HTTP and test modules, so no dependency installation is required.

```sh
npm start
npm test
```

Open `http://127.0.0.1:8787/`. The server creates `tracker.sqlite` beside the source. Use a new username and password. The hosted portfolio demo is intended for sample records.

## How to use

1. Create a sample account and open **New job**.
2. Add a title and client, then save the job as a lead.
3. Edit the job to move it to **In progress**. Filter by stage to find it on the board.

![Create a lead, edit its stage, and filter the board](https://arxneon.github.io/tracker-guide.gif)

## HTTP API

| Method | Resource | Result |
| --- | --- | --- |
| POST | /api/register | Create an account and start a session |
| POST | /api/login | Start a session |
| GET | /api/session | Identify the signed-in account |
| POST | /api/logout | End the session |
| GET | /api/jobs | List the signed-in account's jobs |
| POST | /api/jobs | Create a job |
| GET | /api/jobs/:id | Read one job |
| PUT | /api/jobs/:id | Replace the editable fields of a job |
| DELETE | /api/jobs/:id | Delete one job |

Account requests accept `username` and `password`. A job accepts `title`, `client`, `stage`, `url`, `due` and `notes`. The allowed stages are `lead`, `applied`, `in_progress`, `delivered` and `paid`. Dates use YYYY-MM-DD. Request and response bodies use JSON except for successful deletes.

## Implementation

`api.js` holds the Web Request/Response routes. It takes a small database interface implemented by native D1 in production and the SQLite adapter in `server.js` locally. Every job query includes the user ID from the session. New accounts use salted scrypt password hashes. The database stores only a hash of each random session token. Cookies are HttpOnly and SameSite=Strict, with Secure enabled over HTTPS. The integration test covers cross-account access, data persistence, mutation validation and session revocation.

## Deploy on Cloudflare Workers

Run `npm run build:worker`. Create a D1 database named `freelance-tracker`, copy `wrangler.example.jsonc` to `wrangler.jsonc`, and set the database ID from Cloudflare. Then apply the database migration and deploy.

```sh
npx wrangler d1 execute freelance-tracker --remote --file=schema.sql
npx wrangler deploy
```
