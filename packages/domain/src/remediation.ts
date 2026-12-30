import type {
  DateKey,
  ExerciseOffset,
  Goal,
  ProteinRescueSuggestion,
  RemediationDailyAdjustment,
  RemediationOption,
  RemediationPreviewResponse,
  RemediationSafetyFloors,
  UserProfile,
} from "./contracts.ts";
import { shiftDate } from "./dates.ts";
import { round } from "./numbers.ts";
import { calculateBmr, CLINICAL_MIN_KCAL, IOC_EA_KCAL_PER_KG_FFM } from "./targets.ts";

/**
 * 事后补救与生理安全红线引擎（100% 确定性计算，对齐 #12 响应结构）
 *
 * 权威依据：
 * 1. IOC Consensus Statement on REDs, Mountjoy et al. (2023), Br J Sports Med 57:1073-1097:
 *    热量底线 = max(BMR, FFM × (25男 / 30女), 1500男 / 1200女)
 * 2. ISSN / Morton et al. (2018) / Helms et al. (2014):
 *    蛋白质底线常规 ≥ 1.6 g/kg，减脂期 ≥ 1.8 g/kg
 * 3. WHO/FAO & ISSN 激素健康必需脂肪底线：
 *    常规 ≥ max(0.6 g/kg, 20% target kcal / 9)；单日急救绝对红线 ≥ 0.5 g/kg
 * 4. 单日扣减安全封顶：min(target * 15%, 300 kcal)，分摊上限 3–4 天，超出部分直接核销
 * 5. ACSM 2024 Compendium 净消耗（剔除 1 MET）× Pontzer et al. (2021) 0.72 代偿系数，单次封顶 300 kcal
 */

export const MAX_DAILY_CUT_PCT = 0.15;
export const MAX_DAILY_CUT_KCAL = 300;
export const MAX_SPREAD_DAYS = 4;
export const MIN_SPREAD_DAYS = 2;

export const PONTZER_NET_EFFECTIVENESS = 0.72; // 1 - 0.28 (Pontzer et al., 2021, Current Biology 31:3908)
export const MAX_EXERCISE_OFFSET_KCAL = 300;
export const PROTEIN_RESCUE_MIN_DEFICIT_G = 15;

export interface LightActivitySpec {
  readonly key: string;
  readonly labelZh: string;
  readonly met: number;
  readonly source: string;
}

export const LIGHT_ACTIVITIES: Readonly<Record<string, LightActivitySpec>> = {
  brisk_walk: {
    key: "brisk_walk",
    labelZh: "快走（5.5 km/h）",
    met: 4.3,
    source: "ACSM 2024 Compendium #17200 walking 3.5 mph brisk",
  },
  incline_walk: {
    key: "incline_walk",
    labelZh: "爬坡走（4.8 km/h 坡度 5%）",
    met: 5.3,
    source: "ACSM 2024 Compendium #17210 walking uphill 3.0 mph",
  },
  easy_cycling: {
    key: "easy_cycling",
    labelZh: "轻松骑行（功率车/平路）",
    met: 5.8,
    source: "ACSM 2024 Compendium #01020 bicycling light-moderate",
  },
  elliptical_light: {
    key: "elliptical_light",
    labelZh: "椭圆机中低强度",
    met: 5.0,
    source: "ACSM 2024 Compendium #02048 elliptical trainer moderate",
  },
  easy_jog: {
    key: "easy_jog",
    labelZh: "Zone 2 慢跑",
    met: 7.0,
    source: "ACSM 2024 Compendium #12020 jogging general",
  },
};

/**
 * 硬编码 4 条不可突破生理安全底线
 */
export function computeSafetyFloors(input: {
  profile: Pick<
    UserProfile,
    "sex" | "age" | "heightCm" | "weightKg" | "bodyFatPct" | "bmrFormula" | "goal"
  >;
  dailyTargetKcal: number;
}): RemediationSafetyFloors {
  const { profile, dailyTargetKcal } = input;
  const bmr = calculateBmr(profile);
  const eaFloorKcal = Math.ceil(bmr.ffmKg * IOC_EA_KCAL_PER_KG_FFM[profile.sex]);
  const clinicalMinKcal = CLINICAL_MIN_KCAL[profile.sex];
  const minKcal = Math.ceil(Math.max(bmr.bmrKcal, eaFloorKcal, clinicalMinKcal));

  const minProteinG = Math.ceil(profile.weightKg * (profile.goal === "cut" ? 1.8 : 1.6));
  const minFatRegularG = Math.ceil(Math.max(profile.weightKg * 0.6, (dailyTargetKcal * 0.2) / 9));
  const minFatEmergencyG = Math.ceil(profile.weightKg * 0.5);

  const maxDailyDeductionKcal = Math.min(
    Math.floor(dailyTargetKcal * MAX_DAILY_CUT_PCT),
    MAX_DAILY_CUT_KCAL,
  );
  const headroomAboveFloor = Math.max(0, Math.floor(dailyTargetKcal - minKcal));
  const safeDailyDeductionKcal = Math.min(maxDailyDeductionKcal, headroomAboveFloor);

  return {
    bmrKcal: bmr.bmrKcal,
    ffmKg: bmr.ffmKg,
    eaFloorKcal,
    clinicalMinKcal,
    minKcal,
    minProteinG,
    minFatRegularG,
    minFatEmergencyG,
    maxDailyDeductionKcal,
    safeDailyDeductionKcal,
  };
}

