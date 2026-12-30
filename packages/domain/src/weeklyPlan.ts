import type {
  DateKey,
  DayType,
  FoodCategory,
  FoodState,
  GroceryCategory,
  GroceryItem,
  PreFeastBuffer,
  RecipeIngredient,
  RemediationSafetyFloors,
  ScheduleEventType,
  UserProfile,
  WeeklyScheduleDay,
} from "./contracts.ts";
import { isoWeekDates, isoWeekday } from "./dates.ts";
import { round } from "./numbers.ts";
import { computeSafetyFloors } from "./remediation.ts";
import { calculateDailyTargets } from "./targets.ts";
import {
  CFCT_EDIBLE_PCT_REFERENCE,
  lookupYieldFactor,
  toRawEquivalentGrams,
} from "./yieldFactors.ts";

/**
 * 周训练排班、聚餐提前安全蓄水与采买清单聚合引擎
 *
 * 权威与工程依据：
 * 1. IOC Consensus Statement on REDs (Mountjoy et al., 2023, Br J Sports Med 57:1073-1097)：
 *    任何提前蓄水均不得使有效预算低于 BMR / FFM×(25男|30女) / 临床底线(1500男|1200女)。
 * 2. ISSN Position Stand on Protein (Jäger et al., 2017; Morton et al., 2018; Helms et al., 2014)：
 *    蛋白质底线常驻 ≥ 1.6 g/kg（减脂 ≥ 1.8 g/kg），蓄水仅挪动碳水/非必需热量，不削蛋白。
 * 3. WHO/FAO & ISSN 必需脂肪红线：
 *    常规日 ≥ max(0.6 g/kg, 20% target/9)；聚餐单日白天蓄水允许启用单日急救底线 ≥ 0.5 g/kg。
 * 4. 聚餐单日温和蓄水封顶（经验安全护栏，防止极端空腹诱发晚间暴食）：
 *    单日最多预留 ≤ min(effectiveTargetKcal * 18%, 350 kcal)，且白天（早+午）不得低于
 *    max(500 kcal, 42% × IOC 热量底线)。
 * 5. 《中国食物成分表（标准版 第6版）》(CFCT 6th) 可食部比例（ediblePct）与 Bognár (2002) 生熟得率表：
 *    采购毛重 = ceil(rawEdibleGrams / (ediblePct / 100))。
 */

/** 单日聚餐蓄水比例上限（经验行为安全护栏：不超过当日目标 18%，避免极端空腹诱发暴食） */
export const MAX_PRE_FEAST_DAILY_BUFFER_PCT = 0.18;
/** 单日聚餐蓄水绝对上限（kcal，与事后单日 300 kcal 扣减互补，绝不允许空腹整日） */
export const MAX_PRE_FEAST_DAILY_BUFFER_KCAL = 350;
/** 常规白天（早+午）默认热量占比（源自 targets.ts 柔性分餐占比：早 ~25% + 午 ~37% = 62%） */
export const DEFAULT_DAYTIME_KCAL_SHARE = 0.62;
/** 早餐占白天（早+午）热量的默认比例（25 / 62 ≈ 0.40） */
export const DEFAULT_BREAKFAST_OF_DAYTIME_SHARE = 0.4;
/** 白天（早+午）防极端空腹绝对底线：不低于 max(500 kcal, 42% * IOC minKcal) */
export const MIN_DAYTIME_FLOOR_KCAL = 500;
export const MIN_DAYTIME_FLOOR_SHARE_OF_IOC = 0.42;

export const GROCERY_CATEGORY_LABELS: Readonly<Record<GroceryCategory, string>> = {
  protein: "肉蛋水产",
  vegetable: "蔬菜菌菇",
  staple: "主食谷薯",
  dairy_soy: "乳品豆制品",
  seasoning_nut: "调味坚果",
};

export const GROCERY_CATEGORY_ORDER: readonly GroceryCategory[] = [
  "protein",
  "vegetable",
  "staple",
  "dairy_soy",
  "seasoning_nut",
];

/** Phase 1 18 类食物分类到 Phase 2 5 大采买分组的确定性映射 */
export const FOOD_CATEGORY_TO_GROCERY: Readonly<Record<FoodCategory, GroceryCategory>> = {
  poultry: "protein",
  red_meat: "protein",
  seafood: "protein",
  egg: "protein",
  vegetable: "vegetable",
  mushroom: "vegetable",
  fruit: "vegetable",
  grain: "staple",
  noodle: "staple",
  tuber: "staple",
  legume: "staple",
  dairy: "dairy_soy",
  soy_tofu: "dairy_soy",
  nut_seed: "seasoning_nut",
  oil_fat: "seasoning_nut",
  condiment: "seasoning_nut",
  beverage: "dairy_soy",
  snack_prepared: "seasoning_nut",
};

