import { matchEvergreenChainItems } from "@diet/domain/places";
import { calculateDraftNutrition, mapDomainOilToChoice } from "../lib/nutritionCalc";
import { getTodayIsoDate, inferCurrentMealSlot } from "../lib/format";
import {
  formatLocalIsoDate,
  getWeekDates,
  getWeekStartIsoDate,
  parseIsoDateLocal,
  previewSafePreFeastBuffer,
} from "../lib/weekUtils";
import type {
  ActiveRemediation,
  AiStatusResponse,
  AssistantChatCardEvent,
  AssistantHistoryItem,
  AuthUser,
  CookingMode,
  DayStatus,
  DayType,
  DecideMode,
  DecideResponse,
  FoodSearchItem,
  GenerateRecipesResponse,
  GroceryItem,
  LoginResponse,
  MealItemRecord,
  MealPlanPreferences,
  MealPlanRecord,
  MealRecord,
  MealSlot,
  MealTemplate,
  NearbyPlaceRecord,
  NearbyPlacesResponse,
  OcrLabelResponse,
  ParseAudioResponse,
  ParseMealResponse,
  PlaceDishRecord,
  PlanCommandPreviewResponse,
  PreFeastBufferPlan,
  ProfileResponse,
  RecipeDayPlan,
  RemediationOptionCode,
  RemediationPreviewResponse,
  RemindersResponse,
  ScheduleEventType,
  TodayResponse,
  TranscribeAudioResponse,
  TrendPoint,
  TrendResponse,
  UserMemory,
  UserProfileFields,
  WeeklyInsightsResponse,
  WeeklyPlanResponse,
  WeeklyScheduleDay,
} from "./types";

const DEMO_USER: AuthUser = {
  id: "demo-user-chenmo",
  username: "chenmo",
  displayName: "陈默",
  onboardingCompleted: true,
};

function buildInitialTrendSeries(endIso: string): TrendPoint[] {
  const rawSeries: Array<[number | null, number, boolean?]> = [
    [73.3, 73.25],
    [73.1, 73.24],
    [null, 73.2],
    [73.2, 73.19],
    [73.0, 73.16],
    [72.9, 73.11],
    [73.1, 73.1],
    [72.8, 73.05],
    [null, 73.0],
    [72.9, 72.98],
    [72.7, 72.93],
    [72.8, 72.9],
    [72.6, 72.84],
    [72.7, 72.81],
    [72.5, 72.75],
    [72.6, 72.71],
    [72.4, 72.64],
    [72.3, 72.55],
    [73.2, 72.48, true],
    [72.4, 72.4],
  ];

  const base = new Date(`${endIso}T08:00:00`);
  return rawSeries.map(([raw, ema, winsorized], idx) => {
    const d = new Date(base);
    d.setDate(base.getDate() - (rawSeries.length - 1 - idx));
    const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    return {
      date,
      rawWeightKg: raw,
      emaWeightKg: ema,
      winsorized: Boolean(winsorized),
      interpolated: raw === null,
      bodyFatPct: null,
      source: raw === null ? null : "manual",
    };
  });
}

class DemoBackendStore {
  private date = getTodayIsoDate();
  private dayType: DayType = "training";
  private dayStatus: DayStatus = "complete";
  private activeRemediation: ActiveRemediation | null = null;
  private aiUsedToday = 6;
  private readonly aiDailyLimit = 100;

  private profile: UserProfileFields = {
    userId: DEMO_USER.id,
    displayName: "陈默",
    sex: "male",
    age: 28,
    heightCm: 180,
    weightKg: 72.4,
    bodyFatPct: 16.5,
    activityLevel: "moderate",
    goal: "cut",
    goalRatePct: -18,
    bmrFormula: "mifflin_st_jeor",
    trainingDayCarbSplit: true,
    proteinGPerKg: 2.0,
    fatGPerKg: 0.65,
    currentTdeeKcal: 2420,
    timezone: "Asia/Shanghai",
    onboardingCompleted: true,
  };

  private assistantHistory: AssistantHistoryItem[] = [];

  private memory: UserMemory = {
    summaryText:
      "常用餐具：家里蓝碗米饭约 200g\n常备食材：鸡胸、山姆鸡腿、鸡蛋、燕麦\n习惯口味：少油、不吃香菜与内脏",
    updatedAt: new Date().toISOString(),
    maxLength: 300,
  };

  private reminderRule = {
    enabled: true,
    maxPerDay: 2,
    lunchTime: "12:30",
    dinnerTime: "19:30",
    quietStart: "22:30",
    quietEnd: "07:30",
    skipIfLogged: true,
    timezone: "Asia/Shanghai",
    sentCountToday: 0,
    sentSlotsToday: [] as string[],
  };
  private pushSubscribed = true;

  private meals: MealRecord[] = [
    {
      id: "meal-demo-lunch",
      logDate: this.date,
      mealSlot: "lunch",
      title: "青椒肉丝饭",
      loggedAt: "12:15",
      source: "ai_photo",
      confidence: "high",
      oilTier: "heavy",
      rinsed: false,
      totalGrams: 295,
      kcal: 612,
      proteinG: 36,
      carbsG: 64,
      fatG: 22,
      photoUrl: "/demo/cafeteria_stirfry_rice.jpg",
      items: [
        {
          id: "item-l-1",
          name: "熟米饭",
          grams: 140,
          state: "cooked_steamed",
          weightBasis: "edible",
          ediblePct: 100,
          yieldFactor: 2.35,
          porosityClass: "none",
          rawEquivGrams: 60,
          absorbedOilG: 0,
          kcal: 162,
          proteinG: 3.6,
          carbsG: 36.3,
          fatG: 0.4,
          source: "CFCT 第6版",
        },
        {
          id: "item-l-2",
          name: "猪瘦肉丝",
          grams: 95,
          state: "cooked_stirfried",
          weightBasis: "edible",
          ediblePct: 100,
          yieldFactor: 0.7,
          porosityClass: "dense",
          rawEquivGrams: 136,
          absorbedOilG: 9.8,
          kcal: 365,
          proteinG: 30.8,
          carbsG: 1.5,
          fatG: 17.6,
          source: "CFCT 第6版 + 得率 0.70",
        },
        {
          id: "item-l-3",
          name: "青椒丝",
          grams: 60,
          state: "cooked_stirfried",
          weightBasis: "edible",
          ediblePct: 88,
          yieldFactor: 0.85,
          porosityClass: "medium",
          rawEquivGrams: 71,
          absorbedOilG: 4.2,
          kcal: 85,
          proteinG: 1.6,
          carbsG: 26.2,
          fatG: 4.0,
          source: "CFCT 第6版",
        },
      ],
    },
    {
      id: "meal-demo-breakfast",
      logDate: this.date,
      mealSlot: "breakfast",
      title: "水煮蛋燕麦牛奶",
      loggedAt: "08:30",
      source: "ai_photo",
      confidence: "high",
      oilTier: "light",
      rinsed: false,
      totalGrams: 400,
      kcal: 420,
      proteinG: 28,
      carbsG: 46,
      fatG: 13,
      photoUrl: "/demo/breakfast_oatmeal_eggs.jpg",
      items: [
        {
          id: "item-b-1",
          name: "全蛋（水煮）",
          grams: 100,
          state: "cooked_boiled",
          weightBasis: "edible",
          ediblePct: 88,
          yieldFactor: 1.0,
          porosityClass: "none",
          kcal: 143,
          proteinG: 12.6,
          carbsG: 0.7,
          fatG: 9.5,
          source: "CFCT 第6版",
        },
        {
          id: "item-b-2",
          name: "即食燕麦片（干重）",
          grams: 50,
          state: "dried",
          weightBasis: "edible",
          ediblePct: 100,
          yieldFactor: 1.0,
          porosityClass: "none",
          kcal: 189,
          proteinG: 6.9,
          carbsG: 33.1,
          fatG: 3.4,
          source: "USDA Foundation",
        },
        {
          id: "item-b-3",
          name: "脱脂纯牛奶",
          grams: 250,
          state: "ready_to_eat",
          weightBasis: "edible",
          ediblePct: 100,
          yieldFactor: 1.0,
          porosityClass: "none",
          kcal: 88,
          proteinG: 8.5,
          carbsG: 12.2,
          fatG: 0.1,
          source: "团队扫码库",
        },
      ],
    },
    {
      id: "meal-demo-snack",
      logDate: this.date,
      mealSlot: "snack",
      title: "练后乳清蛋白配香蕉",
      loggedAt: "16:40",
      source: "template",
      confidence: "high",
      oilTier: "light",
      rinsed: false,
      totalGrams: 280,
      kcal: 568,
      proteinG: 46,
      carbsG: 72,
      fatG: 10,
      photoUrl: null,
      items: [
        {
          id: "item-s-1",
          name: "分离乳清蛋白粉",
          grams: 45,
          state: "dried",
          weightBasis: "edible",
          ediblePct: 100,
          yieldFactor: 1.0,
          porosityClass: "none",
          kcal: 171,
          proteinG: 38.0,
          carbsG: 2.0,
          fatG: 1.2,
          source: "团队扫码库",
        },
        {
          id: "item-s-2",
          name: "香蕉（去皮可食部）",
          grams: 130,
          state: "raw",
          weightBasis: "edible",
          ediblePct: 65,
          yieldFactor: 1.0,
          porosityClass: "none",
          kcal: 116,
          proteinG: 1.4,
          carbsG: 29.7,
          fatG: 0.4,
          source: "CFCT 第6版",
        },
        {
          id: "item-s-3",
          name: "全麦贝果",
          grams: 105,
          state: "ready_to_eat",
          weightBasis: "edible",
          ediblePct: 100,
          yieldFactor: 1.0,
          porosityClass: "none",
          kcal: 281,
          proteinG: 6.6,
          carbsG: 40.3,
          fatG: 8.4,
          source: "团队扫码库",
        },
      ],
    },
  ];

  private yesterdayMeals: MealRecord[] = [
    {
      id: "meal-yest-breakfast",
      logDate: this.date,
      mealSlot: "breakfast",
      title: "水煮蛋燕麦牛奶",
      loggedAt: "08:20",
      source: "ai_photo",
      confidence: "high",
      oilTier: "light",
      rinsed: false,
      totalGrams: 400,
      kcal: 420,
      proteinG: 28,
      carbsG: 46,
      fatG: 13,
      photoUrl: "/demo/breakfast_oatmeal_eggs.jpg",
      items: [
        {
          id: "yitem-b-1",
          name: "全蛋（水煮）",
          grams: 100,
          state: "cooked_boiled",
          weightBasis: "edible",
          ediblePct: 88,
          yieldFactor: 1.0,
          porosityClass: "none",
          kcal: 143,
          proteinG: 12.6,
          carbsG: 0.7,
          fatG: 9.5,
          source: "CFCT 第6版",
        },
        {
          id: "yitem-b-2",
          name: "即食燕麦片（干重）",
          grams: 50,
          state: "dried",
          weightBasis: "edible",
          ediblePct: 100,
          yieldFactor: 1.0,
          porosityClass: "none",
          kcal: 189,
          proteinG: 6.9,
          carbsG: 33.1,
          fatG: 3.4,
          source: "USDA Foundation",
        },
        {
          id: "yitem-b-3",
          name: "脱脂纯牛奶",
          grams: 250,
          state: "ready_to_eat",
          weightBasis: "edible",
          ediblePct: 100,
          yieldFactor: 1.0,
          porosityClass: "none",
          kcal: 88,
          proteinG: 8.5,
          carbsG: 12.2,
          fatG: 0.1,
          source: "团队扫码库",
        },
      ],
    },
    {
      id: "meal-yest-lunch",
      logDate: this.date,
      mealSlot: "lunch",
      title: "青椒肉丝饭",
      loggedAt: "12:15",
      source: "ai_photo",
      confidence: "high",
      oilTier: "heavy",
      rinsed: false,
      totalGrams: 295,
      kcal: 612,
      proteinG: 36,
      carbsG: 64,
      fatG: 22,
      photoUrl: "/demo/cafeteria_stirfry_rice.jpg",
      items: [
        {
          id: "yitem-l-1",
          name: "熟米饭",
          grams: 140,
          state: "cooked_steamed",
          weightBasis: "edible",
          ediblePct: 100,
          yieldFactor: 2.35,
          porosityClass: "none",
          rawEquivGrams: 60,
          absorbedOilG: 0,
          kcal: 162,
          proteinG: 3.6,
          carbsG: 36.3,
          fatG: 0.4,
          source: "CFCT 第6版",
        },
        {
          id: "yitem-l-2",
          name: "猪瘦肉丝",
          grams: 95,
          state: "cooked_stirfried",
          weightBasis: "edible",
          ediblePct: 100,
          yieldFactor: 0.7,
          porosityClass: "dense",
          rawEquivGrams: 136,
          absorbedOilG: 9.8,
          kcal: 365,
          proteinG: 30.8,
          carbsG: 1.5,
          fatG: 17.6,
          source: "CFCT 第6版 + 得率 0.70",
        },
        {
          id: "yitem-l-3",
          name: "青椒丝",
          grams: 60,
          state: "cooked_stirfried",
          weightBasis: "edible",
          ediblePct: 88,
          yieldFactor: 0.85,
          porosityClass: "medium",
          rawEquivGrams: 71,
          absorbedOilG: 4.2,
          kcal: 85,
          proteinG: 1.6,
          carbsG: 26.2,
          fatG: 4.0,
          source: "CFCT 第6版",
        },
      ],
    },
    {
      id: "meal-yest-dinner",
      logDate: this.date,
      mealSlot: "dinner",
      title: "香煎鸡胸糙米碗",
      loggedAt: "18:45",
      source: "ai_photo",
      confidence: "high",
      oilTier: "light",
      rinsed: false,
      totalGrams: 360,
      kcal: 548,
      proteinG: 48,
      carbsG: 54,
      fatG: 12,
      photoUrl: null,
      items: [
        {
          id: "yitem-d-1",
          name: "香煎鸡胸肉",
          grams: 160,
          state: "cooked_stirfried",
          weightBasis: "edible",
          ediblePct: 100,
          yieldFactor: 0.75,
          porosityClass: "dense",
          rawEquivGrams: 213,
          absorbedOilG: 4.5,
          kcal: 308,
          proteinG: 42.5,
          carbsG: 1.0,
          fatG: 10.2,
          source: "CFCT 第6版",
        },
        {
          id: "yitem-d-2",
          name: "糙米饭（熟）",
          grams: 200,
          state: "cooked_steamed",
          weightBasis: "edible",
          ediblePct: 100,
          yieldFactor: 2.3,
          porosityClass: "none",
          kcal: 240,
          proteinG: 5.5,
          carbsG: 53.0,
          fatG: 1.8,
          source: "CFCT 第6版",
        },
      ],
    },
    {
      id: "meal-yest-snack",
      logDate: this.date,
      mealSlot: "snack",
      title: "练后乳清蛋白配香蕉",
      loggedAt: "21:15",
      source: "template",
      confidence: "high",
      oilTier: "light",
      rinsed: false,
      totalGrams: 280,
      kcal: 568,
      proteinG: 46,
      carbsG: 72,
      fatG: 10,
      photoUrl: null,
      items: [
        {
          id: "yitem-s-1",
          name: "分离乳清蛋白粉",
          grams: 45,
          state: "dried",
          weightBasis: "edible",
          ediblePct: 100,
          yieldFactor: 1.0,
          porosityClass: "none",
          kcal: 171,
          proteinG: 38.0,
          carbsG: 2.0,
          fatG: 1.2,
          source: "团队扫码库",
        },
        {
          id: "yitem-s-2",
          name: "香蕉（去皮可食部）",
          grams: 130,
          state: "raw",
          weightBasis: "edible",
          ediblePct: 65,
          yieldFactor: 1.0,
          porosityClass: "none",
          kcal: 116,
          proteinG: 1.4,
          carbsG: 29.7,
          fatG: 0.4,
          source: "CFCT 第6版",
        },
        {
          id: "yitem-s-3",
          name: "全麦贝果",
          grams: 105,
          state: "ready_to_eat",
          weightBasis: "edible",
          ediblePct: 100,
          yieldFactor: 1.0,
          porosityClass: "none",
          kcal: 281,
          proteinG: 6.6,
          carbsG: 40.3,
          fatG: 8.4,
          source: "团队扫码库",
        },
      ],
    },
  ];

