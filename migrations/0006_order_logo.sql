-- Admin-defined display order for departments and cameras, and an organisation logo (stored in R2).
ALTER TABLE departments ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0;
ALTER TABLE cameras ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0;
ALTER TABLE organizations ADD COLUMN logo_version TEXT;
