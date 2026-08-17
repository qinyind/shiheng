import test from "node:test";
import assert from "node:assert/strict";
import { gramsForFood, isFavorite, recentFoodsForMeal } from "./foodPrefs.ts";
import type { SavedEntry } from "./sync.ts";
import type { Macro } from "./types.ts";

const RICE: Macro = { carbs: 30, protein: 2.6, fat: 0.3, kcal: 133 };
const CHICKEN: Macro = { carbs: 0, protein: 25, fat: 4, kcal: 136 };
const CUSTOM: Macro = { carbs: 10, protein: 20, fat: 5, kcal: 165 };

function entry(
  id: string,
  overrides: Partial<SavedEntry> = {},
): SavedEntry {
  return {
    id,
    dateKey: "2026-08-16",
    mealID: "lunch",
    foodName: "熟米饭",
    grams: 100,
    per100: RICE,
    ...overrides,
  };
}

test("no meal rows → empty", () => {
  assert.deepEqual(recentFoodsForMeal([], "lunch"), []);
  assert.deepEqual(recentFoodsForMeal([entry("d", { mealID: "dinner" })], "lunch"), []);
});

test("lunch rice + dinner chicken, query lunch → only rice", () => {
  const found = recentFoodsForMeal(
    [entry("r"), entry("c", { mealID: "dinner", foodName: "熟鸡胸肉", per100: CHICKEN })],
    "lunch",
  );
  assert.equal(found.length, 1);
  assert.equal(found[0].foodName, "熟米饭");
  assert.equal(found[0].mealID, "lunch");
  assert.equal(found[0].key, "米饭");
});

test("熟米饭 then later 米饭 same meal → one row, winning name/grams/per100", () => {
  const found = recentFoodsForMeal(
    [
      entry("a", { foodName: "熟米饭", grams: 100, per100: RICE }),
      entry("b", { foodName: "米饭", grams: 180, per100: { ...RICE, kcal: 140 } }),
    ],
    "lunch",
  );
  assert.equal(found.length, 1);
  assert.equal(found[0].key, "米饭");
  assert.equal(found[0].foodName, "米饭");
  assert.equal(found[0].grams, 180);
  assert.equal(found[0].per100.kcal, 140);
});

test("same dateKey, later index wins", () => {
  const found = recentFoodsForMeal(
    [
      entry("a", { foodName: "熟米饭", grams: 80 }),
      entry("b", { foodName: "熟米饭", grams: 180 }),
    ],
    "lunch",
  );
  assert.equal(found[0].grams, 180);
  assert.equal(found[0].foodName, "熟米饭");
});

test("newer dateKey wins even if it appears earlier in the array", () => {
  const found = recentFoodsForMeal(
    [
      entry("new", { dateKey: "2026-08-16", grams: 180 }),
      entry("old", { dateKey: "2026-08-14", grams: 80 }),
    ],
    "lunch",
  );
  assert.equal(found.length, 1);
  assert.equal(found[0].grams, 180);
  assert.equal(found[0].dateKey, "2026-08-16");
});

test("9 distinct keys → 8, newest kept", () => {
  const names = ["熟米饭", "熟鸡胸肉", "西兰花", "香蕉", "苹果", "鸡蛋", "燕麦", "牛奶", "豆腐"];
  const entries = names.map((foodName, i) =>
    entry(String(i), { foodName, dateKey: `2026-08-${String(8 + i).padStart(2, "0")}` }),
  );
  const found = recentFoodsForMeal(entries, "lunch");
  assert.equal(found.length, 8);
  assert.ok(!found.some((item) => item.foodName === "熟米饭"));
  assert.equal(found[0].foodName, "豆腐");
});

test("deleted custom keeps snapshot name + per100 + grams", () => {
  const found = recentFoodsForMeal(
    [entry("c", { foodName: "已删自定义", grams: 80, per100: CUSTOM })],
    "lunch",
  );
  assert.equal(found[0].foodName, "已删自定义");
  assert.deepEqual(found[0].per100, CUSTOM);
  assert.equal(found[0].grams, 80);
});

test("grams<=0 / empty name skipped", () => {
  const found = recentFoodsForMeal(
    [
      entry("zero", { grams: 0 }),
      entry("neg", { grams: -10, foodName: "熟鸡胸肉" }),
      entry("blank", { foodName: "   " }),
      entry("ok", { foodName: "西兰花", grams: 150 }),
    ],
    "lunch",
  );
  assert.equal(found.length, 1);
  assert.equal(found[0].foodName, "西兰花");
});

test("sort: dateKey desc, then index desc", () => {
  const found = recentFoodsForMeal(
    [
      entry("old-rice", { dateKey: "2026-08-14", foodName: "熟米饭" }),
      entry("today-chicken", { dateKey: "2026-08-16", foodName: "熟鸡胸肉", per100: CHICKEN }),
      entry("today-broccoli", { dateKey: "2026-08-16", foodName: "西兰花", grams: 150 }),
    ],
    "lunch",
  );
  assert.deepEqual(
    found.map((item) => item.foodName),
    ["西兰花", "熟鸡胸肉", "熟米饭"],
  );
});

test("gramsForFood: saved 180 → 180; missing → suggested; 0 / non-number → suggested", () => {
  const rice = { category: "主食" };
  assert.equal(gramsForFood("熟米饭", { 米饭: 180 }, rice), 180);
  assert.equal(gramsForFood("熟米饭", {}, rice), 100);
  assert.equal(gramsForFood("熟米饭", { 米饭: 0 }, rice), 100);
  assert.equal(gramsForFood("西兰花", {}, { category: "蔬菜" }), 150);
  assert.equal(gramsForFood("熟米饭", { 米饭: Number.NaN }, rice), 100);
});

test("isFavorite: true only; missing / false → false", () => {
  assert.equal(isFavorite("熟米饭", { 米饭: true }), true);
  assert.equal(isFavorite("熟米饭", { 米饭: false }), false);
  assert.equal(isFavorite("熟米饭", {}), false);
  assert.equal(isFavorite("   ", { "": true }), false);
});
