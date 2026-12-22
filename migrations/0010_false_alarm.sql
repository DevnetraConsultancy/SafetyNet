-- A violation an administrator marked as wrong (for example a hand detected as a person).
-- It stays in the Violation Log with a mark, but leaves all counts, Analytics and PDF reports. It can be undone.
ALTER TABLE events ADD COLUMN false_alarm INTEGER NOT NULL DEFAULT 0;
ALTER TABLE events ADD COLUMN false_alarm_by TEXT;
ALTER TABLE events ADD COLUMN false_alarm_at TEXT;
