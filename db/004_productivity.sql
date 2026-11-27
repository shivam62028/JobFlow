ALTER TABLE applications ADD COLUMN IF NOT EXISTS is_starred boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS applications_user_starred_idx ON applications(user_id,is_starred,updated_at DESC);