/**
 * 常见采买食材默认可食部比例（%），源自 CFCT 第6版标准版（与 yieldFactors.ts 同源）
 * 用于食谱未显式给出 ediblePct 时的毛重购买克数折算。
 */
const DEFAULT_EDIBLE_PCT_KEYWORDS: readonly { keywords: readonly string[]; ediblePct: number }[] = [
  // 去壳/无骨/净肉类先匹配，避免误触发带骨/带壳规则
  {
    keywords: [
      "鸡胸",
      "虾仁",
      "牛肉",
      "牛腱",
      "牛里脊",
      "猪里脊",
      "瘦肉",
      "豆腐",
      "豆浆",
      "牛奶",
      "酸奶",
      "大米",
      "糙米",
      "燕麦",
      "藜麦",
      "意面",
      "面条",
      "去骨",
      "净肉",
    ],
    ediblePct: 100,
  },
  { keywords: ["小龙虾"], ediblePct: CFCT_EDIBLE_PCT_REFERENCE.crawfish_whole }, // 25%
  { keywords: ["玉米棒", "鲜玉米", "甜玉米棒"], ediblePct: CFCT_EDIBLE_PCT_REFERENCE.corn_on_cob }, // 46%
  { keywords: ["毛豆"], ediblePct: CFCT_EDIBLE_PCT_REFERENCE.edamame_in_pod }, // 53%
  {
    keywords: ["鲜虾", "基围虾", "大虾", "白虾", "对虾", "明虾", "带壳虾"],
    ediblePct: CFCT_EDIBLE_PCT_REFERENCE.shrimp_whole_shell,
  }, // 55%
  { keywords: ["香蕉"], ediblePct: CFCT_EDIBLE_PCT_REFERENCE.banana_with_peel }, // 59%
  {
    keywords: ["整鱼", "鲈鱼", "鲫鱼", "草鱼", "带鱼", "黄花鱼", "多宝鱼"],
    ediblePct: CFCT_EDIBLE_PCT_REFERENCE.fish_whole_fresh,
  }, // 65%
  { keywords: ["鸡翅", "翅中", "翅根"], ediblePct: CFCT_EDIBLE_PCT_REFERENCE.chicken_wing_bonein }, // 68%
  { keywords: ["排骨", "肋排"], ediblePct: CFCT_EDIBLE_PCT_REFERENCE.pork_ribs_bonein }, // 68%
  {
    keywords: ["带骨鸡腿", "琵琶腿", "鸡腿"],
    ediblePct: CFCT_EDIBLE_PCT_REFERENCE.chicken_thigh_bonein,
  }, // 69%
  { keywords: ["橙子", "柑橘", "橘子"], ediblePct: CFCT_EDIBLE_PCT_REFERENCE.orange_with_peel }, // 74%
  { keywords: ["牛油果"], ediblePct: CFCT_EDIBLE_PCT_REFERENCE.avocado_whole }, // 74%
  { keywords: ["花菜", "菜花"], ediblePct: 80 }, // CFCT 6th 菜花 ~80%
  { keywords: ["西兰花"], ediblePct: CFCT_EDIBLE_PCT_REFERENCE.broccoli_whole }, // 85%
  { keywords: ["苹果"], ediblePct: CFCT_EDIBLE_PCT_REFERENCE.apple_whole }, // 85%
  { keywords: ["油麦菜", "生菜", "菠菜", "小白菜", "上海青", "油菜", "空心菜"], ediblePct: 88 }, // CFCT 6th 绿叶菜常见 86-90%
  { keywords: ["鸡蛋", "土鸡蛋", "鸭蛋"], ediblePct: CFCT_EDIBLE_PCT_REFERENCE.egg_in_shell }, // 88%
  {
    keywords: ["红薯", "紫薯", "地瓜", "土豆", "马铃薯", "山药", "芋头"],
    ediblePct: CFCT_EDIBLE_PCT_REFERENCE.sweet_potato_unpeeled,
  }, // 90%
  { keywords: ["黄瓜", "西葫芦", "胡萝卜", "白萝卜"], ediblePct: 92 }, // CFCT 6th 瓜茄根茎类常见 90-94%
  { keywords: ["番茄", "西红柿", "圣女果"], ediblePct: 97 }, // CFCT 6th 番茄 ~97%
];

