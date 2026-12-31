import type {
  ActivityLevel,
  BmrFormula,
  DailyTarget,
  DayType,
  Goal,
  Sex,
  UserProfile,
} from "./contracts.ts";
import { round } from "./numbers.ts";

/**
 * 冷启动能量预测与柔性分餐目标引擎
 *
 * 权威依据：
 * 1. Mifflin, M. D., St Jeor, S. T., et al. (1990). "A new predictive equation for resting energy
 *    expenditure in healthy individuals." Am J Clin Nutr 51(2):241-247.
 * 2. Tinsley, G. M., Graybeal, A. J., & Moore, M. L. (2019). "Resting metabolic rate in muscular
 *    physique athletes: validity of existing methods and development of new prediction equations."
 *    J Int Soc Sports Nutr 16:40. (Body-weight equation: RMR = 24.8 * BW_kg + 10)
 * 3. McArdle, W. D., Katch, F. I., & Katch, V. L. (1996). Katch-McArdle equation:
 *    BMR = 370 + 21.6 * FFM_kg.
 * 4. Boer, P. (1984). "Estimated lean body mass as an index for normalization of body fluid volumes
 *    in humans." Am J Physiol 247:E632-E636. (用于未提供体脂率时的无脂体重估算)
 * 5. FAO/WHO/UNU (2001) Human Energy Requirements PAL 活动系数。
 * 6. IOC Consensus Statement on REDs, Mountjoy et al. (2023), Br J Sports Med 57:1073-1097.
 * 7. ISSN Position Stand on Protein & Exercise (Jäger et al. 2017; Morton et al. 2018; Helms et al. 2014).
 * 8. Schoenfeld, B. J., & Aragon, A. A. (2018). JISSN 15:10 (~0.4 g/kg/meal across 3-4 meals; 绝不硬禁练前蛋白).
 */

export const ACTIVITY_PAL_MULTIPLIERS: Readonly<Record<ActivityLevel, number>> = {
  sedentary: 1.2,
  light: 1.375,
  moderate: 1.55,
  active: 1.725,
  very_active: 1.9,
};

/**
 * 目标能量调整区间（百分点尺度，对齐 #12）：
 * - 减脂 -25..-5（默认 -20）；支持 -5..-15 温和身体重组缺口
 *   (Barakat et al. 2020, Strength Cond J 42(5):7-21)
 * - 维持 0，增肌 +5..+15（默认 +10）
 */
export const GOAL_RATE_BOUNDS: Readonly<
  Record<Goal, { min: number; max: number; defaultRate: number }>
> = {
  cut: { min: -25, max: -5, defaultRate: -20 },
  maintain: { min: 0, max: 0, defaultRate: 0 },
  gain: { min: 5, max: 15, defaultRate: 10 },
};

/** 生理安全红线常数（与 remediation.ts 同源） */
export const IOC_EA_KCAL_PER_KG_FFM: Readonly<Record<Sex, number>> = {
  male: 25,
  female: 30,
};

export const CLINICAL_MIN_KCAL: Readonly<Record<Sex, number>> = {
  male: 1500,
  female: 1200,
};

/** 训练日/休息日柔性碳水倾斜默认幅度（训练日 +10% 热量由碳水承担，休息日等量守恒平衡） */
export const DEFAULT_TRAINING_DAY_KCAL_TILT = 0.1;

/**
 * 估算无脂体重 FFM (kg)：
 * - 优先使用用户实测体脂率 FFM = W * (1 - bodyFatPct / 100)
 * - 无可靠体脂率时使用 Boer (1984) 人体测量学公式
 */
export function estimateFfmKg(
  sex: Sex,
  weightKg: number,
  heightCm: number,
  bodyFatPct?: number | null,
): { ffmKg: number; source: "body_fat_pct" | "boer_1984" } {
  if (
    bodyFatPct !== undefined &&
    bodyFatPct !== null &&
    Number.isFinite(bodyFatPct) &&
    bodyFatPct >= 3 &&
    bodyFatPct <= 65
  ) {
    return {
      ffmKg: round(weightKg * (1 - bodyFatPct / 100), 2),
      source: "body_fat_pct",
    };
  }
  const boerRaw =
    sex === "male"
      ? 0.407 * weightKg + 0.267 * heightCm - 19.2
      : 0.252 * weightKg + 0.473 * heightCm - 48.3;
  const clamped = Math.min(weightKg * 0.95, Math.max(weightKg * 0.45, boerRaw));
  return {
    ffmKg: round(clamped, 2),
    source: "boer_1984",
  };
}

