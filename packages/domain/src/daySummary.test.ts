import test from "node:test";
import assert from "node:assert/strict";
import { formatDaySummary, summarizeDay } from "./daySummary.ts";
import type { DayTargetSnapshot, Macro } from "./types.ts";

const TARGET: Macro = { carbs: 200, protein: 100, fat: 40, kcal: 1000 };
const RICE: Macro = { carbs: 30, protein: 2.6, fat: 0.3, kcal: 133 };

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

function rice(mealID: string, grams: number) {
  return { mealID, grams, per100: RICE };
}

test("no snapshot → null", () => {
  assert.equal(summarizeDay({ snapshot: undefined, entries: [rice("lunch", 100)], fallbackTiming: "beforeDinner" }), null);
});

test("kcal below 90% is low, at 90% is inRange, above 110% is high", () => {
  const low = summarizeDay({
    snapshot: snap(),
    entries: [{ mealID: "lunch", grams: 100, per100: { carbs: 0, protein: 0, fat: 0, kcal: 800 } }],
    fallbackTiming: "beforeDinner",
  });
  assert.equal(low?.kcalBand, "low");

  const floor = summarizeDay({
    snapshot: snap(),
    entries: [{ mealID: "lunch", grams: 100, per100: { carbs: 0, protein: 0, fat: 0, kcal: 900 } }],
    fallbackTiming: "beforeDinner",
  });
  assert.equal(floor?.kcalBand, "inRange");

  const high = summarizeDay({
    snapshot: snap(),
    entries: [{ mealID: "lunch", grams: 100, per100: { carbs: 0, protein: 0, fat: 0, kcal: 1101 } }],
    fallbackTiming: "beforeDinner",
  });
  assert.equal(high?.kcalBand, "high");
});

test("protein met at target grams, unmet below; extra protein stays met", () => {
  const unmet = summarizeDay({
    snapshot: snap(),
    entries: [{ mealID: "lunch", grams: 100, per100: { carbs: 0, protein: 99, fat: 0, kcal: 950 } }],
    fallbackTiming: "beforeDinner",
  });
  assert.equal(unmet?.protein, "unmet");

  const met = summarizeDay({
    snapshot: snap(),
    entries: [{ mealID: "lunch", grams: 100, per100: { carbs: 0, protein: 100, fat: 0, kcal: 950 } }],
    fallbackTiming: "beforeDinner",
  });
  assert.equal(met?.protein, "met");

  const extra = summarizeDay({
    snapshot: snap(),
    entries: [{ mealID: "lunch", grams: 100, per100: { carbs: 0, protein: 180, fat: 0, kcal: 950 } }],
    fallbackTiming: "beforeDinner",
  });
  assert.equal(extra?.protein, "met");
});

test("kcal band uses snapshot target, not a live profile", () => {
  const summary = summarizeDay({
    snapshot: snap({ target: { ...TARGET, kcal: 2000 } }),
    entries: [{ mealID: "lunch", grams: 100, per100: { carbs: 0, protein: 120, fat: 0, kcal: 1000 } }],
    fallbackTiming: "beforeDinner",
  });
  assert.equal(summary?.kcalBand, "low");
  assert.equal(summary?.protein, "met");
});

test("empty snack is not unrecorded and not the largest gap", () => {
  const summary = summarizeDay({
    snapshot: snap({ dayType: "rest", timing: "none" }),
    entries: [
      { mealID: "breakfast", grams: 100, per100: { carbs: 0, protein: 40, fat: 0, kcal: 250 } },
      { mealID: "lunch", grams: 100, per100: { carbs: 0, protein: 40, fat: 0, kcal: 400 } },
      { mealID: "dinner", grams: 100, per100: { carbs: 0, protein: 40, fat: 0, kcal: 400 } },
    ],
    fallbackTiming: "none",
  });
  assert.equal(summary?.recordedCount, 3);
  assert.equal(summary?.mealTotal, 3);
  assert.deepEqual(summary?.unrecordedNames, []);
  assert.equal(summary?.largestGapMealName, null);
  assert.equal(summary?.action.kind, "keep");
});

test("only lunch recorded: unrecorded excludes snack; action logs the largest missing meal", () => {
  const summary = summarizeDay({
    snapshot: snap(),
    entries: [rice("lunch", 150)],
    fallbackTiming: "beforeDinner",
  });
  assert.equal(summary?.recordedCount, 1);
  assert.equal(summary?.mealTotal, 4);
  assert.ok(summary?.unrecordedNames.includes("早饭"));
  assert.ok(summary?.unrecordedNames.includes("练前餐"));
  assert.ok(summary?.unrecordedNames.includes("晚饭 · 练后"));
  assert.equal(summary?.unrecordedNames.includes("零食 / 夜宵"), false);
  assert.equal(summary?.action.kind, "logMeal");
  if (summary?.action.kind === "logMeal") {
    assert.equal(summary.action.mealName, "早饭");
  }
  assert.equal(summary?.largestGapMealName, "晚饭 · 练后");
});

