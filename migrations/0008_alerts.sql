-- Alerts: what happened when a confirmed violation was raised, and the organisation's email alert switch.
ALTER TABLE events ADD COLUMN alert_siren INTEGER;        -- NULL = no alert (photo, video, older events); 1 = sounded; 0 = muted
ALTER TABLE events ADD COLUMN alert_email TEXT;           -- NULL = no alert; 'off' | 'pending' | 'sent' | 'failed'
ALTER TABLE events ADD COLUMN alert_email_error TEXT;
ALTER TABLE organizations ADD COLUMN email_alerts INTEGER NOT NULL DEFAULT 0;
