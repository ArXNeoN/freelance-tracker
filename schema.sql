CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  salt TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  client TEXT NOT NULL,
  stage TEXT NOT NULL CHECK(stage IN ('lead', 'applied', 'in_progress', 'delivered', 'paid')),
  url TEXT NOT NULL,
  due TEXT NOT NULL,
  notes TEXT NOT NULL,
  created INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS jobs_by_owner ON jobs(user_id, created);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS auth_limits (
  key TEXT PRIMARY KEY,
  expires INTEGER NOT NULL,
  requests INTEGER NOT NULL
);
