import test from "node:test";
import assert from "node:assert/strict";
import { rollingWindowDates } from "./dates.ts";
import type { DayTargetSnapshot, Macro } from "./types.ts";
import type { WeightLog } from "./weightLog.ts";
import {
  formatWeekRange,
  formatWeekSummary,
  summarizeWeek,
  weekSummaryTitle,
  type SummarizeWeekInput,
} from "./weekSummary.ts";

const ASOF = "2026-08-16";
const START = "2026-08-10";
const TARGET: Macro = { carbs: 200, protein: 100, fat: 40, kcal: 1000 };

function snap(overrides: Partial<DayTargetSnapshot> = {}): DayTargetSnapshot {
  return {
    dayType: "training",
    target: TARGET,
    planLabel: "5 减脂 · 晚饭前训练",
    weight: 73,
    timing: "beforeDinner",
    ...overrides,
  };
}

function entry(dateKey: string, mealID: string, grams: number, per100: Macro = { carbs: 0, protein: 0, fat: 0, kcal: 0 }) {
  return { dateKey, mealID, grams, per100 };
}

function base(overrides: Partial<SummarizeWeekInput> = {}): SummarizeWeekInput {
  return {
    asOf: ASOF,
    entries: [],
    dayTargets: {},
    dayTypes: {},
    fallbackTiming: "beforeDinner",
    setupCompleted: true,
    trainingDaysPerWeek: 4,
    weightLogs: [],
    ...overrides,
  };
}

function coreTraining(dateKey: string, per100: Macro) {
  return ["breakfast", "lunch", "pre", "dinner"].map((mealID) => entry(dateKey, mealID, 100, per100));
}

test("rollingWindowDates is asOf-6 … asOf inclusive", () => {
  assert.deepEqual(rollingWindowDates(ASOF), [
    "2026-08-10",
    "2026-08-11",
    "2026-08-12",
    "2026-08-13",
    "2026-08-14",
    "2026-08-15",
    "2026-08-16",
  ]);
  assert.equal(rollingWindowDates("2026-01-02")[0], "2025-12-27");
});

test("empty week still spans 7 days; unlogged days stay in the window", () => {
  const week = summarizeWeek(base());
  assert.equal(week.startDate, START);
  assert.equal(week.endDate, ASOF);
  assert.equal(week.loggedDays, 0);
  assert.equal(week.activeDays, 0);
  assert.equal(week.kcalInRangeDays, 0);
  assert.equal(week.proteinMetDays, 0);
  assert.equal(week.trainingDays, 0);
  assert.equal(week.restDays, 0);
  assert.equal(week.pendingDays, 7);
  assert.equal(week.weightAvgKg, null);
  assert.equal(week.prevWeightAvgKg, null);
  assert.equal(week.action.kind, "logMore");
});

test("timing none empty days count as rest, not pending", () => {
  const week = summarizeWeek(base({ fallbackTiming: "none" }));
  assert.equal(week.restDays, 7);
  assert.equal(week.pendingDays, 0);
  assert.equal(week.trainingDays, 0);
});

test("trainingDaysPerWeek 0 empty days count as rest", () => {
  const week = summarizeWeek(base({ trainingDaysPerWeek: 0 }));
  assert.equal(week.restDays, 7);
  assert.equal(week.pendingDays, 0);
});

test("grams>0 without snapshot counts as logged, not active/kcal/protein", () => {
  const week = summarizeWeek(
    base({
      entries: [entry("2026-08-12", "lunch", 100, { carbs: 0, protein: 200, fat: 0, kcal: 1000 })],
    }),
  );
  assert.equal(week.loggedDays, 1);
  assert.equal(week.activeDays, 0);
  assert.equal(week.kcalInRangeDays, 0);
  assert.equal(week.proteinMetDays, 0);
  assert.equal(week.pendingDays, 7);
});

test("zero-gram entries do not count as logged", () => {
  const week = summarizeWeek(base({ entries: [entry("2026-08-12", "lunch", 0, { carbs: 0, protein: 0, fat: 0, kcal: 1000 })] }));
  assert.equal(week.loggedDays, 0);
});

