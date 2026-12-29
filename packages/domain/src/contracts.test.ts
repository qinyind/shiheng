import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as domain from "./index.ts";
import {
  AssistantChatCardSchema,
  AssistantChatSseEventSchema,
  AudioParseFallbackResponseSchema,
  AudioParseResponseSchema,
  DateKeySchema,
  FOOD_STATES,
  FoodSearchResponseSchema,
  GroceryItemSchema,
  IanaTimezoneSchema,
  IsoTimestampSchema,
  MealPhotoUrlInputSchema,
  MealRecordSchema,
  NearbyPlaceSchema,
  NearbyPlacesResponseSchema,
  normalizeOilInput,
  OcrLabelRequestSchema,
  PhotoUrlSchema,
  PlaceDishSchema,
  PlanCommandPreviewSchema,
  PlanCommandResponseSchema,
  POROSITY_CLASSES,
  ProfileResponseSchema,
  RecipePlanSchema,
  RemindersResponseSchema,
  SavedPlaceSchema,
  TodayResponseSchema,
  UpdateGroceryChecklistRequestSchema,
  UpdateMemoryRequestSchema,
  UpdateRemindersRequestSchema,
  UpdateScheduleDayRequestSchema,
  UserProfileSchema,
  WebhookWeightRequestSchema,
  WeeklyInsightsResponseSchema,
  WeeklyPlanResponseSchema,
  WeeklyScheduleDaySchema,
} from "./contracts.ts";

