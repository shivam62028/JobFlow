CREATE TABLE IF NOT EXISTS activity_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES users(id) ON DELETE CASCADE,
  actor_email text NOT NULL,
  action text NOT NULL,
  resource_type text,
  resource_id uuid,
  request_path text NOT NULL,
  response_status integer NOT NULL,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  ip_hash text,
  user_agent text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS activity_events_created_idx
  ON activity_events(created_at DESC);
CREATE INDEX IF NOT EXISTS activity_events_user_created_idx
  ON activity_events(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS activity_events_action_created_idx
  ON activity_events(action, created_at DESC);
