CREATE TABLE household_sessions (
  session_id TEXT PRIMARY KEY,
  member TEXT NOT NULL,
  invite_digest TEXT NOT NULL,
  device TEXT NOT NULL UNIQUE,
  joined INTEGER NOT NULL,
  notify INTEGER NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE TABLE household_cycles (
  cycle_id TEXT PRIMARY KEY,
  source TEXT NOT NULL,
  member TEXT NOT NULL,
  appliance TEXT NOT NULL,
  preset TEXT NOT NULL,
  started INTEGER NOT NULL,
  due INTEGER NOT NULL,
  revision INTEGER NOT NULL,
  outcome TEXT,
  closed INTEGER,
  closed_by TEXT,
  saved INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX household_recent ON household_cycles(started DESC,cycle_id DESC);
--> statement-breakpoint
CREATE INDEX household_due ON household_cycles(due);
--> statement-breakpoint
CREATE TABLE household_delivery (
  cycle_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  target TEXT NOT NULL,
  attempt INTEGER NOT NULL,
  lease_until INTEGER NOT NULL,
  sent_at INTEGER,
  PRIMARY KEY(cycle_id,kind,target)
);
--> statement-breakpoint
CREATE TABLE text_gateway (
  owner TEXT PRIMARY KEY,
  sealed TEXT NOT NULL,
  connected INTEGER NOT NULL,
  last_code INTEGER,
  last_attempt INTEGER
);