describe("contracts (#12 aligned Zod schemas)", () => {
  it("exposes exact 8 food states and 4 porosity classes", () => {
    assert.deepEqual(FOOD_STATES, [
      "raw",
      "cooked_boiled",
      "cooked_steamed",
      "cooked_stirfried",
      "cooked_baked",
      "cooked_fried",
      "dried",
      "ready_to_eat",
    ]);
    assert.deepEqual(POROSITY_CLASSES, ["none", "dense", "medium", "sponge"]);
  });

  it("normalizes oilTier 'rinsed' into { oilTier: 'normal', rinsed: true }", () => {
    assert.deepEqual(normalizeOilInput({ oilTier: "rinsed" }), { oilTier: "normal", rinsed: true });
    assert.deepEqual(normalizeOilInput({ oilTier: "heavy", rinsed: true }), { oilTier: "heavy", rinsed: true });
    assert.deepEqual(normalizeOilInput(undefined), { oilTier: "normal", rinsed: false });
  });

  it("validates UserProfile with percentage-point goalRatePct (-25..15) and rejects decimal confusion", () => {
    const valid = UserProfileSchema.safeParse({
      sex: "male",
      age: 28,
      heightCm: 178,
      weightKg: 75,
      goal: "cut",
      goalRatePct: -18,
      bmrFormula: "tinsley_bw",
      activityLevel: "moderate",
      trainingDayCarbSplit: true,
    });
    assert.equal(valid.success, true);

    const invalidGoal = UserProfileSchema.safeParse({
      sex: "male",
      age: 28,
      heightCm: 178,
      weightKg: 75,
      goal: "bulk",
    });
    assert.equal(invalidGoal.success, false);

    const outOfRange = UserProfileSchema.safeParse({
      sex: "male",
      age: 28,
      heightCm: 178,
      weightKg: 75,
      goal: "cut",
      goalRatePct: -40,
    });
    assert.equal(outOfRange.success, false);
  });

  it("validates flattened MealRecord, TodayResponse, RemindersResponse, ProfileResponse, FoodSearchResponse", () => {
    const meal = MealRecordSchema.parse({
      id: "meal-1",
      logDate: "2026-04-12",
      mealSlot: "lunch",
      title: "香煎鸡胸配米饭",
      loggedAt: "2026-04-12T12:20:00Z",
      source: "ai_photo",
      confidence: "high",
      oilTier: "light",
      rinsed: false,
      totalGrams: 350,
      kcal: 492,
      proteinG: 50,
      carbsG: 52,
      fatG: 8,
      note: null,
      photoUrl: null,
      items: [
        {
          id: "item-1",
          name: "蒸白米饭（熟）",
          foodId: "cfct6-rice-white-steamed",
          foodTier: 1,
          state: "cooked_steamed",
          weightBasis: "edible",
          grams: 200,
          rawEquivGrams: 85.1,
          yieldFactor: 2.35,
          ediblePct: 100,
          porosityClass: "none",
          oilTier: "light",
          rinsed: false,
          absorbedOilG: 0,
          kcal: 232,
          proteinG: 5.2,
          carbsG: 51.8,
          fatG: 0.6,
          source: "cfct6",
          needsConfirmation: false,
          verificationNotes: [],
        },
      ],
    });
    assert.equal(meal.kcal, 492);

    const today = TodayResponseSchema.parse({
      date: "2026-04-12",
      dayType: "training",
      dayStatus: "complete",
      targets: {
        kcal: 2200,
        proteinG: 150,
        carbsG: 260,
        fatG: 62,
        baseKcal: 2200,
        remediationDeltaKcal: 0,
        source: "cold_start",
      },
      consumed: { kcal: 492, proteinG: 50, carbsG: 52, fatG: 8 },
      remaining: { kcal: 1708, proteinG: 100, carbsG: 208, fatG: 54 },
      progress: { kcalPct: 22.4, proteinPct: 33.3, carbsPct: 20, fatPct: 12.9 },
      weekBudget: {
        startDate: "2026-04-06",
        endDate: "2026-04-12",
        targetKcal: 15400,
        consumedKcal: 12100,
        remainingKcal: 3300,
        excessKcal: 0,
        weeklyImpactPct: 0,
        daysLogged: 6,
        avgDailyKcal: 2016,
      },
      meals: [meal],
      yesterdayLunch: null,
      suggestion: {
        headline: "晚餐补足蛋白",
        text: "还差约 40g 蛋白质，建议鱼虾或瘦牛肉。",
        actionLabel: "看看吃什么",
        targetMode: "fridge",
      },
      activeRemediation: null,
    });
    assert.equal(today.meals.length, 1);

    const reminders = RemindersResponseSchema.parse({
      rule: {
        enabled: true,
        maxPerDay: 2,
        lunchTime: "12:30",
        dinnerTime: "18:30",
        quietStart: "22:30",
        quietEnd: "07:30",
        skipIfLogged: true,
        timezone: "Asia/Shanghai",
        sentCountToday: 1,
        sentSlotsToday: ["lunch"],
      },
      vapidPublicKey: "BEl62iUYgUivxIkv69yViEuiBIa",
      pushSubscribed: true,
      subscriptionCount: 1,
    });
    assert.equal(reminders.rule.maxPerDay, 2);

    const badMaxReminders = RemindersResponseSchema.safeParse({
      ...reminders,
      rule: { ...reminders.rule, maxPerDay: 3 },
    });
    assert.equal(badMaxReminders.success, false);

    const profileRes = ProfileResponseSchema.parse({
      profile: {
        sex: "male",
        age: 28,
        heightCm: 178,
        weightKg: 75,
        goal: "cut",
        goalRatePct: -20,
        bmrFormula: "mifflin_st_jeor",
        activityLevel: "moderate",
        trainingDayCarbSplit: true,
      },
      safetyFloors: {
        bmrKcal: 1738,
        ffmKg: 58.9,
        eaFloorKcal: 1473,
        clinicalMinKcal: 1500,
        minKcal: 1738,
        minProteinG: 135,
        minFatRegularG: 49,
        minFatEmergencyG: 38,
        maxDailyDeductionKcal: 300,
        safeDailyDeductionKcal: 300,
      },
      webhookToken: "tok_abc123",
      webhookUrl: "https://example.com/api/v1/webhooks/weight/tok_abc123",
      webhookConnected: false,
    });
    assert.equal(profileRes.safetyFloors.minKcal, 1738);

    const searchRes = FoodSearchResponseSchema.parse({
      foods: [
        {
          id: "cfct6-rice-white-raw",
          name: "白大米（生）",
          aliases: ["大米"],
          brand: null,
          barcode: null,
          category: "grain",
          state: "raw",
          ediblePct: 100,
          porosityClass: "none",
          servingSizeG: 100,
          kcalPer100g: 346,
          proteinPer100g: 7.4,
          carbsPer100g: 77.9,
          fatPer100g: 0.8,
          fiberPer100g: 0.7,
          sodiumMgPer100g: null,
          source: "cfct6",
          tier: 1,
          yieldCategory: "rice_white",
          yieldFactor: 2.35,
        },
      ],
    });
    assert.equal(searchRes.foods.length, 1);
  });

  it("validates webhook weight payload and SSE chat events", () => {
    assert.equal(WebhookWeightRequestSchema.safeParse({ weight: 74.2, unit: "kg" }).success, true);
    assert.equal(WebhookWeightRequestSchema.safeParse({ unit: "kg" }).success, false);

    assert.equal(
      AssistantChatSseEventSchema.safeParse({ event: "delta", data: { text: "已为你计算" } }).success,
      true,
    );
    assert.equal(
      AssistantChatSseEventSchema.safeParse({
        event: "card",
        data: { type: "meal_edit_preview", payload: { mealId: "m1" } },
      }).success,
      true,
    );
    assert.equal(
      AssistantChatSseEventSchema.safeParse({
        event: "done",
        data: { messageId: "msg-1", quota: { dailyLimit: 30, usedToday: 3, remaining: 27 } },
      }).success,
      true,
    );
    assert.equal(UpdateMemoryRequestSchema.safeParse({ summaryText: "午饭常吃食堂轻食" }).success, true);
    assert.equal(UpdateMemoryRequestSchema.safeParse({ content: "不吃香菜" }).success, true);
    assert.equal(UpdateMemoryRequestSchema.safeParse({}).success, false);
    assert.equal(typeof domain.calculateMealItem, "function");
    assert.equal(typeof domain.calibrateAdaptiveTdee, "function");
    assert.equal(typeof domain.buildRemediationPreview, "function");
    assert.equal(typeof domain.verifyGb28050Label, "function");
  });

  it("validates Phase 2 contracts aligned with #45/#46/#48/#49", () => {
    const groceryItem = GroceryItemSchema.parse({
      id: "groc_protein_abc",
      name: "鲜虾",
      category: "protein",
      categoryLabel: "肉蛋水产",
      edibleGrams: 110,
      ediblePct: 55,
      purchaseGrams: 200,
      checked: false,
      usedInDays: ["2026-04-06"],
    });
    assert.equal(groceryItem.purchaseGrams, 200);

    const recipePlan = RecipePlanSchema.parse({
      id: "plan-1",
      weekStartDate: "2026-04-06",
      title: "本周高蛋白轻油食谱",
      preferences: {
        daysCount: 7,
        budgetCny: 300,
        cookingMode: "self_cook",
        dislikes: ["香菜"],
        includeStaples: true,
      },
      days: [
        {
          planDate: "2026-04-06",
          weekday: 1,
          dayType: "training",
          eventType: "normal",
          targetKcal: 2100,
          totalKcal: 2080,
          totalProteinG: 152,
          totalCarbsG: 235,
          totalFatG: 58,
          meals: [
            {
              mealSlot: "lunch",
              title: "香煎鸡胸配糙米饭",
              kcal: 680,
              proteinG: 52,
              carbsG: 75,
              fatG: 16,
              prepMinutes: 20,
              cookingNote: "少油煎熟",
              ingredients: [{ name: "鸡胸肉", category: "protein", edibleGrams: 180, ediblePct: 100 }],
            },
          ],
        },
      ],
      groceryList: [groceryItem],
      summary: "高蛋白低脂易备餐",
      createdAt: "2026-04-06T08:00:00Z",
      updatedAt: "2026-04-06T08:00:00Z",
    });
    assert.equal(recipePlan.days[0].weekday, 1);

    const scheduleDays = Array.from({ length: 7 }, (_, idx) =>
      WeeklyScheduleDaySchema.parse({
        planDate: `2026-04-${String(6 + idx).padStart(2, "0")}`,
        weekday: idx + 1,
        dayType: idx % 2 === 0 ? "training" : "rest",
        eventType: idx === 4 ? "feast" : "normal",
        bufferKcal: idx === 4 ? 300 : 0,
        requestedBufferKcal: idx === 4 ? 600 : 0,
        cappedBufferKcal: idx === 4 ? 300 : 0,
        note: idx === 4 ? "周五晚聚餐" : null,
        baseTargetKcal: 2050,
        effectiveTargetKcal: 2050,
        targetProteinG: 150,
        targetCarbsG: 220,
        targetFatG: 62,
        preFeastBuffer:
          idx === 4
            ? {
                requestedBufferKcal: 600,
                cappedBufferKcal: 300,
                maxSafeBufferKcal: 300,
                wasCapped: true,
                adjustedDaytimeKcal: 971,
                breakfastTargetKcal: 388,
                lunchTargetKcal: 583,
                dinnerBudgetKcal: 1079,
                proteinFloorG: 135,
                fatFloorG: 38,
                notice: "按安全红线自动削减至 300 kcal",
              }
            : null,
        updatedAt: null,
      }),
    );

    const weeklyPlan = WeeklyPlanResponseSchema.parse({
      weekStartDate: "2026-04-06",
      weekEndDate: "2026-04-12",
      days: scheduleDays,
      safetyFloors: {
        bmrKcal: 1738,
        ffmKg: 58.9,
        eaFloorKcal: 1473,
        clinicalMinKcal: 1500,
        minKcal: 1738,
        minProteinG: 135,
        minFatRegularG: 46,
        minFatEmergencyG: 38,
        maxDailyDeductionKcal: 300,
        safeDailyDeductionKcal: 300,
      },
      mealPlan: recipePlan,
    });
    assert.equal(weeklyPlan.days.length, 7);

    const cmdPreview = PlanCommandPreviewSchema.parse({
      weekStartDate: "2026-04-06",
      summary: "将周三出差挪到周四，周五晚聚餐预留 300 kcal",
      changes: [
        {
          planDate: "2026-04-10",
          weekday: 5,
          before: { dayType: "training", eventType: "normal", bufferKcal: 0, note: null },
          after: { dayType: "training", eventType: "feast", bufferKcal: 300, note: "周五聚餐" },
          preFeastBuffer: scheduleDays[4].preFeastBuffer,
          safetyNotice: "超出单日上限部分已削减",
        },
      ],
      warnings: [],
    });
    assert.equal(
      PlanCommandResponseSchema.safeParse({
        preview: cmdPreview,
        quota: { dailyLimit: 30, usedToday: 1, remaining: 29 },
      }).success,
      true,
    );

    const dish = PlaceDishSchema.parse({
      id: "dish-1",
      placeId: "place-1",
      poiId: "B0FF001",
      name: "嫩肉 150g",
      grams: 150,
      kcal: 186,
      proteinG: 32,
      carbsG: 0.5,
      fatG: 6.2,
      oilNote: "清汤涮",
      source: "user_logged",
      createdAt: "2026-04-10T12:00:00Z",
    });

    const savedPlace = SavedPlaceSchema.parse({
      id: "place-1",
      poiId: "B0FF001",
      name: "八合里潮汕牛肉火锅",
      category: "火锅",
      address: "科技园路 88 号",
      lat: 22.54,
      lng: 113.95,
      avgCostCny: 98,
      businessHours: "11:00-22:00",
      fitnessScore: 88,
      oilRating: "light",
      visitCount: 3,
      note: "蘸海鲜酱油",
      lastVisitedAt: "2026-04-10T12:00:00Z",
      createdAt: "2026-03-01T12:00:00Z",
      updatedAt: "2026-04-10T12:00:00Z",
      dishes: [dish],
    });
    assert.equal(savedPlace.oilRating, "light");

    const unvisitedNearby = NearbyPlaceSchema.parse({
      poiId: "B0FF002",
      placeId: null,
      name: "麦当劳",
      category: "快餐",
      address: "科技园路 99 号",
      lat: 22.541,
      lng: 113.951,
      distanceM: 180,
      avgCostCny: null,
      businessHours: null,
      visited: false,
      visitCount: 0,
      lastVisitedAt: null,
      fitnessScore: 76,
      fitScore: 82,
      oilRating: null,
      note: null,
      dishes: [],
      chainMatches: [],
      aiSuggestion: null,
    });
    assert.equal(
      NearbyPlacesResponseSchema.safeParse({
        amapConfigured: true,
        cacheHit: true,
        coordSystem: "gcj02",
        remainingBudget: { kcal: 600, proteinG: 45, carbsG: 60, fatG: 18 },
        savedPlaces: [],
        discoveredPlaces: [unvisitedNearby],
        places: [unvisitedNearby],
        notice: null,
      }).success,
      true,
    );

    const insights = WeeklyInsightsResponseSchema.parse({
      weekKey: "2026-W15",
      weekStartDate: "2026-04-06",
      weekEndDate: "2026-04-12",
      dismissed: false,
      adherence: {
        targetDays: 5,
        totalDays: 7,
        greenDays: 0,
        feastDays: 0,
        loggedDays: 0,
        achieved: false,
        headline: "本周尚未开始记录",
        days: Array.from({ length: 7 }, (_, i) => ({
          date: `2026-04-${String(6 + i).padStart(2, "0")}`,
          weekday: i + 1,
          status: "unlogged",
          consumedKcal: 0,
          targetKcal: 2000,
          proteinG: 0,
          targetProteinG: 150,
        })),
      },
      patternAnalysis: {
        status: "insufficient_data",
        daysTracked: 0,
        minRequiredDays: 14,
        daysRemaining: 14,
        patterns: [],
      },
      summaryLines: ["满 14 天自动开启跨周洞察"],
    });
    assert.equal(insights.patternAnalysis.daysRemaining, 14);

    const audioRes = AudioParseResponseSchema.parse({
      transcript: "午饭吃了200克鸡胸肉和一碗白米饭",
      durationSec: 4.5,
      preview: {
        title: "鸡胸肉米饭",
        mealSlot: "lunch",
        oilTier: "normal",
        rinsed: false,
        confidence: "medium",
        needsConfirmation: false,
        summary: "已拆解 2 项",
        totals: { kcal: 560, proteinG: 67, carbsG: 52, fatG: 8 },
        items: [],
        warnings: [],
      },
      quota: { dailyLimit: 30, usedToday: 2, remaining: 28 },
    });
    assert.equal(audioRes.durationSec, 4.5);
    assert.equal(
      AudioParseFallbackResponseSchema.safeParse({
        error: "Audio not supported",
        fallback: "dictation",
      }).success,
      true,
    );

    // Reject invalid request refinements
    assert.equal(UpdateScheduleDayRequestSchema.safeParse({ dayType: "rest" }).success, false);
    assert.equal(UpdateScheduleDayRequestSchema.safeParse({ planDate: "2026-04-10", dayType: "rest" }).success, true);
    assert.equal(UpdateGroceryChecklistRequestSchema.safeParse({}).success, false);
    assert.equal(UpdateGroceryChecklistRequestSchema.safeParse({ itemId: "g1", checked: true }).success, true);

    // Verify TodayResponseSchema preserves optional Phase 2 PreFeastBuffer fields (no silent stripping)
    const todayWithSchedule = TodayResponseSchema.parse({
      date: "2026-04-10",
      dayType: "training",
      dayStatus: "complete",
      targets: {
        kcal: 2050,
        proteinG: 150,
        carbsG: 220,
        fatG: 62,
        baseKcal: 2050,
        remediationDeltaKcal: 0,
        source: "cold_start",
        preFeastBufferKcal: 322,
        daytimeTargetKcal: 949,
      },
      consumed: { kcal: 0, proteinG: 0, carbsG: 0, fatG: 0 },
      remaining: { kcal: 2050, proteinG: 150, carbsG: 220, fatG: 62 },
      progress: { kcalPct: 0, proteinPct: 0, carbsPct: 0, fatPct: 0 },
      weekBudget: {
        startDate: "2026-04-06",
        endDate: "2026-04-12",
        targetKcal: 14350,
        consumedKcal: 8200,
        remainingKcal: 6150,
        excessKcal: 0,
        weeklyImpactPct: 0,
        daysLogged: 4,
        avgDailyKcal: 2050,
      },
      meals: [],
      yesterdayLunch: null,
      suggestion: null,
      activeRemediation: null,
      yesterdayHandoff: {
        kind: "excess_budget",
        yesterdayDate: "2026-04-09",
        excessKcal: 460,
        weeklyImpactPct: 3.2,
        spreadDays: 3,
        dailyDeltaKcal: -154,
        headline: "昨天多摄入 460 kcal（仅占全周 3.2%）",
        description: "可直接翻篇，或未来 3 天每天温和微调 154 kcal。",
      },
      schedule: {
        eventType: "feast",
        bufferKcal: 322,
        note: "周五聚餐",
        preFeastBuffer: {
          requestedBufferKcal: 600,
          cappedBufferKcal: 600,
          maxSafeBufferKcal: 644,
          wasCapped: false,
          adjustedDaytimeKcal: 949,
          breakfastTargetKcal: 380,
          lunchTargetKcal: 569,
          dinnerBudgetKcal: 1379,
          proteinFloorG: 135,
          fatFloorG: 38,
          notice: "两日温和蓄水",
          priorDayPlanDate: "2026-04-09",
          priorDayBufferKcal: 278,
          sameDayBufferKcal: 322,
          fatRegularFloorG: 46,
        },
      },
    });
    assert.equal(todayWithSchedule.schedule?.preFeastBuffer?.priorDayPlanDate, "2026-04-09");
    assert.equal(todayWithSchedule.schedule?.preFeastBuffer?.fatRegularFloorG, 46);

    // Ensure Phase 2 functions are exported from index.ts
    assert.equal(typeof domain.computePreFeastBuffer, "function");
    assert.equal(typeof domain.aggregateGroceryList, "function");
    assert.equal(typeof domain.isInMainlandChina, "function");
    assert.equal(typeof domain.encodeGeohash, "function");
    assert.equal(typeof domain.haversineDistanceM, "function");
    assert.equal(typeof domain.rankNearbyPlaces, "function");
    assert.equal(typeof domain.computeWeeklyAdherence, "function");
    assert.equal(typeof domain.detectHiddenPatterns, "function");
  });

  it("enforces strict photoUrl, ISO timestamp, IANA timezone, OCR rawText cap, reminder bounds, and assistant card schemas", () => {
    // PhotoUrlSchema & MealPhotoUrlInputSchema
    assert.equal(PhotoUrlSchema.safeParse("https://cdn.example.com/meal.jpg").success, true);
    assert.equal(PhotoUrlSchema.safeParse("/demo/cafeteria_stirfry_rice.jpg").success, true);
    assert.equal(PhotoUrlSchema.safeParse("data:image/jpeg;base64,/9j/4AAQSkZJRg==").success, true);
    for (const bad of [
      "javascript:alert(1)",
      "http://example.com/a.jpg",
      "//evil.example/a.jpg",
      "data:text/html,<script>alert(1)</script>",
      "data:image/svg+xml;base64,PHN2Zy8+",
      "https://user:pass@example.com/a.jpg",
    ]) {
      assert.equal(PhotoUrlSchema.safeParse(bad).success, false, `Expected PhotoUrlSchema to reject ${bad}`);
      assert.equal(MealPhotoUrlInputSchema.safeParse(bad).success, false, `Expected MealPhotoUrlInputSchema to reject ${bad}`);
    }
    assert.equal(MealPhotoUrlInputSchema.parse("blob:https://meal.test/abc"), null);
    assert.equal(MealPhotoUrlInputSchema.parse(""), null);

    // DateKeySchema & IsoTimestampSchema & IanaTimezoneSchema
    assert.equal(DateKeySchema.safeParse("2026-02-30").success, false);
    assert.equal(DateKeySchema.safeParse("2026-02-28").success, true);
    assert.equal(IsoTimestampSchema.safeParse("2026-12-28T12:00:00Z").success, true);
    assert.equal(IsoTimestampSchema.safeParse("2026-12-28T20:00:00+08:00").success, true);
    assert.equal(IsoTimestampSchema.safeParse("not-a-timestamp").success, false);
    assert.equal(IanaTimezoneSchema.safeParse("Asia/Shanghai").success, true);
    assert.equal(IanaTimezoneSchema.safeParse("Mars/Olympus").success, false);

    // OCR rawText 4000 char cap
    assert.equal(OcrLabelRequestSchema.safeParse({ rawText: "x".repeat(4000) }).success, true);
    assert.equal(OcrLabelRequestSchema.safeParse({ rawText: "x".repeat(4001) }).success, false);

    // Reminder bounds
    assert.equal(UpdateRemindersRequestSchema.safeParse({ maxPerDay: 2, timezone: "Asia/Shanghai" }).success, true);
    assert.equal(UpdateRemindersRequestSchema.safeParse({ maxPerDay: 3 }).success, false);
    assert.equal(UpdateRemindersRequestSchema.safeParse({ maxPerDay: -1 }).success, false);
    assert.equal(UpdateRemindersRequestSchema.safeParse({ maxPerDay: "abc" }).success, false);
    assert.equal(UpdateRemindersRequestSchema.safeParse({ timezone: "Invalid/Zone" }).success, false);

    // AssistantChatCardSchema discriminated union
    assert.equal(
      AssistantChatCardSchema.safeParse({
        type: "meal_edit_preview",
        payload: { oilTier: "light", rinsed: false, note: "少油" },
      }).success,
      true,
    );
    assert.equal(
      AssistantChatCardSchema.safeParse({
        type: "weight_insight",
        payload: { latestWeightKg: 70.2, deltaKg: 0.4, likelyWaterRetention: true, takeaway: "盐分波动导致水分滞留" },
      }).success,
      true,
    );
    assert.equal(
      AssistantChatCardSchema.safeParse({
        type: "memory_suggestion",
        payload: { proposedSummaryText: "习惯少油", reason: "便于估算" },
      }).success,
      true,
    );
    assert.equal(AssistantChatCardSchema.safeParse({ type: "meal_edit_preview", payload: {} }).success, false);
    assert.equal(AssistantChatCardSchema.safeParse({ type: "weight_insight", payload: {} }).success, false);
    assert.equal(
      AssistantChatCardSchema.safeParse({ type: "memory_suggestion", payload: { proposedSummaryText: "" } }).success,
      false,
    );
    assert.equal(AssistantChatCardSchema.safeParse({ type: "other", payload: {} }).success, false);
  });
});
