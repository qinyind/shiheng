import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { parseTrustProxy, readConfig } from "../src/config.mjs";
import { createUserAccount } from "../src/cli-create-user.mjs";
import {
  WEIGHT_LOG_MAX_FUTURE_DAYS,
  WEIGHT_LOG_MAX_PAST_DAYS,
  addDays,
  calculateAbsorbedOil,
  calculateRemediationPreview,
  calculateSafetyFloors,
  calculateTrendAndCalibration,
  calculateYieldConversion,
  estimateBmrKcal,
  isBoundedWeightDate,
  verifyGb28050Label,
  verifyMealItem,
} from "../src/nutritionDomain.mjs";
import { ReminderScheduler } from "../src/reminderScheduler.mjs";
import { MemoryRepository } from "../src/repository.mjs";
import { hashPassword, safeEqual, verifyPassword } from "../src/security.mjs";

test("config 默认值：AI_TIMEOUT_MS=55000、AI_MAX_CONCURRENT=4 与 TRUST_PROXY 解析", () => {
  const cfg = readConfig({});
  assert.equal(cfg.aiTimeoutMs, 55_000);
  assert.equal(cfg.aiMaxConcurrent, 4);
  assert.equal(cfg.aiMaxQueue, 16);
  assert.equal(parseTrustProxy("1"), 1);
  assert.equal(parseTrustProxy("true"), true);
  assert.equal(parseTrustProxy("false"), false);
  assert.throws(() => parseTrustProxy(-1), /TRUST_PROXY/);
});

test("security scrypt 加盐哈希与恒定时间比对", async () => {
  const h1 = await hashPassword("my-secret-pass");
  const h2 = await hashPassword("my-secret-pass");
  assert.notEqual(h1, h2); // unique per-user salt
  assert.equal(await verifyPassword("my-secret-pass", h1), true);
  assert.equal(await verifyPassword("wrong-pass", h1), false);
  assert.equal(safeEqual("abc", "abc"), true);
  assert.equal(safeEqual("abc", "abd"), false);
  assert.equal(safeEqual("abc", "abcd"), false);
});

