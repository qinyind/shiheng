import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { SEED_CANONICAL_FOODS, SEED_YIELD_FACTORS } from "../src/nutritionDomain.mjs";
import {
  DEFAULT_MEAL_PLANS_LIMIT,
  MAX_MEAL_PLANS_PER_USER,
  PostgresRepository,
} from "../src/repository.mjs";
import { createDeviceToken, hashPassword } from "../src/security.mjs";

const databaseURL = String(process.env.DATABASE_URL || "").trim();
if (!databaseURL) {
  throw new Error(
    "DATABASE_URL is required to run PostgreSQL integration tests (npm run test:server:pg).",
  );
}

const runId = randomUUID().slice(0, 8);
const repository = new PostgresRepository(databaseURL);

describe("PostgresRepository integration against PostgreSQL 17", () => {
  before(async () => {
    // Cold initialization: applies 0001..0004 SQL migrations and seeds reference tables.
    await repository.initialize();
  });

  after(async () => {
    await repository.close();
  });

  test("initialize() applies all SQL migrations, seeds reference tables, and is idempotent on repeat calls", async () => {
    // Repeated initialization must succeed without errors or duplicate seed rows.
    await repository.initialize();

    const tablesRes = await repository.pool.query(`
      SELECT tablename
      FROM pg_tables
      WHERE schemaname = 'public'
    `);
    const tableNames = new Set(tablesRes.rows.map((r) => r.tablename));

    for (const expectedTable of [
      "users",
      "device_tokens",
      "profiles",
      "user_memories",
      "day_statuses",
      "meal_logs",
      "meal_items",
      "canonical_foods",
      "cooking_yield_factors",
      "team_foods",
      "meal_templates",
      "weight_logs",
      "remediation_plans",
      "push_subscriptions",
      "reminder_rules",
      "ai_conversations",
      "food_analyses",
      "ai_user_daily_usage",
      "amap_user_daily_usage",
      "weekly_schedules",
      "meal_plans",
      "saved_places",
      "place_dishes",
      "amap_poi_cache",
      "insight_dismissals",
      "login_lockouts",
    ]) {
      assert.ok(tableNames.has(expectedTable), `Expected table ${expectedTable} to exist`);
    }

    // Verify 0003_v2_packaged_servings.sql columns exist on team_foods.
    const colsRes = await repository.pool.query(`
      SELECT column_name
      FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'team_foods'
    `);
    const teamFoodCols = new Set(colsRes.rows.map((r) => r.column_name));
    assert.ok(teamFoodCols.has("serving_unit"), "team_foods.serving_unit column missing");
    assert.ok(teamFoodCols.has("package_net_g"), "team_foods.package_net_g column missing");
    assert.ok(teamFoodCols.has("serving_note"), "team_foods.serving_note column missing");

    // Verify reference tables are seeded cleanly without duplicates after double initialize().
    const [yieldCountRes, canonicalCountRes] = await Promise.all([
      repository.pool.query("SELECT COUNT(*)::int AS cnt FROM cooking_yield_factors"),
      repository.pool.query("SELECT COUNT(*)::int AS cnt FROM canonical_foods"),
    ]);
    assert.equal(yieldCountRes.rows[0].cnt, SEED_YIELD_FACTORS.length);
    assert.equal(canonicalCountRes.rows[0].cnt, SEED_CANONICAL_FOODS.length);
  });

  test("user creation, device authentication, profile, memory, and day status", async () => {
    const passwordHash = await hashPassword("pg-test-pass-123");
    const username = `alice_${runId}`;
    const created = await repository.createUser({
      username,
      displayName: "Alice PG",
      passwordHash,
      timezone: "Asia/Shanghai",
    });

    assert.equal(created.username, username);
    assert.equal(created.displayName, "Alice PG");
    assert.equal("webhookToken" in created, false);

    const byUsername = await repository.findUserByUsername(username.toUpperCase());
    assert.equal(byUsername?.id, created.id);

    const byId = await repository.findUserById(created.id);
    assert.equal(byId?.username, username);

    // Device token creation, authentication, listing, and revocation.
    const rawToken = createDeviceToken();
    const device = await repository.createDevice({
      userID: created.id,
      deviceName: "iPhone 17 Pro",
      token: rawToken,
    });
    const authed = await repository.authenticate(rawToken);
    assert.equal(authed?.userID, created.id);
    assert.equal(authed?.deviceID, device.id);
    assert.equal(authed?.deviceName, "iPhone 17 Pro");

    const devices = await repository.listDevices(created.id);
    assert.equal(devices.length, 1);
    assert.equal(devices[0].deviceID, device.id);

    assert.equal(await repository.revokeDevice(created.id, device.id), true);
    assert.equal(await repository.authenticate(rawToken), null);
    assert.equal((await repository.listDevices(created.id)).length, 0);

    // Profile, memory, and day status persistence.
    const updatedProfile = await repository.updateProfile(created.id, {
      displayName: "Alice Updated",
      weightKg: 61.5,
      goal: "maintain",
      onboardingCompleted: true,
    });
    assert.equal(updatedProfile.displayName, "Alice Updated");
    assert.equal(updatedProfile.weightKg, 61.5);
    assert.equal(updatedProfile.goal, "maintain");
    assert.equal(updatedProfile.onboardingCompleted, true);
    assert.ok(updatedProfile.goalChangedAt);

    const mem = await repository.updateMemory(created.id, "Prefers high-protein lunches");
    assert.equal(mem.summaryText, "Prefers high-protein lunches");
    assert.equal(
      (await repository.getMemory(created.id)).summaryText,
      "Prefers high-protein lunches",
    );

    const ds = await repository.upsertDayStatus(created.id, "2026-05-01", {
      dayType: "training",
      dayStatus: "complete",
      note: "Leg day",
    });
    assert.equal(ds.dayType, "training");
    assert.equal(ds.note, "Leg day");
    const dsList = await repository.getDayStatusesInRange(created.id, "2026-05-01", "2026-05-07");
    assert.equal(dsList.length, 1);
  });

  test("meal and meal_items transactional create, update, range query, and cascade delete", async () => {
    const passwordHash = await hashPassword("pg-meal-pass-123");
    const user = await repository.createUser({
      username: `meals_${runId}`,
      displayName: "Meal Tester",
      passwordHash,
    });

    const created = await repository.createMeal(user.id, {
      logDate: "2026-05-02",
      mealSlot: "lunch",
      title: "Chicken & Rice Bowl",
      source: "manual",
      confidence: "high",
      oilTier: "light",
      rinsed: false,
      totalGrams: 350,
      kcal: 540,
      proteinG: 46,
      carbsG: 62,
      fatG: 11,
      note: "Post-workout",
      items: [
        {
          name: "Grilled Chicken Breast",
          state: "cooked",
          weightBasis: "cooked",
          grams: 150,
          kcal: 248,
          proteinG: 41,
          carbsG: 0,
          fatG: 6,
          source: "manual",
        },
        {
          name: "Steamed White Rice",
          state: "cooked",
          weightBasis: "cooked",
          grams: 200,
          kcal: 292,
          proteinG: 5,
          carbsG: 62,
          fatG: 5,
          source: "manual",
        },
      ],
    });

    assert.ok(created?.id);
    assert.equal(created.items.length, 2);
    assert.equal(created.items[0].name, "Grilled Chicken Breast");
    assert.equal(created.items[1].name, "Steamed White Rice");
    assert.equal(await repository.hasMealLoggedForSlot(user.id, "2026-05-02", "lunch"), true);
    assert.equal(await repository.hasMealLoggedForSlot(user.id, "2026-05-02", "dinner"), false);

    // Transactional update replacing items.
    const updated = await repository.updateMeal(user.id, created.id, {
      title: "Updated Salmon Bowl",
      totalGrams: 220,
      kcal: 420,
      proteinG: 36,
      carbsG: 30,
      fatG: 16,
      items: [
        {
          name: "Pan-Seared Salmon",
          state: "cooked",
          weightBasis: "cooked",
          grams: 220,
          kcal: 420,
          proteinG: 36,
          carbsG: 30,
          fatG: 16,
          source: "manual",
        },
      ],
    });
    assert.equal(updated.title, "Updated Salmon Bowl");
    assert.equal(updated.items.length, 1);
    assert.equal(updated.items[0].name, "Pan-Seared Salmon");

    const byDate = await repository.listMealsByDate(user.id, "2026-05-02");
    assert.equal(byDate.length, 1);
    assert.equal(byDate[0].id, created.id);

    // Delete meal and verify meal_items cascade cleanly.
    assert.equal(await repository.deleteMeal(user.id, created.id), true);
    assert.equal(await repository.getMealById(user.id, created.id), null);
    const orphanItems = await repository.pool.query(
      "SELECT COUNT(*)::int AS cnt FROM meal_items WHERE meal_log_id = $1",
      [created.id],
    );
    assert.equal(orphanItems.rows[0].cnt, 0);
  });

  test("team_foods packaged serving fields, barcode lookup, pg_trgm searchFoods, and weight_logs", async () => {
    const passwordHash = await hashPassword("pg-food-pass-123");
    const user = await repository.createUser({
      username: `foods_${runId}`,
      displayName: "Food Tester",
      passwordHash,
    });

    const barcode = `6900000${runId}`;
    const createdFood = await repository.createTeamFood(user.id, {
      name: `高蛋白希腊酸奶_${runId}`,
      brand: "简爱",
      barcode,
      state: "ready_to_eat",
      servingSizeG: 135,
      servingUnit: "杯",
      packageNetG: 540,
      servingNote: "一提4杯，每杯135g",
      kcalPer100g: 98,
      proteinPer100g: 9.2,
      carbsPer100g: 6.5,
      fatPer100g: 3.8,
    });

    assert.equal(createdFood.servingUnit, "杯");
    assert.equal(createdFood.packageNetG, 540);
    assert.equal(createdFood.servingNote, "一提4杯，每杯135g");
    assert.equal(createdFood.sharedWithTeam, false);

    const fetched = await repository.getTeamFoodById(user.id, createdFood.id);
    assert.equal(fetched?.servingUnit, "杯");
    assert.equal(fetched?.packageNetG, 540);
    assert.equal(fetched?.servingNote, "一提4杯，每杯135g");

    const byBarcode = await repository.findFoodByBarcode(user.id, barcode);
    assert.equal(byBarcode?.id, createdFood.id);

    const updatedFood = await repository.updateTeamFood(user.id, createdFood.id, {
      servingUnit: "瓶",
      packageNetG: 400,
      servingNote: "2瓶装",
    });
    assert.equal(updatedFood?.servingUnit, "瓶");
    assert.equal(updatedFood?.packageNetG, 400);
    assert.equal(updatedFood?.servingNote, "2瓶装");

    // Verify searchFoods exercises both team_foods and pg_trgm canonical_foods queries.
    const teamSearch = await repository.searchFoods(user.id, { q: `希腊酸奶_${runId}` });
    assert.ok(teamSearch.some((f) => f.id === createdFood.id));

    const canonicalSearch = await repository.searchFoods(user.id, { q: "鸡胸肉" });
    assert.ok(
      canonicalSearch.length > 0,
      "Expected canonical_foods pg_trgm search to return matches",
    );

    // Verify 0004_v2_isolate_team_foods.sql resets shared_with_team to false on re-initialize().
    await repository.pool.query("UPDATE team_foods SET shared_with_team = true WHERE id = $1", [
      createdFood.id,
    ]);
    await repository.initialize();
    const afterReinit = await repository.getTeamFoodById(user.id, createdFood.id);
    assert.equal(afterReinit?.sharedWithTeam, false);

    // Weight logs upsert + conflict update + profile weight sync.
    const w1 = await repository.upsertWeightLog(user.id, {
      logDate: "2026-05-01",
      weightKg: 71.4,
      bodyFatPct: 16.5,
      source: "manual",
      note: "Morning",
    });
    assert.equal(w1.weightKg, 71.4);

    const w1Updated = await repository.upsertWeightLog(user.id, {
      logDate: "2026-05-01",
      weightKg: 71.1,
      bodyFatPct: 16.2,
      source: "manual",
      note: "Corrected",
    });
    assert.equal(w1Updated.weightKg, 71.1);
    assert.equal(w1Updated.note, "Corrected");

    await repository.upsertWeightLog(user.id, {
      logDate: "2026-05-03",
      weightKg: 70.8,
      source: "apple_health_shortcut",
    });
    const weights = await repository.listWeightLogs(user.id, {
      startDate: "2026-05-01",
      endDate: "2026-05-05",
    });
    assert.equal(weights.length, 2);
    assert.equal(weights[0].weightKg, 71.1);
    assert.equal(weights[1].weightKg, 70.8);
    assert.equal(weights[1].source, "apple_health_shortcut");
    assert.equal((await repository.getProfile(user.id)).weightKg, 70.8);

    assert.equal(await repository.deleteTeamFood(user.id, createdFood.id), true);
    assert.equal(await repository.getTeamFoodById(user.id, createdFood.id), null);
  });

  test("Phase 2 tables: weekly_schedules, meal_plans, saved_places, place_dishes, amap_poi_cache, insight_dismissals", async () => {
    const passwordHash = await hashPassword("pg-phase2-pass-123");
    const user = await repository.createUser({
      username: `phase2_${runId}`,
      displayName: "Phase2 Tester",
      passwordHash,
    });

    // weekly_schedules
    const sched1 = await repository.upsertWeeklySchedule(user.id, {
      planDate: "2026-05-04",
      dayType: "training",
      eventType: "feast",
      bufferKcal: 300,
      note: "Team dinner",
    });
    assert.equal(sched1.dayType, "training");
    assert.equal(sched1.eventType, "feast");
    assert.equal(sched1.bufferKcal, 300);

    const schedUpdated = await repository.upsertWeeklySchedule(user.id, {
      planDate: "2026-05-04",
      bufferKcal: 250,
      note: "Updated dinner",
    });
    assert.equal(schedUpdated.bufferKcal, 250);
    assert.equal(schedUpdated.note, "Updated dinner");
    assert.equal(
      (await repository.listWeeklySchedules(user.id, "2026-05-01", "2026-05-10")).length,
      1,
    );

    // meal_plans
    const plan = await repository.createMealPlan(user.id, {
      weekStartDate: "2026-05-04",
      title: "High-Protein Cut Week",
      summary: "1800 kcal/day",
      preferences: { highProtein: true },
      days: [{ date: "2026-05-04", meals: [] }],
      groceryList: [{ name: "Chicken Breast", rawGrams: 1000, checked: false }],
    });
    assert.equal(plan.title, "High-Protein Cut Week");
    assert.equal(
      (await repository.listMealPlans(user.id, { weekStartDate: "2026-05-04" })).length,
      1,
    );

    const updatedPlan = await repository.updateMealPlanGrocery(user.id, plan.id, [
      { name: "Chicken Breast", rawGrams: 1000, checked: true },
    ]);
    assert.equal(updatedPlan?.groceryList[0].checked, true);
    assert.equal(
      (await repository.getMealPlanById(user.id, plan.id))?.groceryList[0].checked,
      true,
    );

    // saved_places & place_dishes
    const poiId = `B000A83${runId}`;
    const place = await repository.upsertSavedPlace(user.id, {
      poiId,
      name: "Clean Poke Bowl",
      category: "轻食沙拉",
      address: "北京市朝阳区测试路1号",
      lat: 39.9123,
      lng: 116.4567,
      avgCostCny: 48,
      fitnessScore: 92,
      oilRating: "light",
      note: "Great salmon bowl",
    });
    assert.equal(place?.poiId, poiId);
    assert.equal(place?.visitCount, 1);

    const visited = await repository.incrementSavedPlaceVisit(user.id, poiId);
    assert.equal(visited?.visitCount, 2);

    const dish = await repository.addPlaceDish(user.id, poiId, {
      name: "Double Salmon Poke",
      grams: 320,
      kcal: 510,
      proteinG: 42,
      carbsG: 48,
      fatG: 15,
      oilNote: "Sauce on the side",
    });
    assert.ok(dish?.id);
    assert.equal(
      (await repository.getPlaceDishById(user.id, poiId, dish.id))?.name,
      "Double Salmon Poke",
    );

    const places = await repository.listSavedPlaces(user.id);
    assert.equal(places.length, 1);
    assert.equal(places[0].dishes.length, 1);

    assert.equal(await repository.deletePlaceDish(user.id, poiId, dish.id), true);
    assert.equal(await repository.getPlaceDishById(user.id, poiId, dish.id), null);
    assert.equal(await repository.deleteSavedPlace(user.id, poiId), true);
    assert.equal(await repository.getSavedPlaceByPoiId(user.id, poiId), null);

    // amap_user_daily_usage (separate from AI quota)
    const amapQ1 = await repository.consumeAmapQuota(user.id, 2);
    assert.equal(amapQ1.allowed, true);
    assert.equal(amapQ1.usedToday, 1);
    const amapQ2 = await repository.consumeAmapQuota(user.id, 2);
    assert.equal(amapQ2.allowed, true);
    assert.equal(amapQ2.usedToday, 2);
    const amapQ3 = await repository.consumeAmapQuota(user.id, 2);
    assert.equal(amapQ3.allowed, false);
    assert.equal(amapQ3.remaining, 0);
    assert.equal((await repository.peekAmapQuota(user.id, 2)).usedToday, 2);
    assert.equal((await repository.peekAIQuota(user.id, 10)).usedToday, 0);

    // amap_poi_cache (TTL pruning & max entries cap)
    const cacheKey = `wx4g0b:${runId}`;
    await repository.saveAmapPoiCache(cacheKey, {
      latGcj: 39.91,
      lngGcj: 116.45,
      pois: [{ id: poiId, name: "Clean Poke Bowl" }],
      ttlHours: 24,
    });
    const cacheHit = await repository.getAmapPoiCache(cacheKey);
    assert.equal(cacheHit?.pois.length, 1);
    assert.equal(cacheHit?.pois[0].id, poiId);

    const futureTime = new Date(Date.now() + 25 * 3_600_000);
    assert.equal(await repository.getAmapPoiCache(cacheKey, futureTime), null);
    const remainingExpired = await repository.pool.query(
      "SELECT COUNT(*)::int AS cnt FROM amap_poi_cache WHERE cache_key = $1",
      [cacheKey],
    );
    assert.equal(remainingExpired.rows[0].cnt, 0);

    // insight_dismissals
    const weekKey = "2026-W19";
    assert.equal(await repository.isInsightDismissed(user.id, weekKey), false);
    const dismissed = await repository.dismissInsight(user.id, weekKey);
    assert.equal(dismissed.weekKey, weekKey);
    assert.equal(await repository.isInsightDismissed(user.id, weekKey), true);
    // Idempotent conflict update on repeated dismissal.
    await repository.dismissInsight(user.id, weekKey);
    assert.equal(await repository.isInsightDismissed(user.id, weekKey), true);
  });

  test("exportUserData and strict cross-user user_id isolation across tables", async () => {
    const passwordHash = await hashPassword("pg-iso-pass-123");
    const alice = await repository.createUser({
      username: `iso_alice_${runId}`,
      displayName: "Iso Alice",
      passwordHash,
    });
    const bob = await repository.createUser({
      username: `iso_bob_${runId}`,
      displayName: "Iso Bob",
      passwordHash,
    });

    const aliceDevice = await repository.createDevice({
      userID: alice.id,
      deviceName: "Alice Phone",
      token: createDeviceToken(),
    });
    const aliceMeal = await repository.createMeal(alice.id, {
      logDate: "2026-05-06",
      mealSlot: "breakfast",
      title: "Alice Oats",
      source: "manual",
      confidence: "high",
      oilTier: "light",
      totalGrams: 250,
      kcal: 360,
      proteinG: 20,
      carbsG: 50,
      fatG: 8,
      items: [
        {
          name: "Oatmeal",
          state: "cooked",
          weightBasis: "cooked",
          grams: 250,
          kcal: 360,
          proteinG: 20,
          carbsG: 50,
          fatG: 8,
        },
      ],
    });
    const sharedBarcode = `6999999${runId}`;
    const aliceFood = await repository.createTeamFood(alice.id, {
      name: `AliceSecretBar_${runId}`,
      barcode: sharedBarcode,
      servingSizeG: 50,
      servingUnit: "根",
      packageNetG: 300,
      servingNote: "6根/盒",
      kcalPer100g: 380,
      proteinPer100g: 30,
      carbsPer100g: 40,
      fatPer100g: 10,
    });
    await repository.upsertWeightLog(alice.id, {
      logDate: "2026-05-06",
      weightKg: 58.5,
    });
    await repository.upsertWeeklySchedule(alice.id, {
      planDate: "2026-05-06",
      dayType: "training",
      eventType: "normal",
      bufferKcal: 0,
    });
    const alicePlan = await repository.createMealPlan(alice.id, {
      weekStartDate: "2026-05-04",
      title: "Alice Plan",
      days: [],
      groceryList: [],
    });
    const alicePoi = `POI_ALICE_${runId}`;
    await repository.upsertSavedPlace(alice.id, {
      poiId: alicePoi,
      name: "Alice Salad Bar",
      lat: 31.23,
      lng: 121.47,
    });
    const aliceDish = await repository.addPlaceDish(alice.id, alicePoi, {
      name: "Alice Tuna Salad",
      grams: 280,
      kcal: 390,
      proteinG: 35,
      carbsG: 20,
      fatG: 18,
    });
    await repository.dismissInsight(alice.id, "2026-W20");

    // Verify Bob cannot read, modify, or delete any of Alice's records.
    assert.equal(await repository.revokeDevice(bob.id, aliceDevice.id), false);
    assert.equal(await repository.getMealById(bob.id, aliceMeal.id), null);
    assert.equal(await repository.updateMeal(bob.id, aliceMeal.id, { title: "Hijacked" }), null);
    assert.equal(await repository.deleteMeal(bob.id, aliceMeal.id), false);
    assert.equal((await repository.listMealsByDate(bob.id, "2026-05-06")).length, 0);

    assert.equal(await repository.getTeamFoodById(bob.id, aliceFood.id), null);
    assert.equal(await repository.findFoodByBarcode(bob.id, sharedBarcode), null);
    assert.equal(await repository.updateTeamFood(bob.id, aliceFood.id, { name: "Hijacked" }), null);
    assert.equal(await repository.deleteTeamFood(bob.id, aliceFood.id), false);
    const bobSearch = await repository.searchFoods(bob.id, { q: `AliceSecretBar_${runId}` });
    assert.equal(
      bobSearch.some((f) => f.id === aliceFood.id),
      false,
    );

    assert.equal((await repository.listWeightLogs(bob.id)).length, 0);
    assert.equal(await repository.getWeeklySchedule(bob.id, "2026-05-06"), null);
    assert.equal(await repository.getMealPlanById(bob.id, alicePlan.id), null);
    assert.equal(await repository.updateMealPlanGrocery(bob.id, alicePlan.id, []), null);
    assert.equal(await repository.getSavedPlaceByPoiId(bob.id, alicePoi), null);
    assert.equal(await repository.getPlaceDishById(bob.id, alicePoi, aliceDish.id), null);
    assert.equal(await repository.deletePlaceDish(bob.id, alicePoi, aliceDish.id), false);
    assert.equal(await repository.deleteSavedPlace(bob.id, alicePoi), false);
    assert.equal(await repository.isInsightDismissed(bob.id, "2026-W20"), false);

    // Verify exportUserData returns complete user-scoped data and zero cross-user leakage.
    const aliceExport = await repository.exportUserData(alice.id);
    assert.equal(aliceExport.version, "2.0.0");
    assert.equal(aliceExport.user?.id, alice.id);
    assert.equal(aliceExport.meals.length, 1);
    assert.equal(aliceExport.meals[0].id, aliceMeal.id);
    assert.equal(aliceExport.teamFoods.length, 1);
    assert.equal(aliceExport.teamFoods[0].servingUnit, "根");
    assert.equal(aliceExport.weightLogs.length, 1);
    assert.equal(aliceExport.weeklySchedules.length, 1);
    assert.equal(aliceExport.mealPlans.length, 1);
    assert.equal(aliceExport.savedPlaces.length, 1);
    assert.equal(aliceExport.savedPlaces[0].dishes.length, 1);

    const bobExport = await repository.exportUserData(bob.id);
    assert.equal(bobExport.user?.id, bob.id);
    assert.equal(bobExport.meals.length, 0);
    assert.equal(bobExport.teamFoods.length, 0);
    assert.equal(bobExport.weightLogs.length, 0);
    assert.equal(bobExport.weeklySchedules.length, 0);
    assert.equal(bobExport.mealPlans.length, 0);
    assert.equal(bobExport.savedPlaces.length, 0);
  });

  test("device token expiration, idle timeout, active device cap, push device binding, and bulk revocation", async () => {
    // Verify 0006 migration columns exist
    const dtCols = await repository.pool.query(`
      SELECT column_name, is_nullable
      FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'device_tokens' AND column_name = 'expires_at'
    `);
    assert.equal(dtCols.rows.length, 1);
    assert.equal(dtCols.rows[0].is_nullable, "NO");

    const psCols = await repository.pool.query(`
      SELECT column_name
      FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'push_subscriptions' AND column_name = 'device_id'
    `);
    assert.equal(psCols.rows.length, 1);

    const passwordHash = await hashPassword("pg-token-sec-123");
    const user = await repository.createUser({
      username: `tokensec_${runId}`,
      displayName: "Token Security PG",
      passwordHash,
      timezone: "Asia/Shanghai",
    });

    // 1. Absolute expiration & idle timeout
    const tok1 = createDeviceToken();
    const dev1 = await repository.createDevice({
      userID: user.id,
      deviceName: "Device 1",
      token: tok1,
    });
    assert.ok(dev1.expiresAt);
    assert.ok(await repository.authenticate(tok1));

    // Set last_used_at to 15 days ago -> rejected by 14-day idle timeout
    await repository.pool.query(
      "UPDATE device_tokens SET last_used_at = now() - interval '15 days' WHERE id = $1",
      [dev1.id],
    );
    assert.equal(await repository.authenticate(tok1), null);

    // Restore last_used_at, expire expires_at -> rejected by absolute expiration
    await repository.pool.query(
      "UPDATE device_tokens SET last_used_at = now(), expires_at = now() - interval '1 minute' WHERE id = $1",
      [dev1.id],
    );
    assert.equal(await repository.authenticate(tok1), null);

    // 2. Active device cap enforcement (cap = 2 -> oldest revoked on 3rd login)
    const capTokens = [];
    const capDevices = [];
    for (let i = 1; i <= 3; i += 1) {
      const t = createDeviceToken();
      const d = await repository.createDevice({
        userID: user.id,
        deviceName: `Cap Device ${i}`,
        token: t,
        maxActiveDevices: 2,
        now: new Date(Date.now() + i * 1_000),
      });
      capTokens.push(t);
      capDevices.push(d);
    }
    assert.equal(await repository.authenticate(capTokens[0]), null);
    assert.ok(await repository.authenticate(capTokens[1]));
    assert.ok(await repository.authenticate(capTokens[2]));

    // 3. Push subscription device binding + single-device cleanup + bulk logout-all
    await repository.upsertPushSubscription(user.id, {
      endpoint: `https://fcm.googleapis.com/fcm/send/pg-${runId}-dev2`,
      p256dh: "p256dh-2",
      auth: "auth-2",
      deviceId: capDevices[1].id,
    });
    await repository.upsertPushSubscription(user.id, {
      endpoint: `https://fcm.googleapis.com/fcm/send/pg-${runId}-dev3`,
      p256dh: "p256dh-3",
      auth: "auth-3",
      deviceId: capDevices[2].id,
    });

    const deletedSingle = await repository.deletePushSubscriptionsForDevice(user.id, {
      deviceID: capDevices[1].id,
    });
    assert.equal(deletedSingle, 1);
    const afterSingle = await repository.listPushSubscriptions(user.id);
    assert.equal(afterSingle.length, 1);
    assert.equal(afterSingle[0].deviceId, capDevices[2].id);

    const revokedCount = await repository.revokeAllDevices(user.id);
    assert.ok(revokedCount >= 2);
    const deletedAll = await repository.deleteAllPushSubscriptions(user.id);
    assert.equal(deletedAll, 1);
    assert.equal(await repository.authenticate(capTokens[1]), null);
    assert.equal(await repository.authenticate(capTokens[2]), null);
    assert.equal((await repository.listPushSubscriptions(user.id)).length, 0);
  });

  test("searchFoods escapes %, _, \\ wildcards and createMealPlan enforces per-user cap with listMealPlans limit", async () => {
    const passwordHash = await hashPassword("pg-bounds-pass-123");
    const user = await repository.createUser({
      username: `bounds_${runId}`,
      displayName: "Bounds Tester",
      passwordHash,
    });
    const otherUser = await repository.createUser({
      username: `bounds_other_${runId}`,
      displayName: "Other Bounds Tester",
      passwordHash,
    });

    await repository.createTeamFood(user.id, {
      name: `NormalOats_${runId}`,
      brand: "Farm",
      state: "ready_to_eat",
      kcalPer100g: 350,
      proteinPer100g: 12,
      carbsPer100g: 60,
      fatPer100g: 6,
    });
    await repository.createTeamFood(user.id, {
      name: `Literal100%_Match_${runId}`,
      brand: "Exact_Brand",
      state: "ready_to_eat",
      kcalPer100g: 360,
      proteinPer100g: 13,
      carbsPer100g: 61,
      fatPer100g: 7,
    });

    const pctMatches = await repository.searchFoods(user.id, { q: "%" });
    assert.deepEqual(
      pctMatches.map((f) => f.name),
      [`Literal100%_Match_${runId}`],
    );

    const underscoreMatches = await repository.searchFoods(user.id, { q: `100%_Match_${runId}` });
    assert.deepEqual(
      underscoreMatches.map((f) => f.name),
      [`Literal100%_Match_${runId}`],
    );

    for (let i = 0; i < MAX_MEAL_PLANS_PER_USER; i += 1) {
      await repository.createMealPlan(user.id, {
        weekStartDate: "2026-05-04",
        title: `PG Plan ${i + 1}`,
        days: [],
        groceryList: [],
      });
    }

    await assert.rejects(
      () =>
        repository.createMealPlan(user.id, {
          weekStartDate: "2026-05-04",
          title: "PG Plan 51",
          days: [],
          groceryList: [],
        }),
      (err) => err.statusCode === 422 && err.code === "MEAL_PLAN_LIMIT_EXCEEDED",
    );

    const otherPlan = await repository.createMealPlan(otherUser.id, {
      weekStartDate: "2026-05-04",
      title: "Other User Plan",
      days: [],
      groceryList: [],
    });
    assert.ok(otherPlan.id);

    const defaultPlans = await repository.listMealPlans(user.id);
    assert.equal(defaultPlans.length, DEFAULT_MEAL_PLANS_LIMIT);
    const limitedPlans = await repository.listMealPlans(user.id, { limit: 7 });
    assert.equal(limitedPlans.length, 7);
  });

  test("login_lockouts atomic progressive lockout, persistence across repository reconnect, reset, and pruning", async () => {
    const username = `lockout_${runId}`;
    const staleUsername = `lockout_stale_${runId}`;
    const t0 = new Date("2026-06-01T10:00:00.000Z");

    // Clean slate
    await repository.clearLoginLockout(username);
    await repository.clearLoginLockout(staleUsername);

    // Failures 1..4 do not lock
    for (let i = 1; i <= 4; i += 1) {
      const state = await repository.recordLoginFailure(username.toUpperCase(), {
        now: t0,
        threshold: 5,
        baseCooldownMs: 300_000,
        maxCooldownMs: 3_600_000,
        windowMs: 86_400_000,
      });
      assert.equal(state.username, username);
      assert.equal(state.failedAttempts, i);
      assert.equal(state.lockoutCount, 0);
      assert.equal(state.lockedUntil, null);
    }

    // 5th failure triggers 5-minute lockout
    const locked1 = await repository.recordLoginFailure(username, {
      now: t0,
      threshold: 5,
      baseCooldownMs: 300_000,
      maxCooldownMs: 3_600_000,
      windowMs: 86_400_000,
    });
    assert.equal(locked1.failedAttempts, 5);
    assert.equal(locked1.lockoutCount, 1);
    assert.equal(
      new Date(locked1.lockedUntil).getTime() - t0.getTime(),
      300_000,
      "First lockout should be 5 minutes",
    );

    // Calling recordLoginFailure while actively locked is idempotent (does not double-increment)
    const duringLock = await repository.recordLoginFailure(username, {
      now: new Date(t0.getTime() + 60_000),
      threshold: 5,
      baseCooldownMs: 300_000,
      maxCooldownMs: 3_600_000,
      windowMs: 86_400_000,
    });
    assert.equal(duringLock.lockoutCount, 1);
    assert.equal(duringLock.lockedUntil, locked1.lockedUntil);

    // Verify persistence across a fresh PostgresRepository connection (simulated restart)
    const reconnectedRepo = new PostgresRepository(databaseURL);
    try {
      const persisted = await reconnectedRepo.getLoginLockout(username, {
        now: new Date(t0.getTime() + 60_000),
      });
      assert.ok(persisted);
      assert.equal(persisted.lockoutCount, 1);
      assert.equal(persisted.lockedUntil, locked1.lockedUntil);
    } finally {
      await reconnectedRepo.close();
    }

    // After 5-minute cooldown expires, next failure doubles cooldown to 10 minutes
    const tAfter1 = new Date(t0.getTime() + 301_000);
    const locked2 = await repository.recordLoginFailure(username, {
      now: tAfter1,
      threshold: 5,
      baseCooldownMs: 300_000,
      maxCooldownMs: 3_600_000,
      windowMs: 86_400_000,
    });
    assert.equal(locked2.lockoutCount, 2);
    assert.equal(
      new Date(locked2.lockedUntil).getTime() - tAfter1.getTime(),
      600_000,
      "Second lockout should double to 10 minutes",
    );

    // Clear resets immediately
    assert.equal(await repository.clearLoginLockout(username), true);
    assert.equal(await repository.getLoginLockout(username, { now: tAfter1 }), null);

    // Prune removes expired rows only
    await repository.recordLoginFailure(staleUsername, {
      now: new Date("2025-01-01T00:00:00.000Z"),
      windowMs: 60_000,
    });
    const pruned = await repository.pruneExpiredLoginLockouts({
      now: new Date("2025-01-01T00:05:00.000Z"),
    });
    assert.ok(pruned >= 1);
    assert.equal(
      await repository.getLoginLockout(staleUsername, {
        now: new Date("2025-01-01T00:00:30.000Z"),
      }),
      null,
    );
  });
});
