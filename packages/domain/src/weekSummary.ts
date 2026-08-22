import { rollingWindowDates, shiftDate } from "./dates.ts";
import { daySituationOnDate, type DaySituationInput } from "./dayType.ts";
import { mealsForSnapshot, summarizeDay } from "./daySummary.ts";
import { round } from "./numbers.ts";
import { mealRole } from "./plans.ts";
import type { DayTargetSnapshot, Macro, Timing } from "./types.ts";
import { movingAverageKg, weightTrendLabel, type WeightLog } from "./weightLog.ts";

const MEAL_RANK: Record<string, number> = {
  breakfast: 0,
  lunch: 1,
  pre: 2,
  post: 3,
  dinner: 4,
};

const ISSUE_RANK = { kcalHigh: 0, kcalLow: 1, proteinUnmet: 2 } as const;

export type WeekSummaryEntry = {
  dateKey: string;
  mealID: string;
  grams: number;
  per100: Macro;
};

export type SummarizeWeekInput = {
  asOf: string;
  entries: WeekSummaryEntry[];
  dayTargets: Record<string, DayTargetSnapshot>;
  dayTypes: DaySituationInput["dayTypes"];
  fallbackTiming: Timing;
  setupCompleted?: boolean;
  trainingDaysPerWeek?: number | null;
  weightLogs?: WeightLog[];
};

export type WeekAction =
  | { kind: "logMeal"; mealID: string; mealName: string; days: number }
  | { kind: "logMore"; snapshotDays: number }
  | { kind: "kcalLow"; days: number }
  | { kind: "kcalHigh"; days: number }
  | { kind: "proteinUnmet"; days: number }
  | { kind: "keep" };

export type WeekSummary = {
  startDate: string;
  endDate: string;
  loggedDays: number;
  activeDays: number;
  kcalInRangeDays: number;
  proteinMetDays: number;
  trainingDays: number;
  restDays: number;
  pendingDays: number;
  weightAvgKg: number | null;
  prevWeightAvgKg: number | null;
  action: WeekAction;
};

export type WeekSummaryCopy = {
  title: string;
  range: string;
  logged: string;
  active: string;
  kcal: string;
  protein: string;
  mix: string;
  trend: string;
  actionLabel: string;
  action: string;
  why: string;
};

function parseDateParts(dateKey: string): { year: number; month: number; day: number } {
  const [year, month, day] = dateKey.split("-").map(Number);
  return { year, month, day };
}

export function formatWeekRange(start: string, end: string): string {
  const from = parseDateParts(start);
  const to = parseDateParts(end);
  if (from.year !== to.year) {
    return `${from.year}年${from.month}月${from.day}日～${to.year}年${to.month}月${to.day}日`;
  }
  return `${from.month}月${from.day}日～${to.month}月${to.day}日`;
}

export function weekSummaryTitle(): string {
  return "近 7 日执行";
}

function formatTrend(avg: number | null, prev: number | null): string {
  if (avg == null) return weightTrendLabel(null);
  const current = weightTrendLabel(avg);
  if (prev == null) return current;
  const delta = round(round(avg, 1) - round(prev, 1), 1);
  if (delta === 0) return `${current}，与上周持平`;
  if (delta > 0) return `${current}，比上周高 ${delta} kg`;
  return `${current}，比上周低 ${-delta} kg`;
}

type MealMiss = { days: number; names: Map<string, number> };

function topName(names: Map<string, number>): string {
  let best = "";
  let bestCount = -1;
  for (const [name, count] of names) {
    if (count > bestCount) {
      best = name;
      bestCount = count;
    }
  }
  return best;
}

function pickWeekAction(
  misses: Map<string, MealMiss>,
  snapshotDays: number,
  kcalLowDays: number,
  kcalHighDays: number,
  proteinUnmetDays: number,
): WeekAction {
  let bestMeal: { mealID: string; mealName: string; days: number; rank: number } | null = null;
  for (const [mealID, miss] of misses) {
    if (miss.days < 2) continue;
    const rank = MEAL_RANK[mealID] ?? 99;
    if (!bestMeal || miss.days > bestMeal.days || (miss.days === bestMeal.days && rank < bestMeal.rank)) {
      bestMeal = { mealID, mealName: topName(miss.names), days: miss.days, rank };
    }
  }
  if (bestMeal) {
    return { kind: "logMeal", mealID: bestMeal.mealID, mealName: bestMeal.mealName, days: bestMeal.days };
  }
  if (snapshotDays < 3) return { kind: "logMore", snapshotDays };

  const issues = (
    [
      { kind: "kcalHigh" as const, days: kcalHighDays },
      { kind: "kcalLow" as const, days: kcalLowDays },
      { kind: "proteinUnmet" as const, days: proteinUnmetDays },
    ] as const
  ).filter((issue) => issue.days > 0);
  issues.sort((a, b) => b.days - a.days || ISSUE_RANK[a.kind] - ISSUE_RANK[b.kind]);
  return issues[0] ?? { kind: "keep" };
}

