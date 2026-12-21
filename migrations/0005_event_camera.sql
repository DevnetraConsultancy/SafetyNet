-- Which camera / department a violation came from (when monitoring was started from a camera in the menu).
ALTER TABLE events ADD COLUMN camera_id TEXT;
ALTER TABLE events ADD COLUMN department_id TEXT;
CREATE INDEX idx_events_dept ON events(department_id, created_at DESC);