  private foods: FoodSearchItem[] = [
    {
      id: "tf-01",
      name: "山姆会员店·去皮烤鸡腿肉",
      brand: "Member's Mark",
      barcode: "6923450656181",
      tier: 0,
      source: "团队扫码库",
      state: "cooked_baked",
      weightBasis: "edible",
      ediblePct: 100,
      yieldFactor: 0.72,
      porosityClass: "none",
      kcalPer100g: 162,
      proteinPer100g: 25.4,
      carbsPer100g: 1.8,
      fatPer100g: 5.8,
    },
    {
      id: "tf-02",
      name: "三元极致 0 脂高钙纯牛奶",
      brand: "三元",
      barcode: "6901236341582",
      tier: 0,
      source: "团队扫码库",
      state: "ready_to_eat",
      weightBasis: "edible",
      ediblePct: 100,
      yieldFactor: 1.0,
      porosityClass: "none",
      servingUnit: "盒",
      servingSizeG: 250,
      packageNetG: 250,
      kcalPer100g: 35,
      proteinPer100g: 3.4,
      carbsPer100g: 4.9,
      fatPer100g: 0.0,
    },
    {
      id: "tf-03",
      name: "简爱父爱配方 0% 蔗糖酸奶",
      brand: "简爱",
      barcode: "6970239120045",
      tier: 0,
      source: "团队扫码库",
      state: "ready_to_eat",
      weightBasis: "edible",
      ediblePct: 100,
      yieldFactor: 1.0,
      porosityClass: "none",
      servingUnit: "杯",
      servingSizeG: 135,
      packageNetG: 135,
      kcalPer100g: 69,
      proteinPer100g: 4.0,
      carbsPer100g: 4.8,
      fatPer100g: 3.7,
    },
    {
      id: "cf-01",
      name: "蒸大米饭（熟重）",
      tier: 1,
      source: "CFCT 第6版",
      state: "cooked_steamed",
      weightBasis: "edible",
      ediblePct: 100,
      yieldFactor: 2.35,
      porosityClass: "none",
      kcalPer100g: 116,
      proteinPer100g: 2.6,
      carbsPer100g: 25.9,
      fatPer100g: 0.3,
    },
    {
      id: "cf-02",
      name: "大米（生米）",
      tier: 1,
      source: "CFCT 第6版",
      state: "raw",
      weightBasis: "edible",
      ediblePct: 100,
      yieldFactor: 1.0,
      porosityClass: "none",
      kcalPer100g: 346,
      proteinPer100g: 7.4,
      carbsPer100g: 77.9,
      fatPer100g: 0.8,
    },
    {
      id: "cf-03",
      name: "鸡胸肉（去皮生重）",
      tier: 1,
      source: "CFCT 第6版",
      state: "raw",
      weightBasis: "edible",
      ediblePct: 100,
      yieldFactor: 1.0,
      porosityClass: "dense",
      kcalPer100g: 118,
      proteinPer100g: 24.6,
      carbsPer100g: 0.6,
      fatPer100g: 1.9,
    },
    {
      id: "cf-04",
      name: "鸡胸肉（水煮熟重）",
      tier: 1,
      source: "CFCT 第6版",
      state: "cooked_boiled",
      weightBasis: "edible",
      ediblePct: 100,
      yieldFactor: 0.75,
      porosityClass: "none",
      kcalPer100g: 157,
      proteinPer100g: 32.8,
      carbsPer100g: 0.8,
      fatPer100g: 2.5,
    },
    {
      id: "cf-05",
      name: "猪瘦肉（生重）",
      tier: 1,
      source: "CFCT 第6版",
      state: "raw",
      weightBasis: "edible",
      ediblePct: 100,
      yieldFactor: 1.0,
      porosityClass: "dense",
      kcalPer100g: 143,
      proteinPer100g: 20.3,
      carbsPer100g: 1.5,
      fatPer100g: 6.2,
    },
    {
      id: "cf-06",
      name: "嫩豆腐（生/即食）",
      tier: 1,
      source: "CFCT 第6版",
      state: "ready_to_eat",
      weightBasis: "edible",
      ediblePct: 100,
      yieldFactor: 1.0,
      porosityClass: "medium",
      kcalPer100g: 57,
      proteinPer100g: 5.0,
      carbsPer100g: 2.5,
      fatPer100g: 3.0,
    },
    {
      id: "cf-07",
      name: "西兰花（水煮熟重）",
      tier: 1,
      source: "CFCT 第6版",
      state: "cooked_boiled",
      weightBasis: "edible",
      ediblePct: 83,
      yieldFactor: 0.9,
      porosityClass: "none",
      kcalPer100g: 35,
      proteinPer100g: 3.7,
      carbsPer100g: 4.3,
      fatPer100g: 0.4,
    },
    {
      id: "cf-08",
      name: "去皮鸡腿肉（生重）",
      tier: 2,
      source: "USDA Foundation",
      state: "raw",
      weightBasis: "edible",
      ediblePct: 100,
      yieldFactor: 1.0,
      porosityClass: "dense",
      kcalPer100g: 121,
      proteinPer100g: 19.7,
      carbsPer100g: 0.0,
      fatPer100g: 4.1,
    },
  ];

  private templates: MealTemplate[] = [
    {
      id: "tpl-01",
      name: "水煮蛋燕麦牛奶",
      mealSlot: "breakfast",
      oilTier: "light",
      rinsed: false,
      kcal: 420,
      proteinG: 28,
      carbsG: 46,
      fatG: 13,
      items: [
        {
          id: "ti-1",
          name: "全蛋（水煮）",
          grams: 100,
          state: "cooked_boiled",
          weightBasis: "edible",
          ediblePct: 100,
          kcal: 143,
          proteinG: 12.6,
          carbsG: 0.7,
          fatG: 9.5,
        },
        {
          id: "ti-2",
          name: "即食燕麦片",
          grams: 50,
          state: "dried",
          weightBasis: "edible",
          ediblePct: 100,
          kcal: 189,
          proteinG: 6.9,
          carbsG: 33.1,
          fatG: 3.4,
        },
        {
          id: "ti-3",
          name: "脱脂牛奶",
          grams: 250,
          state: "ready_to_eat",
          weightBasis: "edible",
          ediblePct: 100,
          kcal: 88,
          proteinG: 8.5,
          carbsG: 12.2,
          fatG: 0.1,
        },
      ],
    },
    {
      id: "tpl-02",
      name: "山姆鸡腿配蓝碗米饭",
      mealSlot: "lunch",
      oilTier: "light",
      rinsed: false,
      kcal: 540,
      proteinG: 48,
      carbsG: 55,
      fatG: 13,
      items: [
        {
          id: "ti-4",
          name: "山姆去皮烤鸡腿肉",
          grams: 180,
          state: "cooked_baked",
          weightBasis: "edible",
          ediblePct: 100,
          kcal: 292,
          proteinG: 45.7,
          carbsG: 3.2,
          fatG: 10.4,
        },
        {
          id: "ti-5",
          name: "熟米饭",
          grams: 200,
          state: "cooked_steamed",
          weightBasis: "edible",
          ediblePct: 100,
          kcal: 232,
          proteinG: 5.2,
          carbsG: 51.8,
          fatG: 0.6,
        },
      ],
    },
    {
      id: "tpl-03",
      name: "鸡腿肉豆腐蔬菜面",
      mealSlot: "dinner",
      oilTier: "light",
      rinsed: false,
      kcal: 556,
      proteinG: 51,
      carbsG: 59,
      fatG: 11,
      items: [
        {
          id: "ti-6",
          name: "去皮鸡腿肉",
          grams: 190,
          state: "cooked_boiled",
          weightBasis: "edible",
          ediblePct: 100,
          kcal: 230,
          proteinG: 37.4,
          carbsG: 0,
          fatG: 7.8,
        },
        {
          id: "ti-7",
          name: "嫩豆腐",
          grams: 150,
          state: "ready_to_eat",
          weightBasis: "edible",
          ediblePct: 100,
          kcal: 86,
          proteinG: 7.5,
          carbsG: 3.8,
          fatG: 4.5,
        },
        {
          id: "ti-8",
          name: "干挂面",
          grams: 75,
          state: "dried",
          weightBasis: "edible",
          ediblePct: 100,
          kcal: 240,
          proteinG: 6.1,
          carbsG: 55.2,
          fatG: 0.6,
        },
      ],
    },
    {
      id: "tpl-04",
      name: "练后双勺蛋白粉+香蕉",
      mealSlot: "snack",
      oilTier: "light",
      rinsed: false,
      kcal: 298,
      proteinG: 42,
      carbsG: 31,
      fatG: 2,
      items: [
        {
          id: "ti-9",
          name: "分离乳清蛋白粉",
          grams: 48,
          state: "dried",
          weightBasis: "edible",
          ediblePct: 100,
          kcal: 182,
          proteinG: 40.6,
          carbsG: 2.1,
          fatG: 1.4,
        },
        {
          id: "ti-10",
          name: "香蕉",
          grams: 130,
          state: "raw",
          weightBasis: "edible",
          ediblePct: 100,
          kcal: 116,
          proteinG: 1.4,
          carbsG: 28.9,
          fatG: 0.4,
        },
      ],
    },
    {
      id: "tpl-05",
      name: "食堂减脂打菜（过水版）",
      mealSlot: "lunch",
      oilTier: "normal",
      rinsed: true,
      kcal: 504,
      proteinG: 36,
      carbsG: 64,
      fatG: 10,
      items: [
        {
          id: "ti-11",
          name: "熟米饭",
          grams: 140,
          state: "cooked_steamed",
          weightBasis: "edible",
          ediblePct: 100,
          kcal: 162,
          proteinG: 3.6,
          carbsG: 36.3,
          fatG: 0.4,
        },
        {
          id: "ti-12",
          name: "瘦肉炒青椒（过水）",
          grams: 155,
          state: "cooked_stirfried",
          weightBasis: "edible",
          ediblePct: 100,
          kcal: 342,
          proteinG: 32.4,
          carbsG: 27.7,
          fatG: 9.6,
        },
      ],
    },
    {
      id: "tpl-06",
      name: "睡前无糖酸奶碗",
      mealSlot: "snack",
      oilTier: "light",
      rinsed: false,
      kcal: 215,
      proteinG: 16,
      carbsG: 21,
      fatG: 7,
      items: [
        {
          id: "ti-13",
          name: "简爱 0 蔗糖酸奶",
          grams: 200,
          state: "ready_to_eat",
          weightBasis: "edible",
          ediblePct: 100,
          kcal: 138,
          proteinG: 8,
          carbsG: 9.6,
          fatG: 7.4,
        },
        {
          id: "ti-14",
          name: "蓝莓",
          grams: 80,
          state: "raw",
          weightBasis: "edible",
          ediblePct: 100,
          kcal: 46,
          proteinG: 0.6,
          carbsG: 11.4,
          fatG: 0.2,
        },
      ],
    },
  ];

  private trendSeries: TrendPoint[] = buildInitialTrendSeries(this.date);

  // ============================================================
  // Phase 2 Demo State (Weekly Plan, Places Flywheel, Weekly Insights)
  // ============================================================
  private weeklyScheduleMap: Map<
    string,
    { dayType: DayType; eventType: ScheduleEventType; bufferKcal: number; note: string | null }
  > = (() => {
    const start = getWeekStartIsoDate(this.date);
    const dates = getWeekDates(start);
    const defaults: Array<{
      dayType: DayType;
      eventType: ScheduleEventType;
      bufferKcal: number;
      note: string | null;
    }> = [
      { dayType: "training", eventType: "normal", bufferKcal: 0, note: "上肢推拉训练" },
      { dayType: "training", eventType: "normal", bufferKcal: 0, note: "下肢深蹲日" },
      { dayType: "rest", eventType: "travel", bufferKcal: 0, note: "外勤客户拜访" },
      { dayType: "training", eventType: "normal", bufferKcal: 0, note: "背部与核心" },
      { dayType: "training", eventType: "feast", bufferKcal: 600, note: "周五晚团队聚餐" },
      { dayType: "training", eventType: "normal", bufferKcal: 0, note: "周末全身循环" },
      { dayType: "rest", eventType: "normal", bufferKcal: 0, note: "主动恢复散步" },
    ];
    const map = new Map<
      string,
      { dayType: DayType; eventType: ScheduleEventType; bufferKcal: number; note: string | null }
    >();
    dates.forEach((d, idx) => {
      map.set(
        d,
        defaults[idx] ?? { dayType: "rest", eventType: "normal", bufferKcal: 0, note: null },
      );
    });
    return map;
  })();

  private savedMealPlans: MealPlanRecord[] = [];
  private dismissedWeeks = new Set<string>();

