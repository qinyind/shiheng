-- 食衡 Meal Meter v2 — PostgreSQL 17 Initial Schema
-- Note: No invite_codes table and no public signup; users are provisioned via src/cli-create-user.mjs.

CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY,
  username text NOT NULL UNIQUE,
  display_name text NOT NULL,
  password_hash text NOT NULL,
  webhook_token text NOT NULL,
  webhook_token_hash text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS device_tokens (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_name text NOT NULL,
  token_hash text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);
CREATE INDEX IF NOT EXISTS idx_device_tokens_user_created ON device_tokens(user_id, created_at);

CREATE TABLE IF NOT EXISTS profiles (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  sex text NOT NULL DEFAULT 'male',
  age integer NOT NULL DEFAULT 28,
  height_cm double precision NOT NULL DEFAULT 175,
  weight_kg double precision NOT NULL DEFAULT 72,
  body_fat_pct double precision,
  activity_level text NOT NULL DEFAULT 'moderate',
  goal text NOT NULL DEFAULT 'cut',
  goal_rate_pct double precision NOT NULL DEFAULT -18,
  bmr_formula text NOT NULL DEFAULT 'mifflin_st_jeor',
  training_day_carb_split boolean NOT NULL DEFAULT true,
  protein_g_per_kg double precision NOT NULL DEFAULT 2.0,
  fat_g_per_kg double precision NOT NULL DEFAULT 0.75,
  current_tdee_kcal double precision,
  goal_changed_at timestamptz,
  timezone text NOT NULL DEFAULT 'Asia/Shanghai',
  onboarding_completed boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS user_memories (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  content text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS weight_logs (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  log_date text NOT NULL,
  weight_kg double precision NOT NULL,
  body_fat_pct double precision,
  source text NOT NULL DEFAULT 'manual',
  note text NOT NULL DEFAULT '',
  measured_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(user_id, log_date)
);
CREATE INDEX IF NOT EXISTS idx_weight_logs_user_date ON weight_logs(user_id, log_date DESC);

CREATE TABLE IF NOT EXISTS canonical_foods (
  id uuid PRIMARY KEY,
  name text NOT NULL,
  aliases jsonb NOT NULL DEFAULT '[]'::jsonb,
  category text NOT NULL DEFAULT 'other',
  state text NOT NULL,
  edible_pct double precision NOT NULL DEFAULT 100,
  porosity_class text NOT NULL DEFAULT 'medium',
  kcal_per_100g double precision NOT NULL,
  protein_per_100g double precision NOT NULL,
  carbs_per_100g double precision NOT NULL,
  fat_per_100g double precision NOT NULL,
  fiber_per_100g double precision NOT NULL DEFAULT 0,
  sodium_mg_per_100g double precision NOT NULL DEFAULT 0,
  source text NOT NULL,
  tier integer NOT NULL DEFAULT 1,
  source_code text,
  yield_category text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_canonical_foods_name_trgm ON canonical_foods USING gin (name gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_canonical_foods_state_tier ON canonical_foods(state, tier);

CREATE TABLE IF NOT EXISTS cooking_yield_factors (
  id uuid PRIMARY KEY,
  category text NOT NULL,
  label text NOT NULL,
  from_state text NOT NULL DEFAULT 'raw',
  to_state text NOT NULL,
  yield_factor double precision NOT NULL,
  source text NOT NULL DEFAULT 'Bognar 2002 / USDA Cooking Yields',
  UNIQUE(category, from_state, to_state)
);

CREATE TABLE IF NOT EXISTS team_foods (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name text NOT NULL,
  brand text NOT NULL DEFAULT '',
  barcode text,
  state text NOT NULL DEFAULT 'ready_to_eat',
  edible_pct double precision NOT NULL DEFAULT 100,
  porosity_class text NOT NULL DEFAULT 'none',
  serving_size_g double precision NOT NULL DEFAULT 100,
  kcal_per_100g double precision NOT NULL,
  protein_per_100g double precision NOT NULL,
  carbs_per_100g double precision NOT NULL,
  fat_per_100g double precision NOT NULL,
  fiber_per_100g double precision NOT NULL DEFAULT 0,
  sodium_mg_per_100g double precision NOT NULL DEFAULT 0,
  source text NOT NULL DEFAULT 'user_custom',
  shared_with_team boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_team_foods_user_name ON team_foods(user_id, name);
CREATE INDEX IF NOT EXISTS idx_team_foods_barcode ON team_foods(barcode) WHERE barcode IS NOT NULL;

CREATE TABLE IF NOT EXISTS day_statuses (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  log_date text NOT NULL,
  day_type text NOT NULL DEFAULT 'rest',
  day_status text NOT NULL DEFAULT 'complete',
  note text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, log_date)
);

CREATE TABLE IF NOT EXISTS meal_logs (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  log_date text NOT NULL,
  meal_slot text NOT NULL DEFAULT 'lunch',
  title text NOT NULL,
  logged_at timestamptz NOT NULL DEFAULT now(),
  source text NOT NULL DEFAULT 'manual',
  confidence text NOT NULL DEFAULT 'high',
  oil_tier text NOT NULL DEFAULT 'normal',
  rinsed boolean NOT NULL DEFAULT false,
  total_grams double precision NOT NULL DEFAULT 0,
  total_kcal double precision NOT NULL DEFAULT 0,
  total_protein double precision NOT NULL DEFAULT 0,
  total_carbs double precision NOT NULL DEFAULT 0,
  total_fat double precision NOT NULL DEFAULT 0,
  note text NOT NULL DEFAULT '',
  photo_url text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_meal_logs_user_date ON meal_logs(user_id, log_date, logged_at);

CREATE TABLE IF NOT EXISTS meal_items (
  id uuid PRIMARY KEY,
  meal_log_id uuid NOT NULL REFERENCES meal_logs(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  sort_order integer NOT NULL DEFAULT 0,
  name text NOT NULL,
  food_id uuid,
  food_tier integer,
  state text NOT NULL DEFAULT 'ready_to_eat',
  weight_basis text NOT NULL DEFAULT 'edible',
  grams double precision NOT NULL,
  raw_equiv_grams double precision,
  yield_factor double precision,
  edible_pct double precision NOT NULL DEFAULT 100,
  porosity_class text NOT NULL DEFAULT 'none',
  oil_tier text NOT NULL DEFAULT 'normal',
  rinsed boolean NOT NULL DEFAULT false,
  absorbed_oil_g double precision NOT NULL DEFAULT 0,
  kcal double precision NOT NULL,
  protein double precision NOT NULL,
  carbs double precision NOT NULL,
  fat double precision NOT NULL,
  source text NOT NULL DEFAULT 'manual',
  needs_confirmation boolean NOT NULL DEFAULT false,
  verification_notes jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_meal_items_meal_order ON meal_items(meal_log_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_meal_items_user ON meal_items(user_id);

CREATE TABLE IF NOT EXISTS meal_templates (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name text NOT NULL,
  meal_slot text NOT NULL DEFAULT 'lunch',
  items jsonb NOT NULL DEFAULT '[]'::jsonb,
  total_kcal double precision NOT NULL DEFAULT 0,
  total_protein double precision NOT NULL DEFAULT 0,
  total_carbs double precision NOT NULL DEFAULT 0,
  total_fat double precision NOT NULL DEFAULT 0,
  use_count integer NOT NULL DEFAULT 0,
  last_used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_meal_templates_user_use ON meal_templates(user_id, use_count DESC, updated_at DESC);

CREATE TABLE IF NOT EXISTS remediation_plans (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  trigger_date text NOT NULL,
  excess_kcal double precision NOT NULL,
  option_code text NOT NULL,
  status text NOT NULL DEFAULT 'active',
  daily_adjustments jsonb NOT NULL DEFAULT '[]'::jsonb,
  written_off_kcal double precision NOT NULL DEFAULT 0,
  safety_floors jsonb NOT NULL DEFAULT '{}'::jsonb,
  summary text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_remediation_plans_user_status ON remediation_plans(user_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint text NOT NULL,
  p256dh text NOT NULL,
  auth text NOT NULL,
  user_agent text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  last_sent_at timestamptz,
  UNIQUE(user_id, endpoint)
);

CREATE TABLE IF NOT EXISTS reminder_rules (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT false,
  max_per_day integer NOT NULL DEFAULT 2 CHECK (max_per_day >= 0 AND max_per_day <= 2),
  lunch_time text NOT NULL DEFAULT '12:30',
  dinner_time text NOT NULL DEFAULT '19:00',
  quiet_start text NOT NULL DEFAULT '22:00',
  quiet_end text NOT NULL DEFAULT '08:00',
  skip_if_logged boolean NOT NULL DEFAULT true,
  timezone text NOT NULL DEFAULT 'Asia/Shanghai',
  last_sent_date text,
  sent_count_today integer NOT NULL DEFAULT 0,
  sent_slots_today jsonb NOT NULL DEFAULT '[]'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS ai_conversations (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role text NOT NULL,
  mode text NOT NULL DEFAULT 'chat',
  content text NOT NULL,
  card_payload jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ai_conversations_user_created ON ai_conversations(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS food_analyses (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind text NOT NULL DEFAULT 'parse_meal',
  input_hash text NOT NULL,
  result jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(user_id, kind, input_hash)
);

CREATE TABLE IF NOT EXISTS ai_user_daily_usage (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  usage_date text NOT NULL,
  request_count integer NOT NULL CHECK (request_count > 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, usage_date)
);