/** 常见熟食 -> 生重折算兜底得率（严格对应 yieldFactors.ts 中的权威 yieldCategory） */
const FALLBACK_COOKED_YIELD_BY_KEYWORD: readonly {
  keywords: readonly string[];
  yieldCategory: string;
}[] = [
  { keywords: ["糙米饭", "杂粮饭"], yieldCategory: "rice_brown" },
  { keywords: ["米饭", "白饭"], yieldCategory: "rice_white" },
  { keywords: ["燕麦粥"], yieldCategory: "oats_rolled" },
  { keywords: ["面条", "意面", "挂面"], yieldCategory: "noodles_dry" },
  { keywords: ["鸡胸"], yieldCategory: "poultry_breast_skinless" },
  { keywords: ["鸡腿"], yieldCategory: "poultry_thigh_skinless" },
  { keywords: ["鸡翅"], yieldCategory: "poultry_wing" },
  { keywords: ["牛肉", "牛腱", "牛排"], yieldCategory: "beef_lean" },
  { keywords: ["猪肉", "瘦肉", "里脊"], yieldCategory: "pork_lean" },
  { keywords: ["虾"], yieldCategory: "shrimp" },
  { keywords: ["鱼", "三文鱼", "鳕鱼"], yieldCategory: "fish" },
  { keywords: ["鸡蛋", "荷包蛋", "水煮蛋"], yieldCategory: "egg" },
  { keywords: ["豆腐"], yieldCategory: "tofu_firm" },
  { keywords: ["蘑菇", "香菇", "金针菇", "平菇", "口蘑"], yieldCategory: "mushroom" },
  { keywords: ["红薯", "紫薯", "土豆", "山药"], yieldCategory: "tuber" },
  {
    keywords: ["菠菜", "青菜", "生菜", "油麦菜", "小白菜", "上海青"],
    yieldCategory: "vegetable_leafy",
  },
  { keywords: ["西兰花", "菜花", "蔬菜", "芦笋", "四季豆"], yieldCategory: "vegetable_general" },
];

export interface PreFeastPriorDayInput {
  planDate: DateKey;
  baseTargetKcal: number;
  remediationDeltaKcal?: number;
  eventType?: ScheduleEventType;
}

export interface PreFeastBufferInput {
  profile: Pick<
    UserProfile,
    "sex" | "age" | "heightCm" | "weightKg" | "bodyFatPct" | "bmrFormula" | "goal"
  >;
  baseTargetKcal: number;
  requestedBufferKcal: number;
  remediationDeltaKcal?: number;
  /** 可选：启用「提前 1 天 + 当天早午饭」温和蓄水；缺省为单日白天匀给晚餐 */
  priorDay?: PreFeastPriorDayInput | null;
}

function isCookedFoodState(state?: FoodState): boolean {
  return (
    state === "cooked_boiled" ||
    state === "cooked_steamed" ||
    state === "cooked_stirfried" ||
    state === "cooked_baked" ||
    state === "cooked_fried"
  );
}

/**
 * 聚餐提前安全蓄水算法（严格调用 computeSafetyFloors）：
 *
 * - 单日模式（默认，严格对齐 #46 守恒公式）：
 *   1. effectiveTargetKcal = max(minKcal, baseTargetKcal + remediationDeltaKcal)
 *   2. maxSafeBufferKcal = min(floor(effectiveTargetKcal * 18%), 350,
 *      max(0, effectiveTargetKcal - max(minKcal, minProteinG*4 + minFatEmergencyG*9)),
 *      max(0, normalDaytimeKcal - minDaytimeKcal))
 *   3. breakfastTargetKcal + lunchTargetKcal === adjustedDaytimeKcal
 *   4. adjustedDaytimeKcal + dinnerBudgetKcal === effectiveTargetKcal
 * - 两日温和蓄水模式（传入非 feast 的 priorDay）：
 *   1. 当天早午饭最多蓄水 maxSameDaySafeKcal（允许启用单日脂肪底线 ≥0.5 g/kg）
 *   2. 剩余需求由前一日承接，前一日必须守住常规脂肪底线 ≥0.6 g/kg 且 ≤ min(priorTarget*18%, 350)
 *   3. 两日总热量严格守恒，单日绝不击穿 IOC 2023 REDs 热量底线与蛋白/脂肪底线。
 */
