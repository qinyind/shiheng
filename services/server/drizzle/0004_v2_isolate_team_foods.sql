-- 0004_v2_isolate_team_foods.sql: Enforce per-user isolation on team_foods (idempotent)
UPDATE team_foods SET shared_with_team = false WHERE shared_with_team = true;
