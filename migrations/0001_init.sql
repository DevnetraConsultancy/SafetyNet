-- People who can sign in. role is 'admin' or 'user'.
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT,
  picture TEXT,
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('admin','user')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_login_at TEXT
);

-- One row per red (non-compliant) moment found during detection.
CREATE TABLE events (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  source TEXT NOT NULL CHECK (source IN ('camera','image','video')),
  required_ppe TEXT NOT NULL,   -- JSON array, e.g. ["helmet","shoes"]
  missing_ppe TEXT NOT NULL,    -- JSON array of what was missing
  people_total INTEGER NOT NULL,
  people_red INTEGER NOT NULL,
  detections TEXT NOT NULL,     -- JSON: boxes and labels for the frame
  image_key TEXT,               -- screenshot location in R2
  reviewed INTEGER NOT NULL DEFAULT 0,
  sent_to_training INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_events_created ON events(created_at DESC);
CREATE INDEX idx_events_user ON events(user_id);