  private savedPlacesList: NearbyPlaceRecord[] = [
    {
      poiId: "B0FFDEMO01",
      placeId: "sp-demo-1",
      name: "潮味鲜牛肉火锅（科技园店）",
      category: "潮汕牛肉火锅",
      address: "高新南一道 18 号",
      lat: 31.2304,
      lng: 121.4737,
      distanceM: 320,
      avgCostCny: 68,
      businessHours: "11:00-22:30",
      visited: true,
      visitCount: 4,
      lastVisitedAt: new Date(Date.now() - 86400_000 * 3).toISOString(),
      fitnessScore: 95,
      fitScore: 94,
      oilRating: "light",
      note: "清汤锅底，酱料只用芹菜粒+生抽+小米辣",
      dishes: [
        {
          id: "pd-demo-1",
          placeId: "sp-demo-1",
          poiId: "B0FFDEMO01",
          name: "吊龙+匙仁拼盘配生菜（清汤）",
          grams: 340,
          kcal: 448,
          proteinG: 52,
          carbsG: 12,
          fatG: 18,
          oilNote: "清汤涮煮不沾沙茶酱",
          source: "user_logged",
          createdAt: new Date(Date.now() - 86400_000 * 5).toISOString(),
        },
        {
          id: "pd-demo-2",
          placeId: "sp-demo-1",
          poiId: "B0FFDEMO01",
          name: "鲜切嫩肉单人餐+半份粿条",
          grams: 360,
          kcal: 510,
          proteinG: 46,
          carbsG: 48,
          fatG: 13,
          oilNote: "清汤去浮油",
          source: "user_logged",
          createdAt: new Date(Date.now() - 86400_000 * 3).toISOString(),
        },
      ],
      chainMatches: [],
      aiSuggestion: null,
    },
    {
      poiId: "B0FFDEMO02",
      placeId: "sp-demo-2",
      name: "沙县小吃（软件园二期店）",
      category: "中式简餐",
      address: "科苑路 66 号",
      lat: 31.2289,
      lng: 121.4712,
      distanceM: 480,
      avgCostCny: 22,
      businessHours: "07:00-21:30",
      visited: true,
      visitCount: 6,
      lastVisitedAt: new Date(Date.now() - 86400_000 * 2).toISOString(),
      fitnessScore: 86,
      fitScore: 89,
      oilRating: "normal",
      note: "直接跟老板说鸡腿去皮、青菜少油",
      dishes: [
        {
          id: "pd-demo-3",
          placeId: "sp-demo-2",
          poiId: "B0FFDEMO02",
          name: "去皮卤鸡腿饭（半碗饭+加卤蛋）",
          grams: 390,
          kcal: 535,
          proteinG: 44,
          carbsG: 56,
          fatG: 14,
          oilNote: "去鸡皮少浇卤汁",
          source: "user_logged",
          createdAt: new Date(Date.now() - 86400_000 * 2).toISOString(),
        },
      ],
      chainMatches: [],
      aiSuggestion: null,
    },
  ];

  private discoveredPlacesSeed: NearbyPlaceRecord[] = [
    {
      poiId: "B0FFDISC01",
      placeId: null,
      name: "麦当劳（中心城餐厅）",
      category: "快餐连锁",
      address: "中心广场 B1 层 108",
      lat: 31.2315,
      lng: 121.4751,
      distanceM: 290,
      avgCostCny: 36,
      businessHours: "06:30-23:00",
      visited: false,
      visitCount: 0,
      lastVisitedAt: null,
      fitnessScore: 84,
      fitScore: 88,
      oilRating: null,
      note: null,
      dishes: [],
      chainMatches: matchEvergreenChainItems("麦当劳", "快餐连锁").slice(0, 2),
      aiSuggestion: {
        summary: "命中长青连锁单品，点板烧鸡腿堡去酱 + 小玉米杯，精准匹配今晚蛋白缺口。",
        recommendedDishes: ["板烧鸡腿堡（去沙拉酱）", "小杯玉米杯 + 零度可乐"],
        avoidTips: ["避开炸薯条与麦辣鸡翅，酱包单拿少蘸"],
        source: "chain_db",
      },
    },
    {
      poiId: "B0FFDISC02",
      placeId: null,
      name: "谷田稻香·轻食瓦锅饭",
      category: "简餐轻食",
      address: "创智天地广场 2 楼",
      lat: 31.2321,
      lng: 121.4762,
      distanceM: 540,
      avgCostCny: 38,
      businessHours: "10:30-21:00",
      visited: false,
      visitCount: 0,
      lastVisitedAt: null,
      fitnessScore: 87,
      fitScore: 86,
      oilRating: null,
      note: null,
      dishes: [],
      chainMatches: [],
      aiSuggestion: {
        summary: "可选清蒸鲈鱼或香菇滑鸡配杂粮饭，蛋白高且烹调油明显低于川湘盖饭。",
        recommendedDishes: ["清蒸鲈鱼半份 + 杂粮饭 150g", "白灼菜心"],
        avoidTips: ["尽量不点梅菜扣肉与油淋茄子，米饭留三分之一"],
        source: "ai",
      },
    },
    {
      poiId: "B0FFDISC03",
      placeId: null,
      name: "全家 FamilyMart（高新南店）",
      category: "便利店",
      address: "高新南四道 12 号",
      lat: 31.2298,
      lng: 121.4744,
      distanceM: 180,
      avgCostCny: 24,
      businessHours: "00:00-24:00",
      visited: false,
      visitCount: 0,
      lastVisitedAt: null,
      fitnessScore: 91,
      fitScore: 93,
      oilRating: null,
      note: null,
      dishes: [],
      chainMatches: [
        {
          id: "chain-cvs-1",
          brand: "全家",
          name: "黑椒即食鸡胸肉 + 2颗茶叶蛋 + 饭团",
          category: "便利店",
          grams: 340,
          kcal: 478,
          proteinG: 48,
          carbsG: 42,
          fatG: 12,
          tip: "包装自带营养成分表，零隐藏烹调油。",
        },
      ],
      aiSuggestion: {
        summary: "应急高蛋白零盲区：即食鸡胸肉 + 茶叶蛋 + 金枪鱼饭团，直接补齐 48g 蛋白。",
        recommendedDishes: ["即食黑椒鸡胸肉 120g", "茶叶蛋 2 颗 + 关东煮萝卜魔芋"],
        avoidTips: ["避开酥皮面包与蛋黄酱三明治"],
        source: "chain_db",
      },
    },
  ];

  private computeSafetyFloors() {
    const bw = this.profile.weightKg;
    const bmrKcal = Math.round(
      10 * bw +
        6.25 * this.profile.heightCm -
        5 * this.profile.age +
        (this.profile.sex === "male" ? 5 : -161),
    );
    const ffmKg = this.profile.bodyFatPct
      ? Number((bw * (1 - this.profile.bodyFatPct / 100)).toFixed(1))
      : Number((bw * 0.83).toFixed(1));
    const minKcal = Math.max(
      bmrKcal,
      Math.round(ffmKg * (this.profile.sex === "male" ? 25 : 30)),
      this.profile.sex === "male" ? 1500 : 1200,
    );
    const minProteinG = Math.round(bw * Math.max(1.8, this.profile.proteinGPerKg));
    const minFatRegularG = Math.max(Math.round(bw * this.profile.fatGPerKg), 45);
    const minFatEmergencyG = Math.round(bw * 0.5);
    return {
      bmrKcal,
      ffmKg,
      minKcal,
      minProteinG,
      minFatRegularG,
      minFatEmergencyG,
      maxDailyDeductionKcal: Math.min(Math.round(2240 * 0.15), 300),
    };
  }

  private computeTargets() {
    const baseAvg = this.profile.currentTdeeKcal
      ? Math.max(
          this.computeSafetyFloors().minKcal,
          Math.round(
            this.profile.currentTdeeKcal *
              (1 +
                (this.profile.goal === "cut"
                  ? Math.min(-5, Math.max(-25, this.profile.goalRatePct))
                  : this.profile.goal === "gain"
                    ? Math.max(5, Math.min(15, this.profile.goalRatePct))
                    : 0) /
                  100),
          ),
        )
      : this.dayType === "training"
        ? 2240
        : 2040;
    const baseKcal =
      this.profile.currentTdeeKcal && this.profile.trainingDayCarbSplit
        ? this.dayType === "training"
          ? Math.round(baseAvg * 1.06)
          : Math.round(baseAvg * 0.96)
        : baseAvg;
    const remediationDeltaKcal = this.activeRemediation?.dailyDeltaKcal ?? 0;
    const floors = this.computeSafetyFloors();
    const kcal = Math.max(floors.minKcal, baseKcal + remediationDeltaKcal);
    const proteinG = Math.max(
      floors.minProteinG,
      Math.round(this.profile.weightKg * (this.profile.proteinGPerKg || 2)),
    );
    const fatG = Math.max(
      floors.minFatRegularG,
      Math.round(this.profile.weightKg * (this.profile.fatGPerKg || 0.75)),
    );
    const carbsG = Math.max(0, Math.round((kcal - proteinG * 4 - fatG * 9) / 4));
    return {
      kcal,
      proteinG,
      carbsG,
      fatG,
      baseKcal,
      remediationDeltaKcal,
      source: this.profile.currentTdeeKcal ? "calibrated" : "cold_start",
    };
  }

  private handoffDismissed = false;

  login(username: string): LoginResponse {
    return {
      token: "demo_session_token_v2",
      user: { ...DEMO_USER, username: username || DEMO_USER.username },
    };
  }

  me(): { user: AuthUser } {
    return { user: DEMO_USER };
  }

  getToday(date?: string): TodayResponse {
    const activeDate = date || this.date;
    const targets = this.computeTargets();
    const consumed = this.meals.reduce(
      (acc, m) => ({
        kcal: acc.kcal + m.kcal,
        proteinG: acc.proteinG + m.proteinG,
        carbsG: acc.carbsG + m.carbsG,
        fatG: acc.fatG + m.fatG,
      }),
      { kcal: 0, proteinG: 0, carbsG: 0, fatG: 0 },
    );
    const remaining = {
      kcal: Math.round(targets.kcal - consumed.kcal),
      proteinG: Math.round(targets.proteinG - consumed.proteinG),
      carbsG: Math.round(targets.carbsG - consumed.carbsG),
      fatG: Math.round(targets.fatG - consumed.fatG),
    };
    const pct = (c: number, t: number) =>
      Math.max(0, Math.min(100, Math.round((c / Math.max(1, t)) * 100)));
    const excessKcal = Math.max(0, -remaining.kcal);
    const weeklyTargetKcal = targets.kcal * 7;

    const text =
      remaining.proteinG > 20
        ? `晚饭补 ${remaining.proteinG}g 蛋白 · 按冰箱食材凑一顿`
        : excessKcal > 0
          ? `今日多出 ${excessKcal} kcal · 去全周恢复温和调整`
          : "今日节奏很稳 · 看看今晚清淡加餐建议";

    const yesterdayDt = parseIsoDateLocal(activeDate);
    yesterdayDt.setDate(yesterdayDt.getDate() - 1);
    const yesterdayIso = formatLocalIsoDate(yesterdayDt);

    const yesterdayHandoff =
      !this.handoffDismissed && !this.activeRemediation && activeDate === this.date
        ? {
            kind: "excess_budget" as const,
            yesterdayDate: yesterdayIso,
            excessKcal: 460,
            weeklyImpactPct: 3.1,
            spreadDays: 3,
            dailyDeltaKcal: -153,
            headline: "昨天多摄入 460 kcal（仅占全周 3.1%）",
            description: "可直接翻篇，或未来 3 天每天温和微调 153 kcal。",
          }
        : null;

    const todayPlan = this.getWeeklyPlan(activeDate).days.find((d) => d.planDate === activeDate);
    return {
      date: activeDate,
      dayType: this.dayType,
      dayStatus: this.dayStatus,
      targets: {
        ...targets,
        preFeastBufferKcal: todayPlan?.preFeastBuffer?.cappedBufferKcal ?? 0,
        daytimeTargetKcal: todayPlan?.preFeastBuffer?.adjustedDaytimeKcal,
      },
      schedule: todayPlan
        ? {
            eventType: todayPlan.eventType,
            bufferKcal: todayPlan.bufferKcal,
            note: todayPlan.note,
            preFeastBuffer: todayPlan.preFeastBuffer,
          }
        : null,
      consumed,
      remaining,
      progress: {
        kcalPct: pct(consumed.kcal, targets.kcal),
        proteinPct: pct(consumed.proteinG, targets.proteinG),
        carbsPct: pct(consumed.carbsG, targets.carbsG),
        fatPct: pct(consumed.fatG, targets.fatG),
      },
      weekBudget: {
        startDate: activeDate,
        endDate: activeDate,
        targetKcal: weeklyTargetKcal,
        consumedKcal: Math.round(weeklyTargetKcal * 0.78 + excessKcal),
        remainingKcal: Math.max(0, Math.round(weeklyTargetKcal * 0.22 - excessKcal)),
        excessKcal,
        weeklyImpactPct: Number(((excessKcal / weeklyTargetKcal) * 100).toFixed(1)),
        daysLogged: 6,
        avgDailyKcal: 2110,
      },
      meals: [...this.meals],
      yesterdayMeals: this.yesterdayMeals.map((m) => ({
        id: m.id,
        mealSlot: m.mealSlot,
        title: m.title,
        kcal: m.kcal,
        proteinG: m.proteinG,
        photoUrl: m.photoUrl ?? null,
      })),
      yesterdayLunch: (() => {
        const preferred =
          this.yesterdayMeals.find((m) => m.mealSlot === "lunch") ??
          this.yesterdayMeals[this.yesterdayMeals.length - 1] ??
          null;
        return preferred
          ? {
              id: preferred.id,
              mealSlot: preferred.mealSlot,
              title: preferred.title,
              kcal: preferred.kcal,
              proteinG: preferred.proteinG,
              photoUrl: preferred.photoUrl ?? null,
            }
          : null;
      })(),
      suggestion: {
        headline: text,
        text,
        actionLabel: "去凑一顿",
        targetMode: "fridge",
      },
      activeRemediation: this.activeRemediation,
      yesterdayHandoff,
    };
  }

  resolveTodayHandoff(payload: {
    date?: string;
    action:
      | "dismiss"
      | "mark_rough"
      | "flip_page"
      | "gentle_spread"
      | "confirm_trained"
      | "defer_training_to_today";
  }): TodayResponse {
    this.handoffDismissed = true;
    if (payload.action === "gentle_spread") {
      this.applyRemediation("B", 460, 3);
    } else if (payload.action === "defer_training_to_today") {
      this.dayType = "training";
    }
    return this.getToday(payload.date);
  }

  setDayStatus(payload: { dayType?: DayType; dayStatus?: DayStatus }): TodayResponse {
    if (payload.dayType) this.dayType = payload.dayType;
    if (payload.dayStatus) this.dayStatus = payload.dayStatus;
    return this.getToday();
  }