export function computePreFeastBuffer(input: PreFeastBufferInput): PreFeastBuffer {
  const requestedBufferKcal = Math.max(0, round(input.requestedBufferKcal, 0));
  const baseFloors = computeSafetyFloors({
    profile: input.profile,
    dailyTargetKcal: input.baseTargetKcal,
  });

  const remDelta = input.remediationDeltaKcal
    ? input.remediationDeltaKcal < 0
      ? input.remediationDeltaKcal
      : -Math.abs(input.remediationDeltaKcal)
    : 0;
  const effectiveTargetKcal = Math.max(
    baseFloors.minKcal,
    round(input.baseTargetKcal + remDelta, 0),
  );

  // 严格基于有效当日目标调用 computeSafetyFloors()
  const safetyFloors = computeSafetyFloors({
    profile: input.profile,
    dailyTargetKcal: effectiveTargetKcal,
  });

  // 当天单日安全上限：min(target*18%, 350, IOC 热量与宏量安全裕量, 白天防空腹底线裕量)
  const sameDayPctCap = Math.floor(effectiveTargetKcal * MAX_PRE_FEAST_DAILY_BUFFER_PCT);
  const macroEmergencyKcal = safetyFloors.minProteinG * 4 + safetyFloors.minFatEmergencyG * 9;
  const sameDayIocHeadroom = Math.max(
    0,
    Math.floor(effectiveTargetKcal - Math.max(safetyFloors.minKcal, macroEmergencyKcal)),
  );

  const normalDaytimeKcal = round(effectiveTargetKcal * DEFAULT_DAYTIME_KCAL_SHARE, 0);
  const minDaytimeKcal = Math.min(
    normalDaytimeKcal,
    Math.max(
      MIN_DAYTIME_FLOOR_KCAL,
      Math.ceil(safetyFloors.minKcal * MIN_DAYTIME_FLOOR_SHARE_OF_IOC),
    ),
  );
  const daytimeHeadroom = Math.max(0, normalDaytimeKcal - minDaytimeKcal);

  const maxSameDaySafeKcal = Math.max(
    0,
    Math.min(sameDayPctCap, MAX_PRE_FEAST_DAILY_BUFFER_KCAL, sameDayIocHeadroom, daytimeHeadroom),
  );

  // 可选：提前 1 天温和蓄水（前一日为常规日，必须守住常规脂肪底线 ≥ 0.6 g/kg）
  let maxPriorDaySafeKcal = 0;
  let priorDayPlanDate: DateKey | null = null;
  if (input.priorDay && input.priorDay.eventType !== "feast") {
    priorDayPlanDate = input.priorDay.planDate;
    const priorBaseFloors = computeSafetyFloors({
      profile: input.profile,
      dailyTargetKcal: input.priorDay.baseTargetKcal,
    });
    const priorRemDelta = input.priorDay.remediationDeltaKcal
      ? input.priorDay.remediationDeltaKcal < 0
        ? input.priorDay.remediationDeltaKcal
        : -Math.abs(input.priorDay.remediationDeltaKcal)
      : 0;
    const priorEffectiveTarget = Math.max(
      priorBaseFloors.minKcal,
      round(input.priorDay.baseTargetKcal + priorRemDelta, 0),
    );
    const priorFloors = computeSafetyFloors({
      profile: input.profile,
      dailyTargetKcal: priorEffectiveTarget,
    });
    const priorPctCap = Math.floor(priorEffectiveTarget * MAX_PRE_FEAST_DAILY_BUFFER_PCT);
    const priorMacroRegularKcal = priorFloors.minProteinG * 4 + priorFloors.minFatRegularG * 9;
    const priorIocHeadroom = Math.max(
      0,
      Math.floor(priorEffectiveTarget - Math.max(priorFloors.minKcal, priorMacroRegularKcal)),
    );
    maxPriorDaySafeKcal = Math.max(
      0,
      Math.min(priorPctCap, MAX_PRE_FEAST_DAILY_BUFFER_KCAL, priorIocHeadroom),
    );
  }

  const maxSafeBufferKcal = maxSameDaySafeKcal + maxPriorDaySafeKcal;
  const sameDayBufferKcal = Math.min(requestedBufferKcal, maxSameDaySafeKcal);
  const remainingAfterSameDay = Math.max(0, requestedBufferKcal - sameDayBufferKcal);
  const priorDayBufferKcal = Math.min(remainingAfterSameDay, maxPriorDaySafeKcal);
  const cappedBufferKcal = sameDayBufferKcal + priorDayBufferKcal;
  const wasCapped = cappedBufferKcal < requestedBufferKcal;

  // 白天（早+午）与晚宴额度精确整数分配
  const adjustedDaytimeKcal = normalDaytimeKcal - sameDayBufferKcal;
  const breakfastTargetKcal = Math.round(adjustedDaytimeKcal * DEFAULT_BREAKFAST_OF_DAYTIME_SHARE);
  const lunchTargetKcal = adjustedDaytimeKcal - breakfastTargetKcal;
  const dinnerBudgetKcal = effectiveTargetKcal - adjustedDaytimeKcal + priorDayBufferKcal;

  const proteinFloorG = safetyFloors.minProteinG;
  // 聚餐单日蓄水使用单日急救脂肪底线（≥0.5g/kg）；常规日/前一日维持 ≥0.6g/kg
  const fatFloorG = safetyFloors.minFatEmergencyG;
  const fatRegularFloorG = safetyFloors.minFatRegularG;

  let notice: string;
  if (requestedBufferKcal === 0) {
    notice = `未开启聚餐蓄水，保持正常全天目标 ${effectiveTargetKcal} kcal（蛋白 ≥${proteinFloorG}g，常规脂肪 ≥${fatRegularFloorG}g）`;
  } else if (maxSafeBufferKcal === 0) {
    notice = `当前目标 ${effectiveTargetKcal} kcal 已贴近 IOC 安全底线（${safetyFloors.minKcal} kcal），为防极端空腹本次蓄水已自动归零，晚餐正常享用即可`;
  } else if (wasCapped) {
    if (priorDayBufferKcal > 0 && priorDayPlanDate) {
      notice = `按 IOC 安全红线（每日不低于 ${safetyFloors.minKcal} kcal、单日蓄水 ≤${MAX_PRE_FEAST_DAILY_BUFFER_KCAL} kcal/18%），已将 ${requestedBufferKcal} kcal 削减为 ${cappedBufferKcal} kcal（${priorDayPlanDate} 预留 ${priorDayBufferKcal} kcal 守常规脂肪 ≥${fatRegularFloorG}g + 当天早午匀出 ${sameDayBufferKcal} kcal 守单日脂肪 ≥${fatFloorG}g，蛋白全程 ≥${proteinFloorG}g）`;
    } else {
      notice = `按 IOC 安全红线（热量 ≥${safetyFloors.minKcal} kcal、蛋白 ≥${proteinFloorG}g、单日脂肪 ≥${fatFloorG}g、单日蓄水 ≤${maxSameDaySafeKcal} kcal），本次蓄水已由 ${requestedBufferKcal} kcal 自动削减至 ${cappedBufferKcal} kcal，避免空腹暴食`;
    }
  } else if (priorDayBufferKcal > 0 && priorDayPlanDate) {
    notice = `已按两日温和蓄水 ${cappedBufferKcal} kcal（${priorDayPlanDate} 预留 ${priorDayBufferKcal} kcal 守常规脂肪 ≥${fatRegularFloorG}g + 当天早午匀出 ${sameDayBufferKcal} kcal 守单日脂肪 ≥${fatFloorG}g），晚宴预算 ${dinnerBudgetKcal} kcal，蛋白全程 ≥${proteinFloorG}g`;
  } else {
    notice = `当天早午饭温和匀出 ${cappedBufferKcal} kcal（早 ${breakfastTargetKcal} / 午 ${lunchTargetKcal} kcal），晚宴可用 ${dinnerBudgetKcal} kcal；全程锁底蛋白 ≥${proteinFloorG}g、单日脂肪 ≥${fatFloorG}g（常规 ≥${fatRegularFloorG}g）`;
  }

  return {
    requestedBufferKcal,
    cappedBufferKcal,
    maxSafeBufferKcal,
    wasCapped,
    adjustedDaytimeKcal,
    breakfastTargetKcal,
    lunchTargetKcal,
    dinnerBudgetKcal,
    proteinFloorG,
    fatFloorG,
    notice,
    ...(priorDayPlanDate !== null
      ? { priorDayPlanDate, priorDayBufferKcal, sameDayBufferKcal }
      : {}),
    fatRegularFloorG,
  };
}