export interface BmrCalculationResult {
  bmrKcal: number;
  requestedFormula: BmrFormula;
  usedFormula: BmrFormula;
  ffmKg: number;
  fellBackToMifflin: boolean;
}

export function calculateBmr(input: {
  sex: Sex;
  age: number;
  heightCm: number;
  weightKg: number;
  bodyFatPct?: number | null;
  bmrFormula?: BmrFormula;
}): BmrCalculationResult {
  const requestedFormula: BmrFormula = input.bmrFormula ?? "mifflin_st_jeor";
  const { ffmKg, source: ffmSource } = estimateFfmKg(
    input.sex,
    input.weightKg,
    input.heightCm,
    input.bodyFatPct,
  );

  if (requestedFormula === "tinsley_bw") {
    // Tinsley et al. (2019) 纯体重力训方程: 24.8 * BW + 10
    return {
      bmrKcal: round(24.8 * input.weightKg + 10, 0),
      requestedFormula,
      usedFormula: "tinsley_bw",
      ffmKg,
      fellBackToMifflin: false,
    };
  }

  if (requestedFormula === "katch_mcardle" && ffmSource === "body_fat_pct") {
    // Katch-McArdle (1996): 370 + 21.6 * FFM
    return {
      bmrKcal: round(370 + 21.6 * ffmKg, 0),
      requestedFormula,
      usedFormula: "katch_mcardle",
      ffmKg,
      fellBackToMifflin: false,
    };
  }

  // Mifflin-St Jeor (1990) 默认方程
  const mifflin =
    10 * input.weightKg + 6.25 * input.heightCm - 5 * input.age + (input.sex === "male" ? 5 : -161);
  return {
    bmrKcal: round(mifflin, 0),
    requestedFormula,
    usedFormula: "mifflin_st_jeor",
    ffmKg,
    fellBackToMifflin: requestedFormula === "katch_mcardle",
  };
}

export function calculateColdStartTdee(
  profile: Pick<
    UserProfile,
    "sex" | "age" | "heightCm" | "weightKg" | "bodyFatPct" | "bmrFormula" | "activityLevel"
  >,
): { bmrKcal: number; tdeeKcal: number; pal: number; usedFormula: BmrFormula; ffmKg: number } {
  const bmr = calculateBmr(profile);
  const pal = ACTIVITY_PAL_MULTIPLIERS[profile.activityLevel ?? "moderate"];
  return {
    bmrKcal: bmr.bmrKcal,
    tdeeKcal: round(bmr.bmrKcal * pal, 0),
    pal,
    usedFormula: bmr.usedFormula,
    ffmKg: bmr.ffmKg,
  };
}

/** 解析目标速率（百分点尺度 -25..15，自动夹紧至对应目标的科学区间） */
export function resolveGoalRatePct(goal: Goal, requestedRatePct?: number): number {
  const bounds = GOAL_RATE_BOUNDS[goal];
  if (requestedRatePct === undefined || !Number.isFinite(requestedRatePct)) {
    return bounds.defaultRate;
  }
  return Math.min(bounds.max, Math.max(bounds.min, requestedRatePct));
}

export function computeBaseCalorieFloor(sex: Sex, bmrKcal: number, ffmKg: number): number {
  const eaFloor = ffmKg * IOC_EA_KCAL_PER_KG_FFM[sex];
  const clinicalMin = CLINICAL_MIN_KCAL[sex];
  return Math.ceil(Math.max(bmrKcal, eaFloor, clinicalMin));
}

export interface FlexibleMealSplitSlot {
  slot: "breakfast" | "lunch" | "dinner" | "snack";
  labelZh: string;
  kcalShare: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  note: string;
}