test("core-complete training snapshot counts as active", () => {
  const dateKey = "2026-08-12";
  const week = summarizeWeek(
    base({
      dayTargets: { [dateKey]: snap() },
      entries: coreTraining(dateKey, { carbs: 0, protein: 30, fat: 0, kcal: 200 }),
    }),
  );
  assert.equal(week.loggedDays, 1);
  assert.equal(week.activeDays, 1);
  assert.equal(week.trainingDays, 1);
  assert.equal(week.pendingDays, 6);
});

test("partial core meals with snapshot are logged but not active", () => {
  const dateKey = "2026-08-12";
  const week = summarizeWeek(
    base({
      dayTargets: { [dateKey]: snap() },
      entries: [entry(dateKey, "lunch", 100, { carbs: 0, protein: 30, fat: 0, kcal: 200 })],
    }),
  );
  assert.equal(week.loggedDays, 1);
  assert.equal(week.activeDays, 0);
});

test("kcal in-range uses frozen snapshot target, not a live 1000", () => {
  const dateKey = "2026-08-12";
  const inRange = summarizeWeek(
    base({
      dayTargets: { [dateKey]: snap({ target: { ...TARGET, kcal: 2000 } }) },
      entries: [entry(dateKey, "lunch", 100, { carbs: 0, protein: 0, fat: 0, kcal: 2000 })],
    }),
  );
  assert.equal(inRange.kcalInRangeDays, 1);

  const lowOnFrozen = summarizeWeek(
    base({
      dayTargets: { [dateKey]: snap({ target: { ...TARGET, kcal: 2000 } }) },
      entries: [entry(dateKey, "lunch", 100, { carbs: 0, protein: 0, fat: 0, kcal: 1000 })],
    }),
  );
  assert.equal(lowOnFrozen.kcalInRangeDays, 0);
});

test("protein met is a floor against the snapshot", () => {
  const dateKey = "2026-08-12";
  const met = summarizeWeek(
    base({
      dayTargets: { [dateKey]: snap() },
      entries: [entry(dateKey, "lunch", 100, { carbs: 0, protein: 100, fat: 0, kcal: 500 })],
    }),
  );
  assert.equal(met.proteinMetDays, 1);

  const unmet = summarizeWeek(
    base({
      dayTargets: { [dateKey]: snap() },
      entries: [entry(dateKey, "lunch", 100, { carbs: 0, protein: 99, fat: 0, kcal: 500 })],
    }),
  );
  assert.equal(unmet.proteinMetDays, 0);
});

test("pending confirmed-less days are not training; snapshot and dayTypes win", () => {
  const week = summarizeWeek(
    base({
      dayTargets: { "2026-08-10": snap({ dayType: "training" }) },
      dayTypes: { "2026-08-11": "rest", "2026-08-12": "training" },
    }),
  );
  assert.equal(week.trainingDays, 2);
  assert.equal(week.restDays, 1);
  assert.equal(week.pendingDays, 4);
});

test("formatWeekRange includes years only when the window crosses a year", () => {
  assert.equal(formatWeekRange("2026-08-10", "2026-08-16"), "8月10日～8月16日");
  assert.equal(formatWeekRange("2025-12-27", "2026-01-02"), "2025年12月27日～2026年1月2日");
});

test("weight trend uses 7-day MA; sparse under 2 points; delta compares rounded 0.1 kg", () => {
  const sparse = summarizeWeek(base({ weightLogs: [{ dateKey: ASOF, kg: 73, source: "manual" }] }));
  assert.equal(sparse.weightAvgKg, null);

  const logs: WeightLog[] = [
    { dateKey: "2026-08-03", kg: 74.04, source: "manual" },
    { dateKey: "2026-08-09", kg: 74.16, source: "manual" },
    { dateKey: "2026-08-10", kg: 73.0, source: "manual" },
    { dateKey: ASOF, kg: 73.4, source: "manual" },
  ];
  const week = summarizeWeek(base({ weightLogs: logs }));
  assert.equal(week.weightAvgKg, 73.2);
  assert.equal(week.prevWeightAvgKg, 74.1);

  const copy = formatWeekSummary(week);
  assert.equal(copy.trend, "近 7 日均 73.2 kg，比上周低 0.9 kg");
});

