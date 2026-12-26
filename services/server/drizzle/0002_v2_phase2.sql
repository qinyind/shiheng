-- 食衡 Meal Meter v2 — Phase 2 Incremental Migration (Idempotent & Backwards-Compatible)
-- All user business tables enforce user_id isolation; amap_poi_cache is a non-PII geo cache.

CREATE TABLE IF NOT EXISTS weekly_schedules (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  plan_date text NOT NULL,
  day_type text NOT NULL DEFAULT 'rest',
  event_type text NOT NULL DEFAULT 'normal',
  buffer_kcal integer NOT NULL DEFAULT 0 CHECK (buffer_kcal >= 0),
  note text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(user_id, plan_date)
);
CREATE INDEX IF NOT EXISTS idx_weekly_schedules_user_date ON weekly_schedules(user_id, plan_date);

CREATE TABLE IF NOT EXISTS meal_plans (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  week_start_date text NOT NULL,
  title text NOT NULL,
  summary text,
  preferences_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  days_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  grocery_list_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_meal_plans_user_week ON meal_plans(user_id, week_start_date DESC, updated_at DESC);

CREATE TABLE IF NOT EXISTS saved_places (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  poi_id text NOT NULL,
  name text NOT NULL,
  category text NOT NULL DEFAULT '',
  address text NOT NULL DEFAULT '',
  lat double precision NOT NULL,
  lng double precision NOT NULL,
  avg_cost_cny double precision,
  business_hours text NOT NULL DEFAULT '',
  fitness_score integer NOT NULL DEFAULT 75,
  oil_rating text NOT NULL DEFAULT 'normal',
  visit_count integer NOT NULL DEFAULT 1,
  note text NOT NULL DEFAULT '',
  last_visited_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(user_id, poi_id)
);
CREATE INDEX IF NOT EXISTS idx_saved_places_user_updated ON saved_places(user_id, visit_count DESC, updated_at DESC);

CREATE TABLE IF NOT EXISTS place_dishes (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  place_id uuid NOT NULL REFERENCES saved_places(id) ON DELETE CASCADE,
  poi_id text NOT NULL,
  name text NOT NULL,
  grams double precision NOT NULL DEFAULT 100,
  kcal double precision NOT NULL,
  protein_g double precision NOT NULL,
  carbs_g double precision NOT NULL,
  fat_g double precision NOT NULL,
  oil_note text NOT NULL DEFAULT '',
  source text NOT NULL DEFAULT 'user_logged',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_place_dishes_user_poi ON place_dishes(user_id, poi_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_place_dishes_place ON place_dishes(place_id);

CREATE TABLE IF NOT EXISTS amap_poi_cache (
  cache_key text PRIMARY KEY,
  lat_gcj double precision NOT NULL,
  lng_gcj double precision NOT NULL,
  pois_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  fetched_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_amap_poi_cache_expires ON amap_poi_cache(expires_at);

CREATE TABLE IF NOT EXISTS insight_dismissals (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  week_key text NOT NULL,
  dismissed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, week_key)
);
