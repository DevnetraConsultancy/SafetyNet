-- Model training: an unmarked copy of each violation snapshot, the boxes the model suggested on it, and the opt-out.
-- The snapshot in image_key has boxes and icons drawn on it, so it must never be used for training.
ALTER TABLE events ADD COLUMN clean_key TEXT;      -- unmarked photo in R2 (training/...); NULL = not available for training
ALTER TABLE events ADD COLUMN clean_width INTEGER;
ALTER TABLE events ADD COLUMN clean_height INTEGER;
ALTER TABLE events ADD COLUMN suggested TEXT;      -- JSON: [{label, x, y, w, h}] in pixels of the unmarked photo
-- 1 = the organisation asked us in writing not to use its snapshots for training.
ALTER TABLE organizations ADD COLUMN training_opt_out INTEGER NOT NULL DEFAULT 0;