/**
 * ACSM 净消耗（剔除 1 MET）× 0.72（Pontzer 2021 28% 代偿折扣），单次封顶 300 kcal
 */
export function calculateEffectiveExerciseOffset(params: {
  activityKey?: keyof typeof LIGHT_ACTIVITIES;
  weightKg: number;
  durationMinutes: number;
}): ExerciseOffset {
  const spec = LIGHT_ACTIVITIES[params.activityKey ?? "brisk_walk"] ?? LIGHT_ACTIVITIES.brisk_walk;
  const durationHours = Math.max(0, params.durationMinutes) / 60;
  const grossKcal = round(spec.met * params.weightKg * durationHours, 0);
  const netMet = Math.max(0, spec.met - 1.0);
  const netKcal = round(netMet * params.weightKg * durationHours, 0);
  const effectiveKcal = Math.min(
    MAX_EXERCISE_OFFSET_KCAL,
    round(netKcal * PONTZER_NET_EFFECTIVENESS, 0),
  );

  return {
    activityKey: spec.key,
    labelZh: spec.labelZh,
    met: spec.met,
    durationMinutes: Math.max(1, Math.round(params.durationMinutes)),
    grossKcal,
    netKcal,
    compensationFactor: PONTZER_NET_EFFECTIVENESS,
    effectiveKcal,
  };
}

/**
 * 单项低脂高蛋白急救判定：仅当蛋白缺口 > 15g 时触发，且热量已严重超标时防双超抑制
 */
export function evaluateProteinRescue(input: {
  proteinDeficitG: number;
  remainingKcal: number;
  excessKcal?: number;
}): ProteinRescueSuggestion {
  const deficit = Math.max(0, round(input.proteinDeficitG, 1));
  if (deficit <= PROTEIN_RESCUE_MIN_DEFICIT_G) {
    return {
      triggered: false,
      proteinDeficitG: deficit,
      suppressedForCalorieSafety: false,
      suggestion: `当前蛋白缺口 ${deficit}g（≤15g 阈值），无需额外补蛋白，避免热量双超`,
      suggestions: [],
    };
  }

  const excess = Math.max(0, input.excessKcal ?? 0);
  if (input.remainingKcal < 80 && excess > 200) {
    return {
      triggered: false,
      proteinDeficitG: deficit,
      suppressedForCalorieSafety: true,
      suggestion: `虽有 ${deficit}g 蛋白缺口，但今日热量已超 ${round(excess, 0)} kcal；今晚不再加餐防热量双超，明日正常达标即可`,
      suggestions: [],
    };
  }

  const maxProteinBudgetG =
    input.remainingKcal >= 120
      ? Math.min(deficit, Math.floor((input.remainingKcal * 0.9) / 4.5))
      : Math.min(deficit, 25);
  const targetProteinG = Math.max(15, Math.min(deficit, Math.max(15, maxProteinBudgetG)));

  const wheyGrams = round((targetProteinG / 82) * 100, 0);
  const chickenGrams = round((targetProteinG / 31) * 100, 0);
  const eggWhiteGrams = round((targetProteinG / 11) * 100, 0);

  return {
    triggered: true,
    proteinDeficitG: deficit,
    suppressedForCalorieSafety: false,
    suggestion: `蛋白缺口 ${deficit}g（>15g），可选 1 份分离乳清 ${wheyGrams}g 或水煮鸡胸 ${chickenGrams}g 精准补齐`,
    suggestions: [
      {
        name: "分离乳清蛋白粉（冲水）",
        grams: wheyGrams,
        proteinG: round((wheyGrams * 82) / 100, 1),
        fatG: round((wheyGrams * 1.5) / 100, 1),
        kcal: round((wheyGrams * 360) / 100, 0),
      },
      {
        name: "即食/水煮去皮鸡胸肉",
        grams: chickenGrams,
        proteinG: round((chickenGrams * 31) / 100, 1),
        fatG: round((chickenGrams * 3.6) / 100, 1),
        kcal: round((chickenGrams * 165) / 100, 0),
      },
      {
        name: "水煮鸡蛋清",
        grams: eggWhiteGrams,
        proteinG: round((eggWhiteGrams * 11) / 100, 1),
        fatG: round((eggWhiteGrams * 0.2) / 100, 1),
        kcal: round((eggWhiteGrams * 52) / 100, 0),
      },
    ],
  };
}

