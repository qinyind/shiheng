import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as domain from "./index.ts";
import {
  AssistantChatSseEventSchema,
  FOOD_STATES,
  FoodSearchResponseSchema,
  MealRecordSchema,
  normalizeOilInput,
  POROSITY_CLASSES,
  ProfileResponseSchema,
  RemindersResponseSchema,
  TodayResponseSchema,
  UpdateMemoryRequestSchema,
  UserProfileSchema,
  WebhookWeightRequestSchema,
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
});
