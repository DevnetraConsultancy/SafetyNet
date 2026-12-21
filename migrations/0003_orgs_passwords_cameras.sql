-- Multi-organisation (SaaS) accounts with email + password sign-in.
-- The Master Administrator is not stored here: it comes from MASTER_EMAIL / MASTER_PASSWORD (worker settings).

CREATE TABLE organizations (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Every user belongs to one organisation. role 'admin' = organisation administrator.
ALTER TABLE users ADD COLUMN org_id TEXT REFERENCES organizations(id);
ALTER TABLE users ADD COLUMN password_hash TEXT;           -- pbkdf2$<iterations>$<salt>$<hash>; NULL until set
ALTER TABLE users ADD COLUMN status TEXT NOT NULL DEFAULT 'invited';  -- 'invited' | 'active'
ALTER TABLE users ADD COLUMN address TEXT;
ALTER TABLE users ADD COLUMN aadhaar_last4 TEXT;           -- only the last 4 digits are ever stored
ALTER TABLE users ADD COLUMN designation TEXT;
ALTER TABLE users ADD COLUMN employee_id TEXT;
ALTER TABLE users ADD COLUMN mobile TEXT;
CREATE INDEX idx_users_org ON users(org_id);

-- One-time links for "set your password" (new user) and "reset password". Only a SHA-256 of the token is kept.
CREATE TABLE password_tokens (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL CHECK (purpose IN ('invite','reset')),
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Failed sign-ins, used to slow down password guessing.
CREATE TABLE login_failures (
  email TEXT NOT NULL,
  at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_login_failures ON login_failures(email, at);

CREATE TABLE departments (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(id),
  name TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_departments_org ON departments(org_id);

CREATE TABLE cameras (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(id),
  department_id TEXT NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
  name TEXT NOT NULL,          -- e.g. "Cam 1"
  location TEXT,               -- e.g. "Kitchen"
  mac_address TEXT,            -- AA:BB:CC:DD:EE:FF
  stream_url TEXT,             -- optional, used by the Test button
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_cameras_dept ON cameras(department_id);

-- Violations belong to an organisation.
ALTER TABLE events ADD COLUMN org_id TEXT REFERENCES organizations(id);
CREATE INDEX idx_events_org ON events(org_id, created_at DESC);

-- Small key/value store (e.g. the Gmail connection used to send emails).
CREATE TABLE app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