  createMeal(input: {
    date?: string;
    mealSlot: MealSlot;
    title: string;
    oilTier: "light" | "normal" | "heavy";
    rinsed: boolean;
    photoUrl?: string | null;
    items: MealItemRecord[];
  }): MealRecord {
    const totals = input.items.reduce(
      (acc, i) => ({
        kcal: acc.kcal + Math.round(i.kcal),
        proteinG: acc.proteinG + Math.round(i.proteinG),
        carbsG: acc.carbsG + Math.round(i.carbsG),
        fatG: acc.fatG + Math.round(i.fatG),
        totalGrams: acc.totalGrams + Math.round(i.grams),
      }),
      { kcal: 0, proteinG: 0, carbsG: 0, fatG: 0, totalGrams: 0 },
    );
    const now = new Date();
    const hm = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
    const meal: MealRecord = {
      id: `meal-${Date.now()}`,
      logDate: input.date || this.date,
      mealSlot: input.mealSlot,
      title: input.title,
      loggedAt: hm,
      oilTier: input.oilTier,
      rinsed: input.rinsed,
      totalGrams: totals.totalGrams,
      kcal: totals.kcal,
      proteinG: totals.proteinG,
      carbsG: totals.carbsG,
      fatG: totals.fatG,
      photoUrl: input.photoUrl ?? null,
      items: input.items,
    };
    this.meals = [meal, ...this.meals];
    return meal;
  }

  updateMeal(
    id: string,
    patch: {
      title?: string;
      mealSlot?: MealSlot;
      oilTier?: "light" | "normal" | "heavy";
      rinsed?: boolean;
      items?: MealItemRecord[];
    },
  ): MealRecord {
    const target = this.meals.find((m) => m.id === id);
    if (!target) throw new Error("未找到该餐次记录");
    const items = patch.items ?? target.items;
    const totals = items.reduce(
      (acc, i) => ({
        kcal: acc.kcal + Math.round(i.kcal),
        proteinG: acc.proteinG + Math.round(i.proteinG),
        carbsG: acc.carbsG + Math.round(i.carbsG),
        fatG: acc.fatG + Math.round(i.fatG),
        totalGrams: acc.totalGrams + Math.round(i.grams),
      }),
      { kcal: 0, proteinG: 0, carbsG: 0, fatG: 0, totalGrams: 0 },
    );
    const updated: MealRecord = {
      ...target,
      title: patch.title ?? target.title,
      mealSlot: patch.mealSlot ?? target.mealSlot,
      oilTier: patch.oilTier ?? target.oilTier,
      rinsed: patch.rinsed ?? target.rinsed,
      totalGrams: totals.totalGrams,
      kcal: totals.kcal,
      proteinG: totals.proteinG,
      carbsG: totals.carbsG,
      fatG: totals.fatG,
      items,
    };
    this.meals = this.meals.map((m) => (m.id === id ? updated : m));
    return updated;
  }

  deleteMeal(id: string): { ok: true } {
    this.meals = this.meals.filter((m) => m.id !== id);
    return { ok: true };
  }

  repeatYesterday(payload?: { date?: string; mealSlot?: MealSlot }): MealRecord {
    if (this.yesterdayMeals.length === 0) {
      throw Object.assign(new Error("昨天没有可复用的餐食记录"), { status: 404 });
    }

    let sourceMeals: MealRecord[];
    if (payload?.mealSlot) {
      sourceMeals = this.yesterdayMeals.filter((m) => m.mealSlot === payload.mealSlot);
    } else {
      const currentSlot = inferCurrentMealSlot();
      const matched = this.yesterdayMeals.filter((m) => m.mealSlot === currentSlot);
      if (matched.length > 0) {
        sourceMeals = matched;
      } else {
        const latestSlot = this.yesterdayMeals[this.yesterdayMeals.length - 1].mealSlot;
        sourceMeals = this.yesterdayMeals.filter((m) => m.mealSlot === latestSlot);
      }
    }

    if (sourceMeals.length === 0) {
      throw Object.assign(new Error("昨天该餐次没有可复用的记录"), { status: 404 });
    }

    const copied = sourceMeals.map((source) =>
      this.createMeal({
        date: payload?.date,
        mealSlot: source.mealSlot,
        title: source.title,
        oilTier: source.oilTier,
        rinsed: source.rinsed,
        photoUrl: source.photoUrl ?? null,
        items: source.items.map((item, idx) => ({ ...item, id: `rep-${Date.now()}-${idx}` })),
      }),
    );
    return copied[0];
  }

  searchFoods(query: string, state?: string): FoodSearchItem[] {
    const q = query.trim().toLowerCase();
    return this.foods
      .filter((f) => {
        if (state && state !== "all" && f.state !== state) return false;
        if (!q) return true;
        return (
          f.name.toLowerCase().includes(q) ||
          (f.brand?.toLowerCase().includes(q) ?? false) ||
          (f.barcode?.includes(q) ?? false)
        );
      })
      .sort((a, b) => a.tier - b.tier);
  }

  findByBarcode(code: string): FoodSearchItem | null {
    return this.foods.find((f) => f.barcode === code.trim()) ?? null;
  }

  addTeamFood(input: Omit<FoodSearchItem, "id" | "tier" | "source">): FoodSearchItem {
    const created: FoodSearchItem = {
      ...input,
      id: `tf-${Date.now()}`,
      tier: 0,
      source: "团队扫码库",
    };
    this.foods = [created, ...this.foods];
    return created;
  }

  updateTeamFood(id: string, patch: Partial<FoodSearchItem>): FoodSearchItem {
    const idx = this.foods.findIndex((f) => f.id === id);
    if (idx < 0) throw new Error("未找到该扫码食物记录");
    const updated: FoodSearchItem = { ...this.foods[idx], ...patch };
    this.foods[idx] = updated;
    return updated;
  }

  deleteTeamFood(id: string): { ok: boolean; id: string } {
    this.foods = this.foods.filter((f) => f.id !== id);
    return { ok: true, id };
  }

  getTemplates(): MealTemplate[] {
    return [...this.templates];
  }

  createTemplate(input: Omit<MealTemplate, "id">): MealTemplate {
    const tpl: MealTemplate = { ...input, id: `tpl-${Date.now()}` };
    this.templates = [tpl, ...this.templates];
    return tpl;
  }

  applyTemplate(id: string): MealRecord {
    const tpl = this.templates.find((t) => t.id === id);
    if (!tpl) throw new Error("模板不存在");
    return this.createMeal({
      mealSlot: tpl.mealSlot,
      title: tpl.name,
      oilTier: tpl.oilTier,
      rinsed: tpl.rinsed,
      items: tpl.items.map((item, idx) => ({ ...item, id: `tpl-item-${Date.now()}-${idx}` })),
    });
  }

  getTrend(days = 20): TrendResponse {
    const series = this.trendSeries.slice(-days);
    const latest = series[series.length - 1];
    const weekAgo = series[Math.max(0, series.length - 8)];
    const spikePoint = [...series].reverse().find((p) => p.winsorized);
    return {
      days: series.length,
      series,
      latestWeightKg: latest?.rawWeightKg ?? this.profile.weightKg,
      latestEmaKg: latest?.emaWeightKg ?? this.profile.weightKg,
      weeklyDeltaKg: Number(
        ((latest?.emaWeightKg ?? 72.4) - (weekAgo?.emaWeightKg ?? 72.8)).toFixed(1),
      ),
      syncedToday: true,
      fluctuation: spikePoint
        ? {
            date: spikePoint.date,
            deltaKg: 0.9,
            emaDeltaKg: 0.7,
            status: "water_spike",
            likelyWaterRetention: true,
            label: "昨日 +0.9kg · 水分波动",
            explanation: "高钠外食后肌糖原与体液暂留，趋势线已自动截尾平滑，不影响真实脂肪趋势。",
          }
        : null,
      calibration: {
        status: "calibrated",
        statusNote: "本周完整记餐 6/7 天 · 趋势建议小幅下调 60 kcal/日",
        nextAdjustLabel: "建议 -60",
        daysTracked: 20,
        minColdStartDays: 14,
        weighInsLast7d: 6,
        minWeighIns7d: 3,
        completeMealDaysLast7d: 6,
        minCompleteDays7d: 5,
        estimatedTdeeKcal: 2360,
        previousTdeeKcal: this.profile.currentTdeeKcal ?? 2420,
        observedTdeeKcal: 2120,
        recommendedTdeeKcal: 2360,
        weeklyDeltaKcal: -60,
        canApplyCalibration: (this.profile.currentTdeeKcal ?? 2420) !== 2360,
        tdeeSource: this.profile.currentTdeeKcal ? "calibrated" : "cold_start",
      },
    };
  }

  applyTrendCalibration(tdeeKcal?: number) {
    const nextTdee =
      typeof tdeeKcal === "number" && Number.isFinite(tdeeKcal) ? Math.round(tdeeKcal) : 2360;
    this.profile = { ...this.profile, currentTdeeKcal: nextTdee };
    const t = this.computeTargets();
    return {
      profile: { ...this.profile },
      targets: {
        kcal: t.kcal,
        proteinG: t.proteinG,
        carbsG: t.carbsG,
        fatG: t.fatG,
        tdeeKcal: nextTdee,
      },
      calibration: this.getTrend(20).calibration,
    };
  }

  logWeight(weightKg: number, date?: string): TrendResponse {
    const targetDate = date || this.date;
    const prevEma = this.trendSeries[this.trendSeries.length - 1]?.emaWeightKg ?? weightKg;
    // 20-day EMA alpha = 2/21, Winsorize ±2.0kg
    const clamped = Math.max(prevEma - 2.0, Math.min(prevEma + 2.0, weightKg));
    const nextEma = Number((prevEma + (2 / 21) * (clamped - prevEma)).toFixed(2));
    const existingIdx = this.trendSeries.findIndex((p) => p.date === targetDate);
    const point: TrendPoint = {
      date: targetDate,
      rawWeightKg: Number(weightKg.toFixed(1)),
      emaWeightKg: Number(nextEma.toFixed(1)),
      winsorized: Math.abs(weightKg - prevEma) >= 0.8,
      interpolated: false,
      bodyFatPct: null,
      source: "manual",
    };
    if (existingIdx >= 0) {
      this.trendSeries[existingIdx] = point;
    } else {
      this.trendSeries.push(point);
    }
    this.profile.weightKg = point.emaWeightKg ?? weightKg;
    return this.getTrend(20);
  }

  getMemory(): UserMemory {
    return { ...this.memory };
  }

  updateMemory(patch: { summaryText: string }): UserMemory {
    this.memory = {
      summaryText: patch.summaryText.slice(0, 300),
      updatedAt: new Date().toISOString(),
      maxLength: 300,
    };
    return this.getMemory();
  }

  getProfile(): ProfileResponse {
    return {
      profile: { ...this.profile },
      safetyFloors: this.computeSafetyFloors(),
    };
  }

  updateProfile(patch: Partial<UserProfileFields>): ProfileResponse {
    const next = { ...this.profile, ...patch };
    if (patch.currentTdeeKcal === null) {
      delete next.currentTdeeKcal;
    }
    this.profile = next;
    return this.getProfile();
  }

  getReminders(): RemindersResponse {
    return {
      rule: { ...this.reminderRule },
      vapidPublicKey: "",
      pushSubscribed: this.pushSubscribed,
      subscriptionCount: this.pushSubscribed ? 1 : 0,
    };
  }

  updateReminders(patch: Partial<typeof this.reminderRule>): RemindersResponse {
    this.reminderRule = {
      ...this.reminderRule,
      ...patch,
      maxPerDay: Math.min(2, Math.max(1, patch.maxPerDay ?? this.reminderRule.maxPerDay)),
    };
    return this.getReminders();
  }

  subscribePush(): { ok: true } {
    this.pushSubscribed = true;
    return { ok: true };
  }

  getAiStatus(): AiStatusResponse {
    return {
      configured: true,
      visionConfigured: true,
      amapConfigured: true,
      dailyLimit: this.aiDailyLimit,
      usedToday: this.aiUsedToday,
      remaining: Math.max(0, this.aiDailyLimit - this.aiUsedToday),
      activeRequests: 0,
      queuedRequests: 0,
      maxConcurrent: 4,
    };
  }

  clearAiCache(): { ok: true; analysesCleared: number } {
    return { ok: true, analysesCleared: 14 };
  }

  exportData() {
    return {
      exportedAt: new Date().toISOString(),
      version: "2.0.0",
      profile: this.profile,
      memory: this.memory,
      meals: this.meals,
      templates: this.templates,
      teamFoods: this.foods.filter((f) => f.tier === 0),
      trendSeries: this.trendSeries,
    };
  }

  previewRemediation(excessKcal = 560, spreadDays = 3): RemediationPreviewResponse {
    const safeExcess = Math.max(120, Math.round(excessKcal));
    const floors = this.computeSafetyFloors();
    const weeklyTarget = this.computeTargets().kcal * 7;
    const weeklyImpactPct = Number(((safeExcess / weeklyTarget) * 100).toFixed(1));
    const maxDaily = floors.maxDailyDeductionKcal ?? 300;
    const dailySpread = Math.min(
      maxDaily,
      Math.round(safeExcess / Math.max(2, Math.min(4, spreadDays))),
    );
    const comboFoodDelta = Math.min(maxDaily, Math.round(dailySpread * 0.65));

    return {
      triggerDate: this.date,
      excessKcal: safeExcess,
      weeklyImpactPct,
      safetyFloors: floors,
      proteinRescue: {
        triggered: false,
        proteinDeficitG: 8,
        suggestion: "今日蛋白已接近达标，无需额外补蛋白粉。",
      },
      options: [
        {
          code: "A",
          key: "flip_page",
          title: "一键翻篇",
          recommended: true,
          description: "标为聚餐日不影响代谢估算，明天按正常节奏吃。",
          dailyDeltaKcal: 0,
          spreadDays: 0,
          totalDeductedKcal: 0,
          writtenOffKcal: safeExcess,
        },
        {
          code: "B",
          key: "gentle_spread",
          title: `未来 ${spreadDays} 天温和微调`,
          description: `每天少吃约 ${dailySpread} kcal，自动守住蛋白质与健康脂肪底线。`,
          dailyDeltaKcal: -dailySpread,
          spreadDays,
          totalDeductedKcal: dailySpread * spreadDays,
          writtenOffKcal: Math.max(0, safeExcess - dailySpread * spreadDays),
        },
        {
          code: "C",
          key: "eat_move_combo",
          title: "吃动轻组合",
          description: `明天少吃 ${comboFoodDelta} kcal + 轻快走 35 分钟（可选参考，不作惩罚）。`,
          dailyDeltaKcal: -comboFoodDelta,
          spreadDays: 1,
          totalDeductedKcal: comboFoodDelta,
          exerciseNetKcal: 110,
          exerciseSuggestion: "轻快走 35 分钟",
        },
      ],
    };
  }

