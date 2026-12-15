CREATE TABLE devices (
  id TEXT PRIMARY KEY,
  endpoint_id TEXT UNIQUE NOT NULL,
  subscription TEXT NOT NULL,
  seen INTEGER NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0,
  last_test INTEGER NOT NULL DEFAULT 0,
  last_report TEXT
);
--> statement-breakpoint
CREATE TABLE alerts (
  device TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  tag TEXT NOT NULL,
  appliance TEXT NOT NULL,
  due INTEGER NOT NULL,
  next_try INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (device, tag)
);
--> statement-breakpoint
CREATE INDEX alerts_ready ON alerts(next_try);
--> statement-breakpoint
CREATE TABLE heartbeat (
  name TEXT PRIMARY KEY,
  at_ms INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE clock_binding (
  project TEXT PRIMARY KEY,
  key_digest TEXT NOT NULL
);
