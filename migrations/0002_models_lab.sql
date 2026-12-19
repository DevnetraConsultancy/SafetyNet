-- Trained detection models. Files live in R2 under models/<id>/.
CREATE TABLE models (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  config TEXT NOT NULL,          -- JSON: classes, inputSize, metrics, ...
  map50_95 REAL,                 -- mAP@0.50:0.95 on the test split (0..1)
  map50 REAL,                    -- mAP@0.50 on the test split (0..1)
  size_bytes INTEGER,
  status TEXT NOT NULL DEFAULT 'uploading' CHECK (status IN ('uploading','ready')),
  active INTEGER NOT NULL DEFAULT 0,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  activated_at TEXT
);

-- Images collected for the next training round (Training Lab).
CREATE TABLE lab_images (
  id TEXT PRIMARY KEY,
  image_key TEXT NOT NULL,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('upload','event')),
  event_id TEXT,
  annotations TEXT NOT NULL DEFAULT '[]',  -- JSON: [{label, x, y, w, h}] in image pixels
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','labeled')),
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT
);
CREATE INDEX idx_lab_created ON lab_images(created_at DESC);