function buildDailyAdjustments(params: {
  triggerDate: DateKey;
  days: number;
  dailyCutKcal: number;
  baseTargetKcal: number;
  safetyFloors: RemediationSafetyFloors;
  day1ExerciseKcalNet?: number;
  day1ExerciseSuggestion?: string | null;
}): RemediationDailyAdjustment[] {
  const list: RemediationDailyAdjustment[] = [];
  for (let i = 1; i <= params.days; i++) {
    const date = shiftDate(params.triggerDate, i);
    const targetKcal = Math.max(
      params.safetyFloors.minKcal,
      round(params.baseTargetKcal - params.dailyCutKcal, 0),
    );
    const actualDelta = targetKcal - round(params.baseTargetKcal, 0);
    const targetProteinG = params.safetyFloors.minProteinG;
    const targetFatG = params.safetyFloors.minFatRegularG;
    const targetCarbsG = Math.max(
      0,
      round((targetKcal - targetProteinG * 4 - targetFatG * 9) / 4, 0),
    );

    list.push({
      date,
      deltaKcal: actualDelta,
      targetKcal,
      targetProteinG,
      targetCarbsG,
      targetFatG,
      exerciseKcalNet: i === 1 ? (params.day1ExerciseKcalNet ?? 0) : 0,
      exerciseSuggestion: i === 1 ? (params.day1ExerciseSuggestion ?? null) : null,
    });
  }
  return list;
}

/**
 * 生成三档事后补救方案（A 一键翻篇 / B 未来 2–4 天温和微调 / C 吃动轻组合）
 */