test("科学引擎：生熟得率折算、二维吸油矩阵与过水乘数、GB 28050 kJ 转换与串列阻断", () => {
  // Yield conversion: 150g cooked chicken breast (YF 0.75) -> 200g raw equivalent
  const yieldConv = calculateYieldConversion({
    grams: 150,
    weightBasis: "edible",
    ediblePct: 100,
    yieldFactor: 0.75,
  });
  assert.equal(yieldConv.rawEquivGrams, 200);

  // As-purchased weight basis: 200g banana with 64% ediblePct -> 128g edible
  const apConv = calculateYieldConversion({
    grams: 200,
    weightBasis: "as_purchased",
    ediblePct: 64,
    yieldFactor: 1,
  });
  assert.equal(apConv.edibleGrams, 128);

  // 2D Oil matrix: calibrated Bognar (2002) sponge stir-fried (14%) normal vs rinsed (0.65x) vs steamed (0%) + 20% saturation cap
  const spongeNormal = calculateAbsorbedOil({
    rawEquivGrams: 100,
    porosityClass: "sponge",
    state: "cooked_stirfried",
    oilTier: "normal",
    rinsed: false,
  });
  const spongeRinsed = calculateAbsorbedOil({
    rawEquivGrams: 100,
    porosityClass: "sponge",
    state: "cooked_stirfried",
    oilTier: "rinsed",
  });
  const spongeSteamed = calculateAbsorbedOil({
    rawEquivGrams: 100,
    porosityClass: "sponge",
    state: "cooked_steamed",
    oilTier: "heavy",
  });
  const friedSpongeHeavy = calculateAbsorbedOil({
    rawEquivGrams: 100,
    porosityClass: "sponge",
    state: "cooked_fried",
    oilTier: "heavy",
  });
  assert.equal(spongeNormal.absorbedOilG, 14);
  assert.equal(spongeRinsed.absorbedOilG, 9.1);
  assert.equal(spongeSteamed.absorbedOilG, 0);
  assert.equal(friedSpongeHeavy.absorbedOilG, 20);

  // GB 28050 auto-detect kJ without explicit unit
  const kjAuto = verifyGb28050Label({
    name: "全麦饼干",
    basis: "per_100g",
    energyValue: 1850,
    energyUnit: "auto",
    proteinG: 10,
    carbsG: 65,
    fatG: 15,
  });
  assert.equal(kjAuto.convertedFromKj, true);
  assert.equal(kjAuto.blocked, false);
  assert.ok(Math.abs(kjAuto.per100g.kcal - 442.2) < 0.2);

  // GB 28050 blocks >105g macro sum (column shift) and >25% Atwater error
  const shifted = verifyGb28050Label({
    name: "错行标签",
    basis: "per_100g",
    energyValue: 500,
    energyUnit: "kcal",
    proteinG: 50,
    carbsG: 60,
    fatG: 10,
  });
  assert.equal(shifted.blocked, true);

  // Hydration & mass-conservation physical gate: catches dry macros mislabeled as cooked_boiled (no hardcoded dish names)
  const dryMislabeledBoiled = verifyMealItem({
    rawItem: {
      name: "鸡蛋面（面饼）",
      state: "cooked_boiled",
      weightBasis: "edible",
      grams: 100,
      porosityClass: "none",
      aiKcal: 350,
      aiProteinG: 11,
      aiCarbsG: 72,
      aiFatG: 1.5,
    },
  });
  assert.equal(dryMislabeledBoiled.needsConfirmation, true);
  assert.ok(dryMislabeledBoiled.verificationNotes.some((n) => n.includes("干物质合计")));

  // Legitimate steamed dense food (mantou ~55g/100g) & boiled fatty pork (~49g/100g) pass cleanly
  const legitMantou = verifyMealItem({
    rawItem: {
      name: "馒头",
      state: "cooked_steamed",
      weightBasis: "edible",
      grams: 100,
      porosityClass: "none",
      aiKcal: 223,
      aiProteinG: 7,
      aiCarbsG: 47,
      aiFatG: 1.1,
    },
  });
  assert.equal(legitMantou.needsConfirmation, false);
});

