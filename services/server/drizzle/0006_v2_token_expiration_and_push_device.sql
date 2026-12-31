-- 0006_v2_token_expiration_and_push_device.sql: Add device token expiration and push subscription device binding (idempotent)

ALTER TABLE device_tokens
  ADD COLUMN IF NOT EXISTS expires_at timestamptz;

UPDATE device_tokens
SET expires_at = now() + interval '30 days'
WHERE expires_at IS NULL;

ALTER TABLE device_tokens
  ALTER COLUMN expires_at SET DEFAULT (now() + interval '30 days');

ALTER TABLE device_tokens
  ALTER COLUMN expires_at SET NOT NULL;

CREATE INDEX IF NOT EXISTS idx_device_tokens_user_active
  ON device_tokens(user_id, created_at)
  WHERE revoked_at IS NULL;

ALTER TABLE push_subscriptions
  ADD COLUMN IF NOT EXISTS device_id uuid REFERENCES device_tokens(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user_device
  ON push_subscriptions(user_id, device_id)
  WHERE device_id IS NOT NULL;
