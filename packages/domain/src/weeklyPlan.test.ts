import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  GroceryItemSchema,
  PreFeastBufferSchema,
  WeeklyScheduleDaySchema,
  type UserProfile,
} from "./contracts.ts";
import { computeSafetyFloors } from "./remediation.ts";
import {
  aggregateGroceryList,
  applyGroceryChecklistUpdates,
  buildWeeklySchedule,
  computePreFeastBuffer,
  GROCERY_CATEGORY_LABELS,
  MAX_PRE_FEAST_DAILY_BUFFER_KCAL,
  MAX_PRE_FEAST_DAILY_BUFFER_PCT,
  normalizeGroceryCategory,
  resolveDefaultEdiblePct,
} from "./weeklyPlan.ts";

const MALE_CUT_PROFILE: UserProfile = {
  sex: "male",
  age: 28,
  heightCm: 178,
  weightKg: 75,
  activityLevel: "moderate",
  goal: "cut",
  goalRatePct: -20,
  bmrFormula: "mifflin_st_jeor",
  trainingDayCarbSplit: true,
  trainingDaysPerWeek: 4,
  timezone: "Asia/Shanghai",
  onboardingCompleted: true,
};

const MALE_MAINTAIN_PROFILE: UserProfile = {
  ...MALE_CUT_PROFILE,
  goal: "maintain",
  goalRatePct: 0,
};

const FEMALE_TIGHT_CUT_PROFILE: UserProfile = {
  sex: "female",
  age: 29,
  heightCm: 162,
  weightKg: 54,
  activityLevel: "light",
  goal: "cut",
  goalRatePct: -20,
  bmrFormula: "mifflin_st_jeor",
  trainingDayCarbSplit: false,
  trainingDaysPerWeek: 3,
  timezone: "Asia/Shanghai",
  onboardingCompleted: true,
};