export interface ScheduleDayOverride {
  planDate: DateKey;
  dayType?: DayType;
  eventType?: ScheduleEventType;
  bufferKcal?: number;
  note?: string | null;
  updatedAt?: string | null;
}

export interface BuildWeeklyScheduleInput {
  weekStartDate: DateKey;
  profile: UserProfile;
  overrides?: readonly ScheduleDayOverride[];
  remediationDeltaByDate?: Readonly<Record<DateKey, number>>;
  /** 默认按 #46 单日口径蓄水；设为 true 时允许在单日上限不足时向前一日温和借调 */
  allowPriorDaySpread?: boolean;
}

export interface BuildWeeklyScheduleResult {
  weekStartDate: DateKey;
  weekEndDate: DateKey;
  days: WeeklyScheduleDay[];
  safetyFloors: RemediationSafetyFloors;
}

/**
 * 构建完整 7 天 ISO 周排班（周一..周日，weekday 固定 1..7）与每日安全蓄水目标
 */
export function buildWeeklySchedule(input: BuildWeeklyScheduleInput): BuildWeeklyScheduleResult {
  const weekDates = isoWeekDates(input.weekStartDate);
  const weekStartDate = weekDates[0];
  const weekEndDate = weekDates[6];
  const overrideMap = new Map<DateKey, ScheduleDayOverride>();
  for (const ov of input.overrides ?? []) {
    overrideMap.set(ov.planDate, ov);
  }

  const trainingDaysPerWeek = Math.min(7, Math.max(0, input.profile.trainingDaysPerWeek ?? 4));
  // 默认均匀排布训练日（周一、周二、周四、周五...）
  const defaultTrainingWeekdays = new Set<number>(
    [1, 2, 4, 5, 6, 3, 7].slice(0, trainingDaysPerWeek),
  );

  // 第一遍：计算每日基础目标
  const rawDays = weekDates.map((planDate) => {
    const weekday = isoWeekday(planDate);
    const ov = overrideMap.get(planDate);
    const dayType: DayType =
      ov?.dayType ?? (defaultTrainingWeekdays.has(weekday) ? "training" : "rest");
    const eventType: ScheduleEventType = ov?.eventType ?? "normal";
    const requestedBufferKcal =
      eventType === "feast" ? Math.max(0, round(ov?.bufferKcal ?? 0, 0)) : 0;
    const remediationDeltaKcal = input.remediationDeltaByDate?.[planDate] ?? 0;

    const targetResult = calculateDailyTargets({
      profile: input.profile,
      dayType,
      date: planDate,
      remediationDeltaKcal,
    });

    return {
      planDate,
      weekday,
      dayType,
      eventType,
      requestedBufferKcal,
      remediationDeltaKcal,
      note: ov?.note ?? null,
      updatedAt: ov?.updatedAt ?? null,
      target: targetResult.selectedTarget,
    };
  });

  // 第二遍：计算聚餐日蓄水（若开启 allowPriorDaySpread，同步回填前一日减量）
  const priorDayDeductions = new Map<DateKey, number>();
  const buffersByDate = new Map<DateKey, PreFeastBuffer | null>();

  for (let i = 0; i < rawDays.length; i++) {
    const cur = rawDays[i];
    if (cur.eventType === "feast" && cur.requestedBufferKcal > 0) {
      const prev = input.allowPriorDaySpread && i > 0 ? rawDays[i - 1] : null;
      const buf = computePreFeastBuffer({
        profile: input.profile,
        baseTargetKcal: cur.target.baseKcal,
        requestedBufferKcal: cur.requestedBufferKcal,
        remediationDeltaKcal: cur.remediationDeltaKcal,
        priorDay: prev
          ? {
              planDate: prev.planDate,
              baseTargetKcal: prev.target.baseKcal,
              remediationDeltaKcal: prev.remediationDeltaKcal,
              eventType: prev.eventType,
            }
          : null,
      });
      buffersByDate.set(cur.planDate, buf);
      if (buf.priorDayPlanDate && (buf.priorDayBufferKcal ?? 0) > 0) {
        priorDayDeductions.set(
          buf.priorDayPlanDate,
          (priorDayDeductions.get(buf.priorDayPlanDate) ?? 0) + (buf.priorDayBufferKcal ?? 0),
        );
      }
    } else {
      buffersByDate.set(cur.planDate, null);
    }
  }

  const days: WeeklyScheduleDay[] = rawDays.map((cur) => {
    const priorCut = priorDayDeductions.get(cur.planDate) ?? 0;
    const preFeastBuffer = buffersByDate.get(cur.planDate) ?? null;
    const effectiveTargetKcal = Math.max(cur.target.minKcal, round(cur.target.kcal - priorCut, 0));
    const targetProteinG = cur.target.proteinG;
    const targetFatG = cur.target.fatG;
    const targetCarbsG = Math.max(
      0,
      round((effectiveTargetKcal - targetProteinG * 4 - targetFatG * 9) / 4, 0),
    );

    return {
      planDate: cur.planDate,
      weekday: cur.weekday,
      dayType: cur.dayType,
      eventType: cur.eventType,
      bufferKcal: preFeastBuffer ? preFeastBuffer.cappedBufferKcal : 0,
      requestedBufferKcal: cur.requestedBufferKcal,
      cappedBufferKcal: preFeastBuffer ? preFeastBuffer.cappedBufferKcal : 0,
      note: cur.note,
      baseTargetKcal: cur.target.baseKcal,
      effectiveTargetKcal,
      targetProteinG,
      targetCarbsG,
      targetFatG,
      preFeastBuffer,
      updatedAt: cur.updatedAt,
    };
  });

  const avgTargetKcal = round(days.reduce((sum, d) => sum + d.baseTargetKcal, 0) / days.length, 0);
  const safetyFloors = computeSafetyFloors({
    profile: input.profile,
    dailyTargetKcal: avgTargetKcal,
  });

  return {
    weekStartDate,
    weekEndDate,
    days,
    safetyFloors,
  };
}

