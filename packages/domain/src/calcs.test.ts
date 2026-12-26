import test from "node:test";
import assert from "node:assert/strict";
import { calculate, fillKcal, freezeDayTarget, macroForFood, per100FromPortion, planLabelFor, scaleMacro, strengthCalories, sumMacros, targetForMeal, targetsFor } from "./calcs.ts";
import { DEFAULT_PROFILE } from "./constants.ts";
import type { FoodEntry } from "./types.ts";

test("calculate produces sane numbers for the default profile", () => {
  const calc = calculate(DEFAULT_PROFILE);
  assert.ok(calc.bmr > 1500 && calc.bmr < 2000);
  assert.ok(calc.trainingKcal > calc.restKcal);
  assert.ok(calc.protein > 100);
  assert.ok(calc.trainingCarbs > 0);
});

test("strengthCalories depends on sex and level", () => {
  assert.equal(strengthCalories("male", "beginner"), 150);
  assert.equal(strengthCalories("male", "advanced"), 250);
  assert.equal(strengthCalories("female", "beginner"), 100);
  assert.equal(strengthCalories("female", "advanced"), 200);
});

test("targetsFor composes training/rest targets", () => {
  const calc = calculate(DEFAULT_PROFILE);
  const training = targetsFor(DEFAULT_PROFILE, "training");
  const rest = targetsFor(DEFAULT_PROFILE, "rest");
  // 训练档与 calculate 完全一致
  assert.equal(training.carbs, calc.trainingCarbs);
  assert.equal(training.protein, calc.protein);
  assert.equal(training.kcal, calc.trainingKcal);
  assert.equal(training.fat, calc.fat);
  // 休息档：脂肪和蛋白质与训练日相同，剩余热量给碳水（套表原文）
  assert.equal(rest.kcal, calc.restKcal);
  assert.equal(rest.protein, calc.protein);
  assert.equal(rest.carbs, calc.restCarbs);
  assert.equal(rest.fat, calc.fat);
  assert.ok(training.kcal > rest.kcal);
  assert.ok(training.carbs > rest.carbs);
});

test("macroForFood scales per100 by grams", () => {
  const entry: FoodEntry = { id: "1", foodId: "rice", name: "熟米饭", grams: 200, per100: { carbs: 30, protein: 2.6, fat: 0.3, kcal: 133 } };
  assert.deepEqual(macroForFood(entry), { carbs: 60, protein: 5.2, fat: 0.6, kcal: 266 });
});

// ---- F0-07 scaleMacro（营养预览共用缩放） ----

test("scaleMacro scales per100 by grams (reused by macroForFood)", () => {
  const per100 = { carbs: 30, protein: 2.6, fat: 0.3, kcal: 133 };
  assert.deepEqual(scaleMacro(per100, 200), { carbs: 60, protein: 5.2, fat: 0.6, kcal: 266 });
  assert.deepEqual(scaleMacro(per100, 100), { carbs: 30, protein: 2.6, fat: 0.3, kcal: 133 });
  assert.deepEqual(scaleMacro(per100, 0), { carbs: 0, protein: 0, fat: 0, kcal: 0 });
});

test("sumMacros totals multiple entries", () => {
  const entries: FoodEntry[] = [
    { id: "1", foodId: "rice", name: "熟米饭", grams: 100, per100: { carbs: 30, protein: 2.6, fat: 0.3, kcal: 133 } },
    { id: "2", foodId: "chicken", name: "熟鸡胸肉", grams: 100, per100: { carbs: 0, protein: 25, fat: 4, kcal: 136 } },
  ];
  assert.deepEqual(sumMacros(entries), { carbs: 30, protein: 27.6, fat: 4.3, kcal: 269 });
});

test("targetForMeal splits daily target by carb/protein share", () => {
  const target = { carbs: 200, protein: 150, fat: 60, kcal: 1800 };
  const meal = { id: "lunch", name: "午饭", note: "", carbShare: 0.35, proteinShare: 0.3 };
  const result = targetForMeal(target, meal);
  assert.equal(result.carbs, 70);
  assert.equal(result.protein, 45);
  assert.equal(result.fat, 18);
  assert.ok(Math.abs(result.kcal - 585) < 1e-9);
});

test("calculate handles female gain profile with heavy weight", () => {
  const profile = { ...DEFAULT_PROFILE, sex: "female" as const, goal: "gain" as const, weight: 130 };
  const calc = calculate(profile);
  // gain → factor 0.84 / carbRatio 0.7；heavy female → fat 70
  assert.equal(calc.fat, 70);
  assert.equal(calc.strength, strengthCalories("female", "beginner"));
  assert.equal(calc.trainingKcal, calc.trainMaintenance * 0.84);
  assert.ok(calc.trainingCarbs > 0);
  // targetsFor 同 profile 训练档与 calculate 一致
  assert.equal(targetsFor(profile, "training").kcal, calc.trainingKcal);
  assert.equal(targetsFor(profile, "rest").fat, 70);
});

test("calculate with timing none yields zero strength and equal maintenance", () => {
  const calc = calculate({ ...DEFAULT_PROFILE, timing: "none" });
  assert.equal(calc.strength, 0);
  assert.equal(calc.trainMaintenance, calc.restMaintenance);
  assert.equal(targetsFor({ ...DEFAULT_PROFILE, timing: "none" }, "training").kcal, targetsFor({ ...DEFAULT_PROFILE, timing: "none" }, "rest").kcal);
});

