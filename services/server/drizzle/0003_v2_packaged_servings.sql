-- 0003_v2_packaged_servings.sql: Packaged food serving unit & net weight specs (idempotent)
ALTER TABLE team_foods ADD COLUMN IF NOT EXISTS serving_unit text NOT NULL DEFAULT '份';
ALTER TABLE team_foods ADD COLUMN IF NOT EXISTS package_net_g double precision;
ALTER TABLE team_foods ADD COLUMN IF NOT EXISTS serving_note text;