export interface DailyTargetCalculationResult {
  averageTarget: DailyTarget;
  trainingTarget: DailyTarget;
  restTarget: DailyTarget;
  selectedTarget: DailyTarget;
  goalRatePct: number;
  flexibleMealGuidance: FlexibleMealSplitSlot[];
}

export function calculateDailyTargets(input: {
  profile: UserProfile;
  dayType: DayType;
  date?: string;
  tdeeSource?: "cold_start" | "adaptive";
  remediationDeltaKcal?: number;
  trainingDayKcalTilt?: number;
}): DailyTargetCalculationResult {
  const { profile } = input;
  const coldStart = calculateColdStartTdee(profile);
  const hasAdaptiveTdee =
    profile.currentTdeeKcal !== undefined &&
    Number.isFinite(profile.currentTdeeKcal) &&
    profile.currentTdeeKcal > 0;
  const tdeeKcal = hasAdaptiveTdee ? round(profile.currentTdeeKcal!, 0) : coldStart.tdeeKcal;
  const source: "cold_start" | "adaptive" =
    input.tdeeSource ?? (hasAdaptiveTdee ? "adaptive" : "cold_start");

  const minKcal = computeBaseCalorieFloor(profile.sex, coldStart.bmrKcal, coldStart.ffmKg);
  const goalRatePct = resolveGoalRatePct(profile.goal, profile.goalRatePct);
  const rawAvgTargetKcal = round(tdeeKcal * (1 + goalRatePct / 100), 0);
  const avgTargetKcal = Math.max(minKcal, rawAvgTargetKcal);

  // 蛋白底线：常规 >= 1.6 g/kg，减脂 >= 1.8 g/kg（默认减脂 2.0，维持/增肌 1.8）
  const minProteinG = Math.ceil(profile.weightKg * (profile.goal === "cut" ? 1.8 : 1.6));
  const defaultProteinPerKg = profile.goal === "cut" ? 2.0 : 1.8;
  const proteinG = Math.max(
    minProteinG,
    round(profile.weightKg * (profile.proteinGPerKg ?? defaultProteinPerKg), 0),
  );

  // 脂肪底线：max(0.6 g/kg, 20% kcal / 9)，默认 max(0.75 g/kg 或用户设置, 25% kcal / 9)
  const fatFloorFor = (kcal: number) =>
    Math.ceil(Math.max(profile.weightKg * 0.6, (kcal * 0.2) / 9));

  const buildDayTarget = (
    dayType: DayType,
    baseKcalRaw: number,
    deltaKcal: number,
  ): DailyTarget => {
    const baseKcal = Math.max(minKcal, round(baseKcalRaw, 0));
    const appliedDelta = deltaKcal < 0 ? deltaKcal : -Math.abs(deltaKcal);
    const kcal = Math.max(minKcal, round(baseKcal + appliedDelta, 0));
    const actualDelta = kcal - baseKcal;

    const minFatRegularG = fatFloorFor(kcal);
    const fatRate = profile.fatGPerKg ?? 0.75;
    const defaultFatG = Math.max(
      minFatRegularG,
      round(Math.max(profile.weightKg * fatRate, (kcal * 0.25) / 9), 0),
    );
    const maxFatForCarbRoom = Math.floor(
      Math.max(minFatRegularG, (kcal - proteinG * 4 - 50 * 4) / 9),
    );
    const fatG = Math.max(minFatRegularG, Math.min(defaultFatG, maxFatForCarbRoom));
    const carbsG = Math.max(0, round((kcal - proteinG * 4 - fatG * 9) / 4, 0));

    return {
      ...(input.date ? { date: input.date } : {}),
      dayType,
      kcal,
      proteinG,
      carbsG,
      fatG,
      baseKcal,
      remediationDeltaKcal: actualDelta,
      source,
      bmrKcal: coldStart.bmrKcal,
      tdeeKcal,
      minKcal,
      minProteinG,
      minFatRegularG,
    };
  };

  // 可选柔性训练日/休息日碳水倾斜（周总热量守恒）
  const nTrain = Math.min(7, Math.max(0, profile.trainingDaysPerWeek ?? 4));
  const nRest = 7 - nTrain;
  const canTilt = Boolean(profile.trainingDayCarbSplit) && nTrain >= 1 && nRest >= 1;
  const tilt = input.trainingDayKcalTilt ?? DEFAULT_TRAINING_DAY_KCAL_TILT;

  let trainBaseKcal = avgTargetKcal;
  let restBaseKcal = avgTargetKcal;

  if (canTilt && tilt > 0) {
    const desiredTrainBonus = round(avgTargetKcal * tilt, 0);
    const maxRestDrop = Math.max(0, avgTargetKcal - minKcal);
    const actualRestDrop = Math.min(maxRestDrop, round((desiredTrainBonus * nTrain) / nRest, 0));
    const actualTrainBonus = round((actualRestDrop * nRest) / nTrain, 0);
    trainBaseKcal = avgTargetKcal + actualTrainBonus;
    restBaseKcal = avgTargetKcal - actualRestDrop;
  }

  const adj = input.remediationDeltaKcal ?? 0;
  const averageTarget = buildDayTarget(input.dayType, avgTargetKcal, 0);
  const trainingTarget = buildDayTarget(
    "training",
    trainBaseKcal,
    input.dayType === "training" ? adj : 0,
  );
  const restTarget = buildDayTarget("rest", restBaseKcal, input.dayType === "rest" ? adj : 0);
  const selectedTarget = input.dayType === "training" ? trainingTarget : restTarget;

  return {
    averageTarget,
    trainingTarget,
    restTarget,
    selectedTarget,
    goalRatePct,
    flexibleMealGuidance: buildFlexibleMealGuidance(selectedTarget, input.dayType),
  };
}