test("cut with no training splits remaining kcal 68/32 per sheet 8", () => {
  const profile = { ...DEFAULT_PROFILE, timing: "none" as const };
  const calc = calculate(profile);
  const remaining = calc.trainingKcal - calc.fat * 9;
  assert.ok(Math.abs(calc.trainingCarbs - (remaining * 0.68) / 4) < 1e-9);
  assert.ok(Math.abs(calc.protein - (remaining * 0.32) / 4) < 1e-9);
  assert.equal(targetsFor(profile, "rest").protein, calc.protein);
  assert.equal(targetsFor(profile, "training").carbs, calc.trainingCarbs);
});

test("strengthCalories intermediate levels", () => {
  assert.equal(strengthCalories("male", "intermediate"), 200);
  assert.equal(strengthCalories("female", "intermediate"), 150);
});

test("tiny profile clamps remaining kcal to zero", () => {
  const tiny = { sex: "female" as const, age: 80, height: 120, weight: 25, goal: "cut" as const, timing: "none" as const, level: "beginner" as const, cardioDaily: 0 };
  const calc = calculate(tiny);
  assert.equal(calc.protein, 0);
  assert.equal(calc.trainingCarbs, 0);
  const rest = targetsFor(tiny, "rest");
  assert.equal(rest.protein, 0);
  assert.equal(rest.carbs, 0);
});

test("cut profile at heavy weight caps fat at 70", () => {
  const profile = { ...DEFAULT_PROFILE, weight: 130 };
  assert.equal(calculate(profile).fat, 70);
  assert.equal(targetsFor(profile, "training").fat, 70);
});

test("gain male profile uses fat 80", () => {
  const profile = { ...DEFAULT_PROFILE, goal: "gain" as const };
  assert.equal(calculate(profile).fat, 80);
  assert.equal(targetsFor(profile, "rest").fat, 80);
});

// ---- F0-05 冻结每日目标快照 ----

test("planLabelFor derives label from goal + timing only", () => {
  assert.equal(planLabelFor({ ...DEFAULT_PROFILE, goal: "cut", timing: "beforeDinner" }), "5 减脂 · 晚饭前训练");
  assert.equal(planLabelFor({ ...DEFAULT_PROFILE, goal: "gain", timing: "breakfastEarly" }), "9 增肌 · 晨间训练");
  // gain+none 超出 PLAN_OPTIONS 列表，保留既有怪癖（mealStore.planLabel 同语义）
  assert.equal(planLabelFor({ ...DEFAULT_PROFILE, goal: "gain", timing: "none" }), "16 增肌 · 无训练安排");
  // 与 PLAN_OPTIONS label 文案一致（早饭后练（早起））
  assert.equal(planLabelFor({ ...DEFAULT_PROFILE, goal: "cut", timing: "breakfastEarly" }), "1 减脂 · 晨间训练");
});

test("freezeDayTarget captures dayType, target, planLabel, weight, timing", () => {
  const profile = { ...DEFAULT_PROFILE, weight: 80 };
  const snap = freezeDayTarget(profile, "training");
  assert.equal(snap.dayType, "training");
  assert.deepEqual(snap.target, targetsFor(profile, "training"));
  assert.equal(snap.planLabel, planLabelFor(profile));
  assert.equal(snap.weight, 80);
  assert.equal(snap.timing, profile.timing);
  assert.equal(snap.goal, profile.goal);
  // rest 档也正确
  const rest = freezeDayTarget(profile, "rest");
  assert.equal(rest.dayType, "rest");
  assert.deepEqual(rest.target, targetsFor(profile, "rest"));
  assert.equal(rest.weight, 80);
  assert.equal(rest.timing, profile.timing);
  assert.equal(rest.goal, profile.goal);
  assert.equal(rest.timing, profile.timing);
});

test("fillKcal infers Atwater when kcal is 0 but macros exist", () => {
  assert.deepEqual(fillKcal({ carbs: 30, protein: 2.6, fat: 0.3, kcal: 0 }), {
    carbs: 30,
    protein: 2.6,
    fat: 0.3,
    kcal: 30 * 4 + 2.6 * 4 + 0.3 * 9,
  });
  assert.deepEqual(fillKcal({ carbs: 30, protein: 2.6, fat: 0.3, kcal: 133 }), {
    carbs: 30,
    protein: 2.6,
    fat: 0.3,
    kcal: 133,
  });
  assert.deepEqual(fillKcal({ carbs: 0, protein: 0, fat: 0, kcal: 0 }), { carbs: 0, protein: 0, fat: 0, kcal: 0 });
});

test("per100FromPortion infers kcal when portion kcal is 0", () => {
  const per100 = per100FromPortion(200, { carbs: 60, protein: 5.2, fat: 0.6, kcal: 0 });
  assert.equal(per100.carbs, 30);
  assert.equal(per100.protein, 2.6);
  assert.equal(per100.fat, 0.3);
  assert.equal(per100.kcal, 30 * 4 + 2.6 * 4 + 0.3 * 9);
});