test("weight trend without a previous window is the current MA only", () => {
  const logs: WeightLog[] = [
    { dateKey: "2026-08-10", kg: 73, source: "manual" },
    { dateKey: ASOF, kg: 73.4, source: "manual" },
  ];
  assert.equal(formatWeekSummary(summarizeWeek(base({ weightLogs: logs }))).trend, "近 7 日均 73.2 kg");
});

test("weight trend 持平 when rounded averages match; 高 when current is above", () => {
  const flatLogs: WeightLog[] = [
    { dateKey: "2026-08-03", kg: 73.14, source: "manual" },
    { dateKey: "2026-08-09", kg: 73.06, source: "manual" },
    { dateKey: "2026-08-10", kg: 73.14, source: "manual" },
    { dateKey: ASOF, kg: 73.06, source: "manual" },
  ];
  assert.equal(formatWeekSummary(summarizeWeek(base({ weightLogs: flatLogs }))).trend, "近 7 日均 73.1 kg，与上周持平");

  const upLogs: WeightLog[] = [
    { dateKey: "2026-08-03", kg: 72, source: "manual" },
    { dateKey: "2026-08-09", kg: 72, source: "manual" },
    { dateKey: "2026-08-10", kg: 73, source: "manual" },
    { dateKey: ASOF, kg: 73, source: "manual" },
  ];
  assert.equal(formatWeekSummary(summarizeWeek(base({ weightLogs: upLogs }))).trend, "近 7 日均 73 kg，比上周高 1 kg");
});

test("formatWeekSummary uses locked copy", () => {
  const week = summarizeWeek(
    base({
      dayTargets: { "2026-08-10": snap() },
      dayTypes: { "2026-08-11": "rest" },
      entries: [
        ...coreTraining("2026-08-10", { carbs: 0, protein: 30, fat: 0, kcal: 250 }),
        entry("2026-08-11", "lunch", 100, { carbs: 0, protein: 50, fat: 0, kcal: 400 }),
      ],
    }),
  );
  const copy = formatWeekSummary(week);
  assert.equal(weekSummaryTitle(), "近 7 日执行");
  assert.equal(copy.title, "近 7 日执行");
  assert.equal(copy.range, "8月10日～8月16日");
  assert.equal(copy.logged, "实际记录 2/7 天");
  assert.equal(copy.active, "核心餐记齐 1/7 天");
  assert.equal(copy.kcal, "热量合理 1/7 天");
  assert.equal(copy.protein, "蛋白质达标 1/7 天");
  assert.equal(copy.mix, "力训 1 · 休息 1 · 未确认 5");
  assert.equal(copy.trend, "称重不足，暂无均线");
  assert.equal(copy.actionLabel, "下一步");
  assert.equal(copy.action, "先多记几天，暂不调整");
  assert.equal(copy.why, "实际记录 2/7 天，还不够看执行");
});

test("asOf window does not include the next day", () => {
  const week = summarizeWeek(
    base({
      asOf: "2026-08-15",
      entries: [entry("2026-08-16", "lunch", 100, { carbs: 0, protein: 0, fat: 0, kcal: 100 })],
    }),
  );
  assert.equal(week.endDate, "2026-08-15");
  assert.equal(week.startDate, "2026-08-09");
  assert.equal(week.loggedDays, 0);
});

function coreMinus(dateKey: string, skip: string, per100: Macro) {
  return ["breakfast", "lunch", "pre", "dinner"].filter((id) => id !== skip).map((id) => entry(dateKey, id, 100, per100));
}

const COMPLETE = { carbs: 0, protein: 30, fat: 0, kcal: 250 };
const DAYS4 = ["2026-08-10", "2026-08-11", "2026-08-12", "2026-08-13"];

test("repeated lunch miss wins even with only 2 snapshot days", () => {
  const week = summarizeWeek(
    base({
      dayTargets: { "2026-08-10": snap(), "2026-08-11": snap() },
      entries: [...coreMinus("2026-08-10", "lunch", COMPLETE), ...coreMinus("2026-08-11", "lunch", COMPLETE)],
    }),
  );
  assert.deepEqual(week.action, { kind: "logMeal", mealID: "lunch", mealName: "午饭", days: 2 });
  const copy = formatWeekSummary(week);
  assert.equal(copy.action, "下周把午饭记上");
  assert.equal(copy.why, "近 7 日有 2 天没记午饭");
});

