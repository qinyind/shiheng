import type { BmrFormula, GoalType } from "../api/types";

export type ActivityLevel = "sedentary" | "light" | "moderate" | "active" | "very_active";

// FAO/WHO/UNU (2001) & Tudor-Locke et al. (2011) NEAT/step-anchored activity descriptors
export const ACTIVITY_LEVEL_OPTIONS: Array<{ value: ActivityLevel; label: string }> = [
  { value: "sedentary", label: "久坐少动（日均 <5000 步）" },
  { value: "light", label: "坐班轻度活动（5000–7500 步 / 坐班+常规力训）" },
  { value: "moderate", label: "日常走动较多（7500–10000 步 / 站立工作）" },
  { value: "active", label: "高频活跃（日均 >10000 步 + 规律训练）" },
  { value: "very_active", label: "体力劳动 / 每日高强度训练" },
];

// Matches services/server/src/nutritionDomain.mjs ACTIVITY_MULTIPLIERS
export const ACTIVITY_MULTIPLIERS: Record<ActivityLevel, number> = {
  sedentary: 1.2,
  light: 1.375,
  moderate: 1.55,
  active: 1.725,
  very_active: 1.9,
};

function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

export interface PreviewTargetInput {
  sex: "male" | "female";
  age: number;
  heightCm: number;
  weightKg: number;
  bodyFatPct?: number | null;
  activityLevel: ActivityLevel;
  goal: GoalType;
  goalRatePct?: number;
  bmrFormula?: BmrFormula;
  trainingDayCarbSplit?: boolean;
  proteinGPerKg?: number;
  fatGPerKg?: number;
  currentTdeeKcal?: number | null;
  dayType?: "training" | "rest";
  trainingDaysPerWeek?: number;
}

export interface PreviewTargetOutput {
  bmrKcal: number;
  tdeeKcal: number;
  baseKcal: number;
  kcal: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  minKcal: number;
  goalRatePct: number;
  source: "calibrated" | "cold_start";
  trainingKcal: number;
  restKcal: number;
}

/**
 * Mirrors services/server/src/nutritionDomain.mjs calculateDailyTargets
 * for instant UI preview inside ProfilePage & energy calibration cards.
 */
export function estimatePreviewTargets(input: PreviewTargetInput): PreviewTargetOutput {
  const sex = input.sex === "female" ? "female" : "male";
  const weightKg = clamp(Number(input.weightKg) || 70, 30, 250);
  const heightCm = clamp(Number(input.heightCm) || 175, 120, 230);
  const age = clamp(Number(input.age) || 28, 14, 95);
  const bodyFatPct =
    input.bodyFatPct !== undefined && input.bodyFatPct !== null && Number.isFinite(Number(input.bodyFatPct))
      ? Number(input.bodyFatPct)
      : null;

  let bmrKcal: number;
  if (input.bmrFormula === "katch_mcardle" && bodyFatPct !== null && bodyFatPct >= 4 && bodyFatPct <= 60) {
    // Katch-McArdle (McArdle 2010): 370 + 21.6 * FFM
    const ffm = weightKg * (1 - bodyFatPct / 100);
    bmrKcal = Math.round(370 + 21.6 * ffm);
  } else if (input.bmrFormula === "tinsley_bw") {
    // Tinsley et al. (2019, JISSN): 24.8 * BW + 10
    bmrKcal = Math.round(24.8 * weightKg + 10);
  } else {
    // Mifflin-St Jeor (1990, AJCN): 10*W + 6.25*H - 5*A + (male ? 5 : -161)
    bmrKcal = Math.round(10 * weightKg + 6.25 * heightCm - 5 * age + (sex === "male" ? 5 : -161));
  }

  const ffmKg =
    bodyFatPct !== null && bodyFatPct >= 4 && bodyFatPct <= 60
      ? weightKg * (1 - bodyFatPct / 100)
      : weightKg * (sex === "female" ? 0.74 : 0.82);

  const mult = ACTIVITY_MULTIPLIERS[input.activityLevel] ?? ACTIVITY_MULTIPLIERS.light;
  const coldStartTdee = Math.round(bmrKcal * mult);
  const hasOverride =
    input.currentTdeeKcal !== undefined &&
    input.currentTdeeKcal !== null &&
    Number.isFinite(Number(input.currentTdeeKcal)) &&
    Number(input.currentTdeeKcal) > 800;
  const tdeeKcal = hasOverride ? Math.round(Number(input.currentTdeeKcal)) : coldStartTdee;

  // Barakat et al. (2020): mild recomposition deficit -5%..-15%, standard cut -15%..-25%
  let ratePct = Number(input.goalRatePct);
  if (!Number.isFinite(ratePct)) {
    ratePct = input.goal === "cut" ? -18 : input.goal === "gain" ? 10 : 0;
  }
  if (input.goal === "cut") ratePct = clamp(ratePct, -25, -5);
  else if (input.goal === "gain") ratePct = clamp(ratePct, 5, 15);
  else ratePct = 0;

  // IOC 2023 REDs minimum safe energy availability floor
  const minKcal = Math.round(Math.max(bmrKcal, ffmKg * (sex === "male" ? 25 : 30), sex === "male" ? 1500 : 1200));
  const rawBaseTarget = Math.round(tdeeKcal * (1 + ratePct / 100));
  const avgBaseKcal = Math.max(rawBaseTarget, minKcal);

  const nTrain = clamp(Math.round(Number(input.trainingDaysPerWeek ?? 3)), 0, 7);
  const nRest = 7 - nTrain;
  let trainBonus = 0;
  let restDrop = 0;
  if (input.trainingDayCarbSplit && nTrain >= 1 && nRest >= 1) {
    const desiredBonus = Math.round(avgBaseKcal * 0.08);
    const maxRestDrop = Math.max(0, avgBaseKcal - minKcal);
    restDrop = Math.min(maxRestDrop, Math.round((desiredBonus * nTrain) / nRest));
    trainBonus = Math.round((restDrop * nRest) / nTrain);
  }

  const trainingKcal = Math.max(minKcal, avgBaseKcal + trainBonus);
  const restKcal = Math.max(minKcal, avgBaseKcal - restDrop);
  const dayType = input.dayType ?? "rest";
  const kcal = input.trainingDayCarbSplit ? (dayType === "training" ? trainingKcal : restKcal) : avgBaseKcal;

  const minProteinG = Math.round(weightKg * (input.goal === "cut" ? 1.8 : 1.6));
  const proteinPerKg = clamp(Number(input.proteinGPerKg) || 2.0, input.goal === "cut" ? 1.8 : 1.6, 3.0);
  const proteinG = Math.max(minProteinG, Math.round(weightKg * proteinPerKg));

  const minFatRegularG = Math.round(Math.max(weightKg * 0.6, (avgBaseKcal * 0.2) / 9));
  const fatPerKg = clamp(Number(input.fatGPerKg) || 0.75, 0.5, 1.5);
  const fatG = Math.max(minFatRegularG, Math.round(weightKg * fatPerKg));

  const carbsG = Math.round(Math.max(0, kcal - proteinG * 4 - fatG * 9) / 4);

  return {
    bmrKcal,
    tdeeKcal,
    baseKcal: avgBaseKcal,
    kcal,
    proteinG,
    carbsG,
    fatG,
    minKcal,
    goalRatePct: ratePct,
    source: hasOverride ? "calibrated" : "cold_start",
    trainingKcal,
    restKcal,
  };
}
