ALTER TABLE users ADD COLUMN email_verified_at timestamptz;

CREATE TABLE signup_challenges (
  email text PRIMARY KEY,
  challenge_hash text NOT NULL,
  code_hash text NOT NULL,
  attempts smallint NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  sent_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);

CREATE INDEX signup_challenges_expiry_idx ON signup_challenges(expires_at);