function formatAction(summary: WeekSummary): { actionLabel: string; action: string; why: string } {
  const actionLabel = "下一步";
  const { action } = summary;
  switch (action.kind) {
    case "logMeal":
      return {
        actionLabel,
        action: `下周把${action.mealName}记上`,
        why: `近 7 日有 ${action.days} 天没记${action.mealName}`,
      };
    case "logMore":
      return {
        actionLabel,
        action: "先多记几天，暂不调整",
        why: `实际记录 ${summary.loggedDays}/7 天，还不够看执行`,
      };
    case "kcalLow":
      return {
        actionLabel,
        action: "把热量吃进合理区间",
        why: `热量合理 ${summary.kcalInRangeDays}/7 天，有 ${action.days} 天偏低`,
      };
    case "kcalHigh":
      return {
        actionLabel,
        action: "把热量收回合理区间",
        why: `热量合理 ${summary.kcalInRangeDays}/7 天，有 ${action.days} 天偏高`,
      };
    case "proteinUnmet":
      return {
        actionLabel,
        action: "把蛋白质吃够",
        why: `蛋白质达标 ${summary.proteinMetDays}/7 天`,
      };
    default:
      return { actionLabel, action: "保持当前节奏", why: "近 7 日核心餐和热量都还稳" };
  }
}

export function summarizeWeek(input: SummarizeWeekInput): WeekSummary {
  const dates = rollingWindowDates(input.asOf);
  const situationInput: DaySituationInput = {
    dayTargets: input.dayTargets,
    dayTypes: input.dayTypes,
    timing: input.fallbackTiming,
    setupCompleted: input.setupCompleted,
    trainingDaysPerWeek: input.trainingDaysPerWeek,
  };

  let loggedDays = 0;
  let activeDays = 0;
  let kcalInRangeDays = 0;
  let proteinMetDays = 0;
  let trainingDays = 0;
  let restDays = 0;
  let pendingDays = 0;
  let snapshotDays = 0;
  let kcalLowDays = 0;
  let kcalHighDays = 0;
  let proteinUnmetDays = 0;
  const misses = new Map<string, MealMiss>();

  for (const dateKey of dates) {
    const dayEntries = input.entries.filter((entry) => entry.dateKey === dateKey);
    if (dayEntries.some((entry) => entry.grams > 0)) loggedDays += 1;

    const snapshot = input.dayTargets[dateKey];
    const summary = summarizeDay({
      snapshot,
      entries: dayEntries,
      fallbackTiming: input.fallbackTiming,
    });
    if (summary && snapshot) {
      snapshotDays += 1;
      if (summary.unrecordedNames.length === 0) activeDays += 1;
      if (summary.kcalBand === "inRange") kcalInRangeDays += 1;
      else if (summary.kcalBand === "low") kcalLowDays += 1;
      else kcalHighDays += 1;
      if (summary.protein === "met") proteinMetDays += 1;
      else proteinUnmetDays += 1;

      for (const meal of mealsForSnapshot(snapshot, input.fallbackTiming)) {
        if (mealRole(meal) === "snack") continue;
        if (dayEntries.some((entry) => entry.mealID === meal.id && entry.grams > 0)) continue;
        const miss = misses.get(meal.id) ?? { days: 0, names: new Map<string, number>() };
        miss.days += 1;
        miss.names.set(meal.name, (miss.names.get(meal.name) ?? 0) + 1);
        misses.set(meal.id, miss);
      }
    }

    const situation = daySituationOnDate(dateKey, situationInput);
    if (situation === "training") trainingDays += 1;
    else if (situation === "rest") restDays += 1;
    else pendingDays += 1;
  }

  const logs = input.weightLogs ?? [];
  const action = pickWeekAction(misses, snapshotDays, kcalLowDays, kcalHighDays, proteinUnmetDays);
  return {
    startDate: dates[0],
    endDate: dates[dates.length - 1],
    loggedDays,
    activeDays,
    kcalInRangeDays,
    proteinMetDays,
    trainingDays,
    restDays,
    pendingDays,
    weightAvgKg: movingAverageKg(logs, input.asOf),
    prevWeightAvgKg: movingAverageKg(logs, shiftDate(input.asOf, -7)),
    action,
  };
}

export function formatWeekSummary(summary: WeekSummary): WeekSummaryCopy {
  return {
    title: weekSummaryTitle(),
    range: formatWeekRange(summary.startDate, summary.endDate),
    logged: `实际记录 ${summary.loggedDays}/7 天`,
    active: `核心餐记齐 ${summary.activeDays}/7 天`,
    kcal: `热量合理 ${summary.kcalInRangeDays}/7 天`,
    protein: `蛋白质达标 ${summary.proteinMetDays}/7 天`,
    mix: `力训 ${summary.trainingDays} · 休息 ${summary.restDays} · 未确认 ${summary.pendingDays}`,
    trend: formatTrend(summary.weightAvgKg, summary.prevWeightAvgKg),
    ...formatAction(summary),
  };
}
