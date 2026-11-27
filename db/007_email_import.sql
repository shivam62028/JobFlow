CREATE TABLE email_import_addresses (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  alias text NOT NULL UNIQUE,
  gmail_code text,
  gmail_link text,
  gmail_expires_at timestamptz
);

CREATE TABLE email_imports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  message_key text NOT NULL,
  subject text NOT NULL,
  company text,
  role text,
  status text NOT NULL CHECK (status IN ('review', 'imported', 'matched', 'dismissed')),
  application_id uuid REFERENCES applications(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, message_key)
);
CREATE INDEX email_imports_recent_idx ON email_imports (user_id, created_at DESC);
CREATE INDEX email_imports_application_idx ON email_imports (application_id);