  applyRemediation(
    optionCode: RemediationOptionCode,
    excessKcal = 560,
    spreadDays = 3,
  ): {
    ok: true;
    plan: ActiveRemediation | null;
  } {
    const preview = this.previewRemediation(excessKcal, spreadDays);
    const chosen = preview.options.find((o) => o.code === optionCode) ?? preview.options[0];
    if (optionCode === "A") {
      this.dayStatus = "feast";
      this.activeRemediation = null;
    } else {
      this.activeRemediation = {
        id: `rem-${Date.now()}`,
        triggerDate: this.date,
        optionCode: chosen.code,
        optionKey: chosen.key,
        title: chosen.title,
        summary: chosen.description,
        dailyDeltaKcal: chosen.dailyDeltaKcal,
        remainingDays: chosen.spreadDays,
        writtenOffKcal: chosen.writtenOffKcal,
      };
    }
    return { ok: true, plan: this.activeRemediation };
  }

  parseMeal(
    description: string,
    oilTier: "light" | "normal" | "heavy" = "heavy",
    rinsed = false,
  ): ParseMealResponse {
    this.aiUsedToday = Math.min(this.aiDailyLimit, this.aiUsedToday + 1);
    const isChicken = description.includes("鸡胸") || description.includes("鸡腿");
    const items = isChicken
      ? [
          {
            id: "draft-c-1",
            name: "去皮鸡腿肉（烤熟）",
            grams: 180,
            state: "cooked_baked" as const,
            weightBasis: "edible" as const,
            ediblePct: 100,
            yieldFactor: 0.72,
            porosityClass: "none" as const,
            basePer100g: { kcal: 162, proteinG: 25.4, carbsG: 1.8, fatG: 5.8 },
            sourceLabel: "团队扫码库",
          },
          {
            id: "draft-c-2",
            name: "熟米饭",
            grams: 180,
            state: "cooked_steamed" as const,
            weightBasis: "edible" as const,
            ediblePct: 100,
            yieldFactor: 2.35,
            porosityClass: "none" as const,
            basePer100g: { kcal: 116, proteinG: 2.6, carbsG: 25.9, fatG: 0.3 },
            sourceLabel: "CFCT 第6版",
          },
          {
            id: "draft-c-3",
            name: "清炒西兰花",
            grams: 120,
            state: "cooked_stirfried" as const,
            weightBasis: "edible" as const,
            ediblePct: 83,
            yieldFactor: 0.85,
            porosityClass: "dense" as const,
            basePer100g: { kcal: 35, proteinG: 3.7, carbsG: 4.3, fatG: 0.4 },
            sourceLabel: "CFCT 第6版",
          },
        ]
      : [
          {
            id: "draft-1",
            name: "熟米饭",
            grams: 140,
            state: "cooked_steamed" as const,
            weightBasis: "edible" as const,
            ediblePct: 100,
            yieldFactor: 2.35,
            porosityClass: "none" as const,
            basePer100g: { kcal: 116, proteinG: 2.6, carbsG: 25.9, fatG: 0.3 },
            sourceLabel: "CFCT 第6版 · 得率 2.35",
          },
          {
            id: "draft-2",
            name: "猪瘦肉丝",
            grams: 95,
            state: "cooked_stirfried" as const,
            weightBasis: "edible" as const,
            ediblePct: 100,
            yieldFactor: 0.7,
            porosityClass: "dense" as const,
            basePer100g: { kcal: 245, proteinG: 32.4, carbsG: 1.6, fatG: 7.4 },
            sourceLabel: "CFCT 第6版 · 炒制得率 0.70",
          },
          {
            id: "draft-3",
            name: "青椒丝",
            grams: 60,
            state: "cooked_stirfried" as const,
            weightBasis: "edible" as const,
            ediblePct: 100,
            yieldFactor: 0.85,
            porosityClass: "medium" as const,
            basePer100g: { kcal: 158, proteinG: 2.7, carbsG: 43.7, fatG: 0.5 },
            sourceLabel: "CFCT 第6版 · 蔬菜得率 0.85",
          },
        ];

    const computed = calculateDraftNutrition(items, mapDomainOilToChoice(oilTier, rinsed));

    return {
      preview: {
        title: isChicken ? "山姆鸡腿配米饭" : "青椒肉丝饭",
        mealSlot: "lunch",
        oilTier,
        rinsed,
        confidence: "high",
        needsConfirmation: true,
        summary: "已按你的常用碗量估算好午饭，确认烹调油后即可入账。",
        provenanceNote:
          "米饭按熟重 140g（生米约 60g，蒸煮得率 2.35）折算；瘦肉丝按炒制熟重 95g（生肉约 136g，得率 0.70）计入；烹调油按食材吸油矩阵与档位乘数动态估算。",
        totals: {
          kcal: computed.totalKcal,
          proteinG: computed.proteinG,
          carbsG: computed.carbsG,
          fatG: computed.fatG,
          absorbedOilG: computed.absorbedOilG,
          oilKcal: computed.oilKcal,
        },
        items: computed.items.map((item) => ({
          id: item.id,
          name: item.name,
          grams: item.grams,
          state: item.state,
          weightBasis: item.weightBasis,
          ediblePct: item.ediblePct,
          yieldFactor: item.yieldFactor,
          porosityClass: item.porosityClass,
          rawEquivGrams: item.rawEquivG,
          absorbedOilG: item.absorbedOilG,
          basePer100g: item.basePer100g,
          kcal: item.kcal,
          proteinG: item.proteinG,
          carbsG: item.carbsG,
          fatG: item.fatG,
          source: item.sourceLabel || "CFCT 第6版",
        })),
        warnings: [],
      },
      cached: false,
      quota: {
        dailyLimit: this.aiDailyLimit,
        usedToday: this.aiUsedToday,
        remaining: Math.max(0, this.aiDailyLimit - this.aiUsedToday),
      },
    };
  }

  ocrLabel(productName?: string, barcode?: string): OcrLabelResponse {
    this.aiUsedToday = Math.min(this.aiDailyLimit, this.aiUsedToday + 1);
    return {
      preview: {
        name: productName || "低温慢煮黑椒鸡胸肉",
        brand: "轻食研究所",
        barcode: barcode || "6974128901234",
        basis: "per_100g",
        servingSizeG: 100,
        originalUnit: "kJ",
        convertedFromKj: true,
        per100g: { kcal: 121, proteinG: 24.2, carbsG: 1.8, fatG: 1.9 },
        atwaterCheck: {
          declaredKcal: 121,
          calculatedKcal: 121.1,
          deviationPct: 0.1,
          passed: true,
        },
        blocked: false,
        blockReason: null,
        warnings: ["原标签单位为千焦（506 kJ/100g），已按 4.184 自动换算为 121 kcal。"],
      },
      cached: false,
      quota: {
        dailyLimit: this.aiDailyLimit,
        usedToday: this.aiUsedToday,
        remaining: Math.max(0, this.aiDailyLimit - this.aiUsedToday),
      },
    };
  }

  decide(mode: DecideMode, prompt?: string): DecideResponse {
    this.aiUsedToday = Math.min(this.aiDailyLimit, this.aiUsedToday + 1);
    const today = this.getToday();
    const remainingBudget = {
      kcal: Math.max(320, today.remaining.kcal),
      proteinG: Math.max(35, today.remaining.proteinG),
      carbsG: Math.max(40, today.remaining.carbsG),
      fatG: Math.max(10, today.remaining.fatG),
    };

    if (mode === "menu") {
      return {
        mode,
        reply: "按你今晚剩余预算筛选了 2 道高蛋白低油菜，直接点不会超标。",
        remainingBudget,
        recommendations: [
          {
            id: "rec-menu-1",
            title: "白灼基围虾 + 蒜蓉芥兰 + 半碗饭",
            kcal: 512,
            proteinG: 46,
            carbsG: 54,
            fatG: 9,
            items: [
              { name: "白灼基围虾（去壳净重）", amountLabel: "180g" },
              { name: "蒜蓉白灼芥兰", amountLabel: "200g" },
              { name: "熟米饭", amountLabel: "130g" },
              { name: "蘸料控油", amountLabel: "酱油芥末", highlight: true },
            ],
            reason: "避开菜单里的油焖与干锅，白灼做法单顿直接省下约 180 kcal 烹调油。",
          },
          {
            id: "rec-menu-2",
            title: "潮汕吊龙清汤牛肉粉",
            kcal: 545,
            proteinG: 42,
            carbsG: 61,
            fatG: 12,
            items: [
              { name: "吊龙牛肉片", amountLabel: "160g" },
              { name: "粿条（少放半把）", amountLabel: "140g" },
              { name: "西洋菜", amountLabel: "120g" },
              { name: "沙茶酱", amountLabel: "减半", highlight: true },
            ],
            reason: "不喝表面浮油汤头、沙茶酱减半即可把脂肪稳稳压在 12g 内。",
          },
        ],
        quota: {
          dailyLimit: this.aiDailyLimit,
          usedToday: this.aiUsedToday,
          remaining: Math.max(0, this.aiDailyLimit - this.aiUsedToday),
        },
      };
    }

    if (mode === "compare") {
      return {
        mode,
        reply: "对比两款包装标签，左侧酸奶蛋白密度高出 48%，更贴合今晚剩额。",
        remainingBudget,
        recommendations: [
          {
            id: "rec-cmp-1",
            title: "首选 · 简爱 0 蔗糖高蛋白酸奶",
            kcal: 138,
            proteinG: 16,
            carbsG: 9,
            fatG: 4,
            items: [
              { name: "每 100g 热量", amountLabel: "69 kcal" },
              { name: "每份蛋白质", amountLabel: "16g" },
              { name: "配料表特点", amountLabel: "无额外加糖", highlight: true },
            ],
            reason: "右侧风味饮品含糖约 19g，选左侧既补蛋白又不挤占晚饭碳水。",
          },
        ],
        quota: {
          dailyLimit: this.aiDailyLimit,
          usedToday: this.aiUsedToday,
          remaining: Math.max(0, this.aiDailyLimit - this.aiUsedToday),
        },
      };
    }

    const alternate = Boolean(prompt && (prompt.includes("不想吃面") || prompt.includes("换")));
    return {
      mode: "fridge",
      reply: alternate
        ? "换成无面高蛋白饱腹碗，10 分钟煎煮，蛋白刚好拉满。"
        : "优先补足 52g 蛋白并控油，10 分钟一锅搞定，贴合晚间练后。",
      remainingBudget,
      recommendations: alternate
        ? [
            {
              id: "rec-fridge-2",
              title: "嫩豆腐鸡腿蛋花暖锅",
              kcal: 528,
              proteinG: 54,
              carbsG: 42,
              fatG: 12,
              items: [
                { name: "去皮鸡腿肉", amountLabel: "200g" },
                { name: "嫩豆腐", amountLabel: "180g" },
                { name: "鸡蛋（仅蛋清+1整蛋）", amountLabel: "2 个" },
                { name: "熟米饭（半碗）", amountLabel: "110g" },
                { name: "烹调油", amountLabel: "0g（清汤）", highlight: true },
              ],
              reason: "用白胡椒与姜片去腥，既省油又暖胃，蛋白完整补足。",
            },
          ]
        : [
            {
              id: "rec-fridge-1",
              title: "鸡腿肉豆腐蔬菜面",
              kcal: 556,
              proteinG: 51,
              carbsG: 59,
              fatG: 11,
              items: [
                { name: "去皮鸡腿肉", amountLabel: "190g" },
                { name: "嫩豆腐", amountLabel: "150g" },
                { name: "干挂面", amountLabel: "75g" },
                { name: "生菜", amountLabel: "150g" },
                { name: "烹调油", amountLabel: "0g（清汤）", highlight: true },
              ],
              reason: "鸡腿务必去皮，用生抽蒜末醋调味，可省约 140 kcal。",
            },
            {
              id: "rec-fridge-2",
              title: "滑蛋鸡腿生菜盖饭",
              kcal: 542,
              proteinG: 49,
              carbsG: 58,
              fatG: 12,
              items: [
                { name: "去皮鸡腿肉", amountLabel: "180g" },
                { name: "鸡蛋", amountLabel: "1 个" },
                { name: "熟米饭", amountLabel: "180g" },
                { name: "生菜", amountLabel: "120g" },
                { name: "烹调油", amountLabel: "3g（喷雾油）", highlight: true },
              ],
              reason: "不粘锅薄喷 3g 油滑蛋，热量和面条方案接近且更有咀嚼满足感。",
            },
          ],
      quota: {
        dailyLimit: this.aiDailyLimit,
        usedToday: this.aiUsedToday,
        remaining: Math.max(0, this.aiDailyLimit - this.aiUsedToday),
      },
    };
  }

  // ============================================================
  // Phase 2 Demo Methods (1:1 aligned with #45 /api/v1 Contract)
  // ============================================================

  private buildScheduleDay(planDate: string, weekday: number): WeeklyScheduleDay {
    const entry = this.weeklyScheduleMap.get(planDate) ?? {
      dayType: weekday === 3 || weekday === 7 ? "rest" : "training",
      eventType: "normal",
      bufferKcal: 0,
      note: null,
    };
    const floors = this.computeSafetyFloors();
    const baseTargetKcal = entry.dayType === "training" ? 2240 : 2040;
    const requested = entry.eventType === "feast" ? Math.max(0, entry.bufferKcal) : 0;

    let preFeastBuffer: PreFeastBufferPlan | null = null;
    if (entry.eventType === "feast" && requested > 0) {
      const calc = previewSafePreFeastBuffer({
        targetKcal: baseTargetKcal,
        minKcal: floors.minKcal,
        requestedBufferKcal: requested,
      });
      const maxSafe = Math.min(
        Math.round(baseTargetKcal * 0.18),
        350,
        Math.max(0, baseTargetKcal - floors.minKcal),
      );
      preFeastBuffer = {
        requestedBufferKcal: requested,
        cappedBufferKcal: calc.cappedBufferKcal,
        maxSafeBufferKcal: maxSafe,
        wasCapped: calc.wasCapped,
        adjustedDaytimeKcal: calc.breakfastTargetKcal + calc.lunchTargetKcal,
        breakfastTargetKcal: calc.breakfastTargetKcal,
        lunchTargetKcal: calc.lunchTargetKcal,
        dinnerBudgetKcal: calc.dinnerFeastBudgetKcal,
        proteinFloorG: floors.minProteinG,
        fatFloorG: floors.minFatEmergencyG ?? floors.minFatRegularG,
        notice: calc.notice,
      };
    }

    return {
      planDate,
      weekday,
      dayType: entry.dayType,
      eventType: entry.eventType,
      bufferKcal: preFeastBuffer ? preFeastBuffer.cappedBufferKcal : 0,
      requestedBufferKcal: requested,
      cappedBufferKcal: preFeastBuffer ? preFeastBuffer.cappedBufferKcal : 0,
      note: entry.note,
      baseTargetKcal,
      effectiveTargetKcal: baseTargetKcal,
      targetProteinG: 164,
      targetCarbsG: entry.dayType === "training" ? 244 : 194,
      targetFatG: 56,
      preFeastBuffer,
      updatedAt: new Date().toISOString(),
    };
  }