/**
 * 根据食材名与食谱字段推断 CFCT 第6版默认可食部比例（%）
 */
export function resolveDefaultEdiblePct(name: string, explicitEdiblePct?: number): number {
  if (
    explicitEdiblePct !== undefined &&
    Number.isFinite(explicitEdiblePct) &&
    explicitEdiblePct >= 1 &&
    explicitEdiblePct <= 100
  ) {
    return round(explicitEdiblePct, 1);
  }
  const normalized = name.trim().toLowerCase();
  for (const rule of DEFAULT_EDIBLE_PCT_KEYWORDS) {
    if (rule.keywords.some((kw) => normalized.includes(kw))) {
      return rule.ediblePct;
    }
  }
  return 100;
}

/**
 * 将食谱品类或 Phase 1 食物大类归一化为 5 大采买分组
 */
export function normalizeGroceryCategory(
  category: GroceryCategory | FoodCategory | string,
): GroceryCategory {
  if (
    category === "protein" ||
    category === "vegetable" ||
    category === "staple" ||
    category === "dairy_soy" ||
    category === "seasoning_nut"
  ) {
    return category;
  }
  if (category in FOOD_CATEGORY_TO_GROCERY) {
    return FOOD_CATEGORY_TO_GROCERY[category as FoodCategory];
  }
  return "seasoning_nut";
}