describe("weeklyPlan (schedule, IOC-safe pre-feast buffer, grocery aggregation)", () => {
  it("enforces IOC safety floors and single-day conservation invariants in computePreFeastBuffer", () => {
    const baseTargetKcal = 2050;
    const floors = computeSafetyFloors({
      profile: MALE_CUT_PROFILE,
      dailyTargetKcal: baseTargetKcal,
    });

    // Male cutting at 2050 kcal (Mifflin BMR = 1728 -> headroom = 322 < 350 and < 18%*2050 = 369)
    const buf = computePreFeastBuffer({
      profile: MALE_CUT_PROFILE,
      baseTargetKcal,
      requestedBufferKcal: 600,
    });

    assert.equal(PreFeastBufferSchema.safeParse(buf).success, true);
    assert.equal(buf.requestedBufferKcal, 600);
    assert.equal(buf.wasCapped, true);
    assert.equal(buf.cappedBufferKcal, baseTargetKcal - floors.minKcal);
    assert.equal(buf.cappedBufferKcal, 322);
    assert.equal(
      buf.cappedBufferKcal <= Math.floor(baseTargetKcal * MAX_PRE_FEAST_DAILY_BUFFER_PCT),
      true,
    );
    assert.equal(buf.cappedBufferKcal <= MAX_PRE_FEAST_DAILY_BUFFER_KCAL, true);
    assert.equal(baseTargetKcal - buf.cappedBufferKcal >= floors.minKcal, true);
    assert.equal(buf.proteinFloorG, floors.minProteinG);
    assert.equal(buf.fatFloorG, floors.minFatEmergencyG);
    assert.equal(buf.fatRegularFloorG, floors.minFatRegularG);
    // Strict #46 arithmetic conservation
    assert.equal(buf.breakfastTargetKcal + buf.lunchTargetKcal, buf.adjustedDaytimeKcal);
    assert.equal(buf.adjustedDaytimeKcal + buf.dinnerBudgetKcal, baseTargetKcal);
    assert.match(buf.notice, /IOC 安全红线/);
    assert.match(buf.notice, /削减/);

    // High-target maintaining profile hits the 350 kcal hard single-day cap
    const maintainBuf = computePreFeastBuffer({
      profile: MALE_MAINTAIN_PROFILE,
      baseTargetKcal: 2600,
      requestedBufferKcal: 600,
    });
    assert.equal(maintainBuf.cappedBufferKcal, MAX_PRE_FEAST_DAILY_BUFFER_KCAL);
    assert.equal(maintainBuf.wasCapped, true);
    assert.equal(
      maintainBuf.breakfastTargetKcal + maintainBuf.lunchTargetKcal,
      maintainBuf.adjustedDaytimeKcal,
    );
    assert.equal(maintainBuf.adjustedDaytimeKcal + maintainBuf.dinnerBudgetKcal, 2600);

    // Gentle request below cap passes uncapped
    const gentleBuf = computePreFeastBuffer({
      profile: MALE_MAINTAIN_PROFILE,
      baseTargetKcal: 2600,
      requestedBufferKcal: 250,
    });
    assert.equal(gentleBuf.wasCapped, false);
    assert.equal(gentleBuf.cappedBufferKcal, 250);
    assert.equal(gentleBuf.adjustedDaytimeKcal + gentleBuf.dinnerBudgetKcal, 2600);
  });

  it("blocks extreme daytime fasting when female cut target is already at IOC REDs floor", () => {
    const floors = computeSafetyFloors({
      profile: FEMALE_TIGHT_CUT_PROFILE,
      dailyTargetKcal: 1260,
    });
    const buf = computePreFeastBuffer({
      profile: FEMALE_TIGHT_CUT_PROFILE,
      baseTargetKcal: floors.minKcal,
      requestedBufferKcal: 500,
    });
    assert.equal(buf.maxSafeBufferKcal, 0);
    assert.equal(buf.cappedBufferKcal, 0);
    assert.equal(buf.wasCapped, true);
    assert.equal(buf.breakfastTargetKcal + buf.lunchTargetKcal, buf.adjustedDaytimeKcal);
    assert.equal(buf.adjustedDaytimeKcal + buf.dinnerBudgetKcal, floors.minKcal);
    assert.match(buf.notice, /归零|安全底线/);

    // Zero requested buffer produces calm no-buffer notice
    const zeroBuf = computePreFeastBuffer({
      profile: MALE_CUT_PROFILE,
      baseTargetKcal: 2050,
      requestedBufferKcal: 0,
    });
    assert.equal(zeroBuf.cappedBufferKcal, 0);
    assert.equal(zeroBuf.wasCapped, false);
  });

  it("supports optional prior-day + same-day spread while protecting regular fat floor on prior day", () => {
    const buf = computePreFeastBuffer({
      profile: MALE_CUT_PROFILE,
      baseTargetKcal: 2050,
      requestedBufferKcal: 600,
      priorDay: {
        planDate: "2026-04-09",
        baseTargetKcal: 2050,
        eventType: "normal",
      },
    });
    // Each day has headroom 322 -> 322 (Fri) + 278 (Thu) = 600 kcal fully covered!
    assert.equal(buf.wasCapped, false);
    assert.equal(buf.sameDayBufferKcal, 322);
    assert.equal(buf.priorDayBufferKcal, 278);
    assert.equal(buf.cappedBufferKcal, 600);
    assert.equal(buf.priorDayPlanDate, "2026-04-09");
    // Exact 2-day energy conservation:
    // (priorTarget - priorDayBufferKcal) + (adjustedDaytimeKcal + dinnerBudgetKcal) === 2050 + 2050
    assert.equal(
      2050 - (buf.priorDayBufferKcal ?? 0) + buf.adjustedDaytimeKcal + buf.dinnerBudgetKcal,
      4100,
    );

    // Extreme 1200 kcal request still caps both days at 322 + 322 = 644
    const extreme = computePreFeastBuffer({
      profile: MALE_CUT_PROFILE,
      baseTargetKcal: 2050,
      requestedBufferKcal: 1200,
      priorDay: {
        planDate: "2026-04-09",
        baseTargetKcal: 2050,
        eventType: "normal",
      },
    });
    assert.equal(extreme.wasCapped, true);
    assert.equal(extreme.cappedBufferKcal, 644);

    // Never borrows from a prior day that is also a feast
    const doubleFeast = computePreFeastBuffer({
      profile: MALE_CUT_PROFILE,
      baseTargetKcal: 2050,
      requestedBufferKcal: 600,
      priorDay: {
        planDate: "2026-04-09",
        baseTargetKcal: 2050,
        eventType: "feast",
      },
    });
    assert.equal(doubleFeast.cappedBufferKcal, 322);
    assert.equal(doubleFeast.wasCapped, true);
  });

  it("builds 7-day ISO weekly schedule with training/rest/feast/travel and optional prior-day linkage", () => {
    const week = buildWeeklySchedule({
      weekStartDate: "2026-04-08", // Wed -> normalizes to Mon 2026-04-06..Sun 2026-04-12
      profile: MALE_CUT_PROFILE,
      overrides: [
        { planDate: "2026-04-08", dayType: "rest", eventType: "travel", note: "周三出差" },
        {
          planDate: "2026-04-10",
          dayType: "training",
          eventType: "feast",
          bufferKcal: 600,
          note: "周五聚餐",
        },
      ],
    });

    assert.equal(week.weekStartDate, "2026-04-06");
    assert.equal(week.weekEndDate, "2026-04-12");
    assert.equal(week.days.length, 7);
    assert.deepEqual(
      week.days.map((d) => d.weekday),
      [1, 2, 3, 4, 5, 6, 7],
    );

    for (const day of week.days) {
      assert.equal(WeeklyScheduleDaySchema.safeParse(day).success, true);
    }

    const wed = week.days[2];
    assert.equal(wed.eventType, "travel");
    assert.equal(wed.dayType, "rest");
    assert.equal(wed.preFeastBuffer, null);

    const fri = week.days[4];
    assert.equal(fri.eventType, "feast");
    assert.equal(fri.requestedBufferKcal, 600);
    assert.ok(fri.preFeastBuffer !== null);
    assert.equal(fri.cappedBufferKcal, fri.preFeastBuffer.cappedBufferKcal);
    assert.equal(
      fri.preFeastBuffer.adjustedDaytimeKcal + fri.preFeastBuffer.dinnerBudgetKcal,
      fri.effectiveTargetKcal,
    );

    // With allowPriorDaySpread enabled, Thursday effectiveTargetKcal drops by priorDayBufferKcal
    const spreadWeek = buildWeeklySchedule({
      weekStartDate: "2026-04-06",
      profile: MALE_CUT_PROFILE,
      overrides: [
        { planDate: "2026-04-10", dayType: "training", eventType: "feast", bufferKcal: 600 },
      ],
      allowPriorDaySpread: true,
    });
    const thuSpread = spreadWeek.days[3];
    const friSpread = spreadWeek.days[4];
    assert.ok((friSpread.preFeastBuffer?.priorDayBufferKcal ?? 0) > 0);
    assert.equal(
      thuSpread.effectiveTargetKcal,
      thuSpread.baseTargetKcal - (friSpread.preFeastBuffer?.priorDayBufferKcal ?? 0),
    );
  });

  it("aggregates multi-day recipes into raw-equivalent and gross as-purchased grocery list with ediblePct & check state", () => {
    const grocery = aggregateGroceryList(
      [
        {
          planDate: "2026-04-06",
          meals: [
            {
              mealSlot: "lunch",
              ingredients: [
                // 熟重鸡胸 150g (poultry_breast_skinless boiled YF=0.75) -> 生重 200g, ediblePct=100 -> purchase 200g
                {
                  name: "鸡胸肉（熟）",
                  category: "protein",
                  edibleGrams: 150,
                  state: "cooked_boiled",
                  yieldCategory: "poultry_breast_skinless",
                },
                // 鲜虾带壳生重可食 110g, CFCT ediblePct=55% -> 毛重购买 ceil(110/0.55) = 200g
                { name: "鲜虾", category: "protein", edibleGrams: 110 },
                // 西兰花可食 170g, CFCT ediblePct=85% -> 毛重购买 ceil(170/0.85) = 200g
                { name: "西兰花", category: "vegetable", edibleGrams: 170 },
                // 蒸白米饭 235g (YF=2.35) -> 生米 100g
                { name: "白米饭", category: "staple", edibleGrams: 235, state: "cooked_steamed" },
              ],
            },
          ],
        },
        {
          planDate: "2026-04-07",
          meals: [
            {
              mealSlot: "dinner",
              ingredients: [
                // 合并到同一条鸡胸肉：再加生重 150g -> 合计 350g
                { name: "鸡胸肉", category: "protein", edibleGrams: 150, state: "raw" },
                // 再加鸡蛋 2 颗净重 88g (ediblePct=88%) -> 毛重 100g
                { name: "鸡蛋", category: "protein", edibleGrams: 88 },
                { name: "无糖希腊酸奶", category: "dairy_soy", edibleGrams: 200 },
                { name: "橄榄油", category: "seasoning_nut", edibleGrams: 20 },
              ],
            },
          ],
        },
      ],
      {
        existingCheckedByName: { 西兰花: true },
      },
    );

    assert.equal(grocery.length, 7);
    for (const item of grocery) {
      assert.equal(GroceryItemSchema.safeParse(item).success, true);
    }

    // Category ordering: protein -> vegetable -> staple -> dairy_soy -> seasoning_nut
    const categoriesInOrder = grocery.map((g) => g.category);
    assert.deepEqual(categoriesInOrder, [
      "protein",
      "protein",
      "protein",
      "vegetable",
      "staple",
      "dairy_soy",
      "seasoning_nut",
    ]);

    const chicken = grocery.find((g) => g.name.includes("鸡胸肉"));
    assert.ok(chicken);
    assert.equal(chicken.edibleGrams, 350);
    assert.equal(chicken.ediblePct, 100);
    assert.equal(chicken.purchaseGrams, 350);
    assert.deepEqual(chicken.usedInDays, ["2026-04-06", "2026-04-07"]);
    assert.equal(chicken.categoryLabel, GROCERY_CATEGORY_LABELS.protein);

    const shrimp = grocery.find((g) => g.name === "鲜虾");
    assert.ok(shrimp);
    assert.equal(shrimp.edibleGrams, 110);
    assert.equal(shrimp.ediblePct, 55);
    assert.equal(shrimp.purchaseGrams, 200);

    const egg = grocery.find((g) => g.name === "鸡蛋");
    assert.ok(egg);
    assert.equal(egg.ediblePct, 88);
    assert.equal(egg.purchaseGrams, 100);

    const broccoli = grocery.find((g) => g.name === "西兰花");
    assert.ok(broccoli);
    assert.equal(broccoli.ediblePct, 85);
    assert.equal(broccoli.purchaseGrams, 200);
    assert.equal(broccoli.checked, true);

    const rice = grocery.find((g) => g.name === "白米饭");
    assert.ok(rice);
    assert.equal(rice.edibleGrams, 100);
    assert.equal(rice.purchaseGrams, 100);

    // Checklist toggle immutability
    const updated = applyGroceryChecklistUpdates(grocery, [{ id: shrimp.id, checked: true }]);
    assert.equal(shrimp.checked, false);
    assert.equal(updated.find((g) => g.id === shrimp.id)?.checked, true);

    // Helper mapping checks
    assert.equal(normalizeGroceryCategory("seafood"), "protein");
    assert.equal(normalizeGroceryCategory("mushroom"), "vegetable");
    assert.equal(normalizeGroceryCategory("tuber"), "staple");
    assert.equal(normalizeGroceryCategory("soy_tofu"), "dairy_soy");
    assert.equal(normalizeGroceryCategory("unknown_cat"), "seasoning_nut");
    assert.equal(resolveDefaultEdiblePct("带骨鸡腿"), 69);
    assert.equal(resolveDefaultEdiblePct("任意食材", 72), 72);
  });
});