test("kcal high beats protein unmet when all meals logged", () => {
  const summary = summarizeDay({
    snapshot: snap({ dayType: "rest", timing: "none" }),
    entries: [
      { mealID: "breakfast", grams: 100, per100: { carbs: 0, protein: 10, fat: 0, kcal: 400 } },
      { mealID: "lunch", grams: 100, per100: { carbs: 0, protein: 10, fat: 0, kcal: 400 } },
      { mealID: "dinner", grams: 100, per100: { carbs: 0, protein: 10, fat: 0, kcal: 400 } },
    ],
    fallbackTiming: "none",
  });
  assert.equal(summary?.kcalBand, "high");
  assert.equal(summary?.protein, "unmet");
  assert.deepEqual(summary?.unrecordedNames, []);
  assert.equal(summary?.action.kind, "kcalHigh");
  assert.equal(formatDaySummary(summary!).kcal, "热量偏高");
  assert.equal(formatDaySummary(summary!).action, "明天把热量收回合理区间");
});

test("kcal low action when meals complete and protein met", () => {
  const summary = summarizeDay({
    snapshot: snap({ dayType: "rest", timing: "none" }),
    entries: [
      { mealID: "breakfast", grams: 100, per100: { carbs: 0, protein: 40, fat: 0, kcal: 200 } },
      { mealID: "lunch", grams: 100, per100: { carbs: 0, protein: 40, fat: 0, kcal: 200 } },
      { mealID: "dinner", grams: 100, per100: { carbs: 0, protein: 40, fat: 0, kcal: 200 } },
    ],
    fallbackTiming: "none",
  });
  assert.equal(summary?.kcalBand, "low");
  assert.equal(summary?.protein, "met");
  assert.equal(summary?.action.kind, "kcalLow");
  assert.equal(formatDaySummary(summary!).action, "明天把热量吃进合理区间");
});

test("protein unmet action when kcal in range and meals complete", () => {
  const summary = summarizeDay({
    snapshot: snap({ dayType: "rest", timing: "none" }),
    entries: [
      { mealID: "breakfast", grams: 100, per100: { carbs: 0, protein: 20, fat: 0, kcal: 320 } },
      { mealID: "lunch", grams: 100, per100: { carbs: 0, protein: 20, fat: 0, kcal: 320 } },
      { mealID: "dinner", grams: 100, per100: { carbs: 0, protein: 20, fat: 0, kcal: 320 } },
    ],
    fallbackTiming: "none",
  });
  assert.equal(summary?.kcalBand, "inRange");
  assert.equal(summary?.protein, "unmet");
  assert.equal(summary?.action.kind, "proteinUnmet");
  assert.equal(formatDaySummary(summary!).action, "明天把蛋白质吃够");
});

test("old snapshot without timing uses fallbackTiming for meal slots", () => {
  const legacy = { ...snap() };
  delete legacy.timing;
  const summary = summarizeDay({
    snapshot: legacy,
    entries: [rice("lunch", 100)],
    fallbackTiming: "none",
  });
  assert.equal(summary?.mealTotal, 3);
  assert.deepEqual(summary?.unrecordedNames, ["早饭", "晚饭"]);
});

test("frozen timing wins over fallbackTiming after plan change", () => {
  const summary = summarizeDay({
    snapshot: snap({ timing: "beforeDinner" }),
    entries: [rice("lunch", 100)],
    fallbackTiming: "none",
  });
  assert.equal(summary?.mealTotal, 4);
  assert.ok(summary?.unrecordedNames.includes("练前餐"));
});

test("formatDaySummary uses locked copy", () => {
  const missing = summarizeDay({
    snapshot: snap(),
    entries: [rice("lunch", 150)],
    fallbackTiming: "beforeDinner",
  });
  assert.ok(missing);
  const copy = formatDaySummary(missing);
  assert.equal(copy.title, "今日总结");
  assert.equal(copy.meals, "已记录 1/4 餐");
  assert.equal(copy.unrecorded, "未记：早饭、练前餐、晚饭 · 练后");
  assert.equal(copy.kcal, "热量偏低");
  assert.equal(copy.protein, "蛋白质未达标");
  assert.equal(copy.gap, "缺口最大：晚饭 · 练后");
  assert.equal(copy.actionLabel, "明天的一件事");
  assert.equal(copy.action, "补记早饭");

  const done = summarizeDay({
    snapshot: snap({ dayType: "rest", timing: "none" }),
    entries: [
      { mealID: "breakfast", grams: 100, per100: { carbs: 0, protein: 40, fat: 0, kcal: 250 } },
      { mealID: "lunch", grams: 100, per100: { carbs: 0, protein: 40, fat: 0, kcal: 400 } },
      { mealID: "dinner", grams: 100, per100: { carbs: 0, protein: 40, fat: 0, kcal: 400 } },
    ],
    fallbackTiming: "none",
  });
  assert.ok(done);
  const kept = formatDaySummary(done);
  assert.equal(kept.unrecorded, "餐次已记完");
  assert.equal(kept.kcal, "热量在合理区间");
  assert.equal(kept.protein, "蛋白质已达标");
  assert.equal(kept.gap, "没有餐次缺口");
  assert.equal(kept.action, "保持当前节奏");
});

test("zero-gram entry does not count as recorded", () => {
  const summary = summarizeDay({
    snapshot: snap({ dayType: "rest", timing: "none" }),
    entries: [rice("lunch", 0)],
    fallbackTiming: "none",
  });
  assert.equal(summary?.recordedCount, 0);
  assert.ok(summary?.unrecordedNames.includes("午饭"));
});