function normalizeIngredientMergeName(name: string): string {
  return name
    .trim()
    .replace(/[（(]\s*(生|熟|去皮|去骨|净重|可食部|水煮|清蒸|清炒|香煎)\s*[）)]/g, "")
    .replace(/\s+/g, "")
    .toLowerCase();
}

function buildStableGroceryId(category: GroceryCategory, normalizedName: string): string {
  // 确定性短哈希（DJB2），兼容中文与 ASCII，保证勾选状态可稳定复现
  let hash = 5381;
  const seed = `${category}:${normalizedName}`;
  for (let i = 0; i < seed.length; i++) {
    hash = ((hash << 5) + hash + seed.charCodeAt(i)) >>> 0;
  }
  return `groc_${category}_${hash.toString(36)}`;
}

export interface GroceryAggregationDayInput {
  planDate: DateKey;
  meals: readonly {
    mealSlot?: string;
    title?: string;
    ingredients?: readonly RecipeIngredient[];
  }[];
}

export interface AggregateGroceryListOptions {
  /** 按 item.id 保留已有勾选状态 */
  existingCheckedById?: Readonly<Record<string, boolean>>;
  /** 按规范化名称保留已有勾选状态 */
  existingCheckedByName?: Readonly<Record<string, boolean>>;
}

/**
 * 采买清单确定性聚合引擎：
 * 1. 从多天食谱中合并同名同品类食材；
 * 2. 若某条食材传入熟食态（cooked_*），先按 Bognár/USDA 得率反推等价生重可食克数；
 * 3. 再按 CFCT 第6版 `ediblePct` 废弃率折算毛重购买克数：`purchaseGrams = Math.ceil(edibleGrams / (ediblePct / 100))`；
 * 4. 按 5 大采买分组排序并保留勾选状态。
 */
