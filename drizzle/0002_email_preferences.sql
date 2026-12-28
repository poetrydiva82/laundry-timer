CREATE TABLE household_email_preferences (
  member TEXT PRIMARY KEY,
  mode TEXT NOT NULL DEFAULT 'everyone',
  sources TEXT NOT NULL DEFAULT '[]'
);
