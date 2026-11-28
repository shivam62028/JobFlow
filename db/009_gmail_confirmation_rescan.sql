ALTER TABLE gmail_connections ADD COLUMN confirmation_scan_version integer NOT NULL DEFAULT 0;
ALTER TABLE gmail_connections ALTER COLUMN confirmation_scan_version SET DEFAULT 1;
