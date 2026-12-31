-- 0005_v2_amap_daily_usage.sql: Dedicated per-user daily AMap upstream cache-miss quota counter (idempotent)
CREATE TABLE IF NOT EXISTS amap_user_daily_usage (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  usage_date text NOT NULL,
  request_count integer NOT NULL CHECK (request_count >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, usage_date)
);
