-- 0007_v2_login_lockouts.sql: Add persistent per-username login lockout tracking (idempotent)

CREATE TABLE IF NOT EXISTS login_lockouts (
  username text PRIMARY KEY,
  failed_attempts integer NOT NULL DEFAULT 0,
  lockout_count integer NOT NULL DEFAULT 0,
  locked_until timestamptz,
  last_failed_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_login_lockouts_expires_at
  ON login_lockouts(expires_at);