  getWeeklyPlan(startDate?: string): WeeklyPlanResponse {
    const weekStartDate = getWeekStartIsoDate(startDate || this.date);
    const dates = getWeekDates(weekStartDate);
    const days = dates.map((d, idx) => this.buildScheduleDay(d, idx + 1));
    const mealPlan =
      this.savedMealPlans.find((p) => p.weekStartDate === weekStartDate) ??
      this.savedMealPlans[0] ??
      null;
    return {
      weekStartDate,
      weekEndDate: dates[6],
      days,
      safetyFloors: this.computeSafetyFloors(),
      mealPlan,
    };
  }

  updateWeeklyPlanDay(payload: {
    planDate: string;
    dayType?: DayType;
    eventType?: ScheduleEventType;
    bufferKcal?: number;
    note?: string | null;
  }): {
    day: WeeklyScheduleDay;
    safetyFloors: ReturnType<DemoBackendStore["computeSafetyFloors"]>;
    today: TodayResponse;
  } {
    const existing = this.weeklyScheduleMap.get(payload.planDate) ?? {
      dayType: "training" as DayType,
      eventType: "normal" as ScheduleEventType,
      bufferKcal: 0,
      note: null,
    };
    const nextEventType = payload.eventType ?? existing.eventType;
    const nextBuffer =
      nextEventType === "feast"
        ? Math.max(0, payload.bufferKcal ?? (existing.bufferKcal || 350))
        : 0;
    const next = {
      dayType: payload.dayType ?? existing.dayType,
      eventType: nextEventType,
      bufferKcal: nextBuffer,
      note: payload.note !== undefined ? payload.note : existing.note,
    };
    this.weeklyScheduleMap.set(payload.planDate, next);
    if (payload.planDate === this.date) {
      this.dayType = next.dayType;
    }
    const start = getWeekStartIsoDate(payload.planDate);
    const idx = Math.max(0, getWeekDates(start).indexOf(payload.planDate));
    const day = this.buildScheduleDay(payload.planDate, idx + 1);
    return {
      day,
      safetyFloors: this.computeSafetyFloors(),
      today: this.getToday(this.date),
    };
  }

  batchUpdateWeeklyPlan(payload: {
    startDate?: string;
    days: Array<{
      planDate: string;
      dayType?: DayType;
      eventType?: ScheduleEventType;
      bufferKcal?: number;
      note?: string | null;
    }>;
  }): { updatedDays: WeeklyScheduleDay[]; week: WeeklyPlanResponse } {
    const updatedDays = payload.days.map((d) => this.updateWeeklyPlanDay(d).day);
    return {
      updatedDays,
      week: this.getWeeklyPlan(payload.startDate ?? payload.days[0]?.planDate),
    };
  }

  parsePlanCommand(command: string, startDate?: string): PlanCommandPreviewResponse {
    this.aiUsedToday = Math.min(this.aiDailyLimit, this.aiUsedToday + 1);
    const week = this.getWeeklyPlan(startDate);
    const dates = week.days.map((d) => d.planDate);
    const changes: PlanCommandPreviewResponse["preview"]["changes"] = [];
    const warnings: string[] = [];

    const wed = week.days[2];
    const thu = week.days[3];
    const fri = week.days[4];
    const sat = week.days[5];

    if (command.includes("周三") && command.includes("周四") && wed && thu) {
      changes.push({
        planDate: wed.planDate,
        weekday: 3,
        before: {
          dayType: wed.dayType,
          eventType: wed.eventType,
          bufferKcal: wed.bufferKcal,
          note: wed.note,
        },
        after: { dayType: "training", eventType: "normal", bufferKcal: 0, note: "恢复常规力训日" },
        preFeastBuffer: null,
        safetyNotice: null,
      });
      changes.push({
        planDate: thu.planDate,
        weekday: 4,
        before: {
          dayType: thu.dayType,
          eventType: thu.eventType,
          bufferKcal: thu.bufferKcal,
          note: thu.note,
        },
        after: { dayType: "rest", eventType: "travel", bufferKcal: 0, note: "出差外勤" },
        preFeastBuffer: null,
        safetyNotice: null,
      });
    }

    const kcalMatch = command.match(/(\d{3,4})\s*(?:大卡|kcal|千卡)?/i);
    const requestedKcal = kcalMatch ? Number(kcalMatch[1]) : 600;
    if (command.includes("聚餐") || changes.length === 0) {
      const targetDay =
        command.includes("周六") && sat ? sat : (fri ?? week.days[4] ?? week.days[0]);
      const floors = this.computeSafetyFloors();
      const calc = previewSafePreFeastBuffer({
        targetKcal: targetDay.baseTargetKcal,
        minKcal: floors.minKcal,
        requestedBufferKcal: requestedKcal,
      });
      const maxSafe = Math.min(
        Math.round(targetDay.baseTargetKcal * 0.18),
        350,
        Math.max(0, targetDay.baseTargetKcal - floors.minKcal),
      );
      if (calc.wasCapped && calc.notice) {
        warnings.push(calc.notice);
      }
      changes.push({
        planDate: targetDay.planDate,
        weekday: targetDay.weekday,
        before: {
          dayType: targetDay.dayType,
          eventType: targetDay.eventType,
          bufferKcal: targetDay.bufferKcal,
          note: targetDay.note,
        },
        after: {
          dayType: targetDay.dayType,
          eventType: "feast",
          bufferKcal: calc.cappedBufferKcal,
          note: "提前报备晚间聚餐",
        },
        preFeastBuffer: {
          requestedBufferKcal: requestedKcal,
          cappedBufferKcal: calc.cappedBufferKcal,
          maxSafeBufferKcal: maxSafe,
          wasCapped: calc.wasCapped,
          adjustedDaytimeKcal: calc.breakfastTargetKcal + calc.lunchTargetKcal,
          breakfastTargetKcal: calc.breakfastTargetKcal,
          lunchTargetKcal: calc.lunchTargetKcal,
          dinnerBudgetKcal: calc.dinnerFeastBudgetKcal,
          proteinFloorG: floors.minProteinG,
          fatFloorG: floors.minFatEmergencyG ?? floors.minFatRegularG,
          notice: calc.notice,
        },
        safetyNotice: calc.notice,
      });
    }

    return {
      preview: {
        weekStartDate: dates[0],
        summary: `已解析出 ${changes.length} 项排班调整，核对无误后点击「应用排班」写入。`,
        changes,
        warnings,
      },
      quota: {
        dailyLimit: this.aiDailyLimit,
        usedToday: this.aiUsedToday,
        remaining: Math.max(0, this.aiDailyLimit - this.aiUsedToday),
      },
    };
  }

  generateRecipes(payload: {
    startDate?: string;
    daysCount?: number;
    budgetCny?: number;
    cookingMode?: CookingMode;
    dislikes?: string[];
    includeStaples?: boolean;
  }): GenerateRecipesResponse {
    this.aiUsedToday = Math.min(this.aiDailyLimit, this.aiUsedToday + 1);
    const week = this.getWeeklyPlan(payload.startDate);
    const daysCount = Math.max(1, Math.min(7, payload.daysCount ?? 5));
    const cookingMode: CookingMode = payload.cookingMode ?? "mixed";
    const dislikes = payload.dislikes ?? [];
    const avoidCoriander = dislikes.some((d) => d.includes("香菜"));

    const days: RecipeDayPlan[] = week.days.slice(0, daysCount).map((d, idx) => {
      const meals: RecipeDayPlan["meals"] = [
        {
          mealSlot: "breakfast",
          title: idx % 2 === 0 ? "水煮蛋 + 即食燕麦脱脂奶" : "全麦贝果滑蛋牛奶碗",
          kcal: d.preFeastBuffer ? d.preFeastBuffer.breakfastTargetKcal : 440,
          proteinG: 30,
          carbsG: 48,
          fatG: 12,
          prepMinutes: 8,
          cookingNote: "快手高蛋白早餐",
          ingredients: [
            { name: "鸡蛋", edibleGrams: 100, ediblePct: 88, category: "protein" },
            { name: "即食燕麦片", edibleGrams: 50, ediblePct: 100, category: "staple" },
            { name: "脱脂纯牛奶", edibleGrams: 250, ediblePct: 100, category: "dairy_soy" },
          ],
        },
        {
          mealSlot: "lunch",
          title:
            d.eventType === "travel"
              ? "外勤轻食 · 去皮卤鸡腿配杂粮饭"
              : idx % 2 === 0
                ? "黑椒去皮鸡腿配杂粮饭与西兰花"
                : "清炒嫩牛肉配土豆泥与生菜",
          kcal: d.preFeastBuffer ? d.preFeastBuffer.lunchTargetKcal : 660,
          proteinG: 52,
          carbsG: 68,
          fatG: 16,
          prepMinutes: 15,
          cookingNote: "少油嫩煎，蛋白拉满",
          ingredients: [
            {
              name: idx % 2 === 0 ? "去皮鸡腿肉" : "牛里脊",
              edibleGrams: 180,
              ediblePct: 100,
              category: "protein",
            },
            { name: "大米（生米）", edibleGrams: 85, ediblePct: 100, category: "staple" },
            { name: "西兰花", edibleGrams: 180, ediblePct: 83, category: "vegetable" },
          ],
        },
        {
          mealSlot: "dinner",
          title:
            d.eventType === "feast"
              ? "聚餐弹性预算（优先清汤蛋白菜）"
              : cookingMode === "takeout_friendly"
                ? "白灼基围虾配清汤豆腐青菜"
                : "香煎龙利鱼配嫩豆腐菠菜汤",
          kcal: d.preFeastBuffer ? d.preFeastBuffer.dinnerBudgetKcal : 620,
          proteinG: 48,
          carbsG: 54,
          fatG: 14,
          prepMinutes: 12,
          cookingNote: avoidCoriander
            ? "已避开香菜，改用葱花蒜末提鲜"
            : "清汤快煮 10 分钟出锅，控油省心",
          ingredients: [
            { name: "龙利鱼柳", edibleGrams: 170, ediblePct: 100, category: "protein" },
            { name: "嫩豆腐", edibleGrams: 150, ediblePct: 100, category: "dairy_soy" },
            { name: "菠菜", edibleGrams: 160, ediblePct: 89, category: "vegetable" },
          ],
        },
      ];
      return {
        planDate: d.planDate,
        weekday: d.weekday,
        dayType: d.dayType,
        eventType: d.eventType,
        targetKcal: d.effectiveTargetKcal,
        totalKcal: meals.reduce((s, m) => s + m.kcal, 0),
        totalProteinG: meals.reduce((s, m) => s + m.proteinG, 0),
        totalCarbsG: meals.reduce((s, m) => s + m.carbsG, 0),
        totalFatG: meals.reduce((s, m) => s + m.fatG, 0),
        meals,
      };
    });

    const groceryList: GroceryItem[] = [
      {
        id: "gr-1",
        name: "去皮鸡腿肉（生重）",
        category: "protein",
        categoryLabel: "肉蛋水产",
        edibleGrams: 540,
        ediblePct: 100,
        purchaseGrams: 540,
        checked: false,
        usedInDays: days.slice(0, 3).map((d) => d.planDate),
      },
      {
        id: "gr-2",
        name: "鸡蛋（带壳采购毛重）",
        category: "protein",
        categoryLabel: "肉蛋水产",
        edibleGrams: 500,
        ediblePct: 88,
        purchaseGrams: Math.ceil(500 / 0.88),
        checked: false,
        usedInDays: days.map((d) => d.planDate),
      },
      {
        id: "gr-3",
        name: "龙利鱼柳",
        category: "protein",
        categoryLabel: "肉蛋水产",
        edibleGrams: 680,
        ediblePct: 100,
        purchaseGrams: 680,
        checked: false,
        usedInDays: days.slice(0, 4).map((d) => d.planDate),
      },
      {
        id: "gr-4",
        name: "西兰花（含茎毛重）",
        category: "vegetable",
        categoryLabel: "蔬菜菌菇",
        edibleGrams: 540,
        ediblePct: 83,
        purchaseGrams: Math.ceil(540 / 0.83),
        checked: false,
        usedInDays: days.slice(0, 3).map((d) => d.planDate),
      },
      {
        id: "gr-5",
        name: "菠菜（去根折算毛重）",
        category: "vegetable",
        categoryLabel: "蔬菜菌菇",
        edibleGrams: 640,
        ediblePct: 89,
        purchaseGrams: Math.ceil(640 / 0.89),
        checked: false,
        usedInDays: days.slice(0, 4).map((d) => d.planDate),
      },
      {
        id: "gr-6",
        name: "即食燕麦片 + 大米",
        category: "staple",
        categoryLabel: "主食谷薯",
        edibleGrams: 675,
        ediblePct: 100,
        purchaseGrams: 675,
        checked: false,
        usedInDays: days.map((d) => d.planDate),
      },
      {
        id: "gr-7",
        name: "脱脂纯牛奶 + 嫩豆腐",
        category: "dairy_soy",
        categoryLabel: "乳品豆制品",
        edibleGrams: 1850,
        ediblePct: 100,
        purchaseGrams: 1850,
        checked: false,
        usedInDays: days.map((d) => d.planDate),
      },
      {
        id: "gr-8",
        name: "橄榄喷雾油 / 薄盐生抽",
        category: "seasoning_nut",
        categoryLabel: "调味坚果",
        edibleGrams: 120,
        ediblePct: 100,
        purchaseGrams: 120,
        checked: false,
        usedInDays: days.map((d) => d.planDate),
      },
    ];

    return {
      preview: {
        weekStartDate: week.weekStartDate,
        title: `本周高蛋白轻备餐（${daysCount} 天）`,
        summary: `已贴合本周训练与聚餐排班生成 ${daysCount} 天方案，采买清单已按可食率折算为生重采购克数。`,
        preferences: {
          daysCount,
          budgetCny: payload.budgetCny ?? 320,
          cookingMode,
          dislikes,
          includeStaples: payload.includeStaples ?? true,
        },
        days,
        groceryList,
      },
      quota: {
        dailyLimit: this.aiDailyLimit,
        usedToday: this.aiUsedToday,
        remaining: Math.max(0, this.aiDailyLimit - this.aiUsedToday),
      },
    };
  }

