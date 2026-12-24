CREATE TABLE events (
  id INTEGER PRIMARY KEY,
  at INTEGER NOT NULL,
  day TEXT NOT NULL,
  type TEXT NOT NULL,
  path TEXT NOT NULL,
  target TEXT,
  referrer TEXT,
  country TEXT,
  device TEXT NOT NULL,
  visitor TEXT NOT NULL
);
CREATE INDEX events_day ON events (day);
CREATE TABLE totals (type TEXT PRIMARY KEY, count INTEGER NOT NULL);
CREATE TABLE salts (day TEXT PRIMARY KEY, salt TEXT NOT NULL);
CREATE TABLE stats_cache (id INTEGER PRIMARY KEY CHECK (id = 1), at INTEGER NOT NULL, body TEXT NOT NULL);
