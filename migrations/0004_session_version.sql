-- Bumped whenever a password is set, reset or the account is removed, so every older session stops working.
ALTER TABLE users ADD COLUMN session_version INTEGER NOT NULL DEFAULT 0;