export function aggregateGroceryList(
  days: readonly GroceryAggregationDayInput[],
  options?: AggregateGroceryListOptions,
): GroceryItem[] {
  interface Accumulator {
    displayName: string;
    normalizedName: string;
    category: GroceryCategory;
    rawEdibleGrams: number;
    ediblePctWeightedSum: number;
    usedInDays: Set<DateKey>;
  }

  const map = new Map<string, Accumulator>();

  for (const day of days) {
    for (const meal of day.meals) {
      for (const ing of meal.ingredients ?? []) {
        if (!Number.isFinite(ing.edibleGrams) || ing.edibleGrams <= 0) continue;

        const category = normalizeGroceryCategory(ing.category);
        const normalizedName =
          normalizeIngredientMergeName(ing.name) || ing.name.trim().toLowerCase();
        const key = `${category}::${normalizedName}`;

        // 若食材标记为熟食态，按得率反推生重可食克数
        let rawEdibleG = ing.edibleGrams;
        if (isCookedFoodState(ing.state)) {
          let yf = ing.yieldFactor && ing.yieldFactor > 0 ? ing.yieldFactor : undefined;
          if (!yf && ing.yieldCategory && ing.state) {
            yf = lookupYieldFactor(ing.yieldCategory, ing.state)?.yieldFactor;
          }
          if (!yf && ing.state) {
            const matched = FALLBACK_COOKED_YIELD_BY_KEYWORD.find((r) =>
              r.keywords.some((kw) => ing.name.includes(kw)),
            );
            if (matched) {
              yf = lookupYieldFactor(matched.yieldCategory, ing.state)?.yieldFactor;
            }
          }
          if (yf && yf > 0) {
            rawEdibleG = toRawEquivalentGrams(ing.edibleGrams, yf);
          }
        }

        const ediblePct = resolveDefaultEdiblePct(ing.name, ing.ediblePct);

        let acc = map.get(key);
        if (!acc) {
          acc = {
            displayName: ing.name.trim(),
            normalizedName,
            category,
            rawEdibleGrams: 0,
            ediblePctWeightedSum: 0,
            usedInDays: new Set<DateKey>(),
          };
          map.set(key, acc);
        }

        acc.rawEdibleGrams += rawEdibleG;
        acc.ediblePctWeightedSum += rawEdibleG * ediblePct;
        acc.usedInDays.add(day.planDate);
      }
    }
  }

  const categoryRank = new Map<GroceryCategory, number>(
    GROCERY_CATEGORY_ORDER.map((c, idx) => [c, idx]),
  );

  const items: GroceryItem[] = [...map.values()].map((acc) => {
    const edibleGrams = Math.ceil(round(acc.rawEdibleGrams, 2));
    const weightedEdiblePct =
      acc.rawEdibleGrams > 0
        ? round(Math.min(100, Math.max(1, acc.ediblePctWeightedSum / acc.rawEdibleGrams)), 1)
        : 100;
    const purchaseGrams = Math.ceil(edibleGrams / (weightedEdiblePct / 100));
    const id = buildStableGroceryId(acc.category, acc.normalizedName);
    const checked = Boolean(
      options?.existingCheckedById?.[id] ??
      options?.existingCheckedByName?.[acc.normalizedName] ??
      options?.existingCheckedByName?.[acc.displayName] ??
      false,
    );

    return {
      id,
      name: acc.displayName,
      category: acc.category,
      categoryLabel: GROCERY_CATEGORY_LABELS[acc.category],
      edibleGrams,
      ediblePct: weightedEdiblePct,
      purchaseGrams,
      checked,
      usedInDays: [...acc.usedInDays].sort(),
    };
  });

  items.sort((a, b) => {
    const catDiff = (categoryRank.get(a.category) ?? 99) - (categoryRank.get(b.category) ?? 99);
    if (catDiff !== 0) return catDiff;
    if (b.purchaseGrams !== a.purchaseGrams) return b.purchaseGrams - a.purchaseGrams;
    return a.name.localeCompare(b.name, "zh-CN");
  });

  return items;
}

/**
 * 不可变更新采买清单勾选状态
 */
export function applyGroceryChecklistUpdates(
  list: readonly GroceryItem[],
  updates: readonly { id: string; checked: boolean }[],
): GroceryItem[] {
  const byId = new Map(updates.map((u) => [u.id, u.checked]));
  return list.map((item) =>
    byId.has(item.id) ? { ...item, checked: Boolean(byId.get(item.id)) } : item,
  );
}