test("科学引擎：3 种 BMR 公式、IOC 安全底线与动态 TDEE 4 条护栏（含聚餐剔除与阻尼减半）", () => {
  const baseProfile = {
    sex: "male",
    age: 30,
    heightCm: 178,
    weightKg: 75,
    bodyFatPct: 15,
    activityLevel: "moderate",
    goal: "cut",
    goalRatePct: -18,
  };
  const mifflin = estimateBmrKcal({ ...baseProfile, bmrFormula: "mifflin_st_jeor" });
  const tinsley = estimateBmrKcal({ ...baseProfile, bmrFormula: "tinsley_bw" });
  const katch = estimateBmrKcal({ ...baseProfile, bmrFormula: "katch_mcardle" });
  assert.equal(mifflin, 1718);
  assert.equal(tinsley, 1870);
  assert.equal(katch, Math.round(370 + 21.6 * (75 * 0.85)));

  const femaleFloors = calculateSafetyFloors({
    sex: "female",
    age: 26,
    heightCm: 162,
    weightKg: 52,
    bodyFatPct: 24,
    goal: "cut",
  });
  assert.ok(femaleFloors.minKcal >= 1200);
  assert.equal(femaleFloors.minProteinG, Math.round(52 * 1.8));
  assert.equal(femaleFloors.minFatEmergencyG, Math.round(52 * 0.5));

  // Protein rescue only triggers when deficit > 15g
  const noRescue = calculateRemediationPreview({
    profile: baseProfile,
    triggerDate: "2026-12-26",
    excessKcal: 400,
    proteinDeficitG: 12,
  });
  assert.equal(noRescue.proteinRescue, null);

  // 20-day EMA with >2kg outlier Winsorized & dynamic TDEE calibrated after 16 days
  const weightLogs = [];
  const dailyCaloriesByDate = new Map();
  const dailyLowConfCaloriesByDate = new Map();
  const dayStatusesByDate = new Map();
  for (let i = 0; i < 16; i += 1) {
    const day = String(11 + i).padStart(2, "0");
    const date = `2026-12-${day}`;
    // Steady loss from 75.0 -> 74.0, with a single +4kg scale glitch on day 10
    const weight = i === 10 ? 79.0 : 75.0 - i * 0.06;
    weightLogs.push({ logDate: date, weightKg: weight, source: "manual" });
    dailyCaloriesByDate.set(date, 2100);
    dailyLowConfCaloriesByDate.set(date, 1000); // >40% low confidence -> damping lambda halved to 0.10
    dayStatusesByDate.set(date, {
      date,
      dayStatus: i === 12 ? "feast" : "complete",
      dayType: "rest",
    });
  }
  const trend = calculateTrendAndCalibration({
    profile: { ...baseProfile, currentTdeeKcal: 2600 },
    weightLogs,
    dailyCaloriesByDate,
    dailyLowConfCaloriesByDate,
    dayStatusesByDate,
    days: 20,
    todayDate: "2026-12-26",
  });
  const outlierPoint = trend.series.find((p) => p.date === "2026-12-21");
  assert.equal(outlierPoint.winsorized, true);
  assert.equal(trend.calibration.status, "calibrated");
  assert.equal(trend.calibration.dampingLambda, 0.1);
  assert.equal(trend.calibration.excludedDaysLast14d, 1);
  assert.ok(Math.abs(trend.calibration.weeklyDeltaKcal) <= 100);
});

test("isBoundedWeightDate：仅允许近 10 年至明天内的合法日历日期", () => {
  const refToday = "2026-12-26";
  assert.equal(isBoundedWeightDate(refToday, refToday), true);
  assert.equal(isBoundedWeightDate(addDays(refToday, WEIGHT_LOG_MAX_FUTURE_DAYS), refToday), true);
  assert.equal(
    isBoundedWeightDate(addDays(refToday, WEIGHT_LOG_MAX_FUTURE_DAYS + 1), refToday),
    false,
  );
  assert.equal(isBoundedWeightDate(addDays(refToday, -WEIGHT_LOG_MAX_PAST_DAYS), refToday), true);
  assert.equal(
    isBoundedWeightDate(addDays(refToday, -(WEIGHT_LOG_MAX_PAST_DAYS + 1)), refToday),
    false,
  );
  assert.equal(isBoundedWeightDate("0001-01-01", refToday), false);
  assert.equal(isBoundedWeightDate("0100-01-01", refToday), false);
  assert.equal(isBoundedWeightDate("9999-12-31", refToday), false);
  assert.equal(isBoundedWeightDate("2026-02-29", refToday), false);
  assert.equal(isBoundedWeightDate("not-a-date", refToday), false);
});

