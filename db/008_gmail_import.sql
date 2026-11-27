CREATE TABLE gmail_oauth_attempts (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  state_hash text NOT NULL UNIQUE,
  session_hash text NOT NULL REFERENCES sessions(token_hash) ON DELETE CASCADE,
  verifier text NOT NULL,
  expires_at timestamptz NOT NULL
);

CREATE TABLE gmail_connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  email text NOT NULL,
  refresh_token text NOT NULL,
  cursor_at timestamptz NOT NULL DEFAULT now() - interval '7 days',
  scan_until timestamptz,
  page_token text,
  synced_at timestamptz,
  sync_after timestamptz NOT NULL DEFAULT now(),
  sync_error text CHECK (sync_error IN ('reconnect', 'retry'))
);
CREATE INDEX gmail_sync_due_idx ON gmail_connections (sync_after) WHERE sync_error IS DISTINCT FROM 'reconnect';