export function buildRemediationPreview(input: {
  triggerDate: DateKey;
  profile: Pick<
    UserProfile,
    "sex" | "age" | "heightCm" | "weightKg" | "bodyFatPct" | "bmrFormula" | "goal"
  >;
  dailyTargetKcal: number;
  excessKcal: number;
  proteinDeficitG?: number;
  remainingKcal?: number;
  preferredSpreadDays?: number;
  activityKey?: keyof typeof LIGHT_ACTIVITIES;
}): RemediationPreviewResponse {
  const excessKcal = Math.max(0, round(input.excessKcal, 0));
  const safetyFloors = computeSafetyFloors({
    profile: input.profile,
    dailyTargetKcal: input.dailyTargetKcal,
  });

  const weeklyTarget = Math.max(1, input.dailyTargetKcal * 7);
  const weeklyImpactPct = round((excessKcal / weeklyTarget) * 100, 1);

  const proteinRescue = evaluateProteinRescue({
    proteinDeficitG: input.proteinDeficitG ?? 0,
    remainingKcal: input.remainingKcal ?? -excessKcal,
    excessKcal,
  });

  // 方案 A：一键翻篇（默认推荐）
  const optionA: RemediationOption = {
    code: "A",
    key: "flip_page",
    title: "一键翻篇",
    description:
      excessKcal > 0
        ? `本次多吃约占全周预算 ${weeklyImpactPct}%，明天直接恢复正常目标，不惩罚也不节食`
        : "今日未明显超额，明天继续按正常计划即可",
    recommended: true,
    spreadDays: 0,
    dailyDeltaKcal: 0,
    totalDeductedKcal: 0,
    exerciseNetKcal: 0,
    exerciseSuggestion: null,
    exerciseOffset: null,
    writtenOffKcal: excessKcal,
    floorHit: false,
    dailyAdjustments: [],
  };

  // 选择 2-4 天分摊天数
  const requestedDays = input.preferredSpreadDays;
  let spreadDays: number;
  if (
    requestedDays !== undefined &&
    requestedDays >= MIN_SPREAD_DAYS &&
    requestedDays <= MAX_SPREAD_DAYS
  ) {
    spreadDays = Math.round(requestedDays);
  } else if (excessKcal <= 350) {
    spreadDays = 2;
  } else if (excessKcal <= 700) {
    spreadDays = 3;
  } else {
    spreadDays = 4;
  }

  // 方案 B：未来 2-4 天温和微调
  const idealDailyCutB = excessKcal > 0 ? Math.ceil(excessKcal / spreadDays) : 0;
  const dailyCutB = Math.min(idealDailyCutB, safetyFloors.safeDailyDeductionKcal);
  const actualSpreadDaysB = dailyCutB > 0 ? spreadDays : 0;
  const totalDeductedB = Math.min(excessKcal, dailyCutB * actualSpreadDaysB);
  const writtenOffB = Math.max(0, excessKcal - totalDeductedB);
  const floorHitB = idealDailyCutB > safetyFloors.safeDailyDeductionKcal && excessKcal > 0;

  const optionB: RemediationOption = {
    code: "B",
    key: "gentle_spread",
    title: `未来 ${spreadDays} 天温和微调`,
    description:
      dailyCutB > 0
        ? `连续 ${spreadDays} 天每天少吃约 ${dailyCutB} kcal（仅微调主食/零食，蛋白与必需脂肪锁底）${writtenOffB > 0 ? `，超出安全上限的 ${writtenOffB} kcal 直接核销` : ""}`
        : "当前目标已贴近生理安全底线，不再扣减饮食热量，建议直接翻篇",
    recommended: false,
    spreadDays: actualSpreadDaysB,
    dailyDeltaKcal: dailyCutB > 0 ? -dailyCutB : 0,
    totalDeductedKcal: totalDeductedB,
    exerciseNetKcal: 0,
    exerciseSuggestion: null,
    exerciseOffset: null,
    writtenOffKcal: writtenOffB,
    floorHit: floorHitB,
    dailyAdjustments: buildDailyAdjustments({
      triggerDate: input.triggerDate,
      days: actualSpreadDaysB,
      dailyCutKcal: dailyCutB,
      baseTargetKcal: input.dailyTargetKcal,
      safetyFloors,
    }),
  };

  // 方案 C：吃动轻组合
  const activityKey = input.activityKey ?? "brisk_walk";
  const targetMinutes = excessKcal >= 500 ? 45 : 35;
  const exerciseOffset = calculateEffectiveExerciseOffset({
    activityKey,
    weightKg: input.profile.weightKg,
    durationMinutes: targetMinutes,
  });
  const exerciseSuggestion = `${exerciseOffset.durationMinutes} 分钟${exerciseOffset.labelZh}（有效净耗约 ${exerciseOffset.effectiveKcal} kcal）`;

  const remainingAfterExercise = Math.max(0, excessKcal - exerciseOffset.effectiveKcal);
  const spreadDaysC = remainingAfterExercise > 0 ? Math.min(3, Math.max(2, spreadDays - 1)) : 0;
  const idealDailyCutC = spreadDaysC > 0 ? Math.ceil(remainingAfterExercise / spreadDaysC) : 0;
  const dailyCutC = Math.min(idealDailyCutC, safetyFloors.safeDailyDeductionKcal);
  const actualSpreadDaysC = dailyCutC > 0 ? spreadDaysC : 1;
  const foodDeductedC = Math.min(
    remainingAfterExercise,
    dailyCutC * (dailyCutC > 0 ? spreadDaysC : 0),
  );
  const totalDeductedC = Math.min(excessKcal, exerciseOffset.effectiveKcal + foodDeductedC);
  const writtenOffC = Math.max(0, excessKcal - totalDeductedC);
  const floorHitC =
    idealDailyCutC > safetyFloors.safeDailyDeductionKcal && remainingAfterExercise > 0;

  const optionC: RemediationOption = {
    code: "C",
    key: "eat_move_combo",
    title: "吃动轻组合",
    description:
      dailyCutC > 0
        ? `明天安排 ${exerciseSuggestion} + 未来 ${spreadDaysC} 天每天轻减 ${dailyCutC} kcal${writtenOffC > 0 ? `，其余 ${writtenOffC} kcal 直接核销` : ""}`
        : `明天安排 ${exerciseSuggestion}，饮食无需扣减${writtenOffC > 0 ? `，其余 ${writtenOffC} kcal 直接核销` : ""}`,
    recommended: false,
    spreadDays: actualSpreadDaysC,
    dailyDeltaKcal: dailyCutC > 0 ? -dailyCutC : 0,
    totalDeductedKcal: totalDeductedC,
    exerciseNetKcal: exerciseOffset.effectiveKcal,
    exerciseSuggestion,
    exerciseOffset,
    writtenOffKcal: writtenOffC,
    floorHit: floorHitC,
    dailyAdjustments: buildDailyAdjustments({
      triggerDate: input.triggerDate,
      days: actualSpreadDaysC,
      dailyCutKcal: dailyCutC,
      baseTargetKcal: input.dailyTargetKcal,
      safetyFloors,
      day1ExerciseKcalNet: exerciseOffset.effectiveKcal,
      day1ExerciseSuggestion: exerciseSuggestion,
    }),
  };

  return {
    triggerDate: input.triggerDate,
    excessKcal,
    weeklyImpactPct,
    safetyFloors,
    proteinRescue,
    options: [optionA, optionB, optionC],
  };
}

export function isFatAboveEmergencyFloor(fatG: number, weightKg: number): boolean {
  return fatG >= Math.ceil(weightKg * 0.5);
}

export function resolveGoalProteinFloor(weightKg: number, goal: Goal): number {
  return Math.ceil(weightKg * (goal === "cut" ? 1.8 : 1.6));
}