test("calculateTrendAndCalibration：稀疏/单点/密集历史 EMA、插值、截尾与 TDEE 校准一致性，以及极端日期线性有界执行", () => {
  const profile = {
    sex: "male",
    age: 30,
    heightCm: 175,
    weightKg: 75,
    activityLevel: "moderate",
    goal: "cut",
    timezone: "Asia/Shanghai",
    currentTdeeKcal: 2500,
  };

  // 1. Sparse history with linear interpolation & >±2kg Winsorization
  const sparse = calculateTrendAndCalibration({
    profile,
    weightLogs: [
      { logDate: "2026-12-20", weightKg: 75.0, source: "manual" },
      // 2026-12-21 missing -> linearly interpolated to 74.8
      { logDate: "2026-12-22", weightKg: 74.6, source: "manual" },
      // 2026-12-23 +3.6kg spike -> Winsorized
      { logDate: "2026-12-23", weightKg: 78.2, source: "manual" },
    ],
    days: 7,
    todayDate: "2026-12-23",
  });
  assert.equal(sparse.series.length, 7);
  const p20 = sparse.series.find((p) => p.date === "2026-12-20");
  const p21 = sparse.series.find((p) => p.date === "2026-12-21");
  const p23 = sparse.series.find((p) => p.date === "2026-12-23");
  assert.equal(p20.emaWeightKg, 75.0);
  assert.equal(p21.rawWeightKg, null);
  assert.equal(p21.interpolated, true);
  assert.equal(p23.winsorized, true);
  assert.equal(sparse.latestWeightKg, 78.2);
  assert.equal(sparse.latestEmaKg, p23.emaWeightKg);
  assert.equal(sparse.syncedToday, true);

  // 2. Single-point weight history
  const single = calculateTrendAndCalibration({
    profile,
    weightLogs: [{ logDate: "2026-12-26", weightKg: 72.4, source: "manual" }],
    days: 20,
    todayDate: "2026-12-26",
  });
  assert.equal(single.series.length, 20);
  assert.equal(single.latestWeightKg, 72.4);
  assert.equal(single.latestEmaKg, 72.4);
  assert.equal(single.weeklyDeltaKg, null);
  assert.equal(single.calibration.status, "cold_start_locked");

  // 3. Extreme historical (0001-01-01) and future (9999-12-31) dates finish in bounded linear time
  const startMs = Date.now();
  const extreme = calculateTrendAndCalibration({
    profile,
    weightLogs: [
      { logDate: "0001-01-01", weightKg: 80.0, source: "manual" },
      { logDate: "2026-12-24", weightKg: 73.0, source: "manual" },
      { logDate: "2026-12-26", weightKg: 72.8, source: "manual" },
      { logDate: "9999-12-31", weightKg: 55.0, source: "manual" },
    ],
    days: 20,
    todayDate: "2026-12-26",
  });
  const elapsedMs = Date.now() - startMs;
  assert.equal(extreme.series.length, 20);
  assert.equal(extreme.series[0].date, "2026-12-07");
  assert.equal(extreme.series[extreme.series.length - 1].date, "2026-12-26");
  assert.equal(extreme.latestWeightKg, 72.8);
  assert.ok(extreme.latestEmaKg != null);
  assert.ok(elapsedMs < 200, `Expected bounded linear execution (<200ms), got ${elapsedMs}ms`);
});

