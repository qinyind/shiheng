import { REST_MEALS } from "./constants.ts";
import { scaleMacro, targetForMeal } from "./calcs.ts";
import { mealRole, trainingMeals } from "./plans.ts";
import type { DayTargetSnapshot, Macro, MealPreset, Timing } from "./types.ts";

export const KCAL_BAND_LOW = 0.9;
export const KCAL_BAND_HIGH = 1.1;

export type KcalBand = "low" | "inRange" | "high";
export type ProteinStatus = "met" | "unmet";

export type DaySummaryEntry = { mealID: string; grams: number; per100: Macro };

export type DaySummaryAction =
  | { kind: "logMeal"; mealName: string }
  | { kind: "kcalHigh" }
  | { kind: "kcalLow" }
  | { kind: "proteinUnmet" }
  | { kind: "keep" };

export type DaySummary = {
  recordedCount: number;
  mealTotal: number;
  unrecordedNames: string[];
  kcalBand: KcalBand;
  protein: ProteinStatus;
  largestGapMealName: string | null;
  action: DaySummaryAction;
};

export type DaySummaryCopy = {
  title: string;
  meals: string;
  unrecorded: string;
  kcal: string;
  protein: string;
  gap: string;
  actionLabel: string;
  action: string;
};

export type SummarizeDayInput = {
  snapshot: DayTargetSnapshot | undefined | null;
  entries: DaySummaryEntry[];
  fallbackTiming: Timing;
};

export function mealsForSnapshot(snapshot: DayTargetSnapshot, fallbackTiming: Timing): MealPreset[] {
  const timing = snapshot.timing ?? fallbackTiming;
  if (snapshot.dayType === "rest" || timing === "none") return REST_MEALS;
  return trainingMeals(timing);
}

function sumEntries(entries: DaySummaryEntry[]): Macro {
  return entries.reduce(
    (sum, entry) => {
      if (entry.grams <= 0) return sum;
      const macro = scaleMacro(entry.per100, entry.grams);
      return {
        carbs: sum.carbs + macro.carbs,
        protein: sum.protein + macro.protein,
        fat: sum.fat + macro.fat,
        kcal: sum.kcal + macro.kcal,
      };
    },
    { carbs: 0, protein: 0, fat: 0, kcal: 0 },
  );
}

function kcalBandFor(consumed: number, target: number): KcalBand {
  if (target <= 0) return consumed > 0 ? "high" : "inRange";
  const ratio = consumed / target;
  if (ratio < KCAL_BAND_LOW) return "low";
  if (ratio > KCAL_BAND_HIGH) return "high";
  return "inRange";
}

function pickAction(
  unrecordedNames: string[],
  kcalBand: KcalBand,
  protein: ProteinStatus,
): DaySummaryAction {
  if (unrecordedNames.length > 0) return { kind: "logMeal", mealName: unrecordedNames[0] };
  if (kcalBand === "high") return { kind: "kcalHigh" };
  if (kcalBand === "low") return { kind: "kcalLow" };
  if (protein === "unmet") return { kind: "proteinUnmet" };
  return { kind: "keep" };
}

export function summarizeDay(input: SummarizeDayInput): DaySummary | null {
  const snapshot = input.snapshot;
  if (!snapshot) return null;

  const consumed = sumEntries(input.entries);
  const kcalBand = kcalBandFor(consumed.kcal, snapshot.target.kcal);
  const protein: ProteinStatus = consumed.protein >= snapshot.target.protein ? "met" : "unmet";

  const tracked = mealsForSnapshot(snapshot, input.fallbackTiming).filter((meal) => mealRole(meal) !== "snack");
  const unrecordedNames = tracked
    .filter((meal) => !input.entries.some((entry) => entry.mealID === meal.id && entry.grams > 0))
    .map((meal) => meal.name);

  let largestGapMealName: string | null = null;
  let largestGap = 0;
  for (const meal of tracked) {
    const mealConsumed = sumEntries(input.entries.filter((entry) => entry.mealID === meal.id));
    const gap = Math.max(0, targetForMeal(snapshot.target, meal).kcal - mealConsumed.kcal);
    if (gap > largestGap) {
      largestGap = gap;
      largestGapMealName = meal.name;
    }
  }

  return {
    recordedCount: tracked.length - unrecordedNames.length,
    mealTotal: tracked.length,
    unrecordedNames,
    kcalBand,
    protein,
    largestGapMealName: largestGap > 0 ? largestGapMealName : null,
    action: pickAction(unrecordedNames, kcalBand, protein),
  };
}

function kcalCopy(band: KcalBand): string {
  if (band === "low") return "热量偏低";
  if (band === "high") return "热量偏高";
  return "热量在合理区间";
}

function actionCopy(action: DaySummaryAction): string {
  switch (action.kind) {
    case "logMeal":
      return `补记${action.mealName}`;
    case "kcalHigh":
      return "明天把热量收回合理区间";
    case "kcalLow":
      return "明天把热量吃进合理区间";
    case "proteinUnmet":
      return "明天把蛋白质吃够";
    default:
      return "保持当前节奏";
  }
}

export function formatDaySummary(summary: DaySummary): DaySummaryCopy {
  return {
    title: "今日总结",
    meals: `已记录 ${summary.recordedCount}/${summary.mealTotal} 餐`,
    unrecorded: summary.unrecordedNames.length > 0 ? `未记：${summary.unrecordedNames.join("、")}` : "餐次已记完",
    kcal: kcalCopy(summary.kcalBand),
    protein: summary.protein === "met" ? "蛋白质已达标" : "蛋白质未达标",
    gap: summary.largestGapMealName ? `缺口最大：${summary.largestGapMealName}` : "没有餐次缺口",
    actionLabel: "明天的一件事",
    action: actionCopy(summary.action),
  };
}
