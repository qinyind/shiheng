import { calculateDraftNutrition, mapDomainOilToChoice } from "../lib/nutritionCalc";
import { getTodayIsoDate } from "../lib/format";
import type {
  ActiveRemediation,
  AiStatusResponse,
  AssistantChatCardEvent,
  AuthUser,
  DayStatus,
  DayType,
  DecideMode,
  DecideResponse,
  FoodSearchItem,
  LoginResponse,
  MealItemRecord,
  MealRecord,
  MealSlot,
  MealTemplate,
  OcrLabelResponse,
  ParseMealResponse,
  ProfileResponse,
  RemediationOptionCode,
  RemediationPreviewResponse,
  RemindersResponse,
  TodayResponse,
  TrendPoint,
  TrendResponse,
  UserMemory,
  UserProfileFields,
} from "./types";

const DEMO_USER: AuthUser = {
  id: "demo-user-chenmo",
  username: "chenmo",
  displayName: "陈默",
  webhookToken: "mm_wh_demo_9f4c2a8e1b6d",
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
      source: raw === null ? null : "ios_shortcut",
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

  private webhookToken = DEMO_USER.webhookToken;
  private webhookConnected = true;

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
        { id: "ti-1", name: "全蛋（水煮）", grams: 100, state: "cooked_boiled", weightBasis: "edible", ediblePct: 100, kcal: 143, proteinG: 12.6, carbsG: 0.7, fatG: 9.5 },
        { id: "ti-2", name: "即食燕麦片", grams: 50, state: "dried", weightBasis: "edible", ediblePct: 100, kcal: 189, proteinG: 6.9, carbsG: 33.1, fatG: 3.4 },
        { id: "ti-3", name: "脱脂牛奶", grams: 250, state: "ready_to_eat", weightBasis: "edible", ediblePct: 100, kcal: 88, proteinG: 8.5, carbsG: 12.2, fatG: 0.1 },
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
        { id: "ti-4", name: "山姆去皮烤鸡腿肉", grams: 180, state: "cooked_baked", weightBasis: "edible", ediblePct: 100, kcal: 292, proteinG: 45.7, carbsG: 3.2, fatG: 10.4 },
        { id: "ti-5", name: "熟米饭", grams: 200, state: "cooked_steamed", weightBasis: "edible", ediblePct: 100, kcal: 232, proteinG: 5.2, carbsG: 51.8, fatG: 0.6 },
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
        { id: "ti-6", name: "去皮鸡腿肉", grams: 190, state: "cooked_boiled", weightBasis: "edible", ediblePct: 100, kcal: 230, proteinG: 37.4, carbsG: 0, fatG: 7.8 },
        { id: "ti-7", name: "嫩豆腐", grams: 150, state: "ready_to_eat", weightBasis: "edible", ediblePct: 100, kcal: 86, proteinG: 7.5, carbsG: 3.8, fatG: 4.5 },
        { id: "ti-8", name: "干挂面", grams: 75, state: "dried", weightBasis: "edible", ediblePct: 100, kcal: 240, proteinG: 6.1, carbsG: 55.2, fatG: 0.6 },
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
        { id: "ti-9", name: "分离乳清蛋白粉", grams: 48, state: "dried", weightBasis: "edible", ediblePct: 100, kcal: 182, proteinG: 40.6, carbsG: 2.1, fatG: 1.4 },
        { id: "ti-10", name: "香蕉", grams: 130, state: "raw", weightBasis: "edible", ediblePct: 100, kcal: 116, proteinG: 1.4, carbsG: 28.9, fatG: 0.4 },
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
        { id: "ti-11", name: "熟米饭", grams: 140, state: "cooked_steamed", weightBasis: "edible", ediblePct: 100, kcal: 162, proteinG: 3.6, carbsG: 36.3, fatG: 0.4 },
        { id: "ti-12", name: "瘦肉炒青椒（过水）", grams: 155, state: "cooked_stirfried", weightBasis: "edible", ediblePct: 100, kcal: 342, proteinG: 32.4, carbsG: 27.7, fatG: 9.6 },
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
        { id: "ti-13", name: "简爱 0 蔗糖酸奶", grams: 200, state: "ready_to_eat", weightBasis: "edible", ediblePct: 100, kcal: 138, proteinG: 8, carbsG: 9.6, fatG: 7.4 },
        { id: "ti-14", name: "蓝莓", grams: 80, state: "raw", weightBasis: "edible", ediblePct: 100, kcal: 46, proteinG: 0.6, carbsG: 11.4, fatG: 0.2 },
      ],
    },
  ];

  private trendSeries: TrendPoint[] = buildInitialTrendSeries(this.date);

  private computeSafetyFloors() {
    const bw = this.profile.weightKg;
    const bmrKcal = Math.round(10 * bw + 6.25 * this.profile.heightCm - 5 * this.profile.age + (this.profile.sex === "male" ? 5 : -161));
    const ffmKg = this.profile.bodyFatPct ? Number((bw * (1 - this.profile.bodyFatPct / 100)).toFixed(1)) : Number((bw * 0.83).toFixed(1));
    const minKcal = Math.max(bmrKcal, Math.round(ffmKg * (this.profile.sex === "male" ? 25 : 30)), this.profile.sex === "male" ? 1500 : 1200);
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
    const baseKcal = this.dayType === "training" ? 2240 : 2040;
    const remediationDeltaKcal = this.activeRemediation?.dailyDeltaKcal ?? 0;
    const floors = this.computeSafetyFloors();
    const kcal = Math.max(floors.minKcal, baseKcal + remediationDeltaKcal);
    return {
      kcal,
      proteinG: 164,
      carbsG: this.dayType === "training" ? 244 : 194,
      fatG: 56,
      baseKcal,
      remediationDeltaKcal,
      source: "dynamic_tdee",
    };
  }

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
      { kcal: 0, proteinG: 0, carbsG: 0, fatG: 0 }
    );
    const remaining = {
      kcal: Math.round(targets.kcal - consumed.kcal),
      proteinG: Math.round(targets.proteinG - consumed.proteinG),
      carbsG: Math.round(targets.carbsG - consumed.carbsG),
      fatG: Math.round(targets.fatG - consumed.fatG),
    };
    const pct = (c: number, t: number) => Math.max(0, Math.min(100, Math.round((c / Math.max(1, t)) * 100)));
    const excessKcal = Math.max(0, -remaining.kcal);
    const weeklyTargetKcal = targets.kcal * 7;

    const text =
      remaining.proteinG > 20
        ? `晚饭补 ${remaining.proteinG}g 蛋白 · 按冰箱食材凑一顿`
        : excessKcal > 0
          ? `今日多出 ${excessKcal} kcal · 去全周恢复温和调整`
          : "今日节奏很稳 · 看看今晚清淡加餐建议";

    return {
      date: activeDate,
      dayType: this.dayType,
      dayStatus: this.dayStatus,
      targets,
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
      yesterdayLunch: {
        title: "青椒肉丝饭",
        kcal: 612,
        proteinG: 36,
        photoUrl: "/demo/cafeteria_stirfry_rice.jpg",
      },
      suggestion: {
        headline: text,
        text,
        actionLabel: "去凑一顿",
        targetMode: "fridge",
      },
      activeRemediation: this.activeRemediation,
    };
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
      { kcal: 0, proteinG: 0, carbsG: 0, fatG: 0, totalGrams: 0 }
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
    patch: { title?: string; mealSlot?: MealSlot; oilTier?: "light" | "normal" | "heavy"; rinsed?: boolean; items?: MealItemRecord[] }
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
      { kcal: 0, proteinG: 0, carbsG: 0, fatG: 0, totalGrams: 0 }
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

  repeatYesterday(): MealRecord {
    const source = this.meals.find((m) => m.mealSlot === "lunch") ?? this.meals[0];
    return this.createMeal({
      mealSlot: "lunch",
      title: source?.title || "青椒肉丝饭",
      oilTier: source?.oilTier || "heavy",
      rinsed: source?.rinsed || false,
      photoUrl: "/demo/cafeteria_stirfry_rice.jpg",
      items: source?.items.map((item, idx) => ({ ...item, id: `rep-${Date.now()}-${idx}` })) ?? [],
    });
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
      weeklyDeltaKg: Number(((latest?.emaWeightKg ?? 72.4) - (weekAgo?.emaWeightKg ?? 72.8)).toFixed(1)),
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
        status: "active",
        statusNote: "本周完整记餐 6/7 天 · 每周自动微调",
        nextAdjustLabel: "+40 校准",
        daysTracked: 20,
        minColdStartDays: 14,
        weighInsLast7d: 6,
        minWeighIns7d: 3,
        completeMealDaysLast7d: 6,
        minCompleteDays7d: 5,
        estimatedTdeeKcal: 2420,
        weeklyDeltaKcal: 40,
      },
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
      webhookToken: this.webhookToken,
      webhookUrl: `/api/v1/webhooks/weight/${this.webhookToken}`,
      webhookConnected: this.webhookConnected,
    };
  }

  updateProfile(patch: Partial<UserProfileFields>): ProfileResponse {
    this.profile = { ...this.profile, ...patch };
    return this.getProfile();
  }

  rotateWebhookToken(): { webhookToken: string } {
    this.webhookToken = `mm_wh_${Math.random().toString(36).slice(2, 14)}`;
    return { webhookToken: this.webhookToken };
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
    const dailySpread = Math.min(maxDaily, Math.round(safeExcess / Math.max(2, Math.min(4, spreadDays))));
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

  applyRemediation(optionCode: RemediationOptionCode, excessKcal = 560, spreadDays = 3): {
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

  parseMeal(description: string, oilTier: "light" | "normal" | "heavy" = "heavy", rinsed = false): ParseMealResponse {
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

  async streamChat(
    message: string,
    handlers: {
      onDelta: (text: string) => void;
      onCard?: (card: AssistantChatCardEvent) => void;
      onDone?: () => void;
    }
  ): Promise<void> {
    const isMemoryHint = message.includes("记住") || message.includes("碗") || message.includes("不吃");
    const isRiceChange = message.includes("米饭") || message.includes("克") || message.includes("少吃");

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
}

export const demoStore = new DemoBackendStore();