test("ReminderScheduler：最多 2 次/天、已记当餐自动跳过、410 Gone 自动清理失效订阅", async () => {
  const repository = new MemoryRepository();
  const user = await createUserAccount({
    repository,
    username: "alice",
    password: "strong-password-1",
  });
  await repository.updateReminderRule(user.id, {
    enabled: true,
    maxPerDay: 2,
    lunchTime: "12:30",
    dinnerTime: "19:00",
    quietStart: "22:00",
    quietEnd: "08:00",
    skipIfLogged: true,
    timezone: "Asia/Shanghai",
  });
  const goodSub = await repository.upsertPushSubscription(user.id, {
    endpoint: "https://push.example.com/good",
    p256dh: "k1",
    auth: "a1",
  });
  await repository.upsertPushSubscription(user.id, {
    endpoint: "https://push.example.com/gone",
    p256dh: "k2",
    auth: "a2",
  });

  const sentPayloads = [];
  const pushSender = async (sub, payload) => {
    if (sub.endpoint.endsWith("/gone")) {
      const err = new Error("Gone");
      err.statusCode = 410;
      throw err;
    }
    sentPayloads.push({ subId: sub.id, payload });
  };

  const scheduler = new ReminderScheduler({ repository, pushSender, logger: { error() {} } });

  // 1) Lunch window (12:35 Asia/Shanghai == 04:35 UTC): sends to goodSub & auto-cleans 410 Gone sub!
  const lunchSummary = await scheduler.tick(new Date("2026-12-26T04:35:00Z"));
  assert.equal(lunchSummary.sent, 1);
  assert.equal(lunchSummary.cleanedSubscriptions, 1);
  assert.equal(sentPayloads.length, 1);
  assert.equal(sentPayloads[0].subId, goodSub.id);
  assert.equal((await repository.listPushSubscriptions(user.id)).length, 1);

  // 2) Same lunch window 2 minutes later: does not duplicate send
  const lunchDup = await scheduler.tick(new Date("2026-12-26T04:37:00Z"));
  assert.equal(lunchDup.sent, 0);

  // 3) User logs dinner before 19:00 -> dinner reminder is skipped automatically!
  await repository.createMeal(user.id, {
    logDate: "2026-12-26",
    mealSlot: "dinner",
    title: "牛肉意面",
    source: "manual",
    confidence: "high",
    oilTier: "normal",
    rinsed: false,
    totalGrams: 350,
    kcal: 540,
    proteinG: 38,
    carbsG: 62,
    fatG: 14,
    items: [],
  });
  const dinnerSkipped = await scheduler.tick(new Date("2026-12-26T11:05:00Z")); // 19:05 Shanghai
  assert.equal(dinnerSkipped.sent, 0);
  assert.equal(dinnerSkipped.skippedLogged, 1);

  // 4) Quiet hours (23:00 Shanghai == 15:00 UTC)
  const quiet = await scheduler.tick(new Date("2026-12-26T15:00:00Z"));
  assert.equal(quiet.skippedQuiet, 1);
});

test("代码规范与运维配置硬检：零“副驾驶”、零 invite_codes、384m 内存与 70s/55s 超时对齐", async () => {
  const dirs = [
    new URL("../src", import.meta.url).pathname,
    new URL("../drizzle", import.meta.url).pathname,
    new URL("../reverse-proxy", import.meta.url).pathname,
  ];
  for (const dir of dirs) {
    const entries = await readdir(dir);
    for (const file of entries) {
      const content = await readFile(join(dir, file), "utf8");
      assert.equal(content.includes("副驾驶"), false, `发现禁用词“副驾驶”于 ${file}`);
      assert.equal(
        /CREATE TABLE.*invite_codes/i.test(content),
        false,
        `发现禁止表 invite_codes 于 ${file}`,
      );
    }
  }
  const compose = await readFile(new URL("../compose.yaml", import.meta.url), "utf8");
  assert.match(compose, /mem_limit:\s*384m/);
  assert.match(compose, /VAPID_PUBLIC_KEY/);
  assert.match(compose, /APP_ORIGIN/);
  assert.match(compose, /AI_MAX_CONCURRENT:\s*\$\{AI_MAX_CONCURRENT:-4\}/);

  const caddyfile = await readFile(new URL("../reverse-proxy/Caddyfile", import.meta.url), "utf8");
  assert.match(caddyfile, /response_header_timeout\s+70s/);
  assert.match(caddyfile, /flush_interval\s+-1/);
  assert.match(caddyfile, /\/api\/\*/);

  const ddl = await readFile(new URL("../drizzle/0001_v2_initial.sql", import.meta.url), "utf8");
  for (const table of [
    "users",
    "device_tokens",
    "profiles",
    "user_memories",
    "weight_logs",
    "canonical_foods",
    "cooking_yield_factors",
    "team_foods",
    "day_statuses",
    "meal_logs",
    "meal_items",
    "meal_templates",
    "remediation_plans",
    "push_subscriptions",
    "reminder_rules",
    "ai_conversations",
    "food_analyses",
    "ai_user_daily_usage",
  ]) {
    assert.match(ddl, new RegExp(`CREATE TABLE IF NOT EXISTS ${table}\\b`), `缺少表 ${table}`);
  }
  assert.match(ddl, /CREATE EXTENSION IF NOT EXISTS pg_trgm/);
  assert.match(ddl, /gin_trgm_ops/);
});