  saveMealPlan(payload: {
    weekStartDate: string;
    title: string;
    summary?: string | null;
    preferences?: MealPlanPreferences;
    days: RecipeDayPlan[];
    groceryList?: GroceryItem[];
  }): { mealPlan: MealPlanRecord } {
    const saved: MealPlanRecord = {
      id: `mp-${Date.now()}`,
      weekStartDate: payload.weekStartDate,
      title: payload.title,
      summary: payload.summary ?? null,
      preferences: payload.preferences ?? { daysCount: payload.days.length, cookingMode: "mixed" },
      days: payload.days,
      groceryList: payload.groceryList ?? [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    this.savedMealPlans = [
      saved,
      ...this.savedMealPlans.filter((p) => p.weekStartDate !== payload.weekStartDate),
    ];
    return { mealPlan: saved };
  }

  getSavedMealPlans(weekStartDate?: string): MealPlanRecord[] {
    if (!weekStartDate) return [...this.savedMealPlans];
    return this.savedMealPlans.filter((p) => p.weekStartDate === weekStartDate);
  }

  toggleGroceryItem(
    planId: string,
    itemId: string,
    checked: boolean,
  ): { mealPlan: MealPlanRecord } {
    const target = this.savedMealPlans.find((p) => p.id === planId);
    if (!target) throw new Error("未找到对应周食谱");
    const updated: MealPlanRecord = {
      ...target,
      groceryList: target.groceryList.map((item) =>
        item.id === itemId ? { ...item, checked } : item,
      ),
      updatedAt: new Date().toISOString(),
    };
    this.savedMealPlans = this.savedMealPlans.map((p) => (p.id === planId ? updated : p));
    return { mealPlan: updated };
  }

  searchNearbyPlaces(payload: {
    lat: number;
    lng: number;
    radiusM?: number;
    budgetCny?: number;
  }): NearbyPlacesResponse {
    const today = this.getToday();
    const maxBudget = payload.budgetCny;
    const savedPoiIds = new Set(this.savedPlacesList.map((p) => p.poiId));

    const savedPlaces = this.savedPlacesList.filter((p) =>
      maxBudget ? (p.avgCostCny ?? 0) <= maxBudget : true,
    );
    const discoveredPlaces = this.discoveredPlacesSeed.filter(
      (p) => !savedPoiIds.has(p.poiId) && (maxBudget ? (p.avgCostCny ?? 0) <= maxBudget : true),
    );

    return {
      amapConfigured: true,
      cacheHit: false,
      coordSystem: "gcj02",
      remainingBudget: {
        kcal: Math.max(0, today.remaining.kcal),
        proteinG: Math.max(0, today.remaining.proteinG),
        carbsG: Math.max(0, today.remaining.carbsG),
        fatG: Math.max(0, today.remaining.fatG),
      },
      savedPlaces,
      discoveredPlaces,
      places: [...savedPlaces, ...discoveredPlaces],
      notice: null,
    };
  }

  getSavedPlaces(): NearbyPlaceRecord[] {
    return this.savedPlacesList.map((p) => ({ ...p, dishes: [...p.dishes] }));
  }

  savePlace(payload: {
    poiId: string;
    name: string;
    category?: string;
    address?: string;
    lat?: number;
    lng?: number;
    avgCostCny?: number;
    businessHours?: string;
    fitnessScore?: number;
    oilRating?: "light" | "normal" | "heavy" | null;
    note?: string;
  }): { place: NearbyPlaceRecord } {
    const existing = this.savedPlacesList.find((p) => p.poiId === payload.poiId);
    if (existing) {
      return { place: existing };
    }
    const created: NearbyPlaceRecord = {
      poiId: payload.poiId,
      placeId: `sp-${Date.now()}`,
      name: payload.name,
      category: payload.category ?? "外食好店",
      address: payload.address ?? null,
      lat: payload.lat ?? null,
      lng: payload.lng ?? null,
      distanceM: 350,
      avgCostCny: payload.avgCostCny ?? null,
      businessHours: payload.businessHours ?? null,
      visited: true,
      visitCount: 1,
      lastVisitedAt: new Date().toISOString(),
      fitnessScore: payload.fitnessScore ?? 85,
      fitScore: 88,
      oilRating: payload.oilRating ?? "normal",
      note: payload.note ?? null,
      dishes: [],
      chainMatches: [],
      aiSuggestion: null,
    };
    this.savedPlacesList = [created, ...this.savedPlacesList];
    return { place: created };
  }

  addPlaceDish(
    poiId: string,
    payload: {
      name: string;
      grams?: number;
      kcal: number;
      proteinG: number;
      carbsG: number;
      fatG: number;
      oilNote?: string;
      source?: string;
      place?: Partial<NearbyPlaceRecord>;
    },
  ): { place: NearbyPlaceRecord; dish: PlaceDishRecord } {
    let place = this.savedPlacesList.find((p) => p.poiId === poiId);
    if (!place) {
      const fromDiscovered = this.discoveredPlacesSeed.find((p) => p.poiId === poiId);
      place = this.savePlace({
        poiId,
        name: payload.place?.name || fromDiscovered?.name || "实地好店",
        category: payload.place?.category || fromDiscovered?.category || "餐厅",
        address: payload.place?.address || fromDiscovered?.address || undefined,
        avgCostCny: payload.place?.avgCostCny ?? fromDiscovered?.avgCostCny ?? undefined,
        fitnessScore: payload.place?.fitnessScore ?? fromDiscovered?.fitnessScore ?? 86,
      }).place;
      if (fromDiscovered?.distanceM) {
        place.distanceM = fromDiscovered.distanceM;
      }
    }

    const dish: PlaceDishRecord = {
      id: `pd-${Date.now()}`,
      placeId: place.placeId ?? undefined,
      poiId,
      name: payload.name.trim(),
      grams: payload.grams ?? 320,
      kcal: Math.round(payload.kcal),
      proteinG: Number(payload.proteinG),
      carbsG: Number(payload.carbsG),
      fatG: Number(payload.fatG),
      oilNote: payload.oilNote ?? "实测控油",
      source: payload.source ?? "user_logged",
      createdAt: new Date().toISOString(),
    };

    const updatedPlace: NearbyPlaceRecord = {
      ...place,
      visited: true,
      visitCount: Math.max(1, place.visitCount + 1),
      lastVisitedAt: new Date().toISOString(),
      dishes: [dish, ...place.dishes],
    };
    this.savedPlacesList = this.savedPlacesList.map((p) => (p.poiId === poiId ? updatedPlace : p));
    return { place: updatedPlace, dish };
  }

  deleteSavedPlace(poiId: string): { ok: true; poiId: string } {
    this.savedPlacesList = this.savedPlacesList.filter((p) => p.poiId !== poiId);
    return { ok: true, poiId };
  }

  deletePlaceDish(poiId: string, dishId: string): { ok: true; id: string } {
    this.savedPlacesList = this.savedPlacesList.map((p) =>
      p.poiId === poiId ? { ...p, dishes: p.dishes.filter((d) => d.id !== dishId) } : p,
    );
    return { ok: true, id: dishId };
  }

  logPlaceDish(
    poiId: string,
    dishId: string,
    payload?: {
      logDate?: string;
      mealSlot?: MealSlot;
      oilTier?: "light" | "normal" | "heavy";
      rinsed?: boolean;
    },
  ): { meal: MealRecord; place?: NearbyPlaceRecord } {
    const place = this.savedPlacesList.find((p) => p.poiId === poiId);
    const dish = place?.dishes.find((d) => d.id === dishId);
    if (!place || !dish) throw new Error("未找到该好店实测菜品");

    const meal = this.createMeal({
      date: payload?.logDate || this.date,
      mealSlot: payload?.mealSlot ?? "dinner",
      title: `${place.name.split("（")[0]} · ${dish.name}`,
      oilTier: payload?.oilTier ?? "light",
      rinsed: payload?.rinsed ?? false,
      items: [
        {
          id: `place-item-${Date.now()}`,
          name: dish.name,
          grams: dish.grams ?? 320,
          state: "ready_to_eat",
          weightBasis: "edible",
          ediblePct: 100,
          kcal: dish.kcal,
          proteinG: dish.proteinG,
          carbsG: dish.carbsG,
          fatG: dish.fatG,
          source: `好店实测 · ${place.name}`,
        },
      ],
    });
    place.visitCount += 1;
    place.lastVisitedAt = new Date().toISOString();
    return { meal, place };
  }

  getWeeklyInsights(date?: string): WeeklyInsightsResponse {
    const targetDate = date || this.date;
    const weekStartDate = getWeekStartIsoDate(targetDate);
    const dates = getWeekDates(weekStartDate);
    const weekKey = `${weekStartDate.slice(0, 4)}-W52`;

    const statuses: WeeklyInsightsResponse["adherence"]["days"][number]["status"][] = [
      "green",
      "green",
      "green",
      "missed",
      "feast",
      "green",
      "green",
    ];

    return {
      weekKey,
      weekStartDate,
      weekEndDate: dates[6],
      dismissed: this.dismissedWeeks.has(weekKey),
      adherence: {
        targetDays: 5,
        totalDays: 7,
        greenDays: 5,
        feastDays: 1,
        loggedDays: 7,
        achieved: true,
        headline: "本周达标 5/7 天 · 达标即全绿",
        days: dates.map((d, idx) => ({
          date: d,
          weekday: idx + 1,
          status: statuses[idx] ?? "unlogged",
          consumedKcal: statuses[idx] === "feast" ? 2680 : 2160,
          targetKcal: 2240,
          proteinG: 156,
          targetProteinG: 164,
        })),
      },
      patternAnalysis: {
        status: "ready",
        daysTracked: 20,
        minRequiredDays: 14,
        daysRemaining: 0,
        patterns: [
          {
            code: "weekend_spillover",
            severity: "warning",
            title: "周末两天多吃抵消了工作日缺口",
            detail:
              "近两周周一至周四日均保持约 320 kcal 稳定缺口，但周五晚与周六累计多出约 760 kcal。",
            suggestion: "下周聚餐前在「周计划」提前留出 300–350 kcal 缓冲，就能保住整周节奏。",
          },
          {
            code: "low_protein_lunch_evening_overage",
            severity: "info",
            title: "午饭蛋白偏低的日子晚间更容易超标",
            detail: "午饭蛋白低于 25g 的 4 天里，有 3 天晚间加餐超额；午饭蛋白 ≥ 35g 时晚间更稳。",
            suggestion: "午饭加一颗卤蛋或 100g 鸡胸肉，能明显降低晚间饥饿感。",
          },
        ],
      },
      summaryLines: ["本周节奏很稳，已达成 5/7 天弹性目标，周五聚餐自动柔和过渡不扣分。"],
    };
  }

  dismissWeeklyInsights(weekKey?: string): { ok: true; weekKey: string; dismissed: true } {
    const key = weekKey || `${getWeekStartIsoDate(this.date).slice(0, 4)}-W52`;
    this.dismissedWeeks.add(key);
    return { ok: true, weekKey: key, dismissed: true };
  }

  parseAudio(durationSec: number, mealSlot: MealSlot = "lunch"): ParseAudioResponse {
    const transcript = "中午吃了 180 克去皮烤鸡腿肉，配一碗 180 克熟米饭和一份清炒西兰花";
    const parsed = this.parseMeal(transcript, "light", false);
    return {
      intent: "meal",
      transcript,
      durationSec,
      preview: {
        ...parsed.preview,
        mealSlot,
        summary: "已听写并拆解语音记录，可在顶部直接改字重算，确认后一键入账。",
      },
      cached: false,
      quota: parsed.quota,
    };
  }

  transcribeAudio(durationSec: number): TranscribeAudioResponse {
    return {
      transcript: "周三出差挪到周四，周五聚餐留 350 大卡",
      durationSec,
      quota: {
        dailyLimit: this.aiDailyLimit,
        usedToday: this.aiUsedToday,
        remaining: Math.max(0, this.aiDailyLimit - this.aiUsedToday),
      },
    };
  }

  async streamChat(
    message: string,
    handlers: {
      onDelta: (text: string) => void;
      onCard?: (card: AssistantChatCardEvent) => void;
      onDone?: () => void;
    },
  ): Promise<void> {
    const isMemoryHint =
      message.includes("记住") || message.includes("碗") || message.includes("不吃");
    const isRiceChange =
      message.includes("米饭") || message.includes("克") || message.includes("少吃");

    const reply = isRiceChange
      ? "已按你的口语说明把熟米饭调整为 100g，下方确认卡已同步重算。"
      : isMemoryHint
        ? "明白，我可以把这条习惯记入你的个人饮食记忆，下次自动按此估算。"
        : "已为你重新核对份量与烹调油，可以直接点下方确认或继续微调。";

    for (const chunk of reply.match(/.{1,6}/g) ?? [reply]) {
      await new Promise((r) => setTimeout(r, 20));
      handlers.onDelta(chunk);
    }

    if (isRiceChange && handlers.onCard) {
      handlers.onCard({
        type: "meal_edit_preview",
        payload: { patchItemName: "熟米饭", grams: 100 },
      });
    } else if (isMemoryHint && handlers.onCard) {
      handlers.onCard({
        type: "memory_suggestion",
        payload: { summaryText: `${this.memory.summaryText}\n补充：${message.slice(0, 24)}` },
      });
    }

    handlers.onDone?.();
  }

  getAssistantHistory(limit = 20): AssistantHistoryItem[] {
    return this.assistantHistory.slice(-limit).map((item) => ({ ...item }));
  }

  clearAssistantHistory(): { ok: boolean; deleted: number } {
    const deleted = this.assistantHistory.length;
    this.assistantHistory = [];
    return { ok: true, deleted };
  }

  private pushAssistantTurn(
    role: "user" | "assistant",
    content: string,
    cardPayload: AssistantChatCardEvent | null = null,
  ) {
    this.assistantHistory.push({
      id: `demo-turn-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      role,
      mode: "agent",
      content,
      cardPayload,
      createdAt: new Date().toISOString(),
    });
  }

  async runAssistantAgent(
    input: {
      message?: string;
      image?: File | null;
      images?: File[];
      date?: string;
      mealSlot?: MealSlot;
      oilTier?: "light" | "normal" | "heavy";
      rinsed?: boolean;
      deepThink?: boolean;
    },
    handlers: {
      onStatus?: (text: string) => void;
      onDelta: (text: string) => void;
      onCard?: (card: AssistantChatCardEvent) => void;
      onDone?: (meta?: { deepThinkUsed?: boolean }) => void;
    },
  ): Promise<void> {
    const text = String(input.message || "").trim();
    const hasImg = Boolean(input.image || (Array.isArray(input.images) && input.images.length > 0));
    this.pushAssistantTurn("user", text || (hasImg ? "（上传图片）" : ""));

    const weightMatch = text.match(/(\d{2,3}(?:\.\d)?)\s*(?:kg|公斤)/i);
    if (weightMatch && /(称|体重|今早|空腹)/.test(text)) {
      const weightKg = Number(weightMatch[1]);
      const card: AssistantChatCardEvent = {
        type: "weight_log_preview",
        payload: {
          weightKg,
          date: input.date || this.date,
          deltaFromLastKg: Number((weightKg - (this.profile.weightKg || weightKg)).toFixed(1)),
          latestEmaKg: 72.1,
        },
      };
      const reply = `已准备好体重 ${weightKg} kg 录入卡，确认后同步更新 20 日趋势线。`;
      this.pushAssistantTurn("assistant", reply, card);
      handlers.onCard?.(card);
      handlers.onDelta(reply);
      handlers.onDone?.();
      return;
    }

    if (/(吃超|超标|火锅.*补|补救|恢复)/.test(text)) {
      const preview = this.previewRemediation(560, 3);
      const card: AssistantChatCardEvent = { type: "remediation_preview", payload: preview };
      const reply = "已按安全底线算出 3 套温和恢复方案，选择后点击采用即可。";
      this.pushAssistantTurn("assistant", reply, card);
      handlers.onCard?.(card);
      handlers.onDelta(reply);
      handlers.onDone?.();
      return;
    }

    if (
      /(定(?:个|一套)?(?:目标|阶段)?计划|减脂还是增肌|往减脂还是|体态.*规划|阶段目标计划)/.test(
        text,
      )
    ) {
      handlers.onStatus?.("正在深度思考…");
      await new Promise((r) => setTimeout(r, 30));
      const beforeTargets = this.computeTargets();
      const card: AssistantChatCardEvent = {
        type: "energy_calibration_preview",
        payload: {
          methodLabel: "阶段一：干净减脂",
          rationale:
            "体脂约 21% 且腰腹偏软，先以温和缺口干净减脂 8 周，保住肌肉的同时让体脂降回 16–17%。",
          phasePlan: {
            stageName: "阶段一：干净减脂",
            durationWeeks: 8,
            expectedWeeklyDeltaKg: -0.32,
            milestoneTarget: "体脂降至 16–17%，体重约 68–69 kg",
            checkinRule: "每 14 天对比 20 日均重与晨起腰围，周均降幅 0.3–0.5 kg 为理想",
          },
          patch: {
            goal: "cut",
            goalRatePct: -16,
            currentTdeeKcal: 2200,
            bodyFatPct: 21,
            bmrFormula: "katch_mcardle",
            activityLevel: "light",
            trainingDayCarbSplit: true,
            proteinGPerKg: 2.0,
            fatGPerKg: 0.75,
            onboardingCompleted: true,
          },
          afterProfile: {
            ...this.profile,
            goal: "cut",
            goalRatePct: -16,
            bodyFatPct: 21,
            bmrFormula: "katch_mcardle",
            activityLevel: "light",
            trainingDayCarbSplit: true,
            proteinGPerKg: 2.0,
            fatGPerKg: 0.75,
          },
          beforeTargets: { ...beforeTargets, tdeeKcal: this.profile.currentTdeeKcal ?? 2420 },
          afterTargets: {
            kcal: 1848,
            proteinG: 145,
            carbsG: 196,
            fatG: 54,
            tdeeKcal: 2200,
            goalRatePct: -16,
          },
          afterTrainingTargets: { kcal: 1996, proteinG: 145, carbsG: 233, fatG: 54 },
          afterRestTargets: { kcal: 1737, proteinG: 145, carbsG: 168, fatG: 54 },
          breakdown: {
            bmrKcal: 1598,
            bmrFormulaUsed: "katch_mcardle",
            bodyFatPct: 21,
            bodyFatSource: "self_reported",
            resolvedNeatBand: "light",
            neatPal: 1.3,
            trainingSessionsPerWeek: 3,
            exerciseDailyKcal: 112,
            formulaTdeeKcal: 2190,
            recommendedTdeeKcal: 2200,
            nextTdeeKcal: 2200,
            previousTdeeKcal: this.profile.currentTdeeKcal ?? 2420,
            source: "decomposed_formula",
            trainingDaysPerWeek: 3,
          },
        },
      };
      const reply =
        "综合你的身高体重与训练习惯，现阶段更建议先做 8 周「干净减脂」：日均 1,848 kcal、蛋白 145g，力训日略高碳水。每两周看一次 20 日均重与晨起腰围即可。";
      this.pushAssistantTurn("assistant", reply, card);
      handlers.onCard?.(card);
      handlers.onDelta(reply);
      handlers.onDone?.({ deepThinkUsed: true });
      return;
    }

    if (/(定标|热量基准|吃这么多|校准|吃不下|饿得慌)/.test(text)) {
      const beforeTargets = this.computeTargets();
      const nextTdee = 2280;
      const card: AssistantChatCardEvent = {
        type: "energy_calibration_preview",
        payload: {
          methodLabel: "生活作息定标",
          rationale: "按坐班日常步数与实际周训练次数重算，避免活动系数高估。",
          patch: {
            currentTdeeKcal: nextTdee,
            activityLevel: "light",
            goal: "cut",
            goalRatePct: -10,
            onboardingCompleted: true,
          },
          afterProfile: {
            ...this.profile,
            activityLevel: "light",
            goal: "cut",
            goalRatePct: -10,
          },
          beforeTargets: { ...beforeTargets, tdeeKcal: this.profile.currentTdeeKcal ?? 2420 },
          afterTargets: {
            kcal: 2052,
            proteinG: 145,
            carbsG: 245,
            fatG: 54,
            tdeeKcal: nextTdee,
            goalRatePct: -10,
          },
          afterTrainingTargets: { kcal: 2170, proteinG: 145, carbsG: 274, fatG: 54 },
          afterRestTargets: { kcal: 1963, proteinG: 145, carbsG: 222, fatG: 54 },
          breakdown: {
            bmrKcal: 1715,
            bmrFormulaUsed: "mifflin_st_jeor",
            bodyFatPct: null,
            bodyFatSource: "none",
            resolvedNeatBand: "light",
            neatPal: 1.3,
            trainingSessionsPerWeek: 3,
            exerciseDailyKcal: 109,
            formulaTdeeKcal: 2338,
            recommendedTdeeKcal: nextTdee,
            nextTdeeKcal: nextTdee,
            previousTdeeKcal: this.profile.currentTdeeKcal ?? 2420,
            observedTdeeKcal: 2120,
            source: "decomposed_formula",
            trainingDaysPerWeek: 3,
          },
        },
      };
      const reply =
        "已按坐班活动量与周训练次数为你重算热量基准（2,280 kcal/日），可在卡片上 ±50 微调后确认生效。";
      this.pushAssistantTurn("assistant", reply, card);
      handlers.onCard?.(card);
      handlers.onDelta(reply);
      handlers.onDone?.();
      return;
    }

    if (/(还需要补|补些什么|余量.*推荐|凑余量|扫码库.*推荐|已录入食品.*(?:选|推荐))/.test(text)) {
      const targetDate = input.date || this.date;
      const card: AssistantChatCardEvent = {
        type: "budget_recommendation_card",
        payload: {
          date: targetDate,
          mealSlot: "snack",
          remaining: { kcal: 480, proteinG: 58.4, carbsG: 84.8, fatG: -7.8 },
          maxMealProteinG: 40,
          fatTight: true,
          options: [
            {
              id: "light_protein",
              label: "方案 A",
              title: "轻量纯补蛋白",
              recommended: false,
              rationale: "低脂高效补足 31.6g 蛋白，单餐控制在 40g 吸收甜区以内，适合晚间轻量收尾。",
              totals: { kcal: 153.2, proteinG: 31.6, carbsG: 2.9, fatG: 1.4 },
              displayItems: [
                {
                  name: "乳清蛋白粉",
                  grams: 40,
                  unitLabel: "8 勺 (40g)",
                  kcal: 153.2,
                  proteinG: 31.6,
                  carbsG: 2.9,
                  fatG: 1.4,
                  source: "扫码食物库",
                },
              ],
              mealPayload: {
                date: targetDate,
                mealSlot: "snack",
                title: "乳清蛋白粉",
                oilTier: "light",
                rinsed: false,
                items: [
                  {
                    id: `demo-budget-whey-${Date.now()}`,
                    name: "乳清蛋白粉",
                    grams: 40,
                    state: "dried",
                    weightBasis: "edible",
                    ediblePct: 100,
                    kcal: 153.2,
                    proteinG: 31.6,
                    carbsG: 2.9,
                    fatG: 1.4,
                    source: "扫码食物库",
                  },
                ],
              },
            },
            {
              id: "balanced_combo",
              label: "方案 B",
              title: "蛋白 + 碳水均衡",
              recommended: true,
              rationale:
                "先垫碳水增加饱腹感，再用高蛋白补至 39.3g（贴合单餐 40g 上限），全程低脂不爆预算。",
              totals: { kcal: 372.5, proteinG: 39.3, carbsG: 40.4, fatG: 2.9 },
              displayItems: [
                {
                  name: "酵母蛋白全麦吐司",
                  grams: 100,
                  unitLabel: "2 袋 (100g)",
                  kcal: 257.6,
                  proteinG: 15.6,
                  carbsG: 38.2,
                  fatG: 1.8,
                  source: "扫码食物库",
                },
                {
                  name: "乳清蛋白粉",
                  grams: 30,
                  unitLabel: "6 勺 (30g)",
                  kcal: 114.9,
                  proteinG: 23.7,
                  carbsG: 2.2,
                  fatG: 1.1,
                  source: "扫码食物库",
                },
              ],
              mealPayload: {
                date: targetDate,
                mealSlot: "snack",
                title: "酵母蛋白全麦吐司 + 乳清蛋白粉",
                oilTier: "light",
                rinsed: false,
                items: [
                  {
                    id: `demo-budget-toast-${Date.now()}`,
                    name: "酵母蛋白全麦吐司",
                    grams: 100,
                    state: "ready_to_eat",
                    weightBasis: "edible",
                    ediblePct: 100,
                    kcal: 257.6,
                    proteinG: 15.6,
                    carbsG: 38.2,
                    fatG: 1.8,
                    source: "扫码食物库",
                  },
                  {
                    id: `demo-budget-whey2-${Date.now()}`,
                    name: "乳清蛋白粉",
                    grams: 30,
                    state: "dried",
                    weightBasis: "edible",
                    ediblePct: 100,
                    kcal: 114.9,
                    proteinG: 23.7,
                    carbsG: 2.2,
                    fatG: 1.1,
                    source: "扫码食物库",
                  },
                ],
              },
            },
          ],
          excludedItems: [
            {
              name: "全脂灭菌纯牛乳",
              brand: "伊利",
              reason: "今日脂肪已用满，每盒含 11g 脂肪，暂不推荐",
            },
          ],
          note: null,
        },
      };
      const reply =
        "已按今日剩余 480 kcal 与扫码食物库生成 2 套低脂补餐方案，点击「选这顿记入」即可入账。";
      this.pushAssistantTurn("assistant", reply, card);
      handlers.onCard?.(card);
      handlers.onDelta(reply);
      handlers.onDone?.();
      return;
    }

    const looksLikePlan =
      /(周计划|本周计划|这周计划|下周计划|排班|练铁|力训|出差|聚餐报备|聚餐留|挪到周|制定.{0,6}计划)/.test(
        text,
      );
    const looksLikeEdit =
      /(改|少吃|一半|过水|少油|重油|克)/.test(text) && !/(吃了|喝了)/.test(text) && !hasImg;
    const looksLikeMemory = /(记住|常用碗|习惯)/.test(text);
    const looksLikeMeal =
      hasImg || /(吃了|喝了|午饭|早饭|晚饭|鸡胸|牛肉|米饭|燕麦|鸡蛋|西兰花|盖饭)/.test(text);

    if (looksLikePlan) {
      handlers.onStatus?.("正在按安全底线排定排班计划…");
      await new Promise((r) => setTimeout(r, 20));
      let planTargetStart = input.date;
      if (/下周/.test(text)) {
        const mon = parseIsoDateLocal(getWeekStartIsoDate(input.date || this.date));
        mon.setDate(mon.getDate() + 7);
        planTargetStart = formatLocalIsoDate(mon);
      }
      const res = this.parsePlanCommand(text, planTargetStart);
      if (res.preview.changes.length > 0) {
        const card: AssistantChatCardEvent = { type: "weekly_plan_preview", payload: res.preview };
        this.pushAssistantTurn("assistant", res.preview.summary, card);
        handlers.onCard?.(card);
      } else {
        this.pushAssistantTurn("assistant", res.preview.summary);
      }
      handlers.onDelta(res.preview.summary);
      handlers.onDone?.();
      return;
    }

    if (looksLikeMeal) {
      handlers.onStatus?.("正在核验食材与烹调油…");
      await new Promise((r) => setTimeout(r, 20));
      const res = this.parseMeal(
        text || "识别照片餐食",
        input.oilTier ?? "normal",
        input.rinsed ?? false,
      );
      const card: AssistantChatCardEvent = { type: "meal_log_preview", payload: res.preview };
      this.pushAssistantTurn("assistant", res.preview.summary, card);
      handlers.onCard?.(card);
      handlers.onDelta(res.preview.summary);
      handlers.onDone?.();
      return;
    }

    if (looksLikeEdit || looksLikeMemory) {
      let acc = "";
      let emitted: AssistantChatCardEvent | null = null;
      await this.streamChat(text, {
        onDelta: (chunk) => {
          acc += chunk;
          handlers.onDelta(chunk);
        },
        onCard: (card) => {
          emitted = card;
          handlers.onCard?.(card);
        },
        onDone: () => {
          this.pushAssistantTurn("assistant", acc, emitted);
          handlers.onDone?.();
        },
      });
      return;
    }

    const reply =
      "一杯纯黑咖啡只有约 2–5 kcal，不加糖奶可以不用计入；如果想稳住体态，今天优先把蛋白质吃够，剩下的热量灵活安排就行。";
    this.pushAssistantTurn("assistant", reply);
    for (const chunk of reply.match(/.{1,8}/g) ?? [reply]) {
      await new Promise((r) => setTimeout(r, 15));
      handlers.onDelta(chunk);
    }
    handlers.onDone?.();
  }
}

export const demoStore = new DemoBackendStore();