test("tied miss counts prefer breakfast over lunch", () => {
  const week = summarizeWeek(
    base({
      dayTargets: { "2026-08-10": snap(), "2026-08-11": snap() },
      entries: [
        ...coreMinus("2026-08-10", "breakfast", COMPLETE).filter((item) => item.mealID !== "lunch"),
        ...coreMinus("2026-08-11", "breakfast", COMPLETE).filter((item) => item.mealID !== "lunch"),
      ],
    }),
  );
  assert.equal(week.action.kind, "logMeal");
  if (week.action.kind === "logMeal") assert.equal(week.action.mealID, "breakfast");
});

test("a single missed meal with fewer than 3 snapshots does not invent nutrition advice", () => {
  const week = summarizeWeek(
    base({
      dayTargets: { "2026-08-12": snap() },
      entries: coreMinus("2026-08-12", "lunch", COMPLETE),
    }),
  );
  assert.equal(week.action.kind, "logMore");
  assert.equal(formatWeekSummary(week).action, "先多记几天，暂不调整");
});

test("with 4 scored days, most kcal-low days become the one action", () => {
  const week = summarizeWeek(
    base({
      dayTargets: Object.fromEntries(DAYS4.map((dateKey) => [dateKey, snap()])),
      entries: DAYS4.flatMap((dateKey) => coreTraining(dateKey, { carbs: 0, protein: 30, fat: 0, kcal: 200 })),
    }),
  );
  assert.deepEqual(week.action, { kind: "kcalLow", days: 4 });
  const copy = formatWeekSummary(week);
  assert.equal(copy.action, "把热量吃进合理区间");
  assert.equal(copy.why, "热量合理 0/7 天，有 4 天偏低");
});

test("with 4 scored days, unmet protein becomes the one action", () => {
  const week = summarizeWeek(
    base({
      dayTargets: Object.fromEntries(DAYS4.map((dateKey) => [dateKey, snap()])),
      entries: DAYS4.flatMap((dateKey) => coreTraining(dateKey, { carbs: 0, protein: 20, fat: 0, kcal: 250 })),
    }),
  );
  assert.deepEqual(week.action, { kind: "proteinUnmet", days: 4 });
  assert.equal(formatWeekSummary(week).action, "把蛋白质吃够");
  assert.equal(formatWeekSummary(week).why, "蛋白质达标 0/7 天");
});

test("complete scored week keeps the current pace; weight trend does not change action", () => {
  const logs: WeightLog[] = [
    { dateKey: "2026-08-03", kg: 72, source: "manual" },
    { dateKey: "2026-08-09", kg: 72, source: "manual" },
    { dateKey: "2026-08-10", kg: 73, source: "manual" },
    { dateKey: ASOF, kg: 73, source: "manual" },
  ];
  const week = summarizeWeek(
    base({
      dayTargets: Object.fromEntries(DAYS4.map((dateKey) => [dateKey, snap()])),
      entries: DAYS4.flatMap((dateKey) => coreTraining(dateKey, COMPLETE)),
      weightLogs: logs,
    }),
  );
  assert.equal(week.action.kind, "keep");
  assert.equal(formatWeekSummary(week).action, "保持当前节奏");
  assert.equal(formatWeekSummary(week).why, "近 7 日核心餐和热量都还稳");
  assert.match(formatWeekSummary(week).trend, /比上周高/);
});

test("kcal high beats kcal low on a tie", () => {
  const week = summarizeWeek(
    base({
      dayTargets: {
        "2026-08-10": snap(),
        "2026-08-11": snap(),
        "2026-08-12": snap(),
        "2026-08-13": snap(),
      },
      entries: [
        ...coreTraining("2026-08-10", { carbs: 0, protein: 30, fat: 0, kcal: 300 }),
        ...coreTraining("2026-08-11", { carbs: 0, protein: 30, fat: 0, kcal: 300 }),
        ...coreTraining("2026-08-12", { carbs: 0, protein: 30, fat: 0, kcal: 200 }),
        ...coreTraining("2026-08-13", { carbs: 0, protein: 30, fat: 0, kcal: 200 }),
      ],
    }),
  );
  assert.equal(week.action.kind, "kcalHigh");
  assert.equal(formatWeekSummary(week).action, "把热量收回合理区间");
});

