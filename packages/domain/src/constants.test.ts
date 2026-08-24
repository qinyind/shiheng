import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_PROFILE, EARLY_REST_MEALS, FOODS, effectiveMealIdFor, isValidMealID, MEAL_IDS, PLAN_OPTIONS, REST_MEALS } from "./constants.ts";
import { trainingMeals } from "./plans.ts";
import type { Timing } from "./types.ts";

test("PLAN_OPTIONS has the 15 numbered plans", () => {
  assert.equal(PLAN_OPTIONS.length, 15);
  assert.ok(PLAN_OPTIONS.some((p) => p.label === "5 减脂 · 晚饭前练"));
  assert.ok(PLAN_OPTIONS.some((p) => p.label === "13 增肌 · 晚饭前练"));
  assert.ok(PLAN_OPTIONS.every((p) => p.label.startsWith(`${PLAN_OPTIONS.indexOf(p) + 1} `)));
});

test("rest meals share only real meal IDs", () => {
  const ids = [...REST_MEALS, ...EARLY_REST_MEALS].map((m) => m.id);
  assert.deepEqual([...new Set(ids)].sort(), ["breakfast", "dinner", "lunch", "snack"]);
});

test("FOODS contains every id referenced by recommendations", () => {
  const ids = new Set(FOODS.map((f) => f.id));
  for (const id of ["rice", "banana", "chicken", "oats", "jerky", "egg", "broccoli"]) {
    assert.ok(ids.has(id), `missing built-in food ${id}`);
  }
});

test("FOODS primary rates match sheet 19, with internet authority on conflicts", () => {
  const byId = Object.fromEntries(FOODS.map((f) => [f.id, f]));
  assert.equal(byId.rice.carbs, 30);
  assert.equal(byId.apple.carbs, 13.8);
  assert.equal(byId.apple.kcal, 52);
  assert.equal(byId["lean-meat"].protein, 25);
  assert.equal(byId["lean-meat"].fat, 5);
  assert.equal(byId.fish.protein, 25);
  assert.equal(byId.milk.protein, 3.2);
  assert.equal(byId.milk.carbs, 4.8);
});

test("DEFAULT_PROFILE is a complete profile", () => {
  assert.equal(DEFAULT_PROFILE.goal, "cut");
  assert.equal(DEFAULT_PROFILE.timing, "beforeDinner");
});

// ---- F0-07 餐次 ID 白名单 ----

test("MEAL_IDS whitelist covers every meal preset id across all timings", () => {
  const timings: Timing[] = ["breakfastEarly", "breakfastLate", "beforeLunch", "afterLunch", "beforeDinner", "afterDinner", "lateNight", "none"];
  const ids = new Set<string>(REST_MEALS.map((m) => m.id));
  for (const timing of timings) {
    for (const meal of trainingMeals(timing)) ids.add(meal.id);
  }
  assert.deepEqual([...MEAL_IDS].sort(), [...ids].sort());
});

test("isValidMealID accepts whitelist ids and rejects garbage", () => {
  for (const id of MEAL_IDS) assert.equal(isValidMealID(id), true);
  assert.equal(isValidMealID(""), false);
  assert.equal(isValidMealID("garbage"), false);
  assert.equal(isValidMealID("breakfast-pre"), false);
});

// F0-07 评审 MEDIUM：全局合法但不在当前方案餐次集合里的 id 仍是幽灵餐（展示=写入必须按方案集合净化）。
test("effectiveMealIdFor requires both global validity and plan membership", () => {
  // beforeDinner 方案餐次：breakfast/lunch/pre/dinner/snack（无 post）
  const beforeDinner = ["breakfast", "lunch", "pre", "dinner", "snack"];
  assert.equal(effectiveMealIdFor("post", beforeDinner), "breakfast"); // 合法但不在方案 → 回退第一餐
  assert.equal(effectiveMealIdFor("lunch", beforeDinner), "lunch"); // 合法且在方案 → 保留
  assert.equal(effectiveMealIdFor("garbage", beforeDinner), "breakfast"); // 非法 → 回退
  assert.equal(effectiveMealIdFor("post", []), "lunch"); // 空方案（异常兜底）
});