function buildFlexibleMealGuidance(target: DailyTarget, dayType: DayType): FlexibleMealSplitSlot[] {
  const shares =
    dayType === "training"
      ? [
          {
            slot: "breakfast" as const,
            labelZh: "早餐",
            kcalShare: 0.22,
            carbShare: 0.22,
            pShare: 0.25,
            fShare: 0.25,
            note: "优质蛋白 + 复合碳水，按作息自由搭配",
          },
          {
            slot: "lunch" as const,
            labelZh: "午餐",
            kcalShare: 0.34,
            carbShare: 0.36,
            pShare: 0.3,
            fShare: 0.35,
            note: "主餐补足碳水与蛋白，练前正常摄入蛋白无禁忌",
          },
          {
            slot: "dinner" as const,
            labelZh: "晚餐",
            kcalShare: 0.32,
            carbShare: 0.3,
            pShare: 0.3,
            fShare: 0.3,
            note: "训练后优先补齐蛋白与糖原",
          },
          {
            slot: "snack" as const,
            labelZh: "加餐",
            kcalShare: 0.12,
            carbShare: 0.12,
            pShare: 0.15,
            fShare: 0.1,
            note: "灵活填补剩余蛋白或练前后易消化碳水",
          },
        ]
      : [
          {
            slot: "breakfast" as const,
            labelZh: "早餐",
            kcalShare: 0.25,
            carbShare: 0.25,
            pShare: 0.25,
            fShare: 0.25,
            note: "均衡蛋白与蔬果",
          },
          {
            slot: "lunch" as const,
            labelZh: "午餐",
            kcalShare: 0.38,
            carbShare: 0.4,
            pShare: 0.35,
            fShare: 0.4,
            note: "全天主力饱腹餐",
          },
          {
            slot: "dinner" as const,
            labelZh: "晚餐",
            kcalShare: 0.3,
            carbShare: 0.28,
            pShare: 0.3,
            fShare: 0.28,
            note: "高蛋白配足量蔬菜，控油稳预算",
          },
          {
            slot: "snack" as const,
            labelZh: "加餐",
            kcalShare: 0.07,
            carbShare: 0.07,
            pShare: 0.1,
            fShare: 0.07,
            note: "按需补充，不必强求吃满",
          },
        ];

  return shares.map((s) => ({
    slot: s.slot,
    labelZh: s.labelZh,
    kcalShare: s.kcalShare,
    proteinG: round(target.proteinG * s.pShare, 0),
    carbsG: round(target.carbsG * s.carbShare, 0),
    fatG: round(target.fatG * s.fShare, 0),
    note: s.note,
  }));
}
